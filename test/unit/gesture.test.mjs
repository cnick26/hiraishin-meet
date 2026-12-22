import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGestureDetector } from '../../extension/src/core/gesture.js';
import { SKINS } from '../../extension/src/skins.js';
import { RIGHT, freeEye } from '../../extension/src/kamui.js';
import { makeHand, makeFace, facePoint, simulate, triggerTimes } from './fixtures.mjs';

const FACE = { x: 0.5, y: 0.55, eyeDist: 0.1, tilt: 0, aspect: 16 / 9 };

// Mâna cu vârfurile în punctul (along, up) față de ochi, mărime proporțională cu fața.
function handAt(face, along, up, opts = {}) {
  const p = facePoint(face, along, up);
  return makeHand({
    x: p.x,
    y: p.y,
    size: 1.6 * face.eyeDist,
    rotation: face.tilt,
    aspect: face.aspect,
    ...opts,
  });
}

const FOREHEAD = 0.9;

// Scenariu simplu: mâna (sau nimic) pe față, timp de durationMs.
function hold(face, along, up, handOpts, durationMs, extra = {}) {
  const detector = createGestureDetector();
  return simulate(
    detector,
    () => ({ hands: [handAt(face, along, up, handOpts)], face: makeFace(face) }),
    { durationMs, aspect: face.aspect, ...extra },
  );
}

test('două degete lipite la frunte, ținute 600 ms la 30 cadre/s, dau exact un triggered', () => {
  const results = hold(FACE, 0, FOREHEAD, {}, 600);
  assert.equal(triggerTimes(results).length, 1);
  const fired = results.find((r) => r.triggered);
  assert.equal(fired.progress, 1);
  assert.ok(fired.t >= 500, `declanșat prea devreme: ${fired.t}`);
});

test('gestul ținut doar 300 ms nu declanșează', () => {
  const results = hold(FACE, 0, FOREHEAD, {}, 300);
  assert.ok(results.some((r) => r.pose), 'gestul ar trebui recunoscut în cadre');
  assert.equal(triggerTimes(results).length, 0);
});

test('mâna trecută prin fața feței în ~400 ms, mișcându-se continuu, nu declanșează', () => {
  const detector = createGestureDetector();
  const results = simulate(
    detector,
    (ms) => ({
      hands: [handAt(FACE, -1.6 + (3.2 * ms) / 400, FOREHEAD)],
      face: makeFace(FACE),
    }),
    { durationMs: 400 },
  );
  assert.ok(results.some((r) => r.pose), 'mâna ar trebui să intre în zona frunții');
  assert.equal(triggerTimes(results).length, 0);
});

test('gestul lângă față, la nivelul urechii, ținut 1 s, nu declanșează', () => {
  const results = hold(FACE, 1.8, 0, {}, 1000);
  assert.equal(results.filter((r) => r.pose).length, 0);
  assert.equal(triggerTimes(results).length, 0);
});

test('un singur deget (arătătorul) la frunte, 1 s, nu declanșează', () => {
  const results = hold(FACE, 0, FOREHEAD, { fingers: { middle: false } }, 1000);
  assert.equal(triggerTimes(results).length, 0);
});

test('două degete depărtate (V) la frunte, 1 s, nu declanșează', () => {
  const results = hold(FACE, 0, FOREHEAD, { tipGap: 0.8 }, 1000);
  assert.equal(triggerTimes(results).length, 0);
});

test('gestul pe bărbie, sub gură, ținut 1 s, nu declanșează', () => {
  const results = hold(FACE, 0, -1.7, {}, 1000);
  assert.equal(triggerTimes(results).length, 0);
});

test('pumnul la frunte, 1 s, nu declanșează', () => {
  const results = hold(FACE, 0, FOREHEAD, { fingers: { index: false, middle: false } }, 1000);
  assert.equal(triggerTimes(results).length, 0);
});

test('palma deschisă la frunte, 1 s, nu declanșează', () => {
  const results = hold(
    FACE,
    0,
    FOREHEAD,
    { fingers: { thumb: true, ring: true, pinky: true } },
    1000,
  );
  assert.equal(triggerTimes(results).length, 0);
});

