// Skin-urile efectului: ce poate alege omul în fereastra extensiei. Date pure, fără DOM.
// Cronologia fiecăruia e în timeline.js, iar desenul în render.js (ciorile, în crows.js; spirala, în kamui.js).

export const DEFAULT_SKIN = 'flash';

export const SKINS = Object.freeze({
  flash: Object.freeze({
    outMs: 700,
    inMs: 700,
    tipGlow: true,   // cât se ține semnul, la vârful degetelor se adună lumină
    needsFace: false,   // efectul se leagă de ochi și de gură: fața se caută de aproape la fiecare cadru al lui
    // culorile luminilor, de la miez spre margine
    palette: Object.freeze({ hot: [1.0, 0.97, 0.78], mid: [1.0, 0.82, 0.18], edge: [1.0, 0.55, 0.08] }),
    // gestul care îl pornește: opțiuni pentru core/gesture.js (gol = două degete lipite la frunte)
    gesture: Object.freeze({}),
    gestureText: 'Two fingers to your forehead',
    gestureHint: 'hold index + middle fingers together at your forehead for 0.5s. Repeat to return.',
  }),
  crows: Object.freeze({
    outMs: 3900,
    inMs: 3600,
    tipGlow: false,
    needsFace: true,
    palette: Object.freeze({ hot: [1.0, 0.62, 0.55], mid: [0.9, 0.06, 0.08], edge: [0.5, 0.0, 0.04] }),
    // semnul: arătătorul (cu mijlociul lipit sau strâns) ridicat drept în fața pieptului, cu vârful sub gât.
    // Văzut din lateral, degetul mic strâns iese pe la 1,04: pragul e mai larg decât la frunte.
    gesture: Object.freeze({ foreheadUp: -3.4, foreheadHalfWidth: 1.4, foreheadHalfHeight: 1.1, middleOptional: true, uprightMin: 0.8, curledRatio: 1.15 }),
    gestureText: 'One or two fingers upright in front of your chest',
    gestureHint: 'hold your index finger (middle finger may join it) upright in front of your upper chest, for 0.5s. Repeat to return.',
  }),
  kamui: Object.freeze({
    outMs: 2700,
    inMs: 2300,
    tipGlow: false,
    needsFace: true,
    palette: Object.freeze({ hot: [1.0, 0.62, 0.55], mid: [0.9, 0.06, 0.08], edge: [0.5, 0.0, 0.04] }),
    // aceleași două degete ca la frunte, dar duse la ochi (oricare: trage celălalt) sau la tâmpla de lângă el
    gesture: Object.freeze({ foreheadUp: 0, foreheadHalfWidth: 1.9, foreheadHalfHeight: 0.75 }),
    gestureText: 'Two fingers to your eye',
    gestureHint: 'hold index + middle fingers together beside one eye for 0.5s: the other eye pulls you in. Repeat to return.',
  }),
});

/** Un skin necunoscut (setare lipsă sau scrisă de altă versiune) înseamnă cel implicit. */
export function skinId(value) {
  return typeof value === 'string' && Object.hasOwn(SKINS, value) ? value : DEFAULT_SKIN;
}
