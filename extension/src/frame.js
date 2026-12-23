// Pagina extensiei pusă ca iframe în pagina de apel. Aici se întâmplă tot ce
// ține de imagine: MediaPipe găsește mâna, fața și silueta, logica din core/
// decide când s-a făcut gestul, iar render.js desenează efectul.
//
// Primește de la hook.js câte un cadru (ImageBitmap) și răspunde la fiecare cu
// modul pentru cadrele următoare („pass” = lasă camera neatinsă, „fx” = vreau
// fiecare cadru) și, dacă i s-a cerut, cu imaginea desenată.
// Omul se ascunde doar cu o fotografie a camerei goale, luată cât nu e nimeni în cadru;
// fără ea, gestul nu schimbă nimic și omului i se spune, pe pagina apelului, ce are de făcut.
// Nimic de aici nu face cereri de rețea: biblioteca și modelele sunt în extensie.

import { HandLandmarker, ImageSegmenter, FaceDetector } from '../vendor/tasks-vision/vision_bundle.mjs';
import { createGestureDetector, foreheadZone, diagnose, DEFAULTS as GESTURE_DEFAULTS } from './core/gesture.js';
import { createEffectState } from './core/states.js';
import { toLuma, alignCrop, createCropTracker } from './core/crop.js';
import { frameMotion, isUsableFrame, comparePhoto, createPhotoHealth, createPhotoTaker, fitPhoto } from './core/photo.js';
import { effectParams, EFFECT_MS } from './timeline.js';
import { driftOf, drawTear, faceFrame, makeFlock, steadyFace, torsoOf } from './crows.js';
import { RIGHT, freeEye, pullOf } from './kamui.js';
import { DEFAULT_SKIN, SKINS, skinId } from './skins.js';
import { createRenderer } from './render.js';

const TAG = 'ddc';
const SEG_WIDTH = 256;
const FACE_HOLD_MS = 1000;      // cât mai e bună ultima față văzută (mâna o poate acoperi)
const FACE_EVERY = 3;           // fața se caută o dată la atâtea cadre analizate
const REF_KEEP = 4;             // câte imagini trimise paginii țin minte pentru măsurarea decupării
const SEG_EVERY_IDLE = 3;       // silueta, în repaus, la fel
const STATUS_EVERY_MS = 1000;
const PHOTO_CHECK_MS = 700;     // cât de des se compară fotografia cu cadrul de acum
const PHOTO_REPLACE_MS = 3000;  // o fotografie mai veche de atâta o poate înlocui și o vedere mai mică
const GAIN_SMOOTH = 0.3;        // cât din corecția de lumină măsurată se aplică la o verificare
const GAIN_MAX_CHANGED = 0.25;  // peste atâta diferență față de fotografie, lumina măsurată nu mai e de crezut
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

const config = { enabled: true, debug: false, skin: DEFAULT_SKIN };
// Fila în care stă iframe-ul: starea și comenzile sunt ale ei, nu ale altor file cu apel deschis.
// 0 = nu s-a putut afla; atunci starea se scrie la `status:0`.
let tabId = 0;
let faceNow = false;            // ultima căutare a feței a găsit una
let lateHow = '';               // cum a recunoscut pagina imaginea de după prelucrarea ei: 'ts', 'size' sau ''
// Ultimele imagini trimise paginii de apel, cu timpul cadrului lor: cu ele se compară imaginea ieșită
// din pagină, ca să aflu cât a mărit și de unde a decupat pagina. Luminanța și masca omului, la mărimea măștii.
const refLog = [];              // { ts, at, lum, mask | null, w, h }
let lastCrop = null;            // ultima decupare măsurată: { s, ox, oy }; de lângă ea pornește căutarea următoare
const cropTracker = createCropTracker(); // decuparea cu care se desenează luminile
let cropScore = null;           // cât de bine s-a potrivit ultima măsurătoare reușită (corelația, 0..1)
let stage = null;               // cadrul la dublul mărimii măștii, pe placa video (shrink)
let stageCtx = null;
let closeCanvas = null;         // fața, decupată de aproape pentru detector
let closeCtx = null;
const CLOSE_SIZE = 192;
let cropCanvas = null;          // unde se desenează imaginea ieșită din pagină ca să i se citească luminanța
let cropCtx = null;
// câte un detector pe skin: fiecare skin are semnul lui
const gestures = Object.fromEntries(Object.entries(SKINS).map(([id, skin]) => [id, createGestureDetector(skin.gesture)]));
const effect = createEffectState({ outMs: EFFECT_MS.out, inMs: EFFECT_MS.in });