test('fără față detectată, gestul în locul frunții nu declanșează', () => {
  const detector = createGestureDetector();
  const results = simulate(
    detector,
    () => ({ hands: [handAt(FACE, 0, FOREHEAD)], face: null }),
    { durationMs: 1000 },
  );
  assert.equal(results.filter((r) => r.pose).length, 0);
  assert.equal(triggerTimes(results).length, 0);
});

// Mâna lipsește între pauseFrom și pauseTo (ms).
function holdWithPause(pauseFrom, pauseTo, durationMs) {
  const detector = createGestureDetector();
  return simulate(
    detector,
    (ms) => ({
      hands: ms >= pauseFrom && ms < pauseTo ? [] : [handAt(FACE, 0, FOREHEAD)],
      face: makeFace(FACE),
    }),
    { durationMs },
  );
}

test('o pauză de detecție de 100 ms la mijlocul ținerii tot declanșează', () => {
  const results = holdWithPause(300, 400, 1000);
  assert.equal(results.filter((r) => !r.pose).length, 3, 'pauza ar trebui să aibă 3 cadre');
  const times = triggerTimes(results);
  assert.equal(times.length, 1);
  assert.ok(times[0] < 800, `ar fi trebuit să declanșeze devreme, a declanșat la ${times[0]}`);
});

test('o pauză de detecție de 400 ms resetează ținerea, care începe din nou', () => {
  const results = holdWithPause(300, 700, 1500);
  const times = triggerTimes(results);
  assert.equal(times.length, 1);
  // Ținerea reîncepe la ~700 ms, deci declanșarea nu poate veni înainte de ~1200 ms.
  assert.ok(times[0] >= 1200, `declanșat prea devreme: ${times[0]}`);
});

test('ținut continuu 3 s, dă un singur triggered', () => {
  const results = hold(FACE, 0, FOREHEAD, {}, 3000);
  assert.equal(triggerTimes(results).length, 1);
});

test('eliberat 400 ms și ținut iar 600 ms, dă al doilea triggered', () => {
  const detector = createGestureDetector();
  const results = simulate(
    detector,
    (ms) => ({
      hands: ms >= 1000 && ms < 1400 ? [] : [handAt(FACE, 0, FOREHEAD)],
      face: makeFace(FACE),
    }),
    { durationMs: 2000 },
  );
  const times = triggerTimes(results);
  assert.equal(times.length, 2);
  assert.ok(times[1] >= 1400 + 500, `al doilea declanșat prea devreme: ${times[1]}`);
});

test('cap înclinat 20° (în ambele sensuri) declanșează', () => {
  for (const tilt of [20, -20]) {
    const results = hold({ ...FACE, tilt }, 0, FOREHEAD, {}, 600);
    assert.equal(triggerTimes(results).length, 1, `tilt ${tilt}`);
  }
});

test('mâna stângă, oglindită, declanșează', () => {
  const results = hold(FACE, 0, FOREHEAD, { mirror: true, fingers: { thumb: true } }, 600);
  assert.equal(triggerTimes(results).length, 1);
});

test('față mică, departe de cameră, declanșează', () => {
  const results = hold({ ...FACE, eyeDist: 0.03 }, 0, FOREHEAD, {}, 600);
  assert.equal(triggerTimes(results).length, 1);
});

test('cadru 16:9 declanșează', () => {
  const results = hold({ ...FACE, aspect: 16 / 9 }, 0, FOREHEAD, {}, 600);
  assert.equal(triggerTimes(results).length, 1);
});

test('cadru 4:3 declanșează', () => {
  const results = hold({ ...FACE, aspect: 4 / 3 }, 0, FOREHEAD, {}, 600);
  assert.equal(triggerTimes(results).length, 1);
});

function slowTriggers(graceMs) {
  const detector = createGestureDetector();
  let triggers = 0;
  for (let t = 0; t <= 1000; t += 200) {
    const frame = { t, aspect: FACE.aspect, hands: [handAt(FACE, 0, FOREHEAD)], face: makeFace(FACE) };
    if (graceMs) frame.graceMs = graceMs;
    if (detector.update(frame).triggered) triggers++;
  }
  return triggers;
}

test('pe un calculator lent (un cadru la 200 ms), cu pauza îngăduită lărgită de apelant, gestul tot declanșează', () => {
  assert.equal(slowTriggers(500), 1);
});

test('același ritm lent, fără pauza lărgită, nu declanșează (de aici nevoia ei)', () => {
  assert.equal(slowTriggers(0), 0);
});

