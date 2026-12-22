// Detectorul gestului: o formă a mâinii ținută într-o zonă legată de față. Implicit, „două degete
// lipite la frunte”; cu alte opțiuni (vezi skins.js), „degetul ridicat drept sub bărbie”.
// Logică pură: primește punctele MediaPipe și decide. Fără DOM, fără API-uri de Node.
//
// Toate distanțele se măsoară în spațiul pixelilor proporțional: x * aspect, y neschimbat.

export const DEFAULTS = Object.freeze({
  holdMs: 500, // cât trebuie ținut gestul valid până la declanșare
  graceMs: 150, // pauză de detecție tolerată fără să se piardă ținerea
  releaseMs: 300, // cât trebuie eliberat gestul înainte de o nouă declanșare
  extendedRatio: 1.15, // deget întins: dist(încheietură, vârf) > ratio * dist(încheietură, PIP)
  curledRatio: 1.05, // deget strâns: dist(încheietură, vârf) < ratio * dist(încheietură, PIP)
  tipsTogetherRatio: 0.35, // vârfurile 8 și 12 lipite: dist(8, 12) < ratio * mărimea palmei
  foreheadUp: 0.9, // centrul zonei frunții, în distanțe-între-ochi deasupra mijlocului ochilor
  foreheadHalfWidth: 1.3, // semiaxa zonei pe direcția ochilor, în distanțe-între-ochi
  foreheadHalfHeight: 0.8, // semiaxa zonei pe direcția „sus”, în distanțe-între-ochi
  middleOptional: false, // true: mijlociul poate fi și strâns (semnul cu un singur deget ridicat)
  uprightMin: null, // dacă e număr: arătătorul trebuie să arate în sus față de față (cosinusul unghiului, cel puțin atât)
});

const WRIST = 0;
const INDEX_MCP = 5;
const INDEX_PIP = 6;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_PIP = 10;
const MIDDLE_TIP = 12;
const RING_PIP = 14;
const RING_TIP = 16;
const PINKY_PIP = 18;
const PINKY_TIP = 20;
const HAND_POINTS = 21;