let tasks = null;          // { h, s, f }: mâna, silueta, fața
let personIndex = -1;
let delegateUsed = 'GPU';
let recovering = false;
let dead = false;
let spareRenderer = null;  // făcut la pornire ca să aflu dacă există accelerare video

// Câte o „vedere” pentru fiecare mărime de imagine primită: pagina poate ține
// deodată două fluxuri de mărimi diferite (o previzualizare și apelul). Fotografia camerei goale
// e comună; fiecare vedere ține doar ce îi trebuie ca s-o deseneze și s-o compare.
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
let transitionSkin = DEFAULT_SKIN; // skin-ul cu care a pornit tranziția: unul ales pe parcurs așteaptă următoarea
let transitionSide = RIGHT; // ochiul care trage, la skin-ul Kamui: cel liber, nu cel la care au fost duse degetele
let errorsInRow = 0;
let lastDiag = null;

// Fotografia camerei goale, una singură pentru toate vederile: o vedere nouă (altă mărime, după o
// repornire a camerei) o are din primul cadru, fără ca omul să iasă iar din cadru.
let photo = null;               // { bitmap, w, h, version, at }
let photoSeq = 0;

const stats = { frames: 0, ms: 0, since: performance.now(), lastStatus: 0 };

// ---- pornirea ----

function closeTasks(t) {
  if (!t) return;
  for (const task of [t.h, t.s, t.f]) { try { task && task.close(); } catch {} }
}

// Chrome strânge la „Errors”, în pagina extensiei, tot ce se scrie în consolă ca avertisment sau eroare. Modelele scriu acolo
// la fiecare pornire rândurile de mai jos, care nu sunt probleme: doar ele se opresc, restul trec. Trebuie pus înainte de
// încărcarea modelelor, care își iau consola de la început.
const HARMLESS = /OpenGL error checking is disabled|Created TensorFlow Lite XNNPACK delegate|Feedback manager requires a model with a single signature|NORM_RECT without IMAGE_DIMENSIONS/;
for (const level of ['warn', 'error']) {
  const write = console[level].bind(console);
  console[level] = (...args) => { if (!(typeof args[0] === 'string' && HARMLESS.test(args[0]))) write(...args); };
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
  rehearse();
  // modelul selfie dă o singură hartă (omul) sau două (fundal, om), după versiune
  const labels = tasks.s.getLabels ? tasks.s.getLabels() : [];
  personIndex = labels.findIndex((l) => /person|selfie|foreground|human/i.test(l));
}

// Pagina extensiei pusă ca iframe într-o filă își află fila direct; dacă nu, o spune service worker-ul.
async function findTabId() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab && Number.isInteger(tab.id)) return tab.id;
  } catch {}
  try {
    const answer = await chrome.runtime.sendMessage({ type: 'tab-id' });
    if (answer && Number.isInteger(answer.tab)) return answer.tab;
  } catch {}
  return 0;
}

async function init() {
  tabId = await findTabId();
  const stored = await chrome.storage.local.get(['enabled', 'debug', 'skin']);
  config.enabled = stored.enabled !== false;
  config.debug = stored.debug === true;
  config.skin = skinId(stored.skin);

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
  for (const detector of Object.values(gestures)) detector.reset();
  holdConsumed = false;
}

function onStorageChanged(changes, area) {
  if (area !== 'local') return;
  if (changes.enabled) {
    config.enabled = changes.enabled.newValue !== false;
    if (!config.enabled) { resetEffect(); hideNote(); }
    post({ type: 'config', enabled: config.enabled });
  }
  if (changes.debug) config.debug = changes.debug.newValue === true;
  if (changes.skin) {
    config.skin = skinId(changes.skin.newValue);
    for (const detector of Object.values(gestures)) detector.reset();
    holdConsumed = false;
    for (const view of views.values()) view.renderer.prepare(config.skin);
    rehearse();
  }
  if (changes.cmd && changes.cmd.newValue) {
    // comenzile sunt pentru fila în care merge camera acum, nu pentru una rămasă deschisă,
    // și doar pentru fila căreia i-au fost date
    if (changes.cmd.newValue.tab !== tabId) return;
    const live = performance.now() - lastFrameAt < LIVE_MS;
    if (!config.enabled || !live) return;
    const name = changes.cmd.newValue.name;
    if (name === 'toggle') trigger(performance.now(), latestView(), { announce: true });
    else if (name === 'relearn') forgetPhoto();
  }
}

