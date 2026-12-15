// Fotografia camerei goale: când se ia, cât mai e bună și cum se compară cu cadrul de acum.
// Omul se ascunde doar cu ea; nu mai există fundal „adunat pe lângă el”.
// Funcții pure, fără DOM și fără WebGL. Imaginile sunt Uint8Array RGB (3 octeți pe punct),
// cu rândul 0 sus; timpul e dat de apelant, în milisecunde.

// Pragurile de mai jos sunt alese din cap și se vor regla pe un clip real.

// frameMotion: cu cât trebuie să difere luminanța unui punct (din 255) ca să-l numesc mișcat
const MOTION_TOL = 18;
// comparePhoto: mărimea unei celule (în puncte), cât se lărgește zona omului (în celule) și cât
// de mult trebuie să difere un punct ca să-l numesc schimbat
const CELL = 8;
const SPREAD = 2;
const CHANGE_TOL = 34;
// un punct de mască de la valoarea asta în sus e „om”
const MASK_PERSON = 32;
// cât din imagine trebuie să rămână vizibil, departe de om, ca să pot judeca fotografia
const MIN_SHARE = 0.15;
// camera își schimbă expunerea când intră omul în cadru: lumina se corectează în limitele astea
const GAIN_MIN = 0.5;
const GAIN_MAX = 2;
// isUsableFrame: cadru negru (pornirea camerei) sau uniform nu poate fi salvat ca „cameră goală”
const USABLE_LUMA_MIN = 10;
const USABLE_SPREAD_MIN = 6;
// createPhotoHealth: peste „bad” fotografia nu mai seamănă cu scena, sub „fine” seamănă
const HEALTH_BAD = 0.25;
const HEALTH_FINE = 0.12;
const HEALTH_BAD_COUNT = 3;     // măsurători rele la rând...
const HEALTH_BAD_MS = 2000;     // ...întinse pe cel puțin atâta, ca să fie „căzută”
const HEALTH_FINE_COUNT = 3;    // măsurători bune la rând ca să-și revină
// createPhotoTaker
const HOLD_BEFORE_MS = 800;     // cadru gol și liniștit înainte de fotografie
const HOLD_AFTER_MS = 500;      // cadru gol încă atâta după, ca să nu prindă omul care tocmai iese sau intră
const RETAKE_MS = 1000;         // cât cadrul rămâne gol, fotografia se împrospătează la atâta
const STILL_MAX = 0.01;         // peste fracția asta de puncte mișcate, cadrul nu e liniștit
const IMPATIENT_MS = 3000;      // după atâta gol, mișcarea din fundal (un televizor, o perdea) nu mai blochează

const luma = (r, g, b) => (r * 77 + g * 150 + b * 29) >> 8;

/**
 * Fracția de puncte a căror luminanță s-a schimbat cu mai mult de `tol` (din 255).
 * @param {Uint8Array} a RGB
 * @param {Uint8Array} b RGB, aceeași lungime
 * @returns {number} 0..1; 1 dacă lipsesc imaginile sau lungimile nu se potrivesc
 */
export function frameMotion(a, b, tol = MOTION_TOL) {
  if (!a || !b || a.length !== b.length || a.length < 3) return 1;
  const n = (a.length / 3) | 0;
  let moved = 0;
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    const d = luma(a[k], a[k + 1], a[k + 2]) - luma(b[k], b[k + 1], b[k + 2]);
    if (d > tol || d < -tol) moved++;
  }
  return moved / n;
}

/**
 * Spune dacă un cadru are imagine reală (nu e negru la pornirea camerei și nu e o culoare uniformă).
 * @param {Uint8Array} rgb RGB, 3 octeți pe punct
 * @returns {boolean}
 */
export function isUsableFrame(rgb) {
  if (!rgb || rgb.length < 3) return false;
  const n = (rgb.length / 3) | 0;
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    const y = luma(rgb[k], rgb[k + 1], rgb[k + 2]);
    sum += y;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return sum / n >= USABLE_LUMA_MIN && max - min >= USABLE_SPREAD_MIN;
}

