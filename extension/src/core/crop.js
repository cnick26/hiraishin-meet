// Cât a mărit și de unde a decupat pagina de apel imaginea camerei, aflat din imaginile întregi:
// cea trimisă paginii și cea care iese din prelucrarea ei, aduse la aceeași mărime.
// Funcții pure, fără DOM. Coordonatele sunt normalizate (0..1 pe lățime și pe înălțime).
//
// Modelul: pagina arată o fereastră din cadru, de 1/s din lățime și din înălțime, care începe
// la (ox, oy), mărită la loc la tot cadrul. Un punct p al camerei ajunge la (p − o) · s.
// Un punct X al ieșirii vine deci din p = o + X / s; potrivirea bună face out(X) ≈ cam(p).

export const IDENTITY = Object.freeze({ s: 1, ox: 0, oy: 0 });

// limitele mării: pagina nu micșorează și nu mărește de peste trei ori
const MIN_S = 1;
const MAX_S = 3;
// sub atâtea puncte comparate (la mărimea întreagă) o potrivire nu spune nimic
const MIN_POINTS = 200;
// o imagine cu variația luminanței sub asta (în unități la pătrat, pe punctele comparate) e netedă: nu are după ce se potrivi
const MIN_VARIANCE = 4;
// sub scorul ăsta (corelație) nu e nicio decupare de crezut; la mărire mare imaginea camerei e întinsă și
// netedă, deci se potrivește mai ușor din întâmplare cu orice (măsurat pe imagini fără legătură, cu mască:
// fals pozitive până la 0,82 lângă mărirea 3): pragul urcă cu mărirea
const MIN_SCORE = 0.55;
const MIN_SCORE_PER_S = 0.2;
// masca: un punct de la valoarea asta în sus e „om”; sub fracția asta din imagine masca nu ajută și se compară tot
const MASK_ON = 128;
const MASK_MIN_SHARE = 0.03;
// cât se subțiază omul (în puncte) ca marginea decupată altfel de pagină să nu conteze; la căutarea grosieră, mai puțin
const ERODE = 2;
const ERODE_COARSE = 1;
// căutarea grosieră: imaginile se micșorează de atâtea ori; mărirea crește cu raportul ăsta, începutul ferestrei cu pasul ăsta
const COARSE = 4;
const COARSE_S_RATIO = 1.04;
const COARSE_O_STEP = 0.02;
const COARSE_KEEP = 3;          // câți candidați grosieri se rafinează
const COARSE_STRIDE = 2;        // și puncte luate din 2 în 2: sute de mii de candidați costă
const COARSE_MIN_POINTS = 48;   // puncte comparate, la pasul de mai sus: mai puține și un candidat se potrivește din întâmplare
// căutarea locală, în jurul ultimei decupări: de câte ori s-ar fi putut schimba mărirea și centrul ferestrei într-un pas
const LOCAL_S_SPAN = 0.03;
const LOCAL_S_STEP = 0.01;
const LOCAL_O_SPAN = 0.012;
const LOCAL_O_STEP = 0.004;
// câte puncte se iau din imagine (din câte în câte, pe ambele axe): grila locală e mare, deci rară;
// urcarea ține pasul mai des; scorul final se calculează pe toate punctele
const LOCAL_GRID_STRIDE = 4;
const CLIMB_STRIDE = 2;
// urcarea pe coordonate: pasul se înjumătățește de la un nivel la altul, până la cel mai mic
const STEP_S_MIN = 0.001;
const STEP_O_MIN = 0.0005;
const LEVELS_LOCAL = 4;         // 0,008 ... 0,001 la mărire; 0,004 ... 0,0005 la început
const LEVELS_GLOBAL = 6;        // pornește de la 0,032 / 0,016: cât lasă pașii grosieri nepotriviți
const MAX_MOVES = 24;           // mutări peste același pas, cel mult (ținta e mereu aproape)

/** Luminanța (0..255) din RGB, 3 octeți pe punct, cu rândul 0 sus. */
export function toLuma(rgb, n) {
  const out = new Uint8Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 3) out[i] = (rgb[k] * 77 + rgb[k + 1] * 150 + rgb[k + 2] * 29) >> 8;
  return out;
}

// 1 unde punctul și vecinii lui la `r` puncte (sus, jos, stânga, dreapta) sunt om; în rest 0
function innerMask(mask, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let y = r; y < h - r; y++) {
    for (let x = r, i = y * w + r; x < w - r; x++, i++) {
      if (mask[i] >= MASK_ON && mask[i - r] >= MASK_ON && mask[i + r] >= MASK_ON &&
          mask[i - r * w] >= MASK_ON && mask[i + r * w] >= MASK_ON) out[i] = 1;
    }
  }
  return out;
}

