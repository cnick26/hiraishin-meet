// Cronologia efectului: din starea curentă și timpul scurs în tranziție
// scoate parametrii pe care îi desenează shaderul. Funcție pură, fără DOM.

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
const smooth = (t, a, b) => {
  const x = ramp(t, a, b);
  return x * x * (3 - 2 * x);
};
const easeIn = (x) => x * x * x;
const easeOut = (x) => 1 - (1 - x) * (1 - x) * (1 - x);

export const EFFECT_MS = { out: 700, in: 700 };

const REST_PRESENT = Object.freeze({
  plateMix: 0, personOpacity: 1, squeeze: 0, tint: 0, flash: 0,
  beam: 0, beamWidth: 0.02, ringRadius: 0, ringIntensity: 0,
  sparkTime: 0, sparkIntensity: 0,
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

/**
 * @param {'present'|'vanishing'|'absent'|'returning'} state
 * @param {number} ms timpul scurs în tranziție (ignorat în stările de repaus)
 */
export function effectParams(state, ms) {
  switch (state) {
    case 'vanishing': return vanishing(Math.max(0, ms));
    case 'returning': return returning(Math.max(0, ms));
    case 'absent': return { ...REST_ABSENT };
    default: return { ...REST_PRESENT };
  }
}
