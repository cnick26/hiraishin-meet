import test from 'node:test';
import assert from 'node:assert/strict';
import { effectParams, EFFECT_MS } from '../../extension/src/timeline.js';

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
