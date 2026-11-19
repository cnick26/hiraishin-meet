import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCrop, blendCrop, plausible, IDENTITY } from '../../extension/src/core/crop.js';

const face = (cx, cy, size) => ({
  rightEye: { x: cx - 0.3 * size, y: cy - 0.2 * size },
  leftEye: { x: cx + 0.3 * size, y: cy - 0.2 * size },
  nose: { x: cx, y: cy + 0.05 * size },
  mouth: { x: cx + 0.01 * size, y: cy + 0.35 * size },
});
const through = (f, c) => Object.fromEntries(Object.entries(f).map(([k, p]) => [k, { x: (p.x - c.ox) * c.s, y: (p.y - c.oy) * c.s }]));
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} față de ${b}`);

test('aceeași față în ambele imagini: nicio decupare', () => {
  const f = face(0.5, 0.3, 0.2);
  const c = fitCrop(f, f);
  near(c.s, 1, 1e-9, 's'); near(c.ox, 0, 1e-9, 'ox'); near(c.oy, 0, 1e-9, 'oy');
});

test('decuparea măsurată pe Meet (mărire 1,28, de la 2,5% și 10%) e regăsită', () => {
  const truth = { s: 1.28, ox: 0.025, oy: 0.10 };
  const f = face(0.45, 0.35, 0.18);
  const c = fitCrop(f, through(f, truth));
  near(c.s, truth.s, 1e-9, 's'); near(c.ox, truth.ox, 1e-9, 'ox'); near(c.oy, truth.oy, 1e-9, 'oy');
});

test('punctele feței tremură cu un pixel-doi: decuparea iese aproape', () => {
  const truth = { s: 1.4, ox: 0.2, oy: 0.12 };
  const f = face(0.55, 0.4, 0.2);
  const seen = through(f, truth);
  seen.nose = { x: seen.nose.x + 0.002, y: seen.nose.y - 0.002 };
  seen.leftEye = { x: seen.leftEye.x - 0.002, y: seen.leftEye.y + 0.001 };
  const c = fitCrop(f, seen);
  near(c.s, truth.s, 0.03, 's'); near(c.ox, truth.ox, 0.012, 'ox'); near(c.oy, truth.oy, 0.012, 'oy');
});

test('fără față, cu puncte lipsă sau cu o potrivire fără sens: null', () => {
  const f = face(0.5, 0.3, 0.2);
  assert.equal(fitCrop(null, f), null);
  assert.equal(fitCrop(f, { ...f, mouth: undefined }), null);
  const dot = { rightEye: { x: 0.5, y: 0.5 }, leftEye: { x: 0.5, y: 0.5 }, nose: { x: 0.5, y: 0.5 }, mouth: { x: 0.5, y: 0.5 } };
  assert.equal(fitCrop(dot, dot), null);
  // altă față, de trei ori mai mică în ieșire decât în cameră: pagina nu micșorează
  assert.equal(fitCrop(f, face(0.5, 0.3, 0.06)), null);
  // fereastră care ar ieși mult din cadru
  assert.equal(plausible({ s: 1.3, ox: 0.6, oy: 0.1 }), false);
});

test('măsurători apropiate se netezesc, una depărtată înlocuiește', () => {
  const prev = { s: 1.28, ox: 0.03, oy: 0.10 };
  const close = blendCrop(prev, { s: 1.30, ox: 0.04, oy: 0.10 });
  assert.ok(close.s > 1.28 && close.s < 1.30 && close.ox > 0.03 && close.ox < 0.04);
  const far = blendCrop(prev, { s: 1.28, ox: 0.15, oy: 0.10 });
  near(far.ox, 0.15, 1e-9, 'ox');
  assert.deepEqual(blendCrop(null, { s: 1.01, ox: 0.004, oy: -0.003 }), { ...IDENTITY });
  assert.equal(blendCrop(prev, { s: 9, ox: 0, oy: 0 }), prev);
});
