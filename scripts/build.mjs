// Verifică dacă extension/ e completă și încărcabilă. Nu descarcă nimic.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MODELS, VENDOR_FILES } from './models.mjs';

const ROOT = join(import.meta.dirname, '..');
const EXT = join(ROOT, 'extension');
const missing = [];

function finish() {
  console.error('extensia nu e completă:');
  for (const m of missing) console.error(`  - ${m}`);
  console.error('rulează: node scripts/vendor.mjs');
  process.exit(1);
}

function isFile(rel) {
  const p = join(EXT, ...rel.split('/'));
  return existsSync(p) && statSync(p).isFile();
}

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

// manifest
const manifestPath = join(EXT, 'manifest.json');
let manifest = null;
if (!existsSync(manifestPath)) {
  missing.push('extension/manifest.json');
} else {
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    missing.push(`extension/manifest.json nu e JSON valid (${e.message})`);
  }
}

// fișierele numite în manifest
if (manifest) {
  const named = new Set();
  const globs = new Set();
  const add = (p) => {
    if (typeof p !== 'string') return;
    const clean = p.replace(/^\//, '');
    (clean.includes('*') ? globs : named).add(clean);
  };
  const addIcons = (v) => {
    if (typeof v === 'string') add(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(add);
  };
  for (const cs of manifest.content_scripts ?? []) {
    (cs.js ?? []).forEach(add);
    (cs.css ?? []).forEach(add);
  }
  add(manifest.background?.service_worker);
  for (const key of ['action', 'browser_action', 'page_action']) {
    add(manifest[key]?.default_popup);
    addIcons(manifest[key]?.default_icon);
  }
  addIcons(manifest.icons);
  add(manifest.options_page);
  add(manifest.options_ui?.page);
  for (const war of manifest.web_accessible_resources ?? []) {
    (war.resources ?? []).forEach(add);
  }

  for (const rel of [...named].sort()) {
    if (!isFile(rel)) missing.push(`extension/${rel} (numit în manifest)`);
  }
  if (globs.size) {
    const all = walk(EXT).map((p) => relative(EXT, p).split('\\').join('/'));
    for (const g of [...globs].sort()) {
      const re = new RegExp(
        '^' + g.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$',
      );
      if (!all.some((f) => re.test(f))) missing.push(`extension/${g} (model din manifest, nu se potrivește niciun fișier)`);
    }
  }
}

// biblioteca
for (const rel of VENDOR_FILES) {
  if (!isFile(`vendor/tasks-vision/${rel}`)) missing.push(`extension/vendor/tasks-vision/${rel}`);
}

// fișierele pe care manifestul nu le numește, dar pe care paginile extensiei le încarcă
for (const rel of ['popup.css', 'src/frame.js', 'src/popup.js', 'src/render.js', 'src/timeline.js', 'src/skins.js', 'src/crows.js', 'src/crow3d.js', 'src/kamui.js', 'src/core/gesture.js', 'src/core/states.js', 'src/core/crop.js', 'src/core/photo.js']) {
  if (!isFile(rel)) missing.push(`extension/${rel} (încărcat de o pagină a extensiei)`);
}

// modelele
for (const m of MODELS) {
  const p = join(EXT, 'models', m.file);
  if (!existsSync(p)) {
    missing.push(`extension/models/${m.file}`);
    continue;
  }
  const data = readFileSync(p);
  const got = createHash('sha256').update(data).digest('hex');
  if (data.length !== m.size || got !== m.sha256) {
    missing.push(`extension/models/${m.file} (suma sau mărimea nu se potrivește: ${data.length} octeți, sha256 ${got})`);
  }
}

if (missing.length) finish();

const files = walk(EXT);
const total = files.reduce((s, p) => s + statSync(p).size, 0);
console.log(`extensia e completă: ${files.length} fișiere, ${(total / 1048576).toFixed(1)} MB`);
