import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCrop, toLuma, createCropTracker, plausible, IDENTITY } from '../../extension/src/core/crop.js';

const W = 256;
const H = 144;
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} față de ${b}`);

// zgomot pseudo-aleator cu sămânță fixă (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Imagine sintetică: sinusoide la mai multe scări cu faze fixe, câteva dreptunghiuri și zgomot netezit.
function texture(seed) {
  const rand = rng(seed);
  const waves = [];
  for (const freq of [2, 5, 11, 23, 41]) {
    for (let k = 0; k < 3; k++) {
      waves.push({ fx: freq * (0.6 + rand()), fy: freq * (0.6 + rand()), px: rand() * 6.28, py: rand() * 6.28, amp: 70 / Math.sqrt(freq) });
    }
  }
  const rects = [];
  for (let k = 0; k < 10; k++) {
    rects.push({ x: rand(), y: rand(), w: 0.04 + 0.15 * rand(), h: 0.04 + 0.15 * rand(), v: (rand() - 0.5) * 120 });
  }
  const img = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const v = (y + 0.5) / H;
      let value = 128;
      for (const q of waves) value += q.amp * Math.sin(6.2832 * q.fx * u + q.px) * Math.cos(6.2832 * q.fy * v + q.py) * 0.5;
      for (const r of rects) if (u >= r.x && u < r.x + r.w && v >= r.y && v < r.y + r.h) value += r.v;
      img[y * W + x] = value;
    }
  }
  // zgomot, apoi netezit cu o medie pe 3x3
  const noise = new Float32Array(W * H);
  for (let i = 0; i < noise.length; i++) noise[i] = (rand() - 0.5) * 60;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += noise[(y + dy) * W + x + dx];
      img[y * W + x] += sum / 9;
    }
  }
  const out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(img[i])));
  return out;
}

// Luminanța din punctul p (0..1) al imaginii, interpolată biliniar.
function sample(img, px, py) {
  const fx = Math.min(Math.max(px * W - 0.5, 0), W - 1.0001);
  const fy = Math.min(Math.max(py * H - 0.5, 0), H - 1.0001);
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const wx = fx - x0, wy = fy - y0;
  const a = img[y0 * W + x0], b = img[y0 * W + x0 + 1], c = img[(y0 + 1) * W + x0], d = img[(y0 + 1) * W + x0 + 1];
  return (a + (b - a) * wx) * (1 - wy) + (c + (d - c) * wx) * wy;
}

// Ce iese din pagină: punctul X al ieșirii vine din p = o + X / s. `after(p, value, i)` poate schimba valoarea.
function through(cam, c, after) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = c.ox + (x + 0.5) / W / c.s;
      const py = c.oy + (y + 0.5) / H / c.s;
      let v = sample(cam, px, py);
      if (after) v = after(px, py, v, y * W + x);
      out[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return out;
}

// omul: o elipsă în centru, în coordonatele camerei
const inPerson = (px, py) => ((px - 0.5) / 0.25) ** 2 + ((py - 0.55) / 0.38) ** 2 <= 1;
function personMask() {
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mask[y * W + x] = inPerson((x + 0.5) / W, (y + 0.5) / H) ? 255 : 0;
  return mask;
}

const cam = texture(7);
const other = texture(99);

function recovers(truth, extra = {}, after = null, out = through(cam, truth, after)) {
  const got = alignCrop({ cam, out, mask: null, w: W, h: H, prev: null, ...extra });
  assert.ok(got, `nicio decupare găsită pentru ${JSON.stringify(truth)}`);
  near(got.s, truth.s, 0.01, 's');
  near(got.ox, truth.ox, 0.004, 'ox');
  near(got.oy, truth.oy, 0.004, 'oy');
  return got;
}

test('toLuma: luminanța din RGB', () => {
  const rgb = Uint8Array.from([255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
  assert.deepEqual([...toLuma(rgb, 5)], [(255 * 256) >> 8, 0, (255 * 77) >> 8, (255 * 150) >> 8, (255 * 29) >> 8]);
});

test('decuparea măsurată pe Meet (mărire 1,28, de la 2,5% și 10%) e regăsită fără ajutor', () => {
  const got = recovers({ s: 1.28, ox: 0.025, oy: 0.10 });
  assert.ok(got.score > 0.95 && got.n >= 200);
});

test('nicio decupare: (1; 0; 0)', () => {
  recovers({ s: 1, ox: 0, oy: 0 });
});

test('o decupare mare: (1,8; 0,3; 0,2)', () => {
  recovers({ s: 1.8, ox: 0.3, oy: 0.2 });
});

test('fundal virtual: în afara omului pagina pune altă imagine, cu masca omul e tot găsit', () => {
  const truth = { s: 1.28, ox: 0.025, oy: 0.10 };
  const out = through(cam, truth, (px, py, v, i) => (inPerson(px, py) ? v : (other[i] * 0.7 + 40)));
  const got = recovers(truth, { mask: personMask() }, null, out);
  assert.ok(got.n >= 200);
});

test('lumina și contrastul schimbate de pagină, plus zgomot mic: decuparea e tot găsită', () => {
  const rand = rng(5);
  recovers({ s: 1.28, ox: 0.025, oy: 0.10 }, {}, (px, py, v) => v * 0.8 + 20 + (rand() - 0.5) * 6);
});

test('urmărire: de la (1,25; 0,03; 0,09) spre adevărul (1,28; 0,025; 0,10)', () => {
  recovers({ s: 1.28, ox: 0.025, oy: 0.10 }, { prev: { s: 1.25, ox: 0.03, oy: 0.09 } });
});

test('urmărire care a pierdut-o de tot: pornește iar de la capăt', () => {
  recovers({ s: 1.8, ox: 0.3, oy: 0.2 }, { prev: { s: 1.1, ox: 0.02, oy: 0.01 } });
});

test('urmărire cu fundal virtual și mască: aceeași decupare', () => {
  const truth = { s: 1.28, ox: 0.025, oy: 0.10 };
  const out = through(cam, truth, (px, py, v, i) => (inPerson(px, py) ? v : other[i]));
  recovers(truth, { mask: personMask(), prev: { s: 1.25, ox: 0.03, oy: 0.09 } }, null, out);
});

test('două imagini fără legătură: null', () => {
  assert.equal(alignCrop({ cam, out: other, mask: null, w: W, h: H, prev: null }), null);
  assert.equal(alignCrop({ cam, out: other, mask: personMask(), w: W, h: H, prev: { s: 1.28, ox: 0.025, oy: 0.1 } }), null);
});

test('o imagine netedă: null', () => {
  const flat = new Uint8Array(W * H).fill(120);
  assert.equal(alignCrop({ cam, out: flat, mask: null, w: W, h: H, prev: null }), null);
  assert.equal(alignCrop({ cam: flat, out: flat, mask: null, w: W, h: H, prev: null }), null);
});

test('imagini lipsă sau de altă mărime: null', () => {
  assert.equal(alignCrop({ cam, out: null, mask: null, w: W, h: H, prev: null }), null);
  assert.equal(alignCrop({ cam, out: cam.subarray(0, 100), mask: null, w: W, h: H, prev: null }), null);
});

test('plausible: refuză ferestrele scoase din cadru', () => {
  assert.equal(plausible({ s: 1.3, ox: 0.6, oy: 0.1 }), false);
  assert.equal(plausible({ s: 1.28, ox: 0.025, oy: 0.1 }), true);
});

test('urmăritorul: o măsurătoare apropiată se ia pe loc, una depărtată așteaptă să fie întărită', () => {
  const t = createCropTracker();
  assert.deepEqual(t.current, { ...IDENTITY });
  // prima măsurătoare e departe de „nicio decupare”: abia a doua, la fel, o face folosită
  assert.deepEqual(t.take({ s: 1.28, ox: 0.025, oy: 0.10 }), { ...IDENTITY });
  assert.deepEqual(t.take({ s: 1.29, ox: 0.027, oy: 0.10 }), { s: 1.29, ox: 0.027, oy: 0.10 });
  // apropiată: pe loc, fără netezire
  assert.deepEqual(t.take({ s: 1.31, ox: 0.035, oy: 0.11 }), { s: 1.31, ox: 0.035, oy: 0.11 });
  // o singură potrivire greșită, departe, nu mută nimic
  assert.deepEqual(t.take({ s: 2.4, ox: 0.4, oy: 0.3 }), { s: 1.31, ox: 0.035, oy: 0.11 });
  assert.deepEqual(t.take({ s: 1.32, ox: 0.036, oy: 0.11 }), { s: 1.32, ox: 0.036, oy: 0.11 });
  // două depărtate care nu se întăresc una pe alta: tot nimic
  t.take({ s: 2.4, ox: 0.4, oy: 0.3 });
  assert.deepEqual(t.take({ s: 1.8, ox: 0.1, oy: 0.3 }), { s: 1.32, ox: 0.036, oy: 0.11 });
  // a doua e întărită de a treia
  assert.deepEqual(t.take({ s: 1.82, ox: 0.11, oy: 0.3 }), { s: 1.82, ox: 0.11, oy: 0.3 });
});

test('urmăritorul: aproape de „nicio decupare” e nicio decupare; ce nu e de crezut e lăsat deoparte', () => {
  const t = createCropTracker();
  assert.deepEqual(t.take({ s: 1.01, ox: 0.004, oy: 0.003 }), { ...IDENTITY });
  assert.deepEqual(t.take({ s: 9, ox: 0, oy: 0 }), { ...IDENTITY });
  t.take({ s: 1.5, ox: 0.1, oy: 0.1 });
  t.take({ s: 1.5, ox: 0.1, oy: 0.1 });
  assert.equal(t.current.s, 1.5);
  t.reset();
  assert.deepEqual(t.current, { ...IDENTITY });
});
