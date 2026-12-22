import test from 'node:test';
import assert from 'node:assert/strict';
import { effectParams, EFFECT_MS } from '../../extension/src/timeline.js';
import { DEFAULT_SKIN, SKINS, skinId } from '../../extension/src/skins.js';
import { CROWS, FLOATS, drawTear, driftOf, faceFrame, makeFlock, steadyFace, torsoOf } from '../../extension/src/crows.js';
import { RIGHT, eyeOf, pullOf } from '../../extension/src/kamui.js';
import { pose } from '../../extension/src/crow3d.js';

const UNIT = ['plateMix', 'personOpacity', 'squeeze', 'tint', 'flash', 'beam', 'ringIntensity', 'sparkTime', 'sparkIntensity'];

test('în repaus, prezent: imaginea camerei rămâne neatinsă', () => {
  const p = effectParams('present', 0);
  assert.equal(p.plateMix, 0);
  assert.equal(p.personOpacity, 1);
  for (const k of ['squeeze', 'tint', 'flash', 'beam', 'ringIntensity', 'sparkIntensity']) assert.equal(p[k], 0, k);
});

test('în repaus, ascuns: se vede doar fundalul, fără nicio lumină', () => {
  const p = effectParams('absent', 0);
  assert.equal(p.plateMix, 1);
  assert.equal(p.personOpacity, 0);
  for (const k of ['flash', 'beam', 'ringIntensity', 'sparkIntensity']) assert.equal(p[k], 0, k);
});

test('toate valorile rămân în [0, 1] pe toată durata ambelor tranziții', () => {
  for (const [state, total] of [['vanishing', EFFECT_MS.out], ['returning', EFFECT_MS.in]]) {
    for (let t = -20; t <= total + 50; t += 5) {
      const p = effectParams(state, t);
      for (const k of UNIT) assert.ok(p[k] >= 0 && p[k] <= 1, `${state} ${k} la ${t} ms = ${p[k]}`);
      assert.ok(p.beamWidth > 0, `${state} beamWidth la ${t} ms`);
      assert.ok(Number.isFinite(p.ringRadius), `${state} ringRadius la ${t} ms`);
    }
  }
});

test('dispariția: pornește din imaginea neatinsă și se termină exact în starea „ascuns”', () => {
  const start = effectParams('vanishing', 0);
  assert.equal(start.plateMix, 0);
  assert.equal(start.personOpacity, 1);
  assert.equal(start.flash, 0);
  const end = effectParams('vanishing', EFFECT_MS.out);
  const rest = effectParams('absent', 0);
  for (const k of ['plateMix', 'personOpacity', 'flash', 'beam', 'ringIntensity']) {
    assert.ok(Math.abs(end[k] - rest[k]) < 1e-9, `${k}: ${end[k]} față de ${rest[k]}`);
  }
});

test('revenirea: pornește din „ascuns” și se termină exact în imaginea neatinsă', () => {
  const start = effectParams('returning', 0);
  assert.equal(start.plateMix, 1);
  assert.equal(start.personOpacity, 0);
  const end = effectParams('returning', EFFECT_MS.in);
  const rest = effectParams('present', 0);
  for (const k of ['plateMix', 'personOpacity', 'squeeze', 'tint', 'flash', 'beam', 'ringIntensity', 'sparkIntensity']) {
    assert.ok(Math.abs(end[k] - rest[k]) < 1e-9, `${k}: ${end[k]} față de ${rest[k]}`);
  }
});

test('omul nu e scos din imagine înainte ca fundalul să fie pus în spatele lui', () => {
  for (let t = 0; t <= EFFECT_MS.out; t += 5) {
    const p = effectParams('vanishing', t);
    if (p.personOpacity < 1 || p.squeeze > 0) assert.equal(p.plateMix, 1, `la ${t} ms`);
  }
  for (let t = 0; t <= EFFECT_MS.in; t += 5) {
    const p = effectParams('returning', t);
    if (p.plateMix < 1) {
      assert.equal(p.personOpacity, 1, `la ${t} ms`);
      assert.equal(p.squeeze, 0, `la ${t} ms`);
    }
  }
});