// Uită fotografia: omul reapare, iar camera goală se ia din nou la următoarea ieșire din cadru.
function forgetPhoto() {
  resetEffect();
  hideNote();
  closeBitmap(photo && photo.bitmap);
  photo = null;
  for (const view of views.values()) {
    view.renderer.clearPhoto();
    view.photoVersion = 0;
    view.photoSmall = null;
    view.health.reset();
    view.gain = [1, 1, 1];
    closeBitmap(view.candidate);
    view.candidate = null;
    view.taker.reset();
  }
}

function closeBitmap(bitmap) {
  try { if (bitmap) bitmap.close(); } catch {}
}

// ---- fotografia camerei goale ----

// 'none' = nu există fotografie; altfel cât se mai potrivește cu ce vede vederea: 'good' sau 'stale'
function photoState(view) {
  if (!photo) return 'none';
  return view && view.photoVersion === photo.version ? view.health.state : 'good';
}

// Omul are voie să dispară doar cu o fotografie bună pe vederea asta și fără vreo altă vedere
// folosită acum la care fotografia să nu se mai potrivească.
function canHide(view, now) {
  if (!photo || !view || photoState(view) !== 'good') return false;
  for (const other of views.values()) {
    if (other !== view && now - other.usedAt < LIVE_MS && photoState(other) === 'stale') return false;
  }
  return true;
}

function latestView() {
  let best = null;
  for (const view of views.values()) if (!best || view.usedAt > best.usedAt) best = view;
  return best;
}

// Aduce vederea la fotografia de acum: textura pe placa video, decuparea pe formatul ei și copia
// mică cu care se compară cadrul.
function syncPhoto(view) {
  if (!photo || view.photoVersion === photo.version) return;
  view.renderer.setPhoto(photo.bitmap);
  view.fit = fitPhoto(photo.w / photo.h, view.w / view.h);
  const [sx, sy] = view.fit;
  shrink(view.photoCtx, photo.bitmap, view.maskW, view.maskH,
    [((1 - sx) / 2) * photo.w, ((1 - sy) / 2) * photo.h, sx * photo.w, sy * photo.h]);
  view.photoSmall = readRgb(view.photoCtx, view.maskW, view.maskH);
  view.health.reset();
  view.gain = [1, 1, 1];
  view.lastChanged = 0;
  view.photoVersion = photo.version;
}

// Candidatul luat de vedere devine fotografia comună dacă nu există una, dacă vederea e cel puțin
// la fel de mare ca ea sau dacă e deja veche; altfel o vedere mică ar strica una mai bună.
function commitPhoto(view, now) {
  const candidate = view.candidate;
  view.candidate = null;
  if (!candidate) return;
  if (photo && view.w * view.h < photo.w * photo.h && now - photo.at <= PHOTO_REPLACE_MS) {
    closeBitmap(candidate);
    return;
  }
  closeBitmap(photo && photo.bitmap);
  photo = { bitmap: candidate, w: candidate.width, h: candidate.height, version: ++photoSeq, at: now };
  syncPhoto(view);
  if (noteWaiting) {
    readyAgain = false;
    notify('ready', now, NOTES.ready.text, NOTES.ready.ms);
  }
}

// ---- notele pentru om ----
// Un rând pe pagina apelului, văzut doar de el (îl desenează bridge.js). Aici se hotărăsc textul și durata.

const NOTES = {
  need: { text: 'Step out of frame for 2 seconds to capture the empty background.', ms: 12000 },
  refusedNone: { text: 'No empty background captured yet. Step completely out of frame for 2 seconds.', ms: 30000 },
  refusedStale: { text: 'Background shifted (camera moved or lighting changed). Step out of frame for 2 seconds to recapture.', ms: 30000 },
  changed: { text: 'Camera or lighting shifted. Step out of frame for 2 seconds to refresh the background.', ms: 12000 },
  ready: { get text() { return `Empty room captured. ${SKINS[config.skin].gestureText} will now vanish you.`; }, ms: 20000 },
};
const READY_AGAIN_MS = 5000;    // după ce omul se întoarce în cadru, „gata” mai stă atâta
const NOTE_BAD_MS = 2500;       // fotografia lipsă sau căzută atâta timp, cu omul în cadru, înainte de o notă nepoftită
const NOTE_EVERY_MS = 120000;   // o notă nepoftită, cel mult o dată la atâta

let noteWaiting = false;        // omul a primit o notă și așteaptă un răspuns
let noteBadSince = 0;           // de când fotografia nu e bună, fără pauze în cadre (0 = e bună)
let noteTickAt = 0;
let noteUnaskedAt = -Infinity;  // ultima notă nepoftită
let notePrev = 'none';
let readyUntil = 0;             // până când e „gata” pe ecran
let readyAgain = false;         // „gata” a fost deja retrimis după întoarcerea omului

