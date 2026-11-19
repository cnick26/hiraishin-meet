// Desenează iconița extensiei din cod și o scrie ca PNG RGBA în extension/icons/.
// Supraeșantionare 4×, codor PNG propriu (zlib.deflateSync + zlib.crc32).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

const OUT = join(import.meta.dirname, '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];
const SS = 4;

const BG = [0x10, 0x18, 0x28]; // #101828
const YELLOW = [0xff, 0xd1, 0x2e]; // #FFD12E
const CORE = [0xff, 0xf6, 0xcc]; // alb-gălbui

// scânteile: centru, rază (în coordonate 0..1)
const SPARKS = [
  { x: 0.29, y: 0.27, r: 0.06 },
  { x: 0.72, y: 0.4, r: 0.05 },
  { x: 0.31, y: 0.66, r: 0.045 },
  { x: 0.7, y: 0.78, r: 0.065 },
];

const BEAM_TOP = 0.08;
const BEAM_BOTTOM = 0.92;

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// pătrat cu colțuri rotunjite: 1 înăuntru, 0 în afară
function insideRoundedRect(x, y) {
  const r = 0.22;
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0);
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0);
  return dx * dx + dy * dy <= r * r ? 1 : 0;
}

// jumătate din lățimea razei la înălțimea y: lată la mijloc, ascuțită la capete
function beamHalfWidth(y, max) {
  if (y < BEAM_TOP || y > BEAM_BOTTOM) return 0;
  const t = Math.abs((y - 0.5) / ((BEAM_BOTTOM - BEAM_TOP) / 2));
  return max * (1 - t ** 2.2);
}

// culoarea unui punct al desenului, în 0..1; întoarce [r, g, b, a] (a = 0 sau 1)
function sample(x, y) {
  if (!insideRoundedRect(x, y)) return [0, 0, 0, 0];
  let c = BG;

  // strălucire moale în jurul razei
  const dx = x - 0.5;
  const along = 1 - Math.min(1, Math.abs(y - 0.5) / 0.5) ** 2;
  const glow = Math.exp(-((dx / 0.17) ** 2)) * along * 0.5;
  c = mix(c, YELLOW, glow);

  // scântei, în formă de stea cu patru colțuri
  for (const s of SPARKS) {
    const sx = Math.abs(x - s.x) / s.r;
    const sy = Math.abs(y - s.y) / s.r;
    if (sx ** 0.6 + sy ** 0.6 <= 1) c = YELLOW;
  }

  // raza: galbenă, cu miez alb-gălbui
  if (Math.abs(dx) <= beamHalfWidth(y, 0.06)) c = YELLOW;
  if (Math.abs(dx) <= beamHalfWidth(y, 0.024)) c = CORE;

  return [c[0], c[1], c[2], 1];
}

function render(size) {
  const big = size * SS;
  const px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb, ca] = sample((pxl * SS + sx + 0.5) / big, (py * SS + sy + 0.5) / big);
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      }
      const n = SS * SS;
      const o = (py * size + pxl) * 4;
      if (a > 0) {
        px[o] = Math.round(r / a);
        px[o + 1] = Math.round(g / a);
        px[o + 2] = Math.round(b / a);
        px[o + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return px;
}

function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // adâncime de bit
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtru: niciunul
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const size of SIZES) {
  const file = join(OUT, `icon-${size}.png`);
  const png = encodePng(size, render(size));
  writeFileSync(file, png);
  console.log(`${file}  ${png.length} octeți`);
}
