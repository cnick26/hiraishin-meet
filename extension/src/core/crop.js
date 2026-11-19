// Cât a mărit și de unde a decupat pagina de apel imaginea camerei, aflat din aceeași față
// văzută în două imagini: cea a camerei și cea care iese din prelucrarea paginii.
// Funcții pure, fără DOM. Coordonatele sunt normalizate (0..1 pe lățime și pe înălțime).
//
// Modelul: pagina arată o fereastră din cadru, de 1/s din lățime și din înălțime, care începe
// la (ox, oy), mărită la loc la tot cadrul. Un punct p al camerei ajunge la (p − o) · s.

const KEYS = ['rightEye', 'leftEye', 'nose', 'mouth'];

export const IDENTITY = Object.freeze({ s: 1, ox: 0, oy: 0 });

/**
 * @param {object} cam fața din imaginea camerei: { rightEye, leftEye, nose, mouth }, fiecare {x, y}
 * @param {object} out aceeași față în imaginea ieșită din pagină
 * @returns {{s:number, ox:number, oy:number}|null} null dacă punctele nu ajung sau rezultatul nu are sens
 */
export function fitCrop(cam, out) {
  if (!cam || !out) return null;
  const a = [];
  const b = [];
  for (const key of KEYS) {
    const p = cam[key];
    const q = out[key];
    if (!p || !q || !Number.isFinite(p.x + p.y + q.x + q.y)) return null;
    a.push(p);
    b.push(q);
  }
  const n = a.length;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) { ax += a[i].x; ay += a[i].y; bx += b[i].x; by += b[i].y; }
  ax /= n; ay /= n; bx /= n; by /= n;
  // o singură mărire pe ambele direcții (pagina păstrează forma imaginii), prin cele mai mici pătrate
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const dx = a[i].x - ax, dy = a[i].y - ay;
    num += dx * (b[i].x - bx) + dy * (b[i].y - by);
    den += dx * dx + dy * dy;
  }
  if (den < 1e-6) return null; // punctele feței sunt prea strânse ca să spună ceva
  const s = num / den;
  if (!(s > 0.5 && s < 5)) return null;
  const fit = { s, ox: ax - bx / s, oy: ay - by / s };
  return plausible(fit) ? fit : null;
}

/** Fereastra arătată trebuie să fie, cu puțină îngăduință, înăuntrul cadrului camerei. */
export function plausible(c) {
  if (!c || !(c.s >= 0.9 && c.s <= 4)) return false;
  const size = 1 / c.s;
  const slack = 0.08;
  return c.ox > -slack && c.oy > -slack && c.ox + size < 1 + slack && c.oy + size < 1 + slack;
}

/**
 * Ține decuparea la zi: o măsurătoare apropiată de cea știută o netezește (fața tremură puțin
 * de la un cadru la altul), una depărtată o înlocuiește (pagina și-a mutat fereastra).
 */
export function blendCrop(prev, next) {
  if (!plausible(next)) return prev || null;
  let c = next;
  if (prev) {
    const far = Math.abs(next.s - prev.s) > 0.06 * prev.s ||
      Math.abs(next.ox - prev.ox) > 0.03 || Math.abs(next.oy - prev.oy) > 0.03;
    const k = far ? 1 : 0.4;
    c = {
      s: prev.s + (next.s - prev.s) * k,
      ox: prev.ox + (next.ox - prev.ox) * k,
      oy: prev.oy + (next.oy - prev.oy) * k,
    };
  }
  // aproape de „nicio decupare”: exact nicio decupare
  if (Math.abs(c.s - 1) < 0.03 && Math.abs(c.ox) < 0.012 && Math.abs(c.oy) < 0.012) return { ...IDENTITY };
  return c;
}