// medie pe pătrate de k×k puncte (marginea care nu încape întreg se lasă)
function shrink(img, w, h, k) {
  const cw = Math.floor(w / k);
  const ch = Math.floor(h / k);
  const out = new Uint8Array(cw * ch);
  const area = k * k;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      let sum = 0;
      for (let dy = 0; dy < k; dy++) {
        const row = (y * k + dy) * w + x * k;
        for (let dx = 0; dx < k; dx++) sum += img[row + dx];
      }
      out[y * cw + x] = (sum / area + 0.5) | 0;
    }
  }
  return { img: out, w: cw, h: ch };
}

// o pereche de imagini gata de comparat: luminanța camerei, a ieșirii și (sau null) punctele de om
function level(cam, out, inner, w, h, minPoints) {
  return { cam, out, inner, w, h, minPoints, n: 0 };
}

/**
 * Corelația normalizată cu medie zero între out(X) și cam(o + X / s), pe punctele X (din `stride` în
 * `stride`) care au punctul din cameră în om (dacă level.inner există). Pune în level.n câte puncte
 * a comparat. −1 dacă sunt prea puține sau una dintre imagini e (aproape) netedă.
 * Cu `bilinear` camera se citește interpolat, altfel din cel mai apropiat punct.
 */
function zncc(L, s, ox, oy, stride, bilinear) {
  const { cam, out, inner, w, h } = L;
  const inv = 1 / s;
  const bx = ox * w - 0.5;
  const by = oy * h - 0.5;
  const maxX = w - 1.000001;
  const maxY = h - 1.000001;
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let j = 0; j < h; j += stride) {
    let fy = by + (j + 0.5) * inv;
    fy = fy < 0 ? 0 : fy > maxY ? maxY : fy;
    const y0 = fy | 0;
    const wy = fy - y0;
    const row = j * w;
    for (let i = 0; i < w; i += stride) {
      let fx = bx + (i + 0.5) * inv;
      fx = fx < 0 ? 0 : fx > maxX ? maxX : fx;
      if (inner !== null && inner[((fy + 0.5) | 0) * w + ((fx + 0.5) | 0)] === 0) continue;
      let b;
      if (bilinear) {
        const x0 = fx | 0;
        const wx = fx - x0;
        const p = y0 * w + x0;
        const top = cam[p] + (cam[p + 1] - cam[p]) * wx;
        const bot = cam[p + w] + (cam[p + w + 1] - cam[p + w]) * wx;
        b = top + (bot - top) * wy;
      } else {
        b = cam[((fy + 0.5) | 0) * w + ((fx + 0.5) | 0)];
      }
      const a = out[row + i];
      n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
  }
  L.n = n;
  if (n < L.minPoints / (stride * stride) || n < 2) return -1;
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  if (va < MIN_VARIANCE * n || vb < MIN_VARIANCE * n) return -1;
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}

const minScore = (s) => MIN_SCORE + MIN_SCORE_PER_S * (s - 1);
const limitS = (s) => (s < MIN_S ? MIN_S : s > MAX_S ? MAX_S : s);
// centrul ferestrei rămâne în imagine cu fereastra întreagă
const limitC = (c, s) => {
  const half = 0.5 / s;
  return c < half ? half : c > 1 - half ? 1 - half : c;
};

/**
 * Urcare pe coordonate în (s, cx, cy), cu cx, cy centrul ferestrei (ox + 0,5 / s): o schimbare a măririi
 * nu mută centrul, așa că mărirea și poziția nu se încurcă. Pasul se înjumătățește la fiecare nivel.
 * `c` e { s, cx, cy, score } și se pune la loc cu ce s-a găsit.
 */