/**
 * Compară fotografia camerei goale cu cadrul de acum, doar departe de om.
 * Pe rezoluții reale (w >= 128), tolerez o deplasare mică a marginilor (capac de laptop mișcat ușor).
 * @param {object} o
 * @param {Uint8Array} o.photo RGB, w*h puncte
 * @param {Uint8Array} o.frame RGB, w*h puncte
 * @param {Uint8Array} o.mask w*h, 0..255, omul = valori mari
 * @returns {{ok:boolean, share:number, changed:number, gain:number[]}}
 *   ok fals = prea puțin fundal vizibil ca să pot judeca; atunci changed 0 și gain [1,1,1]
 */
export function comparePhoto({
  photo, frame, mask, w, h, cell = CELL, spread = SPREAD, tol = CHANGE_TOL, jitter = Math.floor(w / 128),
}) {
  const n = w * h;
  const none = { ok: false, share: 0, changed: 0, gain: [1, 1, 1] };
  if (!photo || !frame || !mask || !(n > 0) || photo.length !== n * 3 || frame.length !== n * 3 || mask.length !== n) return none;

  // celulele cu om, lărgite: marginea omului (păr, umbră, siluetă ratată) nu are voie să judece fotografia
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const busy = new Uint8Array(cols * rows);
  for (let y = 0; y < h; y++) {
    const row = ((y / cell) | 0) * cols;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] >= MASK_PERSON) busy[row + ((x / cell) | 0)] = 1;
    }
  }
  const free = new Uint8Array(cols * rows).fill(1);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!busy[cy * cols + cx]) continue;
      const y0 = Math.max(0, cy - spread), y1 = Math.min(rows - 1, cy + spread);
      const x0 = Math.max(0, cx - spread), x1 = Math.min(cols - 1, cx + spread);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) free[y * cols + x] = 0;
    }
  }

  // lumina: cât s-a schimbat fiecare canal între fotografie și cadru, pe fundalul vizibil
  let seen = 0;
  let pr = 0, pg = 0, pb = 0, fr = 0, fg = 0, fb = 0;
  for (let y = 0; y < h; y++) {
    const row = ((y / cell) | 0) * cols;
    for (let x = 0; x < w; x++) {
      if (!free[row + ((x / cell) | 0)]) continue;
      const k = (y * w + x) * 3;
      pr += photo[k]; pg += photo[k + 1]; pb += photo[k + 2];
      fr += frame[k]; fg += frame[k + 1]; fb += frame[k + 2];
      seen++;
    }
  }
  const share = seen / n;
  if (share < MIN_SHARE) return { ...none, share };

  const clamp = (v) => (v < GAIN_MIN ? GAIN_MIN : v > GAIN_MAX ? GAIN_MAX : v);
  const ratio = (f, p) => (p > 0 ? clamp(f / p) : 1);
  const gain = [ratio(fr, pr), ratio(fg, pg), ratio(fb, pb)];

  const photoLuma = new Uint8Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    const r = Math.min(255, photo[k] * gain[0]);
    const g = Math.min(255, photo[k + 1] * gain[1]);
    const b = Math.min(255, photo[k + 2] * gain[2]);
    photoLuma[i] = ((r * 77 + g * 150 + b * 29) / 256) | 0;
  }

  let changed = 0;
  for (let y = 0; y < h; y++) {
    const row = ((y / cell) | 0) * cols;
    for (let x = 0; x < w; x++) {
      if (!free[row + ((x / cell) | 0)]) continue;
      const idx = y * w + x;
      const k = idx * 3;
      const fl = luma(frame[k], frame[k + 1], frame[k + 2]);
      let d = fl - photoLuma[idx];
      if (d <= tol && d >= -tol) continue;
      let matched = false;
      if (jitter > 0) {
        const y0 = Math.max(0, y - jitter), y1 = Math.min(h - 1, y + jitter);
        const x0 = Math.max(0, x - jitter), x1 = Math.min(w - 1, x + jitter);
        for (let py = y0; py <= y1 && !matched; py++) {
          const base = py * w;
          for (let px = x0; px <= x1; px++) {
            d = fl - photoLuma[base + px];
            if (d <= tol && d >= -tol) { matched = true; break; }
          }
        }
      }
      if (!matched) changed++;
    }
  }
  return { ok: true, share, changed: changed / seen, gain };
}

