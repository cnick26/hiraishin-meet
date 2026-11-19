// Face dist/dispari-din-cadru-<versiunea>.zip din extension/, fără programul `zip`.
// Aceeași intrare dă aceeași arhivă: fișiere sortate, dată fixă în antete.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import zlib from 'node:zlib';

const ROOT = join(import.meta.dirname, '..');
const EXT = join(ROOT, 'extension');
const DIST = join(ROOT, 'dist');
const TOP = 'dispari-din-cadru';

// 1 ian 2026, 00:00:00 în format DOS
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8'));
} catch (e) {
  console.error(`eroare: nu pot citi extension/manifest.json (${e.message})`);
  process.exit(1);
}
if (!manifest.version) {
  console.error('eroare: manifest.json nu are "version"');
  process.exit(1);
}

// fișierele, fără cele care încep cu punct
function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const entries = walk(EXT)
  .map((p) => ({ path: p, name: `${TOP}/${relative(EXT, p).split('\\').join('/')}` }))
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const locals = [];
const centrals = [];
let offset = 0;
const listing = [];

for (const { path, name } of entries) {
  const data = readFileSync(path);
  const crc = zlib.crc32(data);
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const stored = deflated.length >= data.length;
  const body = stored ? data : deflated;
  const method = stored ? 0 : 8;
  const nameBuf = Buffer.from(name, 'utf8');

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4); // versiune necesară
  lh.writeUInt16LE(0x0800, 6); // nume în UTF-8
  lh.writeUInt16LE(method, 8);
  lh.writeUInt16LE(DOS_TIME, 10);
  lh.writeUInt16LE(DOS_DATE, 12);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(body.length, 18);
  lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26);
  lh.writeUInt16LE(0, 28);
  locals.push(lh, nameBuf, body);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4); // făcut de
  ch.writeUInt16LE(20, 6); // versiune necesară
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(method, 10);
  ch.writeUInt16LE(DOS_TIME, 12);
  ch.writeUInt16LE(DOS_DATE, 14);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(body.length, 20);
  ch.writeUInt32LE(data.length, 24);
  ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt16LE(0, 30); // extra
  ch.writeUInt16LE(0, 32); // comentariu
  ch.writeUInt16LE(0, 34); // disc
  ch.writeUInt16LE(0, 36); // atribute interne
  ch.writeUInt32LE(0, 38); // atribute externe
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, nameBuf);

  offset += lh.length + nameBuf.length + body.length;
  listing.push({ name, size: data.length });
}

const centralSize = centrals.reduce((s, b) => s + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

const zip = Buffer.concat([...locals, ...centrals, end]);
mkdirSync(DIST, { recursive: true });
const out = join(DIST, `${TOP}-${manifest.version}.zip`);
writeFileSync(out, zip);

console.log(out);
console.log(`${(zip.length / 1048576).toFixed(1)} MB, ${entries.length} fișiere`);
for (const f of listing) console.log(`  ${f.name}  ${f.size.toLocaleString('en-US')} octeți`);
