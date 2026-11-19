// Pagina extensiei pusă ca iframe în pagina de apel. Aici se întâmplă tot ce
// ține de imagine: MediaPipe găsește mâna, fața și silueta, logica din core/
// decide când s-a făcut gestul, iar render.js desenează efectul.
//
// Primește de la hook.js câte un cadru (ImageBitmap) și răspunde la fiecare cu
// modul pentru cadrele următoare („pass” = lasă camera neatinsă, „fx” = vreau
// fiecare cadru) și, dacă i s-a cerut, cu imaginea desenată.
// Nimic de aici nu face cereri de rețea: biblioteca și modelele sunt în extensie.

import { HandLandmarker, ImageSegmenter, FaceDetector } from '../vendor/tasks-vision/vision_bundle.mjs';
import { createGestureDetector, foreheadZone, diagnose } from './core/gesture.js';
import { createEffectState } from './core/states.js';
import { fitCrop } from './core/crop.js';
import { effectParams, EFFECT_MS } from './timeline.js';
import { createRenderer } from './render.js';

const TAG = 'ddc';
const SEG_WIDTH = 256;
const FACE_HOLD_MS = 1000;      // cât mai e bună ultima față văzută (mâna o poate acoperi)
const FACE_EVERY = 3;           // fața se caută o dată la atâtea cadre analizate
const SEG_EVERY_IDLE = 3;       // silueta, în repaus, la fel
const STATUS_EVERY_MS = 1000;
const EMPTY_HOLD_MS = 800;      // cât trebuie să stea cadrul gol ca să fie salvat ca fundal
const LIVE_MS = 2000;           // fila are camera pornită dacă a venit un cadru în ultimele 2 secunde
const MAX_VIEWS = 3;            // câte mărimi de imagine țin minte deodată
const ERRORS_BEFORE_RECOVERY = 10;

const parentWindow = window.parent;
const parentOrigin = (location.ancestorOrigins && location.ancestorOrigins[0]) || '*';
const url = (path) => chrome.runtime.getURL(path);

// Extensia a fost reîncărcată sau scoasă cât pagina era deschisă: pagina asta a rămas în picioare,
// dar tăiată de setări (nu mai aude comutatoarele și nu-și mai poate scrie starea).
function orphaned() {
  try { return !chrome.runtime || !chrome.runtime.id; } catch { return true; }
}

function post(msg, transfer, target = parentWindow, origin = parentOrigin) {
  try {
    target.postMessage({ tag: TAG, ...msg }, origin, transfer || []);
    return true;
  } catch {
    for (const item of transfer || []) { try { item.close(); } catch {} }
    return false;
  }
}

const config = { enabled: true, debug: false };
let faceNow = false;            // ultima căutare a feței a găsit una
let lateHow = '';               // cum a recunoscut pagina imaginea de după prelucrarea ei: 'ts', 'size' sau ''
// Fețele găsite proaspăt în imaginea camerei, cu timpul cadrului lor: cu ele se compară fața din
// imaginea ieșită din pagina de apel, ca să aflu cât a mărit și de unde a decupat pagina.
const faceLog = [];             // { ts, at, face }
let lastCrop = null;            // ultima decupare măsurată: { s, ox, oy }
const gesture = createGestureDetector();
const effect = createEffectState({ outMs: EFFECT_MS.out, inMs: EFFECT_MS.in });

let tasks = null;          // { h, s, f }: mâna, silueta, fața
let personIndex = -1;
let delegateUsed = 'GPU';
let recovering = false;
let dead = false;
let spareRenderer = null;  // făcut la pornire ca să aflu dacă există accelerare video

// Câte o „vedere” pentru fiecare mărime de imagine primită: pagina poate ține
// deodată două fluxuri de mărimi diferite (o previzualizare și apelul), iar
// fiecare are fundalul lui învățat.
const views = new Map();

let frameCount = 0;
let lastTs = 0;
let lastFrameAt = 0;
let sampleGap = 100;       // media timpului dintre două cadre analizate, în ms
let lastFace = null;
let lastFaceAt = -Infinity;
let lastHands = [];
let holdConsumed = false;
let transitionStart = 0;
let errorsInRow = 0;
let lastDiag = null;

const stats = { frames: 0, ms: 0, since: performance.now(), lastStatus: 0 };

// ---- pornirea ----

function closeTasks(t) {
  if (!t) return;
  for (const task of [t.h, t.s, t.f]) { try { task && task.close(); } catch {} }
}

