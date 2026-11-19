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
  const FRAME_ATTR = 'data-ddc-iframe';
  const TAG = 'ddc';

  const GAP_SLOW_MS = 110;        // în repaus, o copie pleacă spre analiză cam de 9 ori pe secundă
  const GAP_FAST_MS = 45;         // cu o mână în cadru, mai des, ca gestul să fie prins sigur
  const ANALYSIS_TIMEOUT_MS = 1500;
  const FX_TIMEOUT_MS = 800;      // cât aștept un cadru desenat până repet ultimul
  const FX_GIVEUP_MS = 3000;      // după atâta timp fără cadre desenate, camera merge iar neatinsă
  const LOAD_TIMEOUT_MS = 30000;  // cât aștept iframe-ul să-și încarce modelele
  const IDLE_UNLOAD_MS = 60000;   // fără nicio cameră pornită, iframe-ul e scos din pagină

  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function') return;
  if (typeof window.MediaStreamTrackProcessor !== 'function' ||
      typeof window.MediaStreamTrackGenerator !== 'function') return;

  const isMeet = location.hostname === 'meet.google.com';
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

  // ---- legătura cu iframe-ul extensiei ----

  const link = {
    iframe: null,
    target: null,
    origin: null,
    state: 'none',   // none | loading | ready | failed
    enabled: true,
    mode: 'pass',    // pass | fx (cerut de iframe pentru cadrele următoare)
    fast: false,     // iframe-ul vede o mână: analiza merge mai des
    pending: new Map(),
    seq: 0,
    loadTimer: 0,
    idleTimer: 0,
    livePipelines: 0,
  };

  function dropPending() {
    for (const p of link.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    link.pending.clear();
  }

  function failLink() {
    link.state = 'failed';
    link.mode = 'pass';
    dropPending();
  }

  function unloadLink() {
    clearTimeout(link.loadTimer);
    dropPending();
    try { if (link.iframe) link.iframe.remove(); } catch {}
    link.iframe = null;
    link.target = null;
    link.state = 'none';
    link.mode = 'pass';
  }

  function ensureLink() {
    clearTimeout(link.idleTimer);
    if (link.state === 'ready' || link.state === 'loading') {
      if (link.iframe && link.iframe.isConnected) return;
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
    link.loadTimer = setTimeout(() => { if (link.state === 'loading') failLink(); }, LOAD_TIMEOUT_MS);
  }

  function pipelineEnded() {
    link.livePipelines = Math.max(0, link.livePipelines - 1);
    if (link.livePipelines > 0) return;
    // nicio cameră pornită: după un timp, iframe-ul cu modelele lui e scos din pagină
    clearTimeout(link.idleTimer);
    link.idleTimer = setTimeout(() => { if (link.livePipelines === 0) unloadLink(); }, IDLE_UNLOAD_MS);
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
      clearTimeout(link.loadTimer);
    } else if (data.type === 'config') {
      link.enabled = data.enabled !== false;
      if (!link.enabled) link.mode = 'pass';
    } else if (data.type === 'failed') {
      failLink();
    } else if (data.type === 'result') {
      const p = link.pending.get(data.id);
      if (!p) {
        // răspuns sosit după ce am renunțat să-l aștept: nu mai hotărăște nimic
        if (data.bitmap) { try { data.bitmap.close(); } catch {} }
        return;
      }
      link.pending.delete(data.id);
      clearTimeout(p.timer);
      if (data.mode === 'fx' || data.mode === 'pass') link.mode = data.mode;
      link.fast = data.fast === true;
      p.resolve(data.bitmap || null);
    }
  });

  /** Trimite un cadru iframe-ului. Promisiunea dă imaginea prelucrată sau null. */
  function sendFrame(bitmap, wantOutput) {
    return new Promise((resolve) => {
      if (!link.target) {
        try { bitmap.close(); } catch {}
        resolve(null);
        return;
      }
      const id = ++link.seq;
      const timer = setTimeout(() => {
        if (link.pending.delete(id)) resolve(null);
      }, wantOutput ? FX_TIMEOUT_MS : ANALYSIS_TIMEOUT_MS);
      link.pending.set(id, { resolve, timer });
      try {
        link.target.postMessage(
          { tag: TAG, type: 'frame', id, bitmap, wantOutput, width: bitmap.width, height: bitmap.height },
          link.origin, [bitmap]);
      } catch {
        link.pending.delete(id);
        clearTimeout(timer);
        try { bitmap.close(); } catch {}
        resolve(null);
      }
    });
  }

  // ---- un track de cameră, trecut pe aici ----

  const pipelines = new WeakMap(); // track dat paginii -> conducta lui

  function wrapVideoTrack(source) {
    const processor = new MediaStreamTrackProcessor({ track: source, maxBufferSize: 1 });
    const generator = new MediaStreamTrackGenerator({ kind: 'video' });
    const reader = processor.readable.getReader();
    const writer = generator.writable.getWriter();
    const faces = new Set(); // track-urile date paginii (cel dintâi și clonele lui)
    let stopped = false;
    let analysing = false;
    let lastAnalysis = 0;
    let lastOut = null;      // ultimul cadru desenat, ținut cât efectul e pornit
    let failingSince = 0;
    let writeErrors = 0;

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

    async function write(frame) {
      try {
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

        const linked = link.state === 'ready' && link.enabled;
        try {
          if (linked && link.mode === 'fx') {
            // efectul rulează: cadrul iese doar desenat
            const timestamp = frame.timestamp;
            const duration = frame.duration ?? undefined;
            let bitmap = null;
            try { bitmap = await createImageBitmap(frame); } catch {}
            const result = bitmap ? await sendFrame(bitmap, true) : null;
            if (stopped) { if (result) { try { result.close(); } catch {} } frame.close(); break; }

            let out = null;
            if (result) {
              try { out = new VideoFrame(result, { timestamp, duration }); } catch {}
              try { result.close(); } catch {}
            }
            if (out) {
              frame.close();
              if (lastOut) { try { lastOut.close(); } catch {} }
              lastOut = out.clone();
              failingSince = 0;
              await write(out);
              continue;
            }

            // cadrul desenat lipsește
            const stillFx = link.mode === 'fx' && link.state === 'ready' && link.enabled;
            if (stillFx) {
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
              link.mode = 'pass';
              tellFrame('reset');
            }
            dropLastOut();
            await write(frame);
          } else {
            // repaus: cadrul trece neatins; din când în când pleacă o copie la analiză
            if (lastOut) dropLastOut();
            const now = performance.now();
            if (linked && !analysing && now - lastAnalysis >= (link.fast ? GAP_FAST_MS : GAP_SLOW_MS)) {
              lastAnalysis = now;
              analysing = true;
              createImageBitmap(frame)
                .then((bitmap) => sendFrame(bitmap, false))
                .then((result) => { if (result) result.close(); })
                .catch(() => {})
                .finally(() => { analysing = false; });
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

  async function patchedGetUserMedia(constraints) {
    const stream = await nativeGetUserMedia.call(this, constraints);
    try {
      const videoTracks = stream.getVideoTracks();
      if (videoTracks.length === 0) return stream;
      if (!(await askActive())) return stream;
      ensureLink();
      for (const track of videoTracks) {
        if (track.readyState !== 'live') continue;
        const wrapped = wrapVideoTrack(track);
        stream.removeTrack(track);
        stream.addTrack(wrapped);
      }
    } catch {
      // orice eroare de-a noastră: pagina primește camera neatinsă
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

  if (isMeet) {
    install();
  } else {
    // Pe celelalte site-uri (Zoom, Teams) nu ating nimic până nu aflu că omul a pornit
    // comutatorul lor. bridge.js se încarcă imediat după scriptul ăsta, de aceea întreb de câteva ori.
    const tryInstall = async (delays) => {
      for (const delay of delays) {
        await new Promise((r) => setTimeout(r, delay));
        if (await askActive()) { install(); return; }
      }
    };
    tryInstall([0, 80, 500]);
  }
})();