function climb(L, c, levels, stride, bilinear) {
  let { s, cx, cy } = c;
  let best = zncc(L, s, cx - 0.5 / s, cy - 0.5 / s, stride, bilinear);
  for (let k = levels - 1; k >= 0; k--) {
    const ds = STEP_S_MIN * (1 << k);
    const dc = STEP_O_MIN * (1 << k);
    for (let moves = 0; moves < MAX_MOVES; moves++) {
      let moved = false;
      for (let axis = 0; axis < 3 && !moved; axis++) {
        for (let sign = 1; sign >= -1 && !moved; sign -= 2) {
          let ns = s, nx = cx, ny = cy;
          if (axis === 0) ns = limitS(s + sign * ds);
          else if (axis === 1) nx = cx + sign * dc;
          else ny = cy + sign * dc;
          nx = limitC(nx, ns);
          ny = limitC(ny, ns);
          if (ns === s && nx === cx && ny === cy) continue;
          const v = zncc(L, ns, nx - 0.5 / ns, ny - 0.5 / ns, stride, bilinear);
          if (v > best + 1e-9) { best = v; s = ns; cx = nx; cy = ny; moved = true; }
        }
      }
      if (!moved) break;
    }
  }
  c.s = s; c.cx = cx; c.cy = cy; c.score = best;
}

// căutarea grosieră pe imaginile micșorate: întoarce cei mai buni COARSE_KEEP candidați, depărtați unii de alții
function coarseSearch(L) {
  const top = [];
  const sRatioLog = Math.log(COARSE_S_RATIO);
  const steps = Math.ceil(Math.log(MAX_S / MIN_S) / sRatioLog);
  for (let a = 0; a <= steps; a++) {
    const s = limitS(MIN_S * Math.exp(a * sRatioLog));
    const room = 1 - 1 / s;
    const count = Math.floor(room / COARSE_O_STEP + 1e-9);
    for (let i = 0; i <= count; i++) {
      // la capete (fereastra lipită de margine) se încearcă și locul exact de pe margine
      const ox = i === count ? room : i * COARSE_O_STEP;
      for (let j = 0; j <= count; j++) {
        const oy = j === count ? room : j * COARSE_O_STEP;
        const v = zncc(L, s, ox, oy, COARSE_STRIDE, false);
        if (v < 0) continue;
        let near = -1;
        for (let t = 0; t < top.length; t++) {
          if (Math.abs(top[t].s / s - 1) < COARSE_S_RATIO - 1 + 1e-9 &&
              Math.abs(top[t].ox - ox) <= COARSE_O_STEP + 1e-9 && Math.abs(top[t].oy - oy) <= COARSE_O_STEP + 1e-9) { near = t; break; }
        }
        if (near >= 0) {
          if (v > top[near].score) top[near] = { s, ox, oy, score: v };
        } else if (top.length < COARSE_KEEP) {
          top.push({ s, ox, oy, score: v });
        } else {
          let worst = 0;
          for (let t = 1; t < top.length; t++) if (top[t].score < top[worst].score) worst = t;
          if (v > top[worst].score) top[worst] = { s, ox, oy, score: v };
        }
      }
    }
  }
  return top;
}

/**
 * Află decuparea făcută de pagină din imaginile întregi, nu din câteva puncte.
 * @param {object} o
 * @param {Uint8Array} o.cam luminanța imaginii trimise paginii, w*h, rândul 0 sus
 * @param {Uint8Array} o.out luminanța imaginii ieșite din pagină, adusă la w*h
 * @param {Uint8Array|null} o.mask omul în coordonatele lui `cam`, w*h, 0..255; fundalul poate fi schimbat de pagină, omul nu
 * @param {number} o.w
 * @param {number} o.h
 * @param {{s:number, ox:number, oy:number}|null} o.prev ultima decupare acceptată: pornește căutarea de lângă ea
 * @returns {{s:number, ox:number, oy:number, score:number, n:number}|null} null dacă nicio decupare nu se potrivește destul
 */
