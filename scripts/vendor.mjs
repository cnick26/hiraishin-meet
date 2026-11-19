// Pune în extension/ biblioteca MediaPipe Tasks Vision și modelele, verificate.
// Extensia nu face cereri de rețea: tot ce îi trebuie stă în folderul ei.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { MODELS, VENDOR_FILES } from './models.mjs';

const ROOT = join(import.meta.dirname, '..');
const PKG_DIR = join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision');
const VENDOR_DIR = join(ROOT, 'extension', 'vendor');
const LIB_DIR = join(VENDOR_DIR, 'tasks-vision');
const MODELS_DIR = join(ROOT, 'extension', 'models');
const LICENSE_URL = 'https://www.apache.org/licenses/LICENSE-2.0.txt';
const VERSION = '0.10.35';
const TELEMETRY_HOST = 'odml.pa.googleapis.com';

const written = [];

function fail(msg) {
  console.error(`eroare: ${msg}`);
  process.exit(1);
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function put(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  written.push(path);
}

// 1. versiunea pachetului
let pkg;
try {
  pkg = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8'));
} catch (e) {
  fail(`nu pot citi ${relative(ROOT, join(PKG_DIR, 'package.json'))} (${e.message}). Rulează: npm install`);
}
if (pkg.version !== VERSION) {
  fail(`@mediapipe/tasks-vision e ${pkg.version}, trebuie ${VERSION}: versiunile de la 1.0.0 în sus trimit statistici de utilizare la Google`);
}

// 2. biblioteca
for (const rel of VENDOR_FILES) {
  const from = join(PKG_DIR, ...rel.split('/'));
  if (!existsSync(from)) fail(`lipsește ${relative(ROOT, from)}`);
  let data = readFileSync(from);
  if (rel === 'vision_bundle.mjs') {
    // scoate rândul final //# sourceMappingURL=..., harta nu e copiată
    const text = data.toString('utf8').replace(/\n?\/\/# sourceMappingURL=[^\n]*\s*$/, '\n');
    data = Buffer.from(text, 'utf8');
  }
  put(join(LIB_DIR, ...rel.split('/')), data);
}

// 3. nicio adresă de statistici în fișierele copiate
for (const rel of VENDOR_FILES) {
  const path = join(LIB_DIR, ...rel.split('/'));
  if (readFileSync(path).includes(TELEMETRY_HOST)) {
    fail(`${relative(ROOT, path)} conține ${TELEMETRY_HOST}`);
  }
}

// 4. licența și nota
const licenseRes = await fetch(LICENSE_URL).catch((e) => fail(`nu pot descărca ${LICENSE_URL}: ${e.message}`));
if (!licenseRes.ok) fail(`${LICENSE_URL} a răspuns ${licenseRes.status}`);
const license = await licenseRes.text();
if (!license.includes('Apache License') || !license.includes('Version 2.0, January 2004')) {
  fail(`textul de la ${LICENSE_URL} nu arată a licență Apache-2.0`);
}
put(join(LIB_DIR, 'LICENSE.txt'), license);

put(
  join(VENDOR_DIR, 'NOTICE.txt'),
  [
    `This folder contains MediaPipe Tasks Vision ${VERSION}, licensed under Apache-2.0 (see tasks-vision/LICENSE.txt).`,
    'Copyright The MediaPipe Authors. Source: https://github.com/google-ai-edge/mediapipe',
    'The models in extension/models/ come from the same source and are also licensed under Apache-2.0.',
    '',
  ].join('\n'),
);

// 5. modelele
for (const m of MODELS) {
  const path = join(MODELS_DIR, m.file);
  if (existsSync(path)) {
    const have = readFileSync(path);
    if (have.length === m.size && sha256(have) === m.sha256) {
      written.push(path);
      continue;
    }
  }
  console.log(`descarc ${m.file}`);
  const res = await fetch(m.url).catch((e) => fail(`nu pot descărca ${m.url}: ${e.message}`));
  if (!res.ok) fail(`${m.url} a răspuns ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (buf.length !== m.size || got !== m.sha256) {
    rmSync(path, { force: true });
    fail(`${m.file}: ${buf.length} octeți, sha256 ${got}; trebuie ${m.size} octeți, sha256 ${m.sha256}. Fișierul a fost șters.`);
  }
  put(path, buf);
}

console.log('fișiere puse în extension/:');
for (const path of written) {
  console.log(`  ${relative(join(ROOT, 'extension'), path).split('\\').join('/')}  ${statSync(path).size.toLocaleString('en-US')} octeți`);
}
