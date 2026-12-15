import test from 'node:test';
import assert from 'node:assert/strict';
import {
  frameMotion, isUsableFrame, comparePhoto, createPhotoHealth, createPhotoTaker, fitPhoto,
} from '../../extension/src/core/photo.js';

const W = 64;
const H = 48;

// o scenă cu dungi verticale late de 8 puncte, în trei culori, plus un gradient pe rânduri
function scene(shift = 0, w = W, h = H) {
  const out = new Uint8Array(w * h * 3);
  const colors = [[60, 90, 140], [150, 120, 80], [90, 160, 110]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = colors[(((x + shift) >> 3) % 3 + 3) % 3];
      const k = (y * w + x) * 3;
      out[k] = c[0] + (y >> 2); out[k + 1] = c[1] + (y >> 2); out[k + 2] = c[2];
    }
  }
  return out;
}
const brighter = (img, k) => Uint8Array.from(img, (v) => Math.min(255, Math.round(v * k)));
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} față de ${b}`);

// mască cu un dreptunghi de „om” (valori mari) în centru
function personMask(x0, y0, x1, y1, w = W, h = H) {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 255;
  return m;
}
const compare = (photo, frame, mask) => comparePhoto({ photo, frame, mask, w: W, h: H });

test('frameMotion: aceeași imagine nu e mișcare, una cu totul alta e', () => {
  const a = scene();
  assert.equal(frameMotion(a, a.slice()), 0);
  assert.equal(frameMotion(a, new Uint8Array(a.length)), 1);
});

test('frameMotion: câte puncte s-au schimbat peste prag', () => {
  const a = new Uint8Array(100 * 3).fill(100);
  const b = a.slice();
  for (let i = 0; i < 10; i++) { b[i * 3] = 200; b[i * 3 + 1] = 200; b[i * 3 + 2] = 200; }
  near(frameMotion(a, b), 0.1, 1e-9, 'zece la sută');
  // o schimbare mică (sub prag) nu se numără
  const c = a.map((v) => v + 5);
  assert.equal(frameMotion(a, c), 0);
});

test('frameMotion: lungimi diferite sau imagine lipsă înseamnă mișcare totală', () => {
  const a = scene();
  assert.equal(frameMotion(a, a.slice(3)), 1);
  assert.equal(frameMotion(null, a), 1);
  assert.equal(frameMotion(a, undefined), 1);
});

test('comparePhoto: aceeași scenă nu s-a schimbat', () => {
  const a = scene();
  const r = compare(a, a.slice(), new Uint8Array(W * H));
  assert.equal(r.ok, true);
  near(r.share, 1, 1e-9, 'share');
  assert.equal(r.changed, 0);
  near(r.gain[0], 1, 1e-9, 'gain r');
});

test('comparePhoto: aceeași scenă cu 20% mai luminoasă: nu s-a schimbat, câștigul e 1,2', () => {
  const a = scene();
  const r = compare(a, brighter(a, 1.2), new Uint8Array(W * H));
  assert.equal(r.ok, true);
  assert.ok(r.changed < 0.01, `changed ${r.changed}`);
  for (const g of r.gain) near(g, 1.2, 0.02, 'gain');
});

test('comparePhoto: scena deplasată cu câteva puncte s-a schimbat mult', () => {
  const a = scene();
  const r = compare(a, scene(4), new Uint8Array(W * H));
  assert.equal(r.ok, true);
  assert.ok(r.changed > 0.3, `changed ${r.changed}`);
});

test('comparePhoto: omul, cu altă culoare decât fotografia, nu contează', () => {
  const photo = scene();
  const frame = photo.slice();
  // „omul”: un dreptunghi în centru, alb în cadru
  for (let y = 16; y < 32; y++) {
    for (let x = 24; x < 40; x++) {
      const k = (y * W + x) * 3;
      frame[k] = 255; frame[k + 1] = 255; frame[k + 2] = 255;
    }
  }
  const r = compare(photo, frame, personMask(24, 16, 40, 32));
  assert.equal(r.ok, true);
  assert.equal(r.changed, 0);
  assert.ok(r.share < 1 && r.share > 0.15, `share ${r.share}`);
  // fără mască, aceeași diferență se vede
  assert.ok(compare(photo, frame, new Uint8Array(W * H)).changed > 0.05);
});

test('comparePhoto: marginea omului e lăsată deoparte (2 celule în jur, și pe diagonală)', () => {
  const photo = scene();
  const frame = photo.slice();
  // o pată cu altă culoare, la o celulă distanță de mască, pe diagonală: nu se vede
  for (let y = 36; y < 44; y++) {
    for (let x = 36; x < 44; x++) {
      const k = (y * W + x) * 3;
      frame[k] = 255; frame[k + 1] = 255; frame[k + 2] = 255;
    }
  }
  // masca ocupă celula (cx 3, cy 3) = puncte 24..31; pata e în celula (4..5, 4..5), la una-două celule pe diagonală
  const near1 = compare(photo, frame, personMask(24, 24, 32, 32));
  assert.equal(near1.ok, true);
  assert.equal(near1.changed, 0);
  // masca departe de pată: pata se vede
  const far = compare(photo, frame, personMask(0, 0, 8, 8));
  assert.equal(far.ok, true);
  assert.ok(far.changed > 0);
});

test('comparePhoto: masca aproape peste tot: nu se poate judeca', () => {
  const a = scene();
  const r = compare(a, scene(4), personMask(0, 0, W, H));
  assert.equal(r.ok, false);
  assert.equal(r.changed, 0);
  assert.deepEqual(r.gain, [1, 1, 1]);
  // rămâne sub 15% fundal vizibil
  const mostly = compare(a, scene(4), personMask(0, 0, W, 40));
  assert.equal(mostly.ok, false);
});

test('comparePhoto: imagini de mărimi care nu se potrivesc: nu se poate judeca', () => {
  const r = comparePhoto({ photo: scene(), frame: scene(0, 32, 24), mask: new Uint8Array(W * H), w: W, h: H });
  assert.equal(r.ok, false);
});

test('createPhotoHealth: o singură măsurare rea nu o strică', () => {
  const h = createPhotoHealth();
  assert.equal(h.update(0, { ok: true, changed: 0.5 }), 'good');
  assert.equal(h.update(700, { ok: true, changed: 0 }), 'good');
  assert.equal(h.drops, 0);
});

test('createPhotoHealth: trei rele în sub 2 s nu o strică', () => {
  const h = createPhotoHealth();
  h.update(0, { ok: true, changed: 0.3 });
  h.update(700, { ok: true, changed: 0.3 });
  assert.equal(h.update(1400, { ok: true, changed: 0.3 }), 'good');
  assert.equal(h.drops, 0);
});

test('createPhotoHealth: trei rele pe peste 2 s o strică, o dată', () => {
  const h = createPhotoHealth();
  h.update(0, { ok: true, changed: 0.3 });
  h.update(1000, { ok: true, changed: 0.3 });
  assert.equal(h.update(2100, { ok: true, changed: 0.3 }), 'stale');
  assert.equal(h.drops, 1);
  // încă rele: rămâne căzută și nu mai numără
  h.update(3000, { ok: true, changed: 0.3 });
  assert.equal(h.state, 'stale');
  assert.equal(h.drops, 1);
});

test('createPhotoHealth: între rele, o măsurare bună sau de mijloc reîncepe șirul', () => {
  const h = createPhotoHealth();
  h.update(0, { ok: true, changed: 0.3 });
  h.update(1000, { ok: true, changed: 0.3 });
  h.update(1500, { ok: true, changed: 0.07 }); // între praguri
  h.update(2200, { ok: true, changed: 0.3 });
  assert.equal(h.update(2900, { ok: true, changed: 0.3 }), 'good');
});

test('createPhotoHealth: își revine după trei măsurători bune la rând', () => {
  const h = createPhotoHealth();
  for (const t of [0, 1000, 2100]) h.update(t, { ok: true, changed: 0.3 });
  assert.equal(h.state, 'stale');
  h.update(3000, { ok: true, changed: 0.01 });
  h.update(3700, { ok: true, changed: 0.01 });
  assert.equal(h.update(4400, { ok: true, changed: 0.2 }), 'stale', 'una rea rupe șirul');
  h.update(5000, { ok: true, changed: 0.01 });
  h.update(5700, { ok: true, changed: 0.01 });
  assert.equal(h.update(6400, { ok: true, changed: 0.01 }), 'good');
  assert.equal(h.drops, 1);
});

test('createPhotoHealth: ok fals nu schimbă nimic', () => {
  const h = createPhotoHealth();
  h.update(0, { ok: true, changed: 0.3 });
  h.update(1000, { ok: true, changed: 0.3 });
  h.update(1500, { ok: false, changed: 0 });
  // șirul de rele nu s-a rupt: a treia rea, peste 2 s de la prima, o strică
  assert.equal(h.update(2100, { ok: true, changed: 0.3 }), 'stale');
  h.update(2200, { ok: false, changed: 0 });
  h.update(2300, { ok: false, changed: 0 });
  h.update(2400, { ok: false, changed: 0 });
  assert.equal(h.state, 'stale');
});

test('createPhotoHealth: reset o face bună, dar păstrează căderile', () => {
  const h = createPhotoHealth();
  for (const t of [0, 1000, 2100]) h.update(t, { ok: true, changed: 0.3 });
  h.reset();
  assert.equal(h.state, 'good');
  assert.equal(h.drops, 1);
  // șirul de rele începe de la zero
  h.update(2200, { ok: true, changed: 0.3 });
  assert.equal(h.update(2300, { ok: true, changed: 0.3 }), 'good');
});

// un cadru gol și liniștit
const still = () => ({ empty: true, motion: 0 });

test('createPhotoTaker: golul liniștit dă snap la 800 ms și commit la 500 ms după el', () => {
  const k = createPhotoTaker();
  assert.equal(k.watching, false);
  assert.equal(k.update(0, still()), null);
  assert.equal(k.watching, true);
  assert.equal(k.update(400, still()), null);
  assert.equal(k.update(799, still()), null);
  assert.equal(k.update(800, still()), 'snap');
  assert.equal(k.update(1000, still()), null);
  assert.equal(k.update(1299, still()), null);
  assert.equal(k.update(1300, still()), 'commit');
});

test('createPhotoTaker: omul reintră înainte de commit: drop', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  assert.equal(k.update(800, still()), 'snap');
  assert.equal(k.update(1100, { empty: false, motion: 0.3 }), 'drop');
  assert.equal(k.watching, false);
  // și fără candidat, un om în cadru nu face nimic
  assert.equal(k.update(1200, { empty: false, motion: 0.3 }), null);
});

test('createPhotoTaker: mișcarea repornește așteptarea de liniște', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  assert.equal(k.update(500, { empty: true, motion: 0.2 }), null);
  assert.equal(k.update(1000, still()), null, 'doar 500 ms de liniște');
  assert.equal(k.update(1299, still()), null);
  assert.equal(k.update(1300, still()), 'snap');
});

test('createPhotoTaker: mișcarea după snap aruncă candidatul', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  assert.equal(k.update(800, still()), 'snap');
  assert.equal(k.update(1000, { empty: true, motion: 0.2 }), 'drop');
  assert.equal(k.update(1500, still()), null);
  assert.equal(k.update(1800, still()), 'snap', '800 ms de liniște de la mișcare');
});

test('createPhotoTaker: după 3 s de gol mișcarea din fundal nu mai blochează', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  // un televizor în fundal: mișcare la fiecare cadru
  let got = null;
  for (let t = 100; t < 3000; t += 100) {
    const r = k.update(t, { empty: true, motion: 0.2 });
    assert.notEqual(r, 'snap', `fără snap înainte de 3 s (t=${t})`);
    if (r) got = r;
  }
  assert.equal(got, null);
  assert.equal(k.update(3000, { empty: true, motion: 0.2 }), 'snap');
  // candidatul nu e aruncat de mișcare
  assert.equal(k.update(3300, { empty: true, motion: 0.2 }), null);
  assert.equal(k.update(3500, { empty: true, motion: 0.2 }), 'commit');
});

test('createPhotoTaker: cât cadrul rămâne gol, fotografia se împrospătează după retakeMs', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  assert.equal(k.update(800, still()), 'snap');
  assert.equal(k.update(1300, still()), 'commit');
  assert.equal(k.update(1700, still()), null);
  assert.equal(k.update(1799, still()), null);
  assert.equal(k.update(1800, still()), 'snap', 'retakeMs = 1000 de la ultimul snap');
  assert.equal(k.update(2300, still()), 'commit');
});

test('createPhotoTaker: omul iese și intră: șirul golului începe de la zero', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  k.update(500, { empty: false, motion: 0.4 });
  assert.equal(k.update(600, still()), null);
  assert.equal(k.update(1399, still()), null);
  assert.equal(k.update(1400, still()), 'snap');
});

test('createPhotoTaker: reset uită tot', () => {
  const k = createPhotoTaker();
  k.update(0, still());
  k.update(800, still());
  k.reset();
  assert.equal(k.watching, false);
  assert.equal(k.update(900, still()), null);
  assert.equal(k.update(1700, still()), 'snap');
});

test('fitPhoto: același format nu decupează, altul decupează centrat', () => {
  assert.deepEqual(fitPhoto(16 / 9, 16 / 9), [1, 1]);
  assert.deepEqual(fitPhoto(1.78, 1.785), [1, 1]);
  // vederea mai îngustă decât fotografia: se păstrează o fâșie din lățime
  const narrow = fitPhoto(16 / 9, 4 / 3);
  near(narrow[0], (4 / 3) / (16 / 9), 1e-9, 'sx');
  assert.equal(narrow[1], 1);
  // vederea mai lată: se păstrează o fâșie din înălțime
  const wide = fitPhoto(4 / 3, 16 / 9);
  assert.equal(wide[0], 1);
  near(wide[1], (4 / 3) / (16 / 9), 1e-9, 'sy');
});

test('isUsableFrame: refuză cadre negre și uniforme, acceptă o scenă reală', () => {
  assert.equal(isUsableFrame(null), false);
  assert.equal(isUsableFrame(new Uint8Array(W * H * 3)), false);
  assert.equal(isUsableFrame(new Uint8Array(W * H * 3).fill(120)), false);
  assert.equal(isUsableFrame(scene()), true);
});

test('comparePhoto: la mărimea reală (256×144), o mișcare mică de capac nu strică fotografia, una mare da', () => {
  const w = 256, h = 144;
  // dungi late de 32 de puncte, ca muchii reale într-o cameră
  const room = (shift) => {
    const out = new Uint8Array(w * h * 3);
    const colors = [[40, 60, 110], [180, 160, 130], [70, 130, 90]];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = colors[(((x + shift) >> 5) % 3 + 3) % 3];
        const k = (y * w + x) * 3;
        out[k] = c[0]; out[k + 1] = c[1]; out[k + 2] = c[2];
      }
    }
    return out;
  };
  const emptyMask = new Uint8Array(w * h);
  const smallBump = comparePhoto({ photo: room(0), frame: room(2), mask: emptyMask, w, h });
  assert.equal(smallBump.ok, true);
  assert.ok(smallBump.changed < 0.02, `deplasarea de 2 puncte trebuie absorbită: ${smallBump.changed}`);
  const bigMove = comparePhoto({ photo: room(0), frame: room(16), mask: emptyMask, w, h });
  assert.equal(bigMove.ok, true);
  assert.ok(bigMove.changed > 0.25, `deplasarea mare trebuie prinsă: ${bigMove.changed}`);
});
