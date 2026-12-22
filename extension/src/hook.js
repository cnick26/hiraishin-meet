// Lumea paginii, la document_start: stă între cameră și aplicația de apel.
//
// Când pagina cere camera, îi dă înapoi un flux care arată la fel, dar ale
// cărui cadre trec pe aici. Cât nu se întâmplă nimic, cadrele merg mai departe
// neatinse, iar o copie ajunge din când în când la iframe-ul extensiei, care
// caută gestul. Cât ține efectul, fiecare cadru e trimis iframe-ului și
// înlocuit cu ce desenează el.
//
// Două reguli:
//   - în repaus, orice nu merge aici lasă camera exact cum era;
//   - cât omul e ascuns, un cadru care nu s-a putut prelucra NU iese brut (l-ar
//     arăta): se repetă ultima imagine desenată. Dacă prelucrarea nu-și revine
//     în câteva secunde, renunț și camera merge iar neatinsă, cu omul în ea.
(() => {
  if (window.__ddcHook) return;
  window.__ddcHook = true;

  const EVT_ASK = 'ddc:intreaba';
  const EVT_CFG = 'ddc:config';
  const EVT_FRAME = 'ddc:cere-iframe';
  const EVT_NOW = 'ddc:acum';
  const EVT_NOW_ANSWER = 'ddc:acum-raspuns';
  const FRAME_ATTR = 'data-ddc-iframe';
  const TAG = 'ddc';

  const GAP_SLOW_MS = 110;        // în repaus, o copie pleacă spre analiză de 7-8 ori pe secundă
  const GAP_FAST_MS = 45;         // cu o mână în cadru, mai des, ca gestul să fie prins sigur
  const ANALYSIS_TIMEOUT_MS = 1500;
  const FX_TIMEOUT_MS = 800;      // cât aștept un cadru desenat până repet ultimul
  const FX_GIVEUP_MS = 3000;      // după atâta timp fără cadre desenate, camera merge iar neatinsă
  const BITMAP_TIMEOUT_MS = 1000; // cât aștept copia unui cadru
  const DEAD_AFTER_TIMEOUTS = 4;  // atâtea răspunsuri pierdute la rând: iframe-ul e socotit mort
  const RELINK_EVERY_MS = 30000;  // cât de des încerc să-l pun la loc
  const RELINK_REMOVED_MS = 2000; // iframe scos de pagină (Meet își reface pagina la intrarea în apel): cât de des îl pun la loc
  const REMOVED_FAST = 5;         // după atâtea scoateri la rând, îl pun la loc doar în ritmul rar
  const RELINK_ORPHAN_MS = 1500;  // după o reîncărcare a extensiei: cât aștept până cer iframe-ul nou
  const RELINK_TRIES = 6;         // de câte ori îl mai cer dacă nu se încarcă
  const LOAD_TIMEOUT_MS = 30000;  // cât aștept iframe-ul să-și încarce modelele
  const IDLE_UNLOAD_MS = 60000;   // fără nicio cameră pornită, iframe-ul e scos din pagină
  const LATE_FLOW_MS = 500;       // etajul de după pagina de apel „curge” dacă a trecut un cadru de-al camerei în ultima jumătate de secundă
  const LIGHTS_KEEP = 8;          // câte straturi de lumini țin, ca să-l potrivesc pe fiecare cu cadrul lui
  const LIGHTS_STALE_MS = 300;    // un strat mai vechi de atât nu se mai desenează
  const STAMPS_KEEP = 64;         // timpii câtor cadre date paginii țin minte
  const CROP_SLOW_MS = 500;       // cât de des măsor decuparea paginii de apel, cu omul în cadru
  const CROP_FAST_MS = 250;       // și cu o mână în cadru (urmează, poate, gestul)
  const CROP_REPLY_MS = 1500;     // cât aștept răspunsul la o măsurătoare
  const CROP_COPY_WIDTH = 640;    // lățimea copiei cu care se măsoară decuparea
  const SHARED_KEEP = 4;          // câte cadre desenate țin pentru conductele care primesc același cadru al camerei

  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function') return;
  if (typeof window.MediaStreamTrackProcessor !== 'function' ||
      typeof window.MediaStreamTrackGenerator !== 'function') return;

  const isMeet = location.hostname === 'meet.google.com';
  const NativeProcessor = window.MediaStreamTrackProcessor;
  const NativeGenerator = window.MediaStreamTrackGenerator;
  const nativeGetUserMedia = MediaDevices.prototype.getUserMedia;
  const nativeStreamClone = MediaStream.prototype.clone;
  const nativeTrackStop = MediaStreamTrack.prototype.stop;

  // ---- întrebarea către bridge.js: e pornită extensia pe site-ul ăsta? ----

  let askCounter = 0;
  function askActive() {
    return new Promise((resolve) => {
      const id = `q${++askCounter}-${Math.random().toString(36).slice(2, 10)}`;
      const timer = setTimeout(() => done(false), 400);
      function onCfg(event) {
        let data;
        try { data = JSON.parse(event.detail); } catch { return; }
        if (data.id === id) done(data.active === true);
      }
      function done(value) {
        clearTimeout(timer);
        document.removeEventListener(EVT_CFG, onCfg);
        resolve(value);
      }
      document.addEventListener(EVT_CFG, onCfg);
      document.dispatchEvent(new CustomEvent(EVT_ASK, { detail: id }));
    });
  }

  // Aceeași întrebare, cu răspuns pe loc: true, false sau null (bridge.js încă nu și-a citit setările).
  function activeNow() {
    let answer = null;
    const id = `n${++askCounter}`;
    const onAnswer = (event) => {
      try {
        const data = JSON.parse(event.detail);
        if (data.id === id) answer = data.active;
      } catch {}
    };
    document.addEventListener(EVT_NOW_ANSWER, onAnswer);
    try { document.dispatchEvent(new CustomEvent(EVT_NOW, { detail: id })); } catch {}
    document.removeEventListener(EVT_NOW_ANSWER, onAnswer);
    return answer === true || answer === false ? answer : null;
  }

  // ---- legătura cu iframe-ul extensiei ----

  const link = {
    iframe: null,
    target: null,
    origin: null,
    state: 'none',   // none | loading | ready | failed
    enabled: true,
    mode: 'pass',    // pass | fx (cerut de iframe pentru cadrele următoare)
    hidden: false,   // omul e ascuns: un cadru nedesenat nu are voie să iasă brut
    fast: false,     // iframe-ul vede o mână: analiza merge mai des
    timeouts: 0,     // răspunsuri pierdute la rând
    lastRelink: -Infinity,
    removals: 0,     // de câte ori ne-a scos pagina iframe-ul
    relinkTimer: 0,
    relinkTries: 0,
    pending: new Map(),
    seq: 0,
    loadTimer: 0,
    idleTimer: 0,
    livePipelines: 0,
  };

  // ---- etajul de după pagina de apel (doar pe Meet) ----
  // Meet își trece imaginea camerei prin prelucrarea lui (fundal virtual, estompare) și o scrie
  // într-un generator al lui; de acolo pleacă și imaginea proprie, și cea trimisă celorlalți.
  // Luminile efectului desenate la cameră ar fi tăiate de fundalul lui, așa că se pun după el,
  // peste cadrele care ies din acel generator. Starea de mai jos ține legătura dintre cele două etaje.
  const late = {
    pipelines: 0,            // generatoare ale paginii prin care trec cadre pe aici
    lastCamAt: 0,            // când a trecut ultima oară un cadru recunoscut ca venind din camera noastră
    how: '',                 // cum a fost recunoscut: 'ts' (același timp ca la cameră) sau 'size' (aceeași mărime)
    pageReadsCamera: false,  // pagina și-a pus un cititor pe imaginea dată de noi
    stamps: new Set(),       // timpii ultimelor cadre date paginii
    stampRing: [],
    camW: 0,
    camH: 0,
    lights: [],              // straturi de lumini: { ts, bitmap | null, at }
    canvas: null,
    ctx: null,
    // Pagina poate arăta doar o fereastră din cadrul camerei, mărită (încadrarea automată a lui
    // Meet): `crop` spune care, ca luminile să cadă unde e omul în imaginea ei. Un punct p al
    // camerei ajunge în imaginea paginii la (p − o) · s.
    crop: { s: 1, ox: 0, oy: 0 },
    cropAskedAt: 0,          // când am cerut ultima oară ținerea imaginii trimise paginii dintr-un cadru, pentru măsurat
    cropTs: null,            // timpul acelui cadru: când iese din pagină, copia lui pleacă la măsurat
    cropBusy: false,         // o măsurătoare e pe drum
    cropTimer: 0,
  };

  const lateFlowing = () => late.lastCamAt > 0 && performance.now() - late.lastCamAt < LATE_FLOW_MS;

  // ține minte timpul și mărimea fiecărui cadru dat paginii, ca să-l recunosc când iese din prelucrarea ei
  function noteCameraFrame(frame) {
    const ts = frame.timestamp;
    late.camW = frame.displayWidth;
    late.camH = frame.displayHeight;
    if (late.stamps.has(ts)) return;
    late.stamps.add(ts);
    late.stampRing.push(ts);
    if (late.stampRing.length > STAMPS_KEEP) late.stamps.delete(late.stampRing.shift());
  }

  function isCameraFrame(frame) {
    if (late.stamps.has(frame.timestamp)) { late.how = 'ts'; return true; }
    // pagina își pune alți timpi pe cadre: rămâne mărimea, și doar dacă pagina chiar ne citește camera
    if (late.how !== 'ts' && late.pageReadsCamera && late.camW > 0 &&
        frame.displayWidth === late.camW && frame.displayHeight === late.camH) {
      late.how = 'size';
      return true;
    }
    return false;
  }

  function closeBitmap(bitmap) {
    if (bitmap) { try { bitmap.close(); } catch {} }
  }

  function clearLights() {
    for (const entry of late.lights) closeBitmap(entry.bitmap);
    late.lights.length = 0;
  }

  // un strat pe cadru desenat; `null` înseamnă „cadrul ăsta nu are lumini”
  function pushLights(ts, bitmap) {
    late.lights.push({ ts, bitmap, at: performance.now() });
    while (late.lights.length > LIGHTS_KEEP) closeBitmap(late.lights.shift().bitmap);
  }

  // stratul făcut din același cadru al camerei (sau din cel mai apropiat dinaintea lui)
  function pickLights(ts) {
    const q = late.lights;
    if (q.length === 0) return null;
    if (performance.now() - q[q.length - 1].at > LIGHTS_STALE_MS) { clearLights(); return null; }
    for (let i = q.length - 1; i >= 0; i--) {
      if (q[i].ts <= ts) return q[i].bitmap;
    }
    return q[q.length - 1].bitmap;
  }

  // Decuparea hotărâtă de iframe (el măsoară și tot el ține o măsurătoare depărtată până e întărită).
  function takeCrop(s, ox, oy) {
    if (!(s >= 0.9 && s <= 4) || !Number.isFinite(ox) || !Number.isFinite(oy)) return;
    late.crop.s = s;
    late.crop.ox = ox;
    late.crop.oy = oy;
  }

  // E vremea unei măsurători? Atunci cadrul ăsta al camerei pleacă spre iframe cu cererea să țină minte
  // imaginea pe care o primește pagina din el (camera sau fotografia camerei goale), iar timpul lui e
  // ținut minte pentru când iese din pagină.
  function wantCropRef(ts) {
    if (!isMeet || late.cropBusy || !lateFlowing()) return false;
    const now = performance.now();
    if (now - late.cropAskedAt < (link.fast ? CROP_FAST_MS : CROP_SLOW_MS)) return false;
    late.cropAskedAt = now;
    late.cropTs = ts;
    return true;
  }

  // o copie mică a cadrului ieșit din pagină pleacă la iframe, care o compară cu imaginea trimisă paginii
  function measureCrop(frame) {
    if (!link.target || link.state !== 'ready' || !link.enabled) { late.cropTs = null; return; }
    const ts = late.how === 'ts' ? frame.timestamp : null;
    late.cropTs = null;
    // modelul e o singură mărire pe ambele axe: dacă pagina scoate alt format decât al camerei, nu se măsoară
    const shape = (frame.displayWidth / frame.displayHeight) / (late.camW / late.camH);
    if (!(shape > 0.98 && shape < 1.02)) return;
    let copy = null;
    try { copy = frame.clone(); } catch {}
    if (!copy) return;
    late.cropBusy = true;
    clearTimeout(late.cropTimer);
    late.cropTimer = setTimeout(() => { late.cropBusy = false; }, CROP_REPLY_MS);
    const height = Math.max(1, Math.round(CROP_COPY_WIDTH * copy.displayHeight / copy.displayWidth));
    createImageBitmap(copy, { resizeWidth: CROP_COPY_WIDTH, resizeHeight: height, resizeQuality: 'low' })
      .then((bitmap) => {
        try {
          link.target.postMessage({ tag: TAG, type: 'late', bitmap, ts }, link.origin, [bitmap]);
        } catch {
          closeBitmap(bitmap);
          late.cropBusy = false;
        }
      }, () => { late.cropBusy = false; })
      .finally(() => { try { copy.close(); } catch {} });
  }

  // cadrul paginii cu luminile puse peste el (stratul vine cu transparența lui)
  function drawLights(frame, lights) {
    const w = frame.displayWidth;
    const h = frame.displayHeight;
    try {
      if (!late.canvas || late.canvas.width !== w || late.canvas.height !== h) {
        late.canvas = new OffscreenCanvas(w, h);
        late.ctx = late.canvas.getContext('2d', { alpha: false });
      }
      const ctx = late.ctx;
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(frame, 0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      const c = late.crop;
      if (c.s === 1 && c.ox === 0 && c.oy === 0) {
        ctx.drawImage(lights, 0, 0, w, h);
      } else {
        // din stratul făcut pe cadrul camerei se ia aceeași fereastră pe care o arată pagina
        const lw = lights.width;
        const lh = lights.height;
        ctx.drawImage(lights, c.ox * lw, c.oy * lh, lw / c.s, lh / c.s, 0, 0, w, h);
      }
      return new VideoFrame(late.canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
    } catch {
      return null;
    }
  }

  function dropPending() {
    for (const p of link.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    link.pending.clear();
  }

  // `hidden` rămâne cum era: dacă omul e ascuns, conductele vii repetă ultima imagine
  // desenată și renunță singure după FX_GIVEUP_MS.
  function failLink() {
    link.state = 'failed';
    link.mode = 'pass';
    link.timeouts = 0;
    dropPending();
    clearLights();
  }

  // Extensia a fost reîncărcată cu pagina deschisă: iframe-ul vechi s-a oprit singur. Cer unul
  // nou (aceeași adresă, codul nou); dacă nu se încarcă (extensia a fost scoasă), mai încerc rar.
  function relinkLater(delay) {
    clearTimeout(link.relinkTimer);
    link.relinkTimer = setTimeout(() => {
      if (link.livePipelines === 0 || link.state === 'ready' || link.state === 'loading') return;
      link.relinkTries++;
      link.lastRelink = performance.now();
      ensureLink();
      if (link.state === 'failed' && link.relinkTries < RELINK_TRIES) relinkLater(RELINK_EVERY_MS);
    }, delay);
  }

  function unloadLink() {
    clearTimeout(link.loadTimer);
    clearTimeout(link.relinkTimer);
    dropPending();
    clearLights();
    try { if (link.iframe) link.iframe.remove(); } catch {}
    link.iframe = null;
    link.target = null;
    link.state = 'none';
    link.mode = 'pass';
    link.hidden = false;
  }

  function ensureLink() {
    clearTimeout(link.idleTimer);
    if (link.state === 'ready' || link.state === 'loading') {
      if (link.iframe && link.iframe.isConnected) return;
      note('iframe-ul a fost scos din pagină; îl pun din nou');
      failLink(); // pagina ne-a scos iframe-ul; îl cerem din nou
    }
    link.state = 'loading';
    link.mode = 'pass';
    const token = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    document.dispatchEvent(new CustomEvent(EVT_FRAME, { detail: token }));
    const iframe = document.querySelector(`iframe[${FRAME_ATTR}="${token}"]`);
    if (!iframe) { link.state = 'failed'; return; }
    link.iframe = iframe;
    link.target = null;
    try { link.origin = new URL(iframe.src).origin; } catch { link.state = 'failed'; return; }
    clearTimeout(link.loadTimer);
    link.loadTimer = setTimeout(() => {
      if (link.state !== 'loading') return;
      note('iframe-ul nu s-a încărcat în 30 s');
      failLink();
      if (link.relinkTries > 0 && link.relinkTries < RELINK_TRIES) relinkLater(RELINK_EVERY_MS);
    }, LOAD_TIMEOUT_MS);
  }

  function pipelineEnded() {
    link.livePipelines = Math.max(0, link.livePipelines - 1);
    if (link.livePipelines > 0) return;
    clearShared();
    // nicio cameră pornită: după un timp, iframe-ul cu modelele lui e scos din pagină
    clearTimeout(link.idleTimer);
    link.idleTimer = setTimeout(() => { if (link.livePipelines === 0) unloadLink(); }, IDLE_UNLOAD_MS);
  }

  // iframe-ul nu mai răspunde, deși e încă în pagină (extensie reîncărcată, proces căzut)
  function linkTimedOut() {
    if (++link.timeouts < DEAD_AFTER_TIMEOUTS) return;
    note('iframe-ul nu mai răspunde');
    failLink();
    if (link.livePipelines === 0) return;
    const now = performance.now();
    const wait = RELINK_EVERY_MS - (now - link.lastRelink);
    if (wait <= 0) {
      link.lastRelink = now;
      ensureLink();
    } else {
      // de curând l-am mai cerut o dată: încerc iar când trece pauza, nu niciodată
      relinkLater(wait);
    }
  }

  // Pagina ne-a scos iframe-ul cât camera merge: îl pun la loc fără să mai aștept răspunsuri pierdute.
  // Cu omul ascuns nu mă grăbesc: rămâne ultima imagine desenată, pe drumul din linkTimedOut.
  function checkRemoved() {
    if (link.hidden || !link.iframe || link.iframe.isConnected) return;
    if (link.state !== 'ready' && link.state !== 'loading') return;
    const now = performance.now();
    if (now - link.lastRelink < (link.removals < REMOVED_FAST ? RELINK_REMOVED_MS : RELINK_EVERY_MS)) return;
    link.removals++;
    link.lastRelink = now;
    ensureLink();
  }

  function tellFrame(type) {
    try { if (link.target) link.target.postMessage({ tag: TAG, type }, link.origin); } catch {}
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.tag !== TAG || !link.iframe) return;
    if (event.source !== link.iframe.contentWindow || event.origin !== link.origin) return;
    if (data.type === 'ready') {
      link.target = event.source;
      link.state = 'ready';
      link.enabled = data.enabled !== false;
      link.mode = 'pass';
      link.relinkTries = 0;
      clearTimeout(link.loadTimer);
      note('iframe-ul e gata');
    } else if (data.type === 'config') {
      link.enabled = data.enabled !== false;
      if (!link.enabled) link.mode = 'pass';
    } else if (data.type === 'failed') {
      failLink();
      if (data.orphan === true) {
        // nimic din ce a hotărât iframe-ul vechi nu mai e valabil: omul e în cadru, camera trece neatinsă
        link.hidden = false;
        link.relinkTries = 0;
        relinkLater(RELINK_ORPHAN_MS);
      }
    } else if (data.type === 'mode') {
      // comandă dată din fereastra extensiei sau de la tastatură: efectul începe cu cadrul următor
      if (data.mode === 'fx' || data.mode === 'pass') link.mode = data.mode;
      link.hidden = data.hidden === true;
    } else if (data.type === 'crop') {
      clearTimeout(late.cropTimer);
      late.cropBusy = false;
      if (data.ok === true) takeCrop(Number(data.s), Number(data.ox), Number(data.oy));
    } else if (data.type === 'result') {
      const p = link.pending.get(data.id);
      if (!p) {
        // răspuns sosit după ce am renunțat să-l aștept: nu mai hotărăște nimic
        closeBitmap(data.bitmap);
        closeBitmap(data.lights);
        return;
      }
      link.pending.delete(data.id);
      clearTimeout(p.timer);
      link.timeouts = 0;
      if (data.mode === 'fx' || data.mode === 'pass') link.mode = data.mode;
      link.hidden = data.hidden === true;
      link.fast = data.fast === true;
      if (p.split) pushLights(p.ts, data.lights || null);
      else closeBitmap(data.lights);
      p.resolve(data.bitmap || null);
    }
  });

  /**
   * Trimite un cadru iframe-ului. Promisiunea dă imaginea prelucrată sau null.
   * Cu `split`, luminile efectului vin separat și se țin pentru etajul de după pagina de apel.
   */
  function sendFrame(bitmap, wantOutput, split = false, ts = null) {
    return new Promise((resolve) => {
      if (!link.target) {
        try { bitmap.close(); } catch {}
        resolve(null);
        return;
      }
      const id = ++link.seq;
      const timer = setTimeout(() => {
        if (!link.pending.delete(id)) return;
        resolve(null);
        linkTimedOut();
      }, wantOutput ? FX_TIMEOUT_MS : ANALYSIS_TIMEOUT_MS);
      link.pending.set(id, { resolve, timer, split, ts });
      try {
        link.target.postMessage(
          { tag: TAG, type: 'frame', id, bitmap, wantOutput, split, ts, needRef: wantCropRef(ts),
            late: lateFlowing() ? late.how : '', width: bitmap.width, height: bitmap.height },
          link.origin, [bitmap]);
      } catch {
        link.pending.delete(id);
        clearTimeout(timer);
        try { bitmap.close(); } catch {}
        resolve(null);
      }
    });
  }

  /** Copia unui cadru, ca imagine. Nu rămâne agățată: după o secundă dă null. */
  function toBitmap(frame) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, BITMAP_TIMEOUT_MS);
      createImageBitmap(frame).then(
        (bitmap) => {
          clearTimeout(timer);
          if (done) { try { bitmap.close(); } catch {} return; }
          done = true;
          resolve(bitmap);
        },
        () => { clearTimeout(timer); if (!done) { done = true; resolve(null); } });
    });
  }

  // ---- același cadru al camerei, desenat o singură dată ----
  // O pagină poate ține două camere pornite deodată pe același dispozitiv (Teams o cere de două ori
  // la fiecare pornire). Fiecare conductă primește atunci aceleași cadre, cu același timp; dacă
  // fiecare și-ar trimite cadrul la iframe, iframe-ul ar lucra dublu și ieșirea ar scădea la jumătate.
  // Cadrul desenat se ține deci după timp și mărime, iar conducta care vine a doua îl ia de aici.
  // Tot așa, cât un cadru e la iframe, o conductă rămasă în urmă nu trimite altul: ia cadrul
  // aflat în lucru, ca la iframe să fie mereu cel mult un cadru de desenat, ca la o singură cameră.
  const shared = new Map();   // `${timestamp}|${lățime}x${înălțime}` -> { promise }
  const drawing = new Map();  // `${lățime}x${înălțime}` -> cadrul aflat acum la iframe
  // analiza din repaus e și ea una pe pagină, nu una pe conductă
  const analysis = { busy: false, last: 0 };

  function releaseShared(entry) {
    entry.promise.then((made) => { if (made) { try { made.close(); } catch {} } });
  }

  function clearShared() {
    for (const entry of shared.values()) releaseShared(entry);
    shared.clear();
    drawing.clear();
  }

  /** Cadrul desenat de iframe pentru cadrul ăsta al camerei, ca VideoFrame comun: nu se închide de cine îl primește. */
  function drawShared(frame) {
    const timestamp = frame.timestamp;
    const size = `${frame.displayWidth}x${frame.displayHeight}`;
    const key = `${timestamp}|${size}`;
    const hit = shared.get(key) || drawing.get(size);
    if (hit) return hit.promise;
    const entry = { promise: null };
    entry.promise = (async () => {
      const bitmap = await toBitmap(frame);
      // dacă pagina își prelucrează imaginea după noi, luminile se pun acolo, nu aici
      const result = bitmap ? await sendFrame(bitmap, true, lateFlowing(), timestamp) : null;
      if (!result) return null;
      let made = null;
      try { made = new VideoFrame(result, { timestamp, alpha: 'discard' }); } catch {}
      try { result.close(); } catch {}
      return made;
    })();
    drawing.set(size, entry);
    entry.promise.finally(() => { if (drawing.get(size) === entry) drawing.delete(size); });
    shared.set(key, entry);
    while (shared.size > SHARED_KEEP) {
      const [oldKey, old] = shared.entries().next().value;
      shared.delete(oldKey);
      releaseShared(old);
    }
    return entry.promise;
  }

  // ---- un track de cameră, trecut pe aici ----

  const pipelines = new WeakMap(); // track dat paginii -> conducta lui

  function wrapVideoTrack(source) {
    const processor = new NativeProcessor({ track: source, maxBufferSize: 1 });
    const generator = new NativeGenerator({ kind: 'video' });
    const reader = processor.readable.getReader();
    const writer = generator.writable.getWriter();
    const faces = new Set(); // track-urile date paginii (cel dintâi și clonele lui)
    let stopped = false;
    let lastOut = null;      // ultimul cadru desenat, ținut cât efectul e pornit
    let failingSince = 0;
    let writeErrors = 0;

    // prima cameră pornită după o pauză: omul e în cadru, orice ar fi fost înainte
    if (link.livePipelines === 0) {
      link.hidden = false;
      link.mode = 'pass';
      tellFrame('reset');
    }
    link.livePipelines++;

    function dropLastOut() {
      if (lastOut) { try { lastOut.close(); } catch {} }
      lastOut = null;
      failingSince = 0;
    }

    function teardown() {
      if (stopped) return;
      stopped = true;
      dropLastOut();
      try { reader.cancel().catch(() => {}); } catch {}
      try { writer.close().catch(() => {}); } catch {}
      try { source.stop(); } catch {}
      pipelineEnded();
    }

    const pipeline = { facade };

    function facade(track) {
      faces.add(track);
      pipelines.set(track, pipeline);
      const define = (name, value) => {
        try { Object.defineProperty(track, name, { value, configurable: true, writable: true }); } catch {}
      };
      const getter = (name, get) => {
        try { Object.defineProperty(track, name, { get, configurable: true }); } catch {}
      };
      const nativeClone = track.clone.bind(track);
      define('stop', () => {
        nativeTrackStop.call(track);
        faces.delete(track);
        if (faces.size === 0) teardown();
      });
      define('clone', () => facade(nativeClone()));
      define('getSettings', () => source.getSettings());
      define('getCapabilities', () => source.getCapabilities());
      define('getConstraints', () => source.getConstraints());
      define('applyConstraints', (c) => source.applyConstraints(c));
      getter('label', () => source.label);
      getter('muted', () => source.muted);
      return track;
    }

    const forward = (type) => source.addEventListener(type, () => {
      for (const t of faces) { try { t.dispatchEvent(new Event(type)); } catch {} }
    });
    forward('mute');
    forward('unmute');

    source.addEventListener('ended', () => {
      // camera a dispărut (scoasă din priză, permisiune retrasă)
      const tracks = [...faces];
      faces.clear();
      teardown();
      for (const t of tracks) {
        try { nativeTrackStop.call(t); } catch {}
        try { t.dispatchEvent(new Event('ended')); } catch {}
      }
    });

    // Cadrele ies unul câte unul, în ordinea în care au fost date, chiar dacă cine le dă nu așteaptă după ele.
    let writing = Promise.resolve();
    function write(frame) {
      writing = writing.then(() => put(frame));
      return writing;
    }

    async function put(frame) {
      try {
        if (isMeet) noteCameraFrame(frame);
        await writer.write(frame);
        writeErrors = 0;
      } catch {
        // pagina a oprit track-ul pe altă cale decât cele prinse mai sus: închid și camera
        writeErrors++;
        if (generator.readyState === 'ended' || writeErrors >= 5) teardown();
      } finally {
        try { frame.close(); } catch {}
      }
    }

    async function pump() {
      for (;;) {
        let frame;
        try {
          const r = await reader.read();
          if (r.done) break;
          frame = r.value;
        } catch { break; }
        if (stopped) { try { frame.close(); } catch {} break; }

        checkRemoved();
        const linked = link.state === 'ready' && link.enabled;
        const hiding = link.hidden && link.enabled;
        try {
          if ((linked && link.mode === 'fx') || hiding) {
            // efectul rulează: cadrul iese desenat
            const timestamp = frame.timestamp;
            const duration = frame.duration ?? undefined;
            const drawn = linked ? await drawShared(frame) : null;
            if (stopped) { frame.close(); break; }

            let out = null;
            if (drawn) {
              try { out = new VideoFrame(drawn, { timestamp, duration }); } catch {}
            }
            if (out) {
              frame.close();
              if (lastOut) { try { lastOut.close(); } catch {} }
              lastOut = null;
              try { lastOut = out.clone(); } catch {}
              failingSince = 0;
              // Pagina ia un cadru mare în vreo 15 ms: cât îl ia, următorul se desenează deja. Mai mult de unul nu
              // așteaptă, ca imaginea să nu rămână în urmă.
              await writing;
              write(out);
              continue;
            }

            // cadrul desenat lipsește
            if (link.hidden && link.enabled) {
              const now = performance.now();
              if (!failingSince) failingSince = now;
              if (now - failingSince < FX_GIVEUP_MS) {
                // omul e ascuns: repet ultima imagine desenată, nu arăt cadrul brut
                frame.close();
                if (lastOut) {
                  let again = null;
                  try { again = new VideoFrame(lastOut, { timestamp, duration }); } catch {}
                  if (again) await write(again);
                }
                continue;
              }
              // prelucrarea nu-și revine: renunț, iar iframe-ul uită că omul era ascuns
              link.hidden = false;
              link.mode = 'pass';
              tellFrame('reset');
            }
            // omul e în cadru (ținea gestul sau e pornit modul de reglaj): cadrul trece neatins
            dropLastOut();
            await write(frame);
          } else {
            // repaus: cadrul trece neatins; din când în când pleacă o copie la analiză
            dropLastOut();
            if (shared.size) clearShared();
            const now = performance.now();
            if (linked && !analysis.busy && now - analysis.last >= (link.fast ? GAP_FAST_MS : GAP_SLOW_MS)) {
              analysis.last = now;
              analysis.busy = true;
              // copia se face dintr-o clonă a cadrului, fiindcă originalul pleacă imediat spre pagină
              let copy = null;
              const copyTs = frame.timestamp;
              try { copy = frame.clone(); } catch {}
              if (copy) {
                toBitmap(copy)
                  .then((bitmap) => { try { copy.close(); } catch {} return bitmap ? sendFrame(bitmap, false, false, copyTs) : null; })
                  .then((result) => { if (result) result.close(); })
                  .catch(() => {})
                  .finally(() => { analysis.busy = false; });
              } else {
                analysis.busy = false;
              }
            }
            await write(frame);
          }
        } catch {
          try { frame.close(); } catch {}
        }
        if (stopped) break;
      }
      teardown();
    }

    pump();
    return facade(generator);
  }

  // ---- înlocuirea lui getUserMedia ----

  // Ce a primit pagina la fiecare cerere de cameră și de ce: se citește din consola paginii
  // (window.__ddcLog), când camera dintr-un apel nu trece prin extensie și nu se vede de ce.
  const log = [];
  try { Object.defineProperty(window, '__ddcLog', { value: log }); } catch {}
  const note = (what) => {
    log.push({ t: Math.round(performance.now()), what, link: link.state });
    if (log.length > 40) log.shift();
  };

  async function patchedGetUserMedia(constraints) {
    const stream = await nativeGetUserMedia.call(this, constraints);
    try {
      const videoTracks = stream.getVideoTracks();
      if (videoTracks.length === 0) return stream;
      const asked = performance.now();
      if (!(await askActive())) { note(`neatinsă: comutatorul (răspuns în ${Math.round(performance.now() - asked)} ms)`); return stream; }
      ensureLink();
      // fără iframe nu am ce face cu cadrele: camera rămâne neatinsă
      if (link.state === 'failed' || link.state === 'none') { note('neatinsă: iframe-ul nu s-a putut pune'); return stream; }
      for (const track of videoTracks) {
        if (track.readyState !== 'live') { note(`neatinsă: track ${track.readyState}`); continue; }
        const wrapped = wrapVideoTrack(track);
        stream.removeTrack(track);
        stream.addTrack(wrapped);
        note(`prin extensie: ${track.getSettings().width}x${track.getSettings().height}, conducte ${link.livePipelines}`);
      }
    } catch (err) {
      // orice eroare de-a noastră: pagina primește camera neatinsă
      note(`neatinsă: eroare ${String(err && err.name)}`);
    }
    return stream;
  }

  // MediaStream.clone() își clonează track-urile fără să treacă prin clone() al fiecăruia:
  // clonele trebuie și ele ținute în evidență, altfel oprirea originalului le-ar lăsa fără cadre.
  function patchedStreamClone() {
    const copy = nativeStreamClone.call(this);
    try {
      const from = this.getVideoTracks();
      const to = copy.getVideoTracks();
      for (let i = 0; i < from.length && i < to.length; i++) {
        const pipeline = pipelines.get(from[i]);
        if (pipeline) pipeline.facade(to[i]);
      }
    } catch {}
    return copy;
  }

  let installed = false;
  function install() {
    if (installed) return;
    installed = true;
    try {
      Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
        value: function getUserMedia(constraints) { return patchedGetUserMedia.call(this, constraints); },
        configurable: true, writable: true, enumerable: true,
      });
      Object.defineProperty(MediaStream.prototype, 'clone', {
        value: function clone() { return patchedStreamClone.call(this); },
        configurable: true, writable: true, enumerable: true,
      });
    } catch {}
  }

  // ---- generatorul paginii, cu etajul nostru pus după el ----

  // Pagina primește un generator adevărat, dar scrie, fără s-o știe, într-un al doilea, ascuns.
  // De acolo citesc eu cadrele, le adaug luminile când e cazul și le scriu în cel pe care îl
  // ține pagina. Fluxul în care scrie pagina rămâne unul al browserului, deci îl poate muta și
  // într-un worker. Dacă ceva nu se poate pune, pagina primește generatorul ei, neatins.
  function wrapPageGenerator(init, newTarget, writableGetter) {
    const outer = Reflect.construct(NativeGenerator, [init], newTarget);
    let hidden = null;
    let reader = null;
    let writer = null;
    try {
      hidden = new NativeGenerator({ kind: 'video' });
      const hiddenWritable = writableGetter.call(hidden);
      reader = new NativeProcessor({ track: hidden, maxBufferSize: 2 }).readable.getReader();
      writer = writableGetter.call(outer).getWriter();
      Object.defineProperty(outer, 'writable', { get: () => hiddenWritable, configurable: true, enumerable: true });
    } catch {
      try { if (writer) writer.releaseLock(); } catch {}
      try { if (reader) reader.cancel().catch(() => {}); } catch {}
      try { if (hidden) nativeTrackStop.call(hidden); } catch {}
      return outer;
    }

    let stopped = false;
    let writeErrors = 0;
    late.pipelines++;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      late.pipelines = Math.max(0, late.pipelines - 1);
      try { reader.cancel().catch(() => {}); } catch {}
      try { nativeTrackStop.call(hidden); } catch {}
      try { nativeTrackStop.call(outer); } catch {}
    };
    // pagina își oprește generatorul: se oprește și cel ascuns, ca scrierile ei să se încheie ca de obicei
    try {
      Object.defineProperty(outer, 'stop', { value: () => finish(), configurable: true, writable: true });
    } catch {}

    (async () => {
      for (;;) {
        let frame;
        try {
          const r = await reader.read();
          if (r.done) break;
          frame = r.value;
        } catch { break; }
        if (stopped) { try { frame.close(); } catch {} break; }

        let out = frame;
        try {
          if (isCameraFrame(frame)) {
            late.lastCamAt = performance.now();
            if (late.cropTs !== null && !late.cropBusy && (late.how !== 'ts' || frame.timestamp === late.cropTs)) measureCrop(frame);
            const lights = pickLights(frame.timestamp);
            const drawn = lights ? drawLights(frame, lights) : null;
            if (drawn) {
              out = drawn;
              frame.close();
            }
          }
        } catch {}

        let failed = false;
        try {
          await writer.write(out);
          writeErrors = 0;
        } catch {
          writeErrors++;
          failed = outer.readyState === 'ended' || writeErrors >= 5;
        } finally {
          try { out.close(); } catch {}
        }
        if (failed) break;
      }
      finish();
    })();

    return outer;
  }

  function installLateStage() {
    let writableGetter = null;
    try { writableGetter = Object.getOwnPropertyDescriptor(NativeGenerator.prototype, 'writable').get; } catch {}
    if (typeof writableGetter !== 'function') return;

    const PatchedGenerator = function MediaStreamTrackGenerator(init) {
      if (!new.target) return NativeGenerator(init); // aruncă aceeași eroare ca originalul
      let isVideo = false;
      try { isVideo = !!init && init.kind === 'video'; } catch {}
      // cu extensia oprită din comutator, pagina primește generatorul ei, neatins
      if (!isVideo || activeNow() === false) return Reflect.construct(NativeGenerator, [init], new.target);
      return wrapPageGenerator(init, new.target, writableGetter);
    };
    PatchedGenerator.prototype = NativeGenerator.prototype;

    // doar ca să știu că pagina chiar citește imaginea dată de noi
    const PatchedProcessor = function MediaStreamTrackProcessor(init) {
      if (!new.target) return NativeProcessor(init);
      const made = Reflect.construct(NativeProcessor, [init], new.target);
      try { if (init && init.track && pipelines.has(init.track)) late.pageReadsCamera = true; } catch {}
      return made;
    };
    PatchedProcessor.prototype = NativeProcessor.prototype;

    try {
      Object.defineProperty(window, 'MediaStreamTrackGenerator', {
        value: PatchedGenerator, configurable: true, writable: true, enumerable: false,
      });
      Object.defineProperty(window, 'MediaStreamTrackProcessor', {
        value: PatchedProcessor, configurable: true, writable: true, enumerable: false,
      });
    } catch {}
  }

  // Pe toate site-urile, din prima clipă, înaintea scripturilor paginii: altfel pagina își poate
  // lua funcția de cameră neatinsă. Pe Zoom și Teams, cât comutatorul lor e oprit, fiecare cerere
  // de cameră primește camera neatinsă (askActive, la fiecare cerere), iar bifa prinde la
  // următoarea pornire a camerei, fără reîncărcarea paginii.
  install();
  if (isMeet) installLateStage();
})();