/**
 * Starea „fotografia se mai potrivește”, cu histerezis: un om care doar se mișcă sau cineva care
 * trece prin spate nu o strică; o cameră mișcată sau o lumină schimbată da.
 */
export function createPhotoHealth({
  bad = HEALTH_BAD, fine = HEALTH_FINE, badCount = HEALTH_BAD_COUNT, badMs = HEALTH_BAD_MS, fineCount = HEALTH_FINE_COUNT,
} = {}) {
  let state = 'good';
  let drops = 0;
  let bads = 0;
  let badSince = 0;
  let goods = 0;

  function update(now, { ok, changed }) {
    if (!ok) return state;
    if (changed > bad) {
      if (bads === 0) badSince = now;
      bads++;
      goods = 0;
      if (state === 'good' && bads >= badCount && now - badSince >= badMs) {
        state = 'stale';
        drops++;
      }
    } else if (changed < fine) {
      goods++;
      bads = 0;
      if (state === 'stale' && goods >= fineCount) state = 'good';
    } else {
      bads = 0;
      goods = 0;
    }
    return state;
  }

  function reset() {
    state = 'good';
    bads = 0;
    goods = 0;
  }

  return {
    update,
    reset,
    get state() { return state; },
    get drops() { return drops; },
  };
}

/**
 * Hotărăște când se ia fotografia: un cadru cu cel puțin `holdBeforeMs` de cadru gol și liniștit
 * înainte și `holdAfterMs` de cadru gol după el.
 * update întoarce 'snap' (ia acum un cadru candidat), 'commit' (candidatul devine fotografia),
 * 'drop' (aruncă candidatul) sau null.
 */
export function createPhotoTaker({
  holdBeforeMs = HOLD_BEFORE_MS, holdAfterMs = HOLD_AFTER_MS, retakeMs = RETAKE_MS,
  stillMax = STILL_MAX, impatientMs = IMPATIENT_MS,
} = {}) {
  let emptySince = null;   // de când e cadrul gol, fără întrerupere
  let quietSince = 0;      // de când e și liniștit
  let snapAt = -Infinity;  // ultimul 'snap'
  let candidate = false;

  function update(now, { empty, motion }) {
    if (!empty) {
      emptySince = null;
      if (!candidate) return null;
      candidate = false;
      return 'drop';
    }
    if (emptySince === null) {
      emptySince = now;
      quietSince = now;
    }
    // după `impatientMs` de gol mișcarea nu mai contează (un televizor, o perdea): liniștea se
    // socotește de când e golul, nu de la ultima mișcare
    const impatient = now - emptySince >= impatientMs;
    if (motion > stillMax && !impatient) {
      quietSince = now;
      if (!candidate) return null;
      candidate = false;
      return 'drop';
    }
    if (!candidate) {
      if (now - (impatient ? emptySince : quietSince) >= holdBeforeMs && now - snapAt >= retakeMs) {
        candidate = true;
        snapAt = now;
        return 'snap';
      }
      return null;
    }
    if (now - snapAt >= holdAfterMs) {
      candidate = false;
      return 'commit';
    }
    return null;
  }

  function reset() {
    emptySince = null;
    quietSince = 0;
    snapAt = -Infinity;
    candidate = false;
  }

  return {
    update,
    reset,
    get watching() { return emptySince !== null; },
  };
}

/**
 * Cu cât se înmulțesc coordonatele (față de centru, 0,5) ca o fotografie de alt format să fie
 * decupată centrat pe formatul vederii.
 * @returns {[number, number]} [sx, sy]
 */
export function fitPhoto(photoAspect, viewAspect) {
  if (!(photoAspect > 0) || !(viewAspect > 0)) return [1, 1];
  if (Math.abs(photoAspect / viewAspect - 1) < 0.01) return [1, 1];
  return viewAspect < photoAspect ? [viewAspect / photoAspect, 1] : [1, photoAspect / viewAspect];
}
