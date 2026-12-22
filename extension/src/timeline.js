// Cronologia efectului: din starea curentă și timpul scurs în tranziție
// scoate parametrii pe care îi desenează shaderul. Funcție pură, fără DOM.

import { DEFAULT_SKIN, SKINS } from './skins.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
const smooth = (t, a, b) => {
  const x = ramp(t, a, b);
  return x * x * (3 - 2 * x);
};
const easeIn = (x) => x * x * x;
const easeOut = (x) => 1 - (1 - x) * (1 - x) * (1 - x);

export const EFFECT_MS = { out: SKINS[DEFAULT_SKIN].outMs, in: SKINS[DEFAULT_SKIN].inMs };

const REST_PRESENT = Object.freeze({
  plateMix: 0, personOpacity: 1, squeeze: 0, tint: 0, flash: 0,
  beam: 0, beamWidth: 0.02, ringRadius: 0, ringIntensity: 0,
  sparkTime: 0, sparkIntensity: 0,
  // doar pentru skin-ul cu ciori: cât de neagră e silueta, cât s-au înnegrit ochii și gura, cât s-a
  // deschis gura, cât s-au căscat ochii, ceasul ruperii, stolul
  ink: 0, melt: 0, push: 0, gape: [0, 0], dissolve: 0, flockTime: 0, flock: 0,
  // doar pentru Kamui (kamui.js): 1 = desenează el; ceasul lui (0 = omul întreg, 1 = a intrat tot), vântul, cât s-a
  // trecut de la peretele din cameră la fotografia lui
  warp: 0, clock: 0, wind: 0, wall: 0,
});
const REST_ABSENT = Object.freeze({ ...REST_PRESENT, plateMix: 1, personOpacity: 0 });

function vanishing(t) {
  const beamUp = smooth(t, 60, 180);
  const beamDown = 1 - easeOut(ramp(t, 240, 500));
  const ringT = ramp(t, 150, 650);
  const sparkT = ramp(t, 160, 700);
  return {
    plateMix: smooth(t, 0, 60),
    personOpacity: 1 - smooth(t, 170, 215),
    squeeze: easeIn(ramp(t, 70, 200)),
    tint: smooth(t, 0, 90),
    flash: Math.min(ramp(t, 0, 80), 1 - easeOut(ramp(t, 80, 430))),
    beam: beamUp * beamDown,
    beamWidth: 0.03 - 0.026 * smooth(t, 150, 480),
    ringRadius: 0.05 + 0.9 * easeOut(ringT),
    ringIntensity: t < 150 ? 0 : 0.9 * (1 - ringT) * (1 - ringT),
    sparkTime: sparkT,
    sparkIntensity: t < 160 ? 0 : 1,
  };
}

function returning(t) {
  const ringT = ramp(t, 0, 380);
  const beamUp = smooth(t, 150, 350);
  const beamDown = 1 - easeOut(ramp(t, 420, 620));
  return {
    plateMix: 1 - smooth(t, 600, 680),
    personOpacity: smooth(t, 370, 410),
    squeeze: 1 - easeOut(ramp(t, 380, 540)),
    tint: 1 - smooth(t, 450, 650),
    flash: Math.min(smooth(t, 300, 400), 1 - easeOut(ramp(t, 400, 700))),
    beam: beamUp * beamDown,
    beamWidth: 0.004 + 0.026 * smooth(t, 380, 560),
    ringRadius: 0.05 + 0.9 * (1 - easeIn(ringT)),
    ringIntensity: t >= 380 ? 0 : 0.9 * ringT * ringT,
    // scânteile se adună spre siluetă: aceeași mișcare, cu timpul întors
    sparkTime: 1 - ramp(t, 0, 380),
    sparkIntensity: t >= 380 ? 0 : smooth(t, 0, 80),
  };
}

// Ciorile, pe timpii din clip (crows.js): prima își face loc prin gură, apoi a doua și cele din ochi, fără să miște
// capul, apoi ies și din trup, iar omul se rupe în fâșii, din găurile lor. Negru se face numai pe unde iese o cioară.
function crowsOut(t) {
  const total = SKINS.crows.outMs;
  return {
    ...REST_PRESENT,
    plateMix: t > 0 ? 1 : 0,   // golul se vede doar unde s-a rupt omul: până atunci cadrul camerei rămâne neatins
    melt: t > 0 ? 1 : 0,
    push: 0.75 * smooth(t, 500, 860) + 0.25 * smooth(t, 1300, 1700),
    gape: [smooth(t, 1450, 1850), smooth(t, 1770, 2170)],   // ochiul din stânga imaginii, apoi celălalt
    dissolve: t < 300 ? 0 : ramp(t, 0, total),
    personOpacity: t < total - 60 ? 1 : 0,
    flockTime: ramp(t, 0, total),
    flock: t < 400 || t >= total ? 0 : 1,
  };
}

// Întoarcerea e același film dat înapoi, puțin mai repede; în render.js păsările sunt întoarse, ca să
// intre în om cu capul înainte.
function crowsIn(t) {
  const { outMs, inMs } = SKINS.crows;
  // doar ruptura merge înainte și aici: omul se reface din locurile în care intră ciorile (drawTear, `back`)
  return { ...crowsOut(outMs * (1 - ramp(t, 0, inMs))), dissolve: t < 0.95 * inMs ? ramp(t, 0, inMs) : 0 };
}

// Kamui: ochiul trage întâi vântul, apoi hainele în fâșii, cu tot cu cap (kamui.js). Întoarcerea e același film dat
// înapoi, puțin mai repede.
function kamuiAt(t, total) {
  const clock = ramp(t, 0, total);
  return {
    ...REST_PRESENT,
    plateMix: t > 0 ? 1 : 0,
    personOpacity: t < 0.98 * total ? 1 : 0,
    warp: t > 0 && t < total ? 1 : 0,
    clock,
    wind: smooth(clock, 0, 0.32) * (1 - smooth(clock, 0.88, 1)),
    wall: smooth(clock, 0, 0.08),
  };
}
const kamuiOut = (t) => kamuiAt(t, SKINS.kamui.outMs);
const kamuiIn = (t) => kamuiAt(SKINS.kamui.outMs * (1 - ramp(t, 0, SKINS.kamui.inMs)), SKINS.kamui.outMs);

const TRANSITIONS = {
  flash: { out: vanishing, in: returning },
  crows: { out: crowsOut, in: crowsIn },
  kamui: { out: kamuiOut, in: kamuiIn },
};

/**
 * @param {'present'|'vanishing'|'absent'|'returning'} state
 * @param {number} ms timpul scurs în tranziție (ignorat în stările de repaus)
 * @param {string} skin unul din skins.js
 */
export function effectParams(state, ms, skin = DEFAULT_SKIN) {
  const make = TRANSITIONS[skin] || TRANSITIONS[DEFAULT_SKIN];
  switch (state) {
    case 'vanishing': return { ...REST_PRESENT, ...make.out(Math.max(0, ms)) };
    case 'returning': return { ...REST_PRESENT, ...make.in(Math.max(0, ms)) };
    case 'absent': return { ...REST_ABSENT };
    default: return { ...REST_PRESENT };
  }
}