test('fulgerul are un vârf și se stinge', () => {
  const peak = (state, total) => {
    let best = 0;
    for (let t = 0; t <= total; t += 5) best = Math.max(best, effectParams(state, t).flash);
    return best;
  };
  assert.ok(peak('vanishing', EFFECT_MS.out) > 0.9);
  assert.ok(peak('returning', EFFECT_MS.in) > 0.9);
});

const sameAs = (a, b, keys, label) => { for (const k of keys) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${label} ${k}: ${a[k]} față de ${b[k]}`); };

test('fiecare skin: valori în [0, 1], capete lipite de stările de repaus, fundalul pus înaintea rupturii', () => {
  for (const [skin, { outMs, inMs }] of Object.entries(SKINS)) {
    for (const [state, total] of [['vanishing', outMs], ['returning', inMs]]) {
      for (let t = -20; t <= total + 50; t += 5) {
        const p = effectParams(state, t, skin);
        for (const k of [...UNIT, 'ink', 'melt', 'dissolve', 'flockTime', 'flock', 'warp', 'clock', 'wind', 'wall']) assert.ok(p[k] >= 0 && p[k] <= 1, `${skin} ${state} ${k} la ${t} ms = ${p[k]}`);
        if (p.personOpacity < 1 || p.squeeze > 0 || p.dissolve > 0 || p.melt > 0) assert.equal(p.plateMix, 1, `${skin} ${state} la ${t} ms`);
      }
    }
    const shown = ['plateMix', 'personOpacity', 'flash', 'beam', 'ringIntensity', 'flock', 'warp'];
    sameAs(effectParams('vanishing', outMs, skin), effectParams('absent', 0, skin), shown, `${skin} dispariție`);
    sameAs(effectParams('returning', 0, skin), effectParams('absent', 0, skin), shown, `${skin} pornirea revenirii`);
    sameAs(effectParams('returning', inMs, skin), effectParams('present', 0, skin), [...shown, 'tint', 'ink', 'melt', 'dissolve', 'squeeze'], `${skin} revenire`);
  }
});

test('un skin necunoscut cade pe cel implicit', () => {
  for (const bad of [undefined, null, 'toString', 'altceva', 3]) assert.equal(skinId(bad), DEFAULT_SKIN);
  assert.equal(skinId('crows'), 'crows');
});

test('Kamui: ochiul trage tot la plecare, iar întoarcerea e același film dat înapoi, fără salturi', () => {
  const { outMs, inMs } = SKINS.kamui;
  for (const [state, total, way] of [['vanishing', outMs, 1], ['returning', inMs, -1]]) {
    let was = null;
    for (let t = 1; t < total; t += 5) {
      const p = effectParams(state, t, 'kamui');
      assert.equal(p.warp, 1, `${state}: nu desenează Kamui la ${t} ms`);
      if (was) {
        assert.ok(way * (p.clock - was.clock) > 0, `${state}: ceasul stă sau merge înapoi la ${t} ms`);
        for (const k of ['clock', 'wind', 'wall']) assert.ok(Math.abs(p[k] - was[k]) < 0.05, `${state}: ${k} sare la ${t} ms`);
      }
      if (p.personOpacity === 0) assert.ok(p.clock > 0.95, `${state}: omul lipsește la ${t} ms, deși n-a intrat tot`);
      was = p;
    }
  }
  for (const part of [0.1, 0.4, 0.7, 0.95]) {
    const out = effectParams('vanishing', part * outMs, 'kamui'), back = effectParams('returning', (1 - part) * inMs, 'kamui');
    for (const k of ['clock', 'wind', 'wall']) assert.ok(Math.abs(out[k] - back[k]) < 1e-6, `${k} la ${part}`);
  }
});

test('Kamui: trage ochiul cerut (fără degete, cel drept al omului), iar trupul întreg încape în ce trage el', () => {
  const aspect = 16 / 9, bbox = [0.3, 0.1, 0.7, 1];
  const face = faceFrame({ rightEye: { x: 0.47, y: 0.3 }, leftEye: { x: 0.53, y: 0.32 }, mouth: { x: 0.49, y: 0.42 } }, aspect, bbox);
  assert.deepEqual(eyeOf(face), eyeOf(face, RIGHT));
  assert.equal(pullOf(face, bbox, aspect).side, RIGHT);
  for (const [want, x0, y0] of [[RIGHT, 0.47, 0.3], [-RIGHT, 0.53, 0.32]]) {
    const { side, axis, half, reach } = pullOf(face, bbox, aspect, want), eye = eyeOf(face, side);
    assert.ok(Math.hypot(eye[0] - x0 * aspect, eye[1] - y0) < 0.012, `ochiul ${want} e la ${eye}`);
    assert.ok(Math.abs(axis - Math.PI / 2) < 0.2, `trupul e în jos, nu la ${axis}`);
    for (const x of [0.3, 0.7]) {
      assert.ok(reach >= Math.hypot(x * aspect - eye[0], 1 - eye[1]), `ochiul ${want}: colțul de jos ${x} rămâne afară`);
      assert.ok(Math.abs(Math.atan2(1 - eye[1], x * aspect - eye[0]) - axis) < half, `ochiul ${want}: colțul de jos ${x} nu e în evantai`);
    }
  }
});

test('stolul pleacă din siluetă, iar fără siluetă din dreptunghiul persoanei', () => {
  const w = 40, h = 20;
  const mask = new Uint8Array(w * h);
  for (let y = 5; y < 20; y++) for (let x = 10; x < 20; x++) mask[y * w + x] = 255;
  const inBox = (flock, [x0, y0, x1, y1]) => {
    assert.equal(flock.length, CROWS * FLOATS);
    for (let i = 0; i < flock.length; i += FLOATS) {
      const [x, y, delay] = flock.slice(i, i + 3);
      assert.ok(x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= y0 - 1e-6 && y <= y1 + 1e-6, `${x}, ${y}`);
      assert.ok(delay >= 0 && delay <= 1);
    }
  };
  inBox(makeFlock({ mask, w, h, bbox: [0, 0, 1, 1] }), [0.25, 0.25, 0.5, 1]);
  inBox(makeFlock({ mask: new Uint8Array(w * h), w, h, bbox: [0.3, 0.2, 0.7, 1] }), [0.3, 0.2, 0.7, 1]);
});

test('omul se golește numai din locurile ciorilor, nu din colțuri la întâmplare', () => {
  const w = 64, h = 36, bbox = [0.3, 0.1, 0.7, 1], aspect = 16 / 9;
  const mask = new Uint8Array(w * h);
  for (let y = 4; y < h; y++) for (let x = 20; x < 44; x++) mask[y * w + x] = 255;
  for (const back of [false, true, false, true, false, true]) {
    const flock = makeFlock({ mask, w, h, bbox, aspect });
    const tear = drawTear({ flock, bbox, aspect, back });
    const starts = [];
    for (let i = 0; i < flock.length; i += FLOATS) starts.push([flock[i] * aspect * tear.h, flock[i + 1] * tear.h]);
    const byCrow = (x, y) => starts.some(([a, b]) => Math.hypot(a - x - 0.5, b - y - 0.5) < 0.04 * tear.h);
    assert.ok(tear.data.every((t) => t < 1), 'a rămas o bucată care nu se schimbă');
    for (let y = 1; y < tear.h - 1; y++) {
      for (let x = 1; x < tear.w - 1; x++) {
        const k = y * tear.w + x;
        const around = Math.min(tear.data[k - 1], tear.data[k + 1], tear.data[k - tear.w], tear.data[k + tear.w]);
        if (tear.data[k] < around - 1e-6) assert.ok(byCrow(x, y), `gol fără cioară la ${x}, ${y}`);
      }
    }
  }
});

test('ciorile zboară fără salturi, și la plecare, și la întoarcere', () => {
  const step = 1 / 120;
  for (let n = 0; n < 40; n++) {
    for (const [burst, facing] of [[true, 1], [true, -1], [false, 1], [false, -1]]) {
      const bird = { from: [0, 0], size: 0.25, dir: [Math.cos(n), Math.sin(n)], seed: (n * 0.618034) % 1, burst, hold: 0.8 };
      let was = null;
      for (let s = step; s < 2.6; s += step) {
        const { model, flap, force, tuck, neck, tail } = pose(bird, s, facing);
        assert.ok([...model, flap, force, ...tuck, ...neck, ...tail].every(Number.isFinite), `număr stricat la ${s}`);
        if (was) assert.ok(Math.hypot(model[12] - was[12], model[13] - was[13], model[14] - was[14]) < 6 * step, `salt la ${s.toFixed(2)} s`);
        was = model;
      }
    }
  }
});

test('fața urmărită: tremurul se stinge, mișcarea trece fără întârziere', () => {
  const at = (x, y = 0.3) => faceFrame({ rightEye: { x: x - 0.02, y }, leftEye: { x: x + 0.02, y }, mouth: { x, y: y + 0.08 } }, 16 / 9, [0, 0, 1, 1]);
  assert.deepEqual(steadyFace(null, at(0.5)), at(0.5));
  let still = at(0.5), wander = 0;
  for (let i = 0; i < 60; i++) {
    const next = steadyFace(still, at(0.5 + 0.0008 * (i % 2 ? 1 : -1)));
    if (i > 5) wander = Math.max(wander, Math.abs(next.x - still.x));
    still = next;
  }
  assert.ok(wander < 0.0016 * 16 / 9 * 0.6, `tremură cu ${wander}`);
  let moving = at(0.3);
  for (let i = 1; i <= 20; i++) moving = steadyFace(moving, at(0.3 + 0.015 * i));
  assert.ok(Math.abs(moving.x - 0.6 * 16 / 9) < 0.004, `rămâne în urmă cu ${0.6 * 16 / 9 - moving.x}`);
});

test('ciorile merg cu omul: capul după față, trupul după umeri, o mână ridicată nu le trage', () => {
  const w = 256, h = 144, aspect = 16 / 9;
  const scene = (dx, hand = false) => {
    const face = faceFrame({ rightEye: { x: 0.48 + dx, y: 0.3 }, leftEye: { x: 0.52 + dx, y: 0.3 }, mouth: { x: 0.5 + dx, y: 0.38 } }, aspect, [0.3, 0.1, 0.7, 1]);
    const mask = new Uint8Array(w * h);
    for (let y = 70; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs((x + 0.5) / w - 0.5 - dx) < 0.16 || (hand && y < 100 && x > 176 && x < 186)) mask[y * w + x] = 255;
    return { face, torso: torsoOf({ mask, w, h, aspect, face }) };
  };
  const start = scene(0), drift = driftOf(start, scene(0.1));
  assert.ok(Math.abs(drift.head[0] - 0.1 * aspect) < 1e-6 && Math.abs(drift.body[0] - 0.1 * aspect) < 0.01, JSON.stringify(drift));
  assert.ok(Math.abs(driftOf(start, scene(0, true)).body[0]) < 0.03);
  assert.equal(torsoOf({ mask: new Uint8Array(w * h), w, h, aspect, face: start.face }), null);
  assert.ok(Math.abs(driftOf({ ...start, torso: null }, scene(0.1)).body[0] - 0.07 * aspect) < 1e-6);
});