function notify(kind, now, text, ms) {
  post({ type: 'notice', kind, text, ms });
  if (kind === 'ready') {
    noteWaiting = false;
    readyUntil = now + ms;
  } else {
    noteWaiting = true;
    readyUntil = 0;
  }
}

function hideNote() {
  post({ type: 'notice', kind: '', text: '', ms: 0 });
  noteWaiting = false;
  readyUntil = 0;
}

function refuse(now, view) {
  const note = photoState(view) === 'none' ? NOTES.refusedNone : NOTES.refusedStale;
  notify('refused', now, note.text, note.ms);
}

// La fiecare cadru analizat: nota nepoftită, „gata” care mai stă după întoarcerea omului și nota
// ascunsă când fotografia și-a revenit singură.
function trackNotes(now, view, effectState) {
  const state = photoState(view);
  const framesCome = now - noteTickAt < 1500;
  noteTickAt = now;
  if (state === 'good') {
    noteBadSince = 0;
    if (notePrev === 'stale' && noteWaiting) hideNote();
  } else if (noteBadSince === 0 || !framesCome) {
    noteBadSince = now;
  }
  notePrev = state;

  const seen = view.person.area > 0.01;
  if (seen && effectState === 'present' && state !== 'good' &&
      now - noteBadSince >= NOTE_BAD_MS && now - noteUnaskedAt >= NOTE_EVERY_MS) {
    noteUnaskedAt = now;
    const note = state === 'none' ? NOTES.need : NOTES.changed;
    notify(state === 'none' ? 'need' : 'changed', now, note.text, note.ms);
  }
  if (seen && readyUntil > now && !readyAgain) {
    notify('ready', now, NOTES.ready.text, READY_AGAIN_MS);
    readyAgain = true;
  }
}

function trigger(now, view, { announce = false, side = 0 } = {}) {
  effect.tick(now); // încheie o tranziție care și-a terminat timpul
  if (effect.state === 'present' && !canHide(view, now)) {
    // fără fotografie bună nu se schimbă nimic în imaginea trimisă
    refuse(now, view);
    return;
  }
  if (!effect.trigger(now, SKINS[config.skin])) return;
  transitionStart = now;
  transitionSkin = config.skin;
  // o comandă n-are degete: la plecare trage ochiul drept, la întoarcere cel prin care a plecat
  if (side) transitionSide = side;
  else if (effect.state === 'vanishing') transitionSide = RIGHT;
  // la o comandă (nu la gest) pagina e încă în repaus: îi spun să-mi trimită fiecare cadru de acum
  if (announce) post({ type: 'mode', mode: 'fx', hidden: true });
}

// ---- vederile ----

function disposeView(key) {
  const view = views.get(key);
  if (!view) return;
  views.delete(key);
  closeBitmap(view.candidate);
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
    renderer.prepare(config.skin);
    const maskW = SEG_WIDTH;
    const maskH = Math.max(16, Math.round((SEG_WIDTH * h) / w));
    const segCanvas = new OffscreenCanvas(maskW, maskH);
    const photoCanvas = new OffscreenCanvas(maskW, maskH);
    view = {
      renderer,
      w,
      h,
      segCanvas,
      segCtx: segCanvas.getContext('2d', { alpha: false, willReadFrequently: true }),
      photoCtx: photoCanvas.getContext('2d', { alpha: false, willReadFrequently: true }),
      maskW,
      maskH,
      maskNow: new Uint8Array(maskW * maskH),
      // maximul ultimelor măști: la compararea cu fotografia, o detecție ratată nu bagă omul în ea
      maskHeld: new Uint8Array(maskW * maskH),
      person: { cx: 0.5, cy: 0.5, x0: 0.3, y0: 0.15, x1: 0.7, y1: 1, area: 0, seen: false },
      frames: 0,
      usedAt: 0,
      photoVersion: 0,          // ce versiune a fotografiei comune are încărcată vederea
      photoSmall: null,         // fotografia, la mărimea măștii, RGB: cu ea se compară cadrul
      fit: [1, 1],
      gain: [1, 1, 1],          // cât s-a schimbat lumina camerei de la fotografie
      health: createPhotoHealth(),
      taker: createPhotoTaker(),
      candidate: null,          // cadrul luat pentru fotografie, până se hotărăște dacă rămâne
      prevSmall: null,
      lastCheckAt: 0,
      lastChanged: 0,
      flockAt: -1,              // tranziția pentru care are vederea stolul pregătit
      face: null,               // cât țin ciorile: fața (faceFrame), dacă s-a pierdut, mijlocul trupului
      faceLost: false,
      torso: null,
      pin: null,                // și unde erau ele la începutul efectului
    };
    views.set(key, view);
  }
  view.usedAt = performance.now();
  return view;
}