test('reglajul spune care condiție a gestului lipsește', async () => {
  const { diagnose } = await import('../../extension/src/core/gesture.js');
  const frame = (hand) => ({ aspect: FACE.aspect, hands: [hand], face: makeFace(FACE) });
  const good = diagnose(frame(handAt(FACE, 0, FOREHEAD))).hands[0];
  assert.deepEqual(
    [good.indexExtended, good.middleExtended, good.ringCurled, good.pinkyCurled, good.tipsTogether, good.inZone],
    [true, true, true, true, true, true]);
  const chin = diagnose(frame(handAt(FACE, 0, -1.6))).hands[0];
  assert.equal(chin.inZone, false);
  assert.equal(chin.tipsTogether, true);
  assert.equal(diagnose({ aspect: FACE.aspect, hands: [], face: null }).face, false);
});

// ---- semnul skin-ului cu ciori: degetul ridicat drept, în fața pieptului ----

const SEAL = SKINS.crows.gesture;
const CHEST = -3.4;
function holdSeal(along, up, handOpts, options = SEAL) {
  const detector = createGestureDetector(options);
  return simulate(detector, () => ({ hands: [handAt(FACE, along, up, handOpts)], face: makeFace(FACE) }),
    { durationMs: 600, aspect: FACE.aspect });
}

test('semnul ciorilor: un deget ridicat la piept declanșează, cu sau fără mijlociul lipit', () => {
  assert.equal(triggerTimes(holdSeal(0, CHEST, { fingers: { middle: false } })).length, 1);
  assert.equal(triggerTimes(holdSeal(0, CHEST, {})).length, 1);
});

test('semnul ciorilor nu pornește la frunte, cu degetul culcat sau cu palma deschisă', () => {
  assert.equal(triggerTimes(holdSeal(0, FOREHEAD, { fingers: { middle: false } })).length, 0);
  assert.equal(triggerTimes(holdSeal(0, CHEST, { fingers: { middle: false }, rotation: 90 })).length, 0);
  assert.equal(triggerTimes(holdSeal(0, CHEST, { fingers: { ring: true, pinky: true } })).length, 0);
});

test('fiecare skin cu semnul lui: degetul sub bărbie nu pornește fulgerul', () => {
  assert.equal(triggerTimes(holdSeal(0, CHEST, { fingers: { middle: false } }, SKINS.flash.gesture)).length, 0);
  assert.equal(triggerTimes(holdSeal(0, CHEST, {}, SKINS.flash.gesture)).length, 0);
});

// ---- semnul lui Kamui: două degete lipite, la ochi ----

test('semnul lui Kamui: două degete la oricare ochi declanșează, la frunte, la bărbie sau cu un singur deget nu', () => {
  const at = (along, up, handOpts) => triggerTimes(holdSeal(along, up, handOpts, SKINS.kamui.gesture)).length;
  assert.equal(at(0.9, 0), 1);
  assert.equal(at(-0.9, 0), 1);
  assert.equal(at(0, FOREHEAD), 0);
  assert.equal(at(0, -1.6), 0);
  assert.equal(at(0.9, 0, { fingers: { middle: false } }), 0);
  assert.equal(at(0.9, 0, { fingers: { ring: true, pinky: true } }), 0);
});

test('la Kamui trage ochiul liber, nu cel la care sunt duse degetele, cu oricare mână și cu capul înclinat', () => {
  for (const tilt of [-25, 0, 25]) for (const mirror of [false, true]) for (const [along, side] of [[-0.9, -RIGHT], [-0.5, -RIGHT], [0.5, RIGHT], [0.9, RIGHT]]) {
    const spec = { ...FACE, tilt }, face = makeFace(spec);
    const hit = simulate(createGestureDetector(SKINS.kamui.gesture), () => ({ hands: [handAt(spec, along, 0, { mirror })], face }),
      { durationMs: 600, aspect: FACE.aspect }).find((r) => r.triggered);
    assert.ok(hit, `semnul la ${along} (înclinare ${tilt}) nu pornește`);
    assert.equal(freeEye(face, hit.tip, FACE.aspect), side, `degetele la ${along}, înclinare ${tilt}`);
  }
  assert.equal(freeEye(null, { x: 0.6, y: 0.3 }, FACE.aspect), RIGHT);
  assert.equal(freeEye(makeFace(FACE), null, FACE.aspect), RIGHT);
});
