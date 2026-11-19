// Lumea paginii, la document_start: stă între cameră și aplicația de apel.
//
// Când pagina cere camera, îi dă înapoi un flux care arată la fel, dar ale
// cărui cadre trec pe aici. Cât nu se întâmplă nimic, cadrele merg mai departe
// neatinse, iar o copie ajunge din când în când la iframe-ul extensiei, care
// caută gestul. Cât ține efectul, fiecare cadru e trimis iframe-ului și
// înlocuit cu ce desenează el.
//
// Regula de bază: orice nu merge aici lasă camera exact cum era.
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
  const RESULT_TIMEOUT_MS = 1500; // peste atât, cadrul prelucrat e socotit pierdut
  const LOAD_TIMEOUT_MS = 30000;  // cât aștept iframe-ul să-și încarce modelele

  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function') return;
  if (typeof window.MediaStreamTrackProcessor !== 'function' ||
      typeof window.MediaStreamTrackGenerator !== 'function') return;

  const nativeGetUserMedia = MediaDevices.prototype.getUserMedia;

  // ---- întrebarea către bridge.js: e pornită extensia pe site-ul ăsta? ----

  let askCounter = 0;
  function askActive() {
    return new Promise((resolve) => {
      const id = `q${++askCounter}`;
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
  };

  function failLink() {
    link.state = 'failed';
    link.mode = 'pass';
    for (const p of link.pending.values()) p.resolve(null);
    link.pending.clear();
  }

  function ensureLink() {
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
      if (data.mode === 'fx' || data.mode === 'pass') link.mode = data.mode;
      link.fast = data.fast === true;
      const p = link.pending.get(data.id);
      if (p) {
        link.pending.delete(data.id);
        clearTimeout(p.timer);
        p.resolve(data.bitmap || null);
      } else if (data.bitmap) {
        data.bitmap.close();
      }
    }
  });

  /** Trimite un cadru iframe-ului. Promisiunea dă imaginea prelucrată sau null. */
  function sendFrame(bitmap, wantOutput) {
    return new Promise((resolve) => {
      const id = ++link.seq;
      const timer = setTimeout(() => {
        if (link.pending.delete(id)) {
          if (wantOutput) link.mode = 'pass';
          resolve(null);
        }
      }, RESULT_TIMEOUT_MS);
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

  function wrapVideoTrack(source) {
    const processor = new MediaStreamTrackProcessor({ track: source, maxBufferSize: 1 });
    const generator = new MediaStreamTrackGenerator({ kind: 'video' });
    const reader = processor.readable.getReader();
    const writer = generator.writable.getWriter();
    const faces = new Set(); // track-urile date paginii (originalul și clonele lui)
    let stopped = false;
    let analysing = false;
    let lastAnalysis = 0;

    function teardown() {
      if (stopped) return;
      stopped = true;
      try { reader.cancel(); } catch {}
      try { writer.close().catch(() => {}); } catch {}
      try { source.stop(); } catch {}
    }

    function facade(track) {
      faces.add(track);
      const nativeStop = track.stop.bind(track);
      const nativeClone = track.clone.bind(track);
      const define = (name, value) => {
        try { Object.defineProperty(track, name, { value, configurable: true, writable: true }); } catch {}
      };
      define('stop', () => {
        nativeStop();
        faces.delete(track);
        if (faces.size === 0) teardown();
      });
      define('clone', () => facade(nativeClone()));
      define('getSettings', () => source.getSettings());
      define('getCapabilities', () => source.getCapabilities());
      define('getConstraints', () => source.getConstraints());
      define('applyConstraints', (c) => source.applyConstraints(c));
      try {
        Object.defineProperty(track, 'label', { get: () => source.label, configurable: true });
      } catch {}
      return track;
    }

    source.addEventListener('ended', () => {
      // camera a dispărut (scoasă din priză, permisiune retrasă)
      const tracks = [...faces];
      faces.clear();
      teardown();
      for (const t of tracks) {
        try { MediaStreamTrack.prototype.stop.call(t); } catch {}
        try { t.dispatchEvent(new Event('ended')); } catch {}
      }
    });

    async function writeThrough(frame) {
      try { await writer.write(frame); } finally { try { frame.close(); } catch {} }
    }

    async function pump() {
      for (;;) {
        let frame;
        try {
          const r = await reader.read();
          if (r.done) break;
          frame = r.value;
        } catch { break; }
        if (stopped) { frame.close(); break; }

        const linked = link.state === 'ready' && link.enabled;
        try {
          if (linked && link.mode === 'fx') {
            // efectul rulează: cadrul iese doar prelucrat
            const timestamp = frame.timestamp;
            const duration = frame.duration ?? undefined;
            let bitmap = null;
            try { bitmap = await createImageBitmap(frame); } catch {}
            if (!bitmap) { await writeThrough(frame); continue; }
            const result = await sendFrame(bitmap, true);
            if (stopped) { frame.close(); if (result) result.close(); break; }
            if (result) {
              frame.close();
              const out = new VideoFrame(result, { timestamp, duration });
              result.close();
              await writeThrough(out);
            } else {
              await writeThrough(frame);
            }
          } else {
            // repaus: cadrul trece neatins; din când în când pleacă o copie la analiză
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
            await writeThrough(frame);
          }
        } catch {
          try { frame.close(); } catch {}
          if (stopped) break;
        }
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

  try {
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      value: function getUserMedia(constraints) { return patchedGetUserMedia.call(this, constraints); },
      configurable: true, writable: true, enumerable: true,
    });
  } catch {}
})();
