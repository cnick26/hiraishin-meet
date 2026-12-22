import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEffectState } from '../../extension/src/core/states.js';

const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

function expectTick(effect, t, { state, phase, personOpacity, flash }) {
  const r = effect.tick(t);
  assert.equal(r.state, state, `stare la ${t} ms`);
  near(r.phase, phase, `phase la ${t} ms`);
  near(r.personOpacity, personOpacity, `personOpacity la ${t} ms`);
  near(r.flash, flash, `flash la ${t} ms`);
}

test('secvența completă present, vanishing, absent, returning, present', () => {
  const effect = createEffectState();

  assert.equal(effect.trigger(1000), true);
  assert.equal(effect.state, 'vanishing');
  expectTick(effect, 1000, { state: 'vanishing', phase: 0, personOpacity: 1, flash: 0 });
  expectTick(effect, 1040, { state: 'vanishing', phase: 40 / 700, personOpacity: 1, flash: 0.5 });
  expectTick(effect, 1080, { state: 'vanishing', phase: 80 / 700, personOpacity: 1 - 20 / 140, flash: 1 });
  expectTick(effect, 1130, {
    state: 'vanishing',
    phase: 130 / 700,
    personOpacity: 0.5,
    flash: 1 - 50 / 370,
  });
  expectTick(effect, 1200, { state: 'vanishing', phase: 200 / 700, personOpacity: 0, flash: 1 - 120 / 370 });
  expectTick(effect, 1450, { state: 'vanishing', phase: 450 / 700, personOpacity: 0, flash: 0 });
  expectTick(effect, 1600, { state: 'vanishing', phase: 600 / 700, personOpacity: 0, flash: 0 });
  expectTick(effect, 1700, { state: 'absent', phase: 0, personOpacity: 0, flash: 0 });
  assert.equal(effect.state, 'absent');

  assert.equal(effect.trigger(5000), true);
  assert.equal(effect.state, 'returning');
  expectTick(effect, 5000, { state: 'returning', phase: 0, personOpacity: 0, flash: 0 });
  expectTick(effect, 5080, { state: 'returning', phase: 80 / 700, personOpacity: 20 / 140, flash: 1 });
  expectTick(effect, 5130, { state: 'returning', phase: 130 / 700, personOpacity: 0.5, flash: 1 - 50 / 370 });
  expectTick(effect, 5200, { state: 'returning', phase: 200 / 700, personOpacity: 1, flash: 1 - 120 / 370 });
  expectTick(effect, 5450, { state: 'returning', phase: 450 / 700, personOpacity: 1, flash: 0 });
  expectTick(effect, 5700, { state: 'present', phase: 0, personOpacity: 1, flash: 0 });
  assert.equal(effect.state, 'present');
});

test('trigger în vanishing este ignorat și întoarce false', () => {
  const effect = createEffectState();
  effect.trigger(0);
  assert.equal(effect.trigger(300), false);
  expectTick(effect, 400, { state: 'vanishing', phase: 400 / 700, personOpacity: 0, flash: 1 - 320 / 370 });
  expectTick(effect, 700, { state: 'absent', phase: 0, personOpacity: 0, flash: 0 });
});

test('trigger în returning este ignorat și întoarce false', () => {
  const effect = createEffectState();
  effect.trigger(0);
  effect.tick(800);
  effect.trigger(1000);
  assert.equal(effect.trigger(1300), false);
  expectTick(effect, 1700, { state: 'present', phase: 0, personOpacity: 1, flash: 0 });
});

test('valorile ies mereu în [0, 1], pe tot parcursul a două cicluri', () => {
  const effect = createEffectState();
  let t = -50;
  for (let cycle = 0; cycle < 4; cycle++) {
    effect.trigger(t);
    for (const end = t + 900; t < end; t += 5) {
      const r = effect.tick(t);
      for (const key of ['phase', 'personOpacity', 'flash']) {
        assert.ok(r[key] >= 0 && r[key] <= 1, `${key}=${r[key]} la ${t} ms, starea ${r.state}`);
      }
    }
  }
  assert.equal(effect.state, 'present');
});

test('reset duce în present din orice stare', () => {
  const effect = createEffectState();
  effect.trigger(0);
  effect.tick(300);
  effect.reset();
  assert.equal(effect.state, 'present');
  expectTick(effect, 300, { state: 'present', phase: 0, personOpacity: 1, flash: 0 });

  effect.trigger(1000);
  effect.tick(1800);
  assert.equal(effect.state, 'absent');
  effect.reset();
  assert.equal(effect.state, 'present');
  assert.equal(effect.trigger(2000), true);
  assert.equal(effect.state, 'vanishing');
});

test('duratele date la trigger țin pentru tranziția aceea', () => {
  const effect = createEffectState();
  effect.trigger(0, { outMs: 1500, inMs: 1200 });
  assert.equal(effect.tick(1499).state, 'vanishing');
  assert.equal(effect.tick(1500).state, 'absent');
  effect.trigger(2000, { outMs: 700, inMs: 700 });
  assert.equal(effect.tick(2699).state, 'returning');
  assert.equal(effect.tick(2700).state, 'present');
});