export function alignCrop({ cam, out, mask, w, h, prev }) {
  const size = w * h;
  if (!cam || !out || !(w > 8) || !(h > 8) || cam.length < size || out.length < size) return null;

  let useMask = false;
  if (mask && mask.length >= size) {
    let on = 0;
    for (let i = 0; i < size; i++) if (mask[i] >= MASK_ON) on++;
    useMask = on >= MASK_MIN_SHARE * size;
  }
  const full = level(cam, out, useMask ? innerMask(mask, w, h, ERODE) : null, w, h, MIN_POINTS);

  const finish = (c) => {
    if (!c || !(c.score >= minScore(c.s))) return null;
    const result = { s: c.s, ox: c.cx - 0.5 / c.s, oy: c.cy - 0.5 / c.s };
    // marginile se aduc exact în fereastra îngăduită (rotunjirea numerelor o poate scoate pe lângă)
    const room = 1 - 1 / result.s;
    result.ox = Math.min(Math.max(result.ox, 0), room);
    result.oy = Math.min(Math.max(result.oy, 0), room);
    if (!plausible(result)) return null;
    const score = zncc(full, result.s, result.ox, result.oy, 1, true);
    if (!(score >= minScore(result.s))) return null;
    return { ...result, score, n: full.n };
  };

  if (prev && Number.isFinite(prev.s + prev.ox + prev.oy)) {
    const ps = limitS(prev.s);
    const pcx = prev.ox + 0.5 / ps;
    const pcy = prev.oy + 0.5 / ps;
    const best = { s: ps, cx: pcx, cy: pcy, score: -1 };
    for (let a = -LOCAL_S_SPAN; a <= LOCAL_S_SPAN + 1e-9; a += LOCAL_S_STEP) {
      const s = limitS(ps * (1 + a));
      for (let b = -LOCAL_O_SPAN; b <= LOCAL_O_SPAN + 1e-9; b += LOCAL_O_STEP) {
        const cx = limitC(pcx + b, s);
        for (let d = -LOCAL_O_SPAN; d <= LOCAL_O_SPAN + 1e-9; d += LOCAL_O_STEP) {
          const cy = limitC(pcy + d, s);
          const v = zncc(full, s, cx - 0.5 / s, cy - 0.5 / s, LOCAL_GRID_STRIDE, true);
          if (v > best.score) { best.s = s; best.cx = cx; best.cy = cy; best.score = v; }
        }
      }
    }
    if (best.score >= 0) {
      climb(full, best, LEVELS_LOCAL, CLIMB_STRIDE, true);
      const found = finish(best);
      if (found) return found;
    }
  }

  // fără decupare știută, sau cea știută nu mai ține: pe toată plaja, pe imaginile micșorate
  const camS = shrink(cam, w, h, COARSE);
  const outS = shrink(out, w, h, COARSE);
  let innerS = null;
  if (useMask) {
    const maskS = shrink(mask, w, h, COARSE);
    innerS = innerMask(maskS.img, maskS.w, maskS.h, ERODE_COARSE);
  }
  const coarse = level(camS.img, outS.img, innerS, camS.w, camS.h, COARSE_MIN_POINTS * COARSE_STRIDE * COARSE_STRIDE);
  let winner = null;
  for (const cand of coarseSearch(coarse)) {
    const c = { s: cand.s, cx: cand.ox + 0.5 / cand.s, cy: cand.oy + 0.5 / cand.s, score: -1 };
    c.cx = limitC(c.cx, c.s);
    c.cy = limitC(c.cy, c.s);
    climb(full, c, LEVELS_GLOBAL, CLIMB_STRIDE, true);
    if (!winner || c.score > winner.score) winner = c;
  }
  return finish(winner);
}

/** Fereastra arătată trebuie să fie, cu puțină îngăduință, înăuntrul cadrului camerei. */
export function plausible(c) {
  if (!c || !(c.s >= 0.9 && c.s <= 4)) return false;
  const size = 1 / c.s;
  const slack = 0.08;
  return c.ox > -slack && c.oy > -slack && c.ox + size < 1 + slack && c.oy + size < 1 + slack;
}

const near = (a, b) => Math.abs(a.s - b.s) <= 0.06 * b.s && Math.abs(a.ox - b.ox) <= 0.03 && Math.abs(a.oy - b.oy) <= 0.03;

/**
 * Ține decuparea cu care se desenează luminile. O măsurătoare apropiată de cea folosită o înlocuiește
 * pe loc (pagina își mișcă fereastra lin, iar măsurătoarea e fină: netezirea ar aduce doar întârziere).
 * Una depărtată așteaptă să fie întărită de următoarea: o singură potrivire greșită nu mută luminile.
 * Pornește de la „nicio decupare”.
 */
export function createCropTracker() {
  let current = { ...IDENTITY };
  let pending = null;
  return {
    get current() { return current; },
    /** @param {{s:number, ox:number, oy:number}} next o măsurătoare reușită; întoarce decuparea de folosit */
    take(next) {
      if (!plausible(next)) return current;
      // foarte aproape de „nicio decupare” e nicio decupare: luminile se desenează atunci fără nicio întindere
      const c = Math.abs(next.s - 1) < 0.03 && Math.abs(next.ox) < 0.012 && Math.abs(next.oy) < 0.012
        ? { ...IDENTITY } : { s: next.s, ox: next.ox, oy: next.oy };
      if (near(c, current) || (pending && near(c, pending))) {
        current = c;
        pending = null;
      } else {
        pending = c;
      }
      return current;
    },
    reset() {
      current = { ...IDENTITY };
      pending = null;
    },
  };
}