const toPx = (p, aspect) => ({ x: p.x * aspect, y: p.y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Dacă mâna face gestul, întoarce mijlocul vârfurilor 8 și 12 (în pixeli proporționali); altfel null.
function handTipsCenter(hand, aspect, o, zone) {
  if (!Array.isArray(hand) || hand.length < HAND_POINTS) return null;
  const p = (i) => toPx(hand[i], aspect);
  const wrist = p(WRIST);
  const extended = (tip, pip) => dist(wrist, p(tip)) > o.extendedRatio * dist(wrist, p(pip));
  const curled = (tip, pip) => dist(wrist, p(tip)) < o.curledRatio * dist(wrist, p(pip));

  if (!extended(INDEX_TIP, INDEX_PIP)) return null;
  if (!curled(RING_TIP, RING_PIP) || !curled(PINKY_TIP, PINKY_PIP)) return null;
  const tipIndex = p(INDEX_TIP);
  if (typeof o.uprightMin === 'number') {
    const base = p(INDEX_MCP);
    const len = dist(tipIndex, base);
    if (!zone || !(len > 0)) return null;
    if (((tipIndex.x - base.x) * zone.sx + (tipIndex.y - base.y) * zone.sy) / len < o.uprightMin) return null;
  }
  // mijlociul strâns: semnul cu un singur deget, unde e îngăduit
  if (o.middleOptional && curled(MIDDLE_TIP, MIDDLE_PIP)) return tipIndex;
  if (!extended(MIDDLE_TIP, MIDDLE_PIP)) return null;

  const palm = dist(wrist, p(MIDDLE_MCP));
  const tipMiddle = p(MIDDLE_TIP);
  if (!(dist(tipIndex, tipMiddle) < o.tipsTogetherRatio * palm)) return null;

  return { x: (tipIndex.x + tipMiddle.x) / 2, y: (tipIndex.y + tipMiddle.y) / 2 };
}

// Elipsa zonei gestului (implicit fruntea), orientată după linia ochilor; „sus” merge dinspre gură spre ochi.
// Cu foreheadUp negativ, zona e sub ochi (bărbia).
export function foreheadZone(face, aspect, o = DEFAULTS) {
  if (!face || !face.rightEye || !face.leftEye || !face.mouth) return null;
  const right = toPx(face.rightEye, aspect);
  const left = toPx(face.leftEye, aspect);
  const mouth = toPx(face.mouth, aspect);
  const d = dist(right, left);
  if (!(d > 0)) return null;

  const ux = (left.x - right.x) / d;
  const uy = (left.y - right.y) / d;
  const eyes = { x: (right.x + left.x) / 2, y: (right.y + left.y) / 2 };
  let sx = -uy;
  let sy = ux;
  if (sx * (eyes.x - mouth.x) + sy * (eyes.y - mouth.y) < 0) {
    sx = -sx;
    sy = -sy;
  }
  return {
    cx: eyes.x + sx * o.foreheadUp * d,
    cy: eyes.y + sy * o.foreheadUp * d,
    ux, uy, sx, sy,
    a: o.foreheadHalfWidth * d,
    b: o.foreheadHalfHeight * d,
  };
}

function inZone(zone, pt) {
  const dx = pt.x - zone.cx;
  const dy = pt.y - zone.cy;
  const u = (dx * zone.ux + dy * zone.uy) / zone.a;
  const v = (dx * zone.sx + dy * zone.sy) / zone.b;
  return u * u + v * v <= 1;
}

/**
 * Pentru reglaj: spune, pentru fiecare mână, care condiție a gestului e îndeplinită și cu ce cifre.
 * Rapoartele se compară cu pragurile din DEFAULTS.
 */
export function diagnose(frame, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const zone = foreheadZone(frame.face, frame.aspect, o);
  const round = (v) => Math.round(v * 100) / 100;
  const hands = [];
  for (const hand of Array.isArray(frame.hands) ? frame.hands : []) {
    if (!Array.isArray(hand) || hand.length < HAND_POINTS) continue;
    const p = (i) => toPx(hand[i], frame.aspect);
    const wrist = p(WRIST);
    const ratio = (tip, pip) => dist(wrist, p(tip)) / (dist(wrist, p(pip)) || 1e-9);
    const index = ratio(INDEX_TIP, INDEX_PIP);
    const middle = ratio(MIDDLE_TIP, MIDDLE_PIP);
    const ring = ratio(RING_TIP, RING_PIP);
    const pinky = ratio(PINKY_TIP, PINKY_PIP);
    const tips = dist(p(INDEX_TIP), p(MIDDLE_TIP)) / (dist(wrist, p(MIDDLE_MCP)) || 1e-9);
    const made = handTipsCenter(hand, frame.aspect, o, zone);
    const a = p(INDEX_TIP);
    const b = made || p(MIDDLE_TIP);
    hands.push({
      pose: !!made,
      indexExtended: index > o.extendedRatio,
      middleExtended: middle > o.extendedRatio,
      ringCurled: ring < o.curledRatio,
      pinkyCurled: pinky < o.curledRatio,
      tipsTogether: tips < o.tipsTogetherRatio,
      inZone: zone ? inZone(zone, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) : false,
      index: round(index), middle: round(middle), ring: round(ring), pinky: round(pinky), tips: round(tips),
    });
  }
  return { face: !!zone, hands };
}

export function createGestureDetector(options = {}) {
  const o = { ...DEFAULTS, ...options };
  let armed;
  let holdStart;
  let lastValid;

  function reset() {
    armed = true; // false după o declanșare, până la eliberarea gestului
    holdStart = null; // momentul primului cadru valid din ținerea curentă
    lastValid = null; // momentul ultimului cadru valid
  }
  reset();

  function poseOf(frame) {
    const zone = foreheadZone(frame.face, frame.aspect, o);
    if (!zone || !Array.isArray(frame.hands)) return null;
    for (const hand of frame.hands) {
      const tips = handTipsCenter(hand, frame.aspect, o, zone);
      // întoarce vârfurile în coordonate normalizate, ca la intrare
      if (tips && inZone(zone, tips)) return { x: tips.x / frame.aspect, y: tips.y };
    }
    return null;
  }

  function update(frame) {
    const t = frame.t;
    // apelantul poate lărgi pauza îngăduită când cadrele vin rar (calculator lent)
    const grace = Math.max(o.graceMs, frame.graceMs || 0);
    const tip = poseOf(frame);
    if (tip) {
      if (!armed) {
        if (lastValid !== null && t - lastValid >= o.releaseMs) {
          armed = true;
          holdStart = null;
        } else {
          lastValid = t;
          return { pose: true, progress: 1, triggered: false, tip };
        }
      }
      if (holdStart === null || t - lastValid > grace) holdStart = t;
      lastValid = t;
      const elapsed = t - holdStart;
      if (elapsed >= o.holdMs) {
        armed = false;
        holdStart = null;
        return { pose: true, progress: 1, triggered: true, tip };
      }
      return { pose: true, progress: clamp01(elapsed / o.holdMs), triggered: false, tip };
    }

    if (armed && holdStart !== null && t - lastValid > grace) holdStart = null;
    const progress = armed && holdStart !== null ? clamp01((lastValid - holdStart) / o.holdMs) : 0;
    return { pose: false, progress, triggered: false, tip: null };
  }

  return { update, reset };
}