async function createTasks(delegate) {
  const fileset = {
    wasmLoaderPath: url('vendor/tasks-vision/wasm/vision_wasm_internal.js'),
    wasmBinaryPath: url('vendor/tasks-vision/wasm/vision_wasm_internal.wasm'),
  };
  const base = (model) => ({ modelAssetPath: url(`models/${model}`), delegate });
  const made = { h: null, s: null, f: null };
  try {
    made.h = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: base('hand_landmarker.task'),
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    made.s = await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: base('selfie_segmenter_landscape.tflite'),
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
    made.f = await FaceDetector.createFromOptions(fileset, {
      baseOptions: base('blaze_face_short_range.tflite'),
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
  } catch (err) {
    closeTasks(made);
    throw err;
  }
  return made;
}

function adoptTasks(made) {
  tasks = made;
  // modelul selfie dă o singură hartă (omul) sau două (fundal, om), după versiune
  const labels = tasks.s.getLabels ? tasks.s.getLabels() : [];
  personIndex = labels.findIndex((l) => /person|selfie|foreground|human/i.test(l));
}

async function init() {
  const stored = await chrome.storage.local.get(['enabled', 'debug']);
  config.enabled = stored.enabled !== false;
  config.debug = stored.debug === true;

  spareRenderer = createRenderer();
  // pe un calculator fără accelerare video, modelele merg mai repede pe procesor
  delegateUsed = spareRenderer.software ? 'CPU' : 'GPU';
  try {
    adoptTasks(await createTasks(delegateUsed));
  } catch (err) {
    if (delegateUsed === 'CPU') throw err;
    delegateUsed = 'CPU';
    adoptTasks(await createTasks('CPU'));
  }

  chrome.storage.onChanged.addListener(onStorageChanged);
  window.addEventListener('message', onMessage);
  post({ type: 'ready', enabled: config.enabled });
}

function resetEffect() {
  effect.reset();
  gesture.reset();
  holdConsumed = false;
}

function onStorageChanged(changes, area) {
  if (area !== 'local') return;
  if (changes.enabled) {
    config.enabled = changes.enabled.newValue !== false;
    if (!config.enabled) resetEffect();
    post({ type: 'config', enabled: config.enabled });
  }
  if (changes.debug) config.debug = changes.debug.newValue === true;
  if (changes.cmd && changes.cmd.newValue) {
    // comenzile sunt pentru fila în care merge camera acum, nu pentru una rămasă deschisă
    const live = performance.now() - lastFrameAt < LIVE_MS;
    if (!config.enabled || !live) return;
    const name = changes.cmd.newValue.name;
    if (name === 'toggle') trigger(performance.now(), true);
    else if (name === 'relearn') {
      for (const view of views.values()) {
        view.renderer.resetPlate();
        view.locked = false;
        view.emptySince = 0;
        view.emptyTaken = false;
      }
    }
  }
}

function trigger(now, announce = false) {
  if (!effect.trigger(now)) return;
  transitionStart = now;
  // la o comandă (nu la gest) pagina e încă în repaus: îi spun să-mi trimită fiecare cadru de acum
  if (announce) post({ type: 'mode', mode: 'fx', hidden: true });
}

// ---- vederile ----

function disposeView(key) {
  const view = views.get(key);
  if (!view) return;
  views.delete(key);
  view.renderer.dispose();
}

function getView(w, h) {
  const key = `${w}x${h}`;
  let view = views.get(key);
  if (view && view.renderer.lost) {
    disposeView(key);
    view = null;
  }
  if (!view) {
    if (views.size >= MAX_VIEWS) {
      let oldest = null;
      for (const [k, v] of views) if (!oldest || v.usedAt < oldest[1].usedAt) oldest = [k, v];
      disposeView(oldest[0]);
    }
    let renderer = spareRenderer && !spareRenderer.lost ? spareRenderer : null;
    spareRenderer = null;
    if (!renderer) {
      // dacă placa video nu mai dă un context, mărimea asta rămâne neprelucrată; celelalte merg
      try { renderer = createRenderer(); } catch { return null; }
    }
    const maskW = SEG_WIDTH;
    const maskH = Math.max(16, Math.round((SEG_WIDTH * h) / w));
    const segCanvas = new OffscreenCanvas(maskW, maskH);
    view = {
      renderer,
      segCanvas,
      segCtx: segCanvas.getContext('2d', { alpha: false, willReadFrequently: true }),
      maskW,
      maskH,
      maskNow: new Uint8Array(maskW * maskH),
      // maximul ultimelor măști: folosit la adunat fundalul, ca o detecție ratată să nu bage omul în el
      maskHeld: new Uint8Array(maskW * maskH),
      person: { cx: 0.5, cy: 0.5, x0: 0.3, y0: 0.15, x1: 0.7, y1: 1, area: 0, areaSlow: 0, seen: false, safeBox: null },
      light: { prev: null, pending: [1, 1, 1], mean: [0.5, 0.5, 0.5] },
      frames: 0,
      usedAt: 0,
      // fundalul salvat: după o secundă de cadru gol se ia o fotografie întreagă și nu se mai atinge
      locked: false,
      emptySince: 0,
      emptyTaken: false,
    };
    views.set(key, view);
  }
  view.usedAt = performance.now();
  return view;
}

// ---- un cadru ----

// Lumina camerei se schimbă în timp (expunere automată, soare, un bec aprins). Fundalul
// ascuns după om nu se vede, deci nu se poate reînvăța; îl țin în pas cu restul imaginii:
// măsor cu cât s-a schimbat media zonei vizibile de la un cadru la altul și aplic aceeași
// schimbare zonei ascunse. Corecția se adună și se aplică în trepte de 2%, fiindcă
// fundalul e ținut pe 8 biți și o schimbare mai mică s-ar pierde la rotunjire.
function lightGain(view) {
  const { maskW, maskH, maskHeld, light } = view;
  const px = view.segCtx.getImageData(0, 0, maskW, maskH).data;
  const n = maskW * maskH;
  const cur = new Uint8Array(n * 3);
  let r0 = 0, g0 = 0, b0 = 0, r1 = 0, g1 = 0, b1 = 0, count = 0;
  let ra = 0, ga = 0, ba = 0;
  const prev = light.prev;
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    const r = px[j], g = px[j + 1], b = px[j + 2];
    cur[k] = r; cur[k + 1] = g; cur[k + 2] = b;
    ra += r; ga += g; ba += b;
    if (prev && maskHeld[i] < 16) {
      r0 += prev[k]; g0 += prev[k + 1]; b0 += prev[k + 2];
      r1 += r; g1 += g; b1 += b;
      count++;
    }
  }
  light.prev = cur;
  // culoarea medie a imaginii: cu ea se umple fundalul cât nu e deloc învățat
  light.mean = [ra / n / 255, ga / n / 255, ba / n / 255];
  if (count < n * 0.2 || r0 < 1 || g0 < 1 || b0 < 1) return null;
  const clamp = (v) => (v < 0.5 ? 0.5 : v > 2 ? 2 : v);
  const p = light.pending;
  p[0] *= clamp(r1 / r0); p[1] *= clamp(g1 / g0); p[2] *= clamp(b1 / b0);
  if (Math.abs(p[0] - 1) < 0.02 && Math.abs(p[1] - 1) < 0.02 && Math.abs(p[2] - 1) < 0.02) return null;
  light.pending = [1, 1, 1];
  return p;
}

function segment(view, bitmap, ts) {
  const { maskW, maskH, maskNow, maskHeld, person } = view;
  view.segCtx.drawImage(bitmap, 0, 0, maskW, maskH);
  let ok = false;
  tasks.s.segmentForVideo(view.segCanvas, ts, (result) => {
    const masks = result.confidenceMasks;
    if (!masks || masks.length === 0) return;
    const index = personIndex >= 0 && personIndex < masks.length ? personIndex : masks.length - 1;
    const data = masks[index].getAsFloat32Array();
    if (data.length !== maskNow.length) return;
    let sx = 0, sy = 0, n = 0;
    let x0 = maskW, y0 = maskH, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < maskH; y++) {
      for (let x = 0; x < maskW; x++, i++) {
        const v = data[i];
        const b = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
        maskNow[i] = b;
        const held = (maskHeld[i] * 0.8) | 0;
        maskHeld[i] = b > held ? b : held;
        if (b > 127) {
          sx += x; sy += y; n++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    ok = true;
    const area = n / maskNow.length;
    person.area = area;
    if (area > 0.01) {
      const k = person.seen ? 0.35 : 1;
      const mix = (a, b) => a + (b - a) * k;
      person.cx = mix(person.cx, sx / n / maskW);
      person.cy = mix(person.cy, sy / n / maskH);
      person.x0 = mix(person.x0, x0 / maskW);
      person.y0 = mix(person.y0, y0 / maskH);
      person.x1 = mix(person.x1, (x1 + 1) / maskW);
      person.y1 = mix(person.y1, (y1 + 1) / maskH);
      person.seen = true;
    }
  });
  return ok;
}

function pickFace(result) {
  let best = null;
  let bestSize = 0;
  for (const d of result.detections || []) {
    const box = d.boundingBox;
    const size = box ? box.width * box.height : 0;
    if (d.keypoints && d.keypoints.length >= 4 && size >= bestSize) { best = d; bestSize = size; }
  }
  if (!best) return null;
  const k = best.keypoints;
  // ordinea modelului BlazeFace: ochi, ochi, vârful nasului, gura, urechi
  return { rightEye: k[0], leftEye: k[1], nose: k[2], mouth: k[3] };
}

// Are stratul de lumini ceva de arătat la parametrii ăștia?
function hasLights(p) {
  return p.flash > 0.001 || p.beam > 0.001 || p.ringIntensity > 0.001 || p.sparkIntensity > 0.001 ||
    (p.tip && p.charge > 0.001) || (p.tint > 0.001 && p.personOpacity > 0.001 && p.plateMix > 0.001);
}

/**
 * @param {ImageBitmap} bitmap cadrul camerei
 * @param {boolean} wantOutput pagina așteaptă cadrul desenat
 * @param {boolean} split luminile se pun după pagina de apel: imaginea iese fără ele, iar ele separat
 * @param {number|null} frameTs timpul cadrului camerei, cum îl vede și pagina
 * @param {boolean} needFace fața se caută sigur în cadrul ăsta (urmează o măsurare a decupării)
 */
function process(bitmap, wantOutput, split, frameTs, needFace) {
  const now = performance.now();
  const gap = now - lastFrameAt;
  if (gap < 1000) sampleGap += (gap - sampleGap) * 0.2;
  lastFrameAt = now;
  // MediaPipe cere timpi strict crescători, în milisecunde întregi
  const ts = Math.max(Math.round(now), lastTs + 1);
  lastTs = ts;
  frameCount++;

  const w = bitmap.width;
  const h = bitmap.height;
  const aspect = w / h;
  const view = getView(w, h);
  if (!view) return null;
  const { renderer, person } = view;
  view.frames++;
  const active = effect.state !== 'present';

  renderer.setFrame(bitmap);

  // silueta și fundalul gol
  // cât cadrul pare gol, silueta se caută la fiecare analiză: fotografia de fundal se sprijină pe ea
  const doSeg = wantOutput || active || view.frames % SEG_EVERY_IDLE === 0 || !person.seen || view.emptySince > 0;
  if (doSeg && segment(view, bitmap, ts)) {
    // o cădere bruscă a siluetei cât omul e ascuns e, cel mai probabil, o detecție ratată:
    // atunci, în locul unde stătea el nu adun fundal, ca să nu apară în imagine
    const suspect = active && person.area < 0.5 * person.areaSlow;
    person.areaSlow += (person.area - person.areaSlow) * (suspect ? 0.03 : 0.2);
    if (!suspect && person.area > 0.01) {
      person.safeBox = [person.x0 - 0.08, person.y0 - 0.08, person.x1 + 0.08, person.y1 + 0.08];
    }
    lightGain(view); // ține la zi culoarea medie a imaginii, pentru fundalul complet necunoscut
    // cadru gol: nici siluetă, nici mână, nici față la ultima căutare. Ținut așa aproape o secundă,
    // se fotografiază ca fundal și rămâne: cât stă omul în față, niciun pixel din el nu se mai rescrie.
    const empty = person.area < 0.003 && lastHands.length === 0 && !faceNow;
    if (!empty) {
      view.emptySince = 0;
      view.emptyTaken = false;
    } else if (!view.emptySince) {
      view.emptySince = now;
    }
    renderer.setMask(view.maskHeld, view.maskW, view.maskH);
    if (empty && !view.emptyTaken && now - view.emptySince >= EMPTY_HOLD_MS) {
      // fotografia se ia pe tot cadrul, fără nicio mască: urma siluetei din analizele dinainte
      // (maskHeld) se stinge abia în câteva secunde și ar lăsa nefotografiat locul pe unde a ieșit omul
      view.maskHeld.fill(0);
      renderer.setMask(view.maskHeld, view.maskW, view.maskH);
      renderer.learnPlate(1);
      // „salvat” doar dacă fundalul e într-adevăr întreg; altfel se încearcă din nou la analiza următoare
      if (renderer.plateCoverage() >= 0.99) {
        view.locked = true;
        view.emptyTaken = true;
      }
    } else if (!view.locked) {
      // cât n-a ieșit niciodată din cadru, fundalul se adună din ce se vede pe lângă el, dar un
      // punct odată aflat nu se mai rescrie (rata 0): altfel, ce scapă siluetei (un tricou alb pe
      // perete alb, ce ține omul pe umăr) se scurge cadru după cadru în fundal și rămâne ca o fantomă.
      renderer.learnPlate(0, suspect ? person.safeBox : null);
    }
    renderer.setMask(view.maskNow, view.maskW, view.maskH);
  }

  // mâna și fața
  const handResult = tasks.h.detectForVideo(bitmap, ts);
  lastHands = handResult.landmarks || [];
  // cât cadrul pare gol, fața se caută la fiecare analiză: de ea atârnă fotografia de fundal
  if (frameCount % FACE_EVERY === 0 || lastHands.length > 0 || !lastFace || person.area < 0.003 || needFace) {
    const found = pickFace(tasks.f.detectForVideo(bitmap, ts));
    faceNow = !!found;
    if (found) {
      lastFace = found;
      lastFaceAt = now;
      if (typeof frameTs === 'number') {
        faceLog.push({ ts: frameTs, at: now, face: found });
        if (faceLog.length > 8) faceLog.shift();
      }
    }
  }
  const face = now - lastFaceAt <= FACE_HOLD_MS ? lastFace : null;

  // pe un calculator lent cadrele analizate vin mai rar: pauza îngăduită crește cu ele,
  // altfel ținerea gestului nu s-ar aduna niciodată. Plafonul ține gestul cinstit: e nevoie
  // de cel puțin trei detecții pe jumătatea de secundă, nu de două treceri ale mâinii.
  const graceMs = Math.min(300, 2.5 * sampleGap);
  const g = gesture.update({ t: now, aspect, hands: lastHands, face, graceMs });
  if (!g.pose) holdConsumed = false;
  if (g.triggered) { holdConsumed = true; trigger(now); }

  const tick = effect.tick(now);
  const transitioning = tick.state === 'vanishing' || tick.state === 'returning';
  const charge = holdConsumed || transitioning ? 0 : g.progress;
  const fx = tick.state !== 'present' || charge > 0 || config.debug;

  let out = null;
  let lights = null;
  if (wantOutput) {
    const params = effectParams(tick.state, now - transitionStart);
    params.center = { x: person.cx, y: person.cy };
    params.bbox = [person.x0, person.y0, person.x1, person.y1];
    params.charge = charge;
    params.tip = g.tip;
    params.time = now / 1000;
    params.fallback = view.light.mean;
    params.debug = config.debug
      ? { points: lastHands.flat(), zone: face ? foreheadZone(face, aspect) : null }
      : null;
    params.layer = split ? 1 : 0;
    out = renderer.compose(params);
    if (split && hasLights(params)) {
      params.layer = 2;
      lights = renderer.compose(params);
    }
  }

  stats.frames++;
  stats.ms += performance.now() - now;
  // în modul de reglaj, starea spune și ce condiție a gestului lipsește
  lastDiag = config.debug ? diagnose({ aspect, hands: lastHands, face }) : null;
  if (now - stats.lastStatus >= (config.debug ? 300 : STATUS_EVERY_MS)) writeStatus(now, tick.state, view, w, h);
  return { mode: fx ? 'fx' : 'pass', hidden: tick.state !== 'present', fast: lastHands.length > 0, out, lights };
}

function writeStatus(now, state, view, w, h) {
  const elapsed = (now - stats.since) / 1000;
  const fps = elapsed > 0 ? stats.frames / elapsed : 0;
  const avgMs = stats.frames ? stats.ms / stats.frames : 0;
  stats.frames = 0;
  stats.ms = 0;
  stats.since = now;
  stats.lastStatus = now;
  const status = {
    t: Date.now(),
    state,
    coverage: Math.round(view.renderer.plateCoverage() * 100),
    locked: view.locked,
    fps: Math.round(fps * 10) / 10,
    ms: Math.round(avgMs * 10) / 10,
    width: w,
    height: h,
    delegate: delegateUsed,
    person: view.person.area > 0.01,
    hands: lastHands.length,
    face: now - lastFaceAt <= FACE_HOLD_MS,
  };
  if (lateHow) status.late = lateHow;
  // decuparea paginii de apel, cum a fost măsurată ultima oară: mărire, început pe lățime și pe înălțime
  if (lateHow && lastCrop) status.crop = [lastCrop.s, lastCrop.ox, lastCrop.oy].map((v) => Math.round(v * 1000) / 1000);
  if (lastDiag) status.diag = lastDiag;
  // scrisul stării nu are voie să coste un cadru
  try { chrome.storage.local.set({ status }).catch(() => {}); } catch {}
}

// ---- când prelucrarea se rupe ----

function giveUp(reason) {
  dead = true;
  resetEffect();
  try {
    chrome.storage.local.set({ status: { t: Date.now(), error: String(reason).slice(0, 200) } }).catch(() => {});
  } catch {}
  post({ type: 'failed' });
}

// Erori la rând, cadru după cadru: de obicei driverul plăcii video. Încerc o dată pe procesor.
async function recover(lastError) {
  if (recovering || dead) return;
  if (delegateUsed === 'CPU') { giveUp(lastError); return; }
  recovering = true;
  try {
    const made = await createTasks('CPU');
    closeTasks(tasks);
    adoptTasks(made);
    delegateUsed = 'CPU';
    errorsInRow = 0;
  } catch (err) {
    giveUp(err);
  } finally {
    recovering = false;
  }
}

// Imaginea ieșită din pagina de apel (o copie mică): îi caut fața și o compar cu fața din cadrul
// camerei din care a fost făcută. Fără timp pe cadru (pagina și-a pus alții), cu cea mai proaspătă.
function measureCrop(data) {
  const bitmap = data.bitmap;
  try {
    if (!bitmap || !tasks || dead || recovering || !config.enabled || orphaned()) return { ok: false };
    const now = performance.now();
    let ref = null;
    if (typeof data.ts === 'number') {
      ref = faceLog.find((entry) => entry.ts === data.ts) || null;
    } else {
      const last = faceLog[faceLog.length - 1];
      if (last && now - last.at < 150) ref = last;
    }
    if (!ref) return { ok: false };
    const ts = Math.max(Math.round(now), lastTs + 1);
    lastTs = ts;
    const fit = fitCrop(ref.face, pickFace(tasks.f.detectForVideo(bitmap, ts)));
    if (!fit) return { ok: false };
    lastCrop = fit;
    return { ok: true, s: fit.s, ox: fit.ox, oy: fit.oy };
  } catch {
    return { ok: false };
  } finally {
    try { if (bitmap) bitmap.close(); } catch {}
  }
}

function onMessage(event) {
  const data = event.data;
  if (event.source !== parentWindow || !data || data.tag !== TAG) return;
  if (data.type === 'reset') { resetEffect(); return; }
  if (data.type === 'late') {
    post({ type: 'crop', ...measureCrop(data) }, [], event.source, event.origin);
    return;
  }
  if (data.type !== 'frame') return;
  const bitmap = data.bitmap;
  if (!dead && orphaned()) {
    // mă opresc și îi spun paginii să ceară bucata nouă a extensiei; până vine, camera trece neatinsă
    dead = true;
    resetEffect();
    post({ type: 'failed', orphan: true });
  }
  // dacă acest cadru nu poate fi prelucrat cât omul e ascuns, modul rămâne „fx”:
  // hook.js repetă atunci ultima imagine desenată în loc să arate cadrul brut
  const hidden = config.enabled && !dead && effect.state !== 'present';
  let result = { mode: hidden ? 'fx' : 'pass', hidden, fast: false, out: null, lights: null };
  if (typeof data.late === 'string') lateHow = data.late;
  let lastError = null;
  try {
    if (config.enabled && bitmap && tasks && !recovering && !dead) {
      result = process(bitmap, data.wantOutput === true, data.split === true,
        typeof data.ts === 'number' ? data.ts : null, data.needFace === true) || result;
      errorsInRow = 0;
    }
  } catch (err) {
    lastError = err;
    errorsInRow++;
    if (errorsInRow === 1) console.warn('[Dispari din cadru] cadru sărit:', err);
  } finally {
    try { bitmap && bitmap.close(); } catch {}
  }
  const transfer = [];
  if (result.out) transfer.push(result.out);
  if (result.lights) transfer.push(result.lights);
  post({ type: 'result', id: data.id, mode: result.mode, hidden: result.hidden === true, fast: result.fast === true, bitmap: result.out, lights: result.lights || null },
    transfer, event.source, event.origin);
  if (errorsInRow >= ERRORS_BEFORE_RECOVERY) recover(lastError);
}

init().catch((err) => {
  console.warn('[Dispari din cadru] nu a pornit:', err);
  giveUp(err);
});