// ---- un cadru ----

// Copia RGB (3 octeți pe punct) a ce e desenat în canvasul 2D al vederii.
function readRgb(ctx, w, h) {
  const px = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const out = new Uint8Array(n * 3);
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    out[k] = px[j]; out[k + 1] = px[j + 1]; out[k + 2] = px[j + 2];
  }
  return out;
}

// Cadrul, la mărimea măștii, într-un canvas din care se citesc punctele. Trece întâi printr-unul de pe placa video:
// altfel tot cadrul de 1920×1080 ar veni de pe ea la fiecare imagine, doar ca să fie micșorat (13 ms).
function shrink(ctx, image, w, h, from = [0, 0, image.width, image.height]) {
  if (!stage || stage.width !== 2 * w || stage.height !== 2 * h) {
    stage = new OffscreenCanvas(2 * w, 2 * h);
    stageCtx = stage.getContext('2d', { alpha: false });
    stageCtx.imageSmoothingQuality = 'medium';
  }
  stageCtx.drawImage(image, ...from, 0, 0, 2 * w, 2 * h);
  ctx.drawImage(stage, 0, 0, w, h);
}

function segment(view, bitmap, ts) {
  const { maskW, maskH, maskNow, maskHeld, person } = view;
  shrink(view.segCtx, bitmap, maskW, maskH);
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

// Imaginea pe care o primește pagina de apel la cadrul ăsta, după starea efectului: cu omul în cadru e
// camera (cu masca lui, ca să se compare doar el), cu omul ascuns e fotografia camerei goale. Într-o
// tranziție imaginea trimisă se schimbă de la un cadru la altul: nu se ține nimic, rămâne ultima decupare.
function keepRef(view, state, small, now, frameTs) {
  const n = view.maskW * view.maskH;
  let lum = null;
  let mask = null;
  if (state === 'present') {
    lum = toLuma(small, n);
    mask = view.maskNow.slice();
  } else if (state === 'absent' && view.photoSmall) {
    lum = toLuma(view.photoSmall, n);
  } else {
    return;
  }
  refLog.push({ ts: frameTs, at: now, lum, mask, w: view.maskW, h: view.maskH });
  if (refLog.length > REF_KEEP) refLog.shift();
}

const rehearsed = new Set();   // skin-urile repetate

// Primul cadru al unui efect legat de față are cel mai mult de socotit (locul ei, iar la ciori stolul și harta
// ruperii), iar un cod rulat prima oară merge de câteva ori mai încet: îl rulez o dată înainte, ca efectul să nu
// pornească sacadat.
function rehearse() {
  if (rehearsed.has(config.skin) || !tasks || !SKINS[config.skin].needsFace) return;
  rehearsed.add(config.skin);
  try {
    const aspect = 16 / 9, bbox = [0.3, 0.2, 0.7, 1], face = faceFrame(null, aspect, bbox), w = SEG_WIDTH, h = Math.round(SEG_WIDTH / aspect);
    const mask = new Float32Array(w * h).fill(1);
    for (let i = 0; i < 4 && config.skin === 'crows'; i++) {
      drawTear({ flock: makeFlock({ mask, w, h, bbox, aspect, face }), bbox, aspect, face, back: i % 2 === 1 });
    }
    closeFace(new OffscreenCanvas(320, 180), face);
  } catch (err) {
    console.warn('[Vanish no Jutsu] rehearsal failed:', err);
  }
}

// Fața, căutată doar în jurul locului ei de la cadrul dinainte. Detectorul vede imaginea la 128 de puncte: pe tot
// cadrul, ochii îi ies greșiți cu jumătate din distanța dintre ei, iar de aproape cu o zecime, la același preț.
function closeFace(bitmap, near) {
  const { width: w, height: h } = bitmap;
  const side = 6 * near.d * h, x = (near.x + 0.4 * near.mouth * near.down[0]) * h - side / 2, y = (near.y + 0.4 * near.mouth * near.down[1]) * h - side / 2;
  if (!closeCanvas) {
    closeCanvas = new OffscreenCanvas(CLOSE_SIZE, CLOSE_SIZE);
    closeCtx = closeCanvas.getContext('2d', { alpha: false });
  }
  closeCtx.fillRect(0, 0, CLOSE_SIZE, CLOSE_SIZE);
  closeCtx.drawImage(bitmap, x, y, side, side, 0, 0, CLOSE_SIZE, CLOSE_SIZE);
  const found = pickFace(tasks.f.detectForVideo(closeCanvas, ++lastTs));
  if (!found) return null;
  const back = (p) => ({ ...p, x: (x + p.x * side) / w, y: (y + p.y * side) / h });
  return { rightEye: back(found.rightEye), leftEye: back(found.leftEye), nose: back(found.nose), mouth: back(found.mouth) };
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
    (p.tip && p.charge > 0.001) || ((p.tint > 0.001 || p.ink > 0.001) && p.personOpacity > 0.001 && p.plateMix > 0.001) ||
    p.flock > 0 || p.warp > 0;
}

/**
 * @param {ImageBitmap} bitmap cadrul camerei
 * @param {boolean} wantOutput pagina așteaptă cadrul desenat
 * @param {boolean} split luminile se pun după pagina de apel: imaginea iese fără ele, iar ele separat
 * @param {number|null} frameTs timpul cadrului camerei, cum îl vede și pagina
 * @param {boolean} needRef pagina vrea să măsoare decuparea pe cadrul ăsta: silueta se calculează sigur, iar
 *   imaginea trimisă paginii (camera sau fotografia) se ține minte pentru comparație
 */
function process(bitmap, wantOutput, split, frameTs, needRef) {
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
  // la orice cadru, nu doar când se calculează silueta: o vedere nouă are fotografia din primul ei cadru
  syncPhoto(view);

  // silueta, fotografia camerei goale și potrivirea ei
  // cât cadrul pare gol, silueta se caută la fiecare analiză: fotografia se sprijină pe ea
  // la efectele legate de față (ciorile, spirala), silueta ajunge la fiecare al doilea cadru: omul nu se decupează
  // strâns după ea, spune doar unde e el
  const playing = effect.state === 'vanishing' || effect.state === 'returning';
  const tracking = playing && SKINS[transitionSkin].needsFace && view.face && !view.faceLost;   // atunci fața se caută de aproape, mai jos
  // cât omul e ascuns, imaginea e doar fotografia, iar aici se așteaptă semnul de întoarcere: mâna într-un cadru,
  // fața și silueta în celălalt, altfel camera goală ar curge la 20 de cadre pe secundă
  const hiding = effect.state === 'absent';
  const handTurn = !playing && !(hiding && view.frames % 2 === 1);
  const rest = tracking ? view.frames % 2 === 1 : hiding && handTurn;
  const doSeg = ((wantOutput || active) && !rest) || needRef || (!active && view.frames % SEG_EVERY_IDLE === 0) || !person.seen || view.taker.watching;
  let refSmall = null;       // copia mică a cadrului, dacă silueta s-a calculat pe el
  if (doSeg && segment(view, bitmap, ts)) {
    renderer.setMask(view.maskNow, view.maskW, view.maskH);
    const small = readRgb(view.segCtx, view.maskW, view.maskH);
    refSmall = small;
    const motion = frameMotion(view.prevSmall, small);
    view.prevSmall = small;
    // cadru gol și cu imagine reală: nici siluetă, nici mână, nici față, nici cadru negru de pornire
    const empty = person.area < 0.003 && lastHands.length === 0 && !faceNow && isUsableFrame(small);
    const verdict = view.taker.update(now, { empty, motion });
    if (verdict === 'snap') {
      closeBitmap(view.candidate);
      view.candidate = renderer.snapshot();
    } else if (verdict === 'drop') {
      closeBitmap(view.candidate);
      view.candidate = null;
    } else if (verdict === 'commit') {
      commitPhoto(view, now);
    }
    // fotografia se mai potrivește cu ce se vede departe de om?
    if (photo && !empty && now - view.lastCheckAt >= PHOTO_CHECK_MS) {
      view.lastCheckAt = now;
      const result = comparePhoto({ photo: view.photoSmall, frame: small, mask: view.maskHeld, w: view.maskW, h: view.maskH });
      view.health.update(now, result);
      if (result.ok) {
        view.lastChanged = result.changed;
        // lumina se ia doar dintr-o scenă care încă seamănă cu fotografia: cu camera mutată, cifra n-ar însemna nimic
        if (result.changed <= GAIN_MAX_CHANGED) {
          for (let c = 0; c < 3; c++) view.gain[c] += (result.gain[c] - view.gain[c]) * GAIN_SMOOTH;
        }
      }
    }
  }

  // mâna și fața
  // cât ține efectul gestul nu contează, iar căutarea mâinii ia mai mult decât tot restul cadrului: mâna rămâne
  // cum era (una ținută ridicată nu pornește nimic singură), ca efectul să curgă
  if (handTurn) lastHands = tasks.h.detectForVideo(bitmap, ts).landmarks || [];
  // cât cadrul pare gol, fața se caută la fiecare analiză: de ea atârnă fotografia de fundal
  if (hiding ? !handTurn : !tracking && (frameCount % FACE_EVERY === 0 || !lastFace || playing || lastHands.length > 0 || person.area < 0.003)) {
    const found = pickFace(tasks.f.detectForVideo(bitmap, ts));
    faceNow = !!found;
    if (found) {
      lastFace = found;
      lastFaceAt = now;
    }
  }
  const face = now - lastFaceAt <= FACE_HOLD_MS ? lastFace : null;

  // pe un calculator lent cadrele analizate vin mai rar: pauza îngăduită crește cu ele,
  // altfel ținerea gestului nu s-ar aduna niciodată. Plafonul ține gestul cinstit: e nevoie
  // de cel puțin trei detecții pe jumătatea de secundă, nu de două treceri ale mâinii.
  const graceMs = Math.min(300, 2.5 * sampleGap);
  const g = gestures[config.skin].update({ t: now, aspect, hands: lastHands, face, graceMs });
  if (!g.pose) holdConsumed = false;
  if (g.triggered) { holdConsumed = true; trigger(now, view, { side: freeEye(face, g.tip, aspect) }); }

  // nu se arată niciodată o imagine fără fotografie
  if (!photo && effect.state !== 'present') resetEffect();
  const tick = effect.tick(now);
  const transitioning = tick.state === 'vanishing' || tick.state === 'returning';
  // fără fotografie bună nu se schimbă nimic în imaginea trimisă, nici lumina de la degete
  const blocked = tick.state === 'present' && !canHide(view, now);
  const charge = holdConsumed || transitioning || blocked || !SKINS[config.skin].tipGlow ? 0 : g.progress;
  trackNotes(now, view, tick.state);
  if (needRef && refSmall && typeof frameTs === 'number') keepRef(view, tick.state, refSmall, now, frameTs);
  const fx = tick.state !== 'present' || charge > 0 || config.debug;

  let out = null;
  let lights = null;
  if (wantOutput) {
    const skin = transitioning ? transitionSkin : config.skin;
    const params = effectParams(tick.state, now - transitionStart, skin);
    params.skin = skin;
    params.facing = tick.state === 'returning' ? -1 : 1;
    params.center = { x: person.cx, y: person.cy };
    params.bbox = [person.x0, person.y0, person.x1, person.y1];
    params.charge = charge;
    params.tip = g.tip;
    params.time = now / 1000;
    params.plateFit = view.fit;
    params.plateGain = view.gain;
    params.debug = config.debug
      ? { points: lastHands.flat(), zone: face ? foreheadZone(face, aspect, { ...GESTURE_DEFAULTS, ...SKINS[config.skin].gesture }) : null }
      : null;
    const fresh = view.flockAt !== transitionStart;
    if (SKINS[skin].needsFace && transitioning) {
      // o față pierdută la mijlocul tranziției rămâne unde a fost văzută ultima oară
      if (fresh) view.faceLost = !face;
      if (fresh || (view.faceLost && face)) view.face = faceFrame(face, aspect, params.bbox);
      for (let look = fresh ? 2 : 1; look > 0 && (face || !fresh); look--) {
        // la început locul ei se știe doar aproximativ: prima căutare îl îndreaptă, a doua îl ia de aproape
        const found = closeFace(bitmap, view.face);
        view.faceLost = !found;
        if (!found) break;
        lastFace = found;
        lastFaceAt = now;
        view.face = fresh ? faceFrame(found, aspect, params.bbox) : steadyFace(view.face, faceFrame(found, aspect, params.bbox));
      }
      params.face = view.face;
    }
    if (skin === 'kamui' && params.face && transitioning) {
      // cum stă trupul față de ochi se ia de la primul cadru: dreptunghiul omului tremură, și ar tremura totul cu el
      if (fresh) view.pull = pullOf(params.face, params.bbox, aspect, transitionSide);
      params.pull = view.pull;
      view.flockAt = transitionStart;
    }
    if (skin === 'crows' && params.face && transitioning) {
      const torso = torsoOf({ mask: view.maskNow, w: view.maskW, h: view.maskH, aspect, face: view.face });
      view.torso = fresh || torso === null || view.torso === null ? torso : view.torso + (torso - view.torso) * 0.5;
      if (fresh) view.pin = { face: view.face, torso: view.torso };
      params.drift = driftOf(view.pin, { face: view.face, torso: view.torso });
    }
    if (skin === 'crows' && params.face && fresh) {
      view.flockAt = transitionStart;
      const flock = makeFlock({ mask: view.maskNow, w: view.maskW, h: view.maskH, bbox: params.bbox, aspect, face: params.face });
      renderer.setFlock(flock, drawTear({ flock, bbox: params.bbox, aspect, face: params.face, back: tick.state === 'returning' }));
    }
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
  lastDiag = config.debug ? diagnose({ aspect, hands: lastHands, face }, SKINS[config.skin].gesture) : null;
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
    photo: photoState(view),
    photoDiff: Math.round(view.lastChanged * 1000) / 10,
    drops: [...views.values()].reduce((sum, v) => sum + v.health.drops, 0),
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
  // decuparea paginii de apel cu care se desenează luminile: mărire, început pe lățime și pe înălțime
  if (lateHow && lastCrop) {
    const used = cropTracker.current;
    status.crop = [used.s, used.ox, used.oy].map((v) => Math.round(v * 1000) / 1000);
    if (cropScore !== null) status.cropScore = Math.round(cropScore * 100) / 100;
  }
  if (lastDiag) status.diag = lastDiag;
  // scrisul stării nu are voie să coste un cadru
  try { chrome.storage.local.set({ [`status:${tabId}`]: status }).catch(() => {}); } catch {}
}

// ---- când prelucrarea se rupe ----

function giveUp(reason) {
  dead = true;
  resetEffect();
  try {
    chrome.storage.local.set({ [`status:${tabId}`]: { t: Date.now(), error: String(reason).slice(0, 200) } }).catch(() => {});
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

// Imaginea ieșită din pagina de apel (o copie mică): o compar cu imaginea pe care i-am trimis-o la
// cadrul din care a fost făcută și află cât a mărit și de unde a decupat pagina. Fără timp pe cadru
// (pagina și-a pus alții), cu cea mai proaspătă imagine trimisă.
function measureCrop(data) {
  const bitmap = data.bitmap;
  try {
    if (!bitmap || !tasks || dead || recovering || !config.enabled || orphaned()) return { ok: false };
    const now = performance.now();
    let ref = null;
    if (typeof data.ts === 'number') {
      ref = refLog.find((entry) => entry.ts === data.ts) || null;
    } else {
      const last = refLog[refLog.length - 1];
      if (last && now - last.at < 150) ref = last;
    }
    if (!ref) return { ok: false };
    const { w, h } = ref;
    if (!cropCanvas || cropCanvas.width !== w || cropCanvas.height !== h) {
      cropCanvas = new OffscreenCanvas(w, h);
      cropCtx = cropCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
      cropCtx.imageSmoothingQuality = 'high';
    }
    cropCtx.drawImage(bitmap, 0, 0, w, h);
    const out = toLuma(readRgb(cropCtx, w, h), w * h);
    const fit = alignCrop({ cam: ref.lum, out, mask: ref.mask, w, h, prev: lastCrop });
    if (!fit) return { ok: false };
    lastCrop = { s: fit.s, ox: fit.ox, oy: fit.oy };
    cropScore = fit.score;
    // pagina primește decuparea de folosit, nu măsurătoarea brută: una depărtată așteaptă să fie întărită
    const used = cropTracker.take(lastCrop);
    return { ok: true, s: used.s, ox: used.ox, oy: used.oy };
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
  if (typeof data.late === 'string') {
    lateHow = data.late;
    // pagina de apel n-are etajul de după: decuparea știută nu mai spune nimic
    if (!lateHow) { lastCrop = null; cropScore = null; refLog.length = 0; cropTracker.reset(); }
  }
  let lastError = null;
  try {
    if (config.enabled && bitmap && tasks && !recovering && !dead) {
      result = process(bitmap, data.wantOutput === true, data.split === true,
        typeof data.ts === 'number' ? data.ts : null, data.needRef === true) || result;
      errorsInRow = 0;
    }
  } catch (err) {
    lastError = err;
    errorsInRow++;
    if (errorsInRow === 1) console.warn('[Vanish no Jutsu] skipped frame:', err);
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
  if (!orphaned()) console.warn('[Vanish no Jutsu] failed to start:', err);
  giveUp(err);
});
