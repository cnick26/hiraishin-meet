// Măsoară ce costă două cereri de cameră la rând, cum face Teams: fiecare getUserMedia trece prin
// wrapVideoTrack (extension/src/hook.js), deci fiecare are conducta lui. Se compară, pe o pagină
// servită ca teams.microsoft.com (comutatorul pentru alte site-uri bifat după încărcare):
//   a  o singură cerere de cameră
//   b  două cereri la rând, ambele track-uri ținute vii, pagina citește doar a doua
//   c  două cereri la rând, primul track oprit înainte de a doua
// Fiecare caz, în repaus și apoi cu omul ascuns (efectul pornit), într-un Chromium nou.
//
//   node test/e2e/teams-dubla.mjs                       3 serii, 12 s de măsurat pe fiecare etapă
//   --runs=<n>                                          câte serii (implicit 3)
//   --seconds=<s>                                       cât durează o măsurătoare (implicit 12)
//   --cases=a,b,c                                       care cazuri (implicit toate)
//   --video=<fișier .mjpeg>                             imaginea camerei false (implicit test/assets/camera-proba.mjpeg)
//   --fara-reper                                        nu citește și camera neatinsă în timpul măsurătorii (fără coloana de întârziere)
//   --json=<fișier>                                     unde scrie toate măsurătorile brute
//   --chrome-arg=<flag>                                 flag în plus pentru browser (se poate repeta)
//
// Pornirea browserului, camera falsă, bifa după încărcare și comanda de ascundere sunt luate din
// run.mjs. Nu pornește camera reală și nu folosește profilul tău de Chrome. Profilul temporar
// stă în TMPDIR (doar socketul scurt al Chromium rămâne în /tmp).

import { chromium } from 'playwright';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const extensionDir = path.join(root, 'extension');

const args = process.argv.slice(2);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const RUNS = Number(opt('runs') || 3);
const SECONDS = Number(opt('seconds') || 12);
const CASES = (opt('cases') || 'a,b,c').split(',');
const video = path.resolve(opt('video') || path.join(root, 'test/assets/camera-proba.mjpeg'));
const NO_RAW = args.includes('--fara-reper');
const jsonOut = opt('json') ? path.resolve(opt('json')) : null;
const extraArgs = ['--enable-gpu', ...args.filter((a) => a.startsWith('--chrome-arg=')).map((a) => a.slice(13))];

const TEAMS_URL = 'https://teams.microsoft.com/proba-locala';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CONSTRAINTS = { audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } };

// În pagină: cererile de cameră ale cazurilor și măsurătoarea. Citirea se face cu un
// MediaStreamTrackProcessor al paginii, pe track-ul dat paginii (window.__out) și, în același timp,
// pe unul de cameră neatins (window.__raw, cerut înainte de bifă), ca să am un reper de întârziere.
const PAGE_SCRIPT = `(() => {
  const C = ${JSON.stringify(CONSTRAINTS)};
  const gum = () => navigator.mediaDevices.getUserMedia(C);
  const first = (s) => s.getVideoTracks()[0];
  const summarize = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const q = (p) => s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
    return { median: q(0.5), p95: q(0.95), min: s[0] ?? null, max: s[s.length - 1] ?? null };
  };
  async function readFor(track, ms) {
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    const arrivals = [];
    const lags = [];
    const end = performance.now() + ms;
    while (performance.now() < end) {
      const r = await reader.read();
      if (r.done) break;
      const now = performance.now();
      arrivals.push(now);
      lags.push(now - r.value.timestamp / 1000);
      r.value.close();
    }
    reader.cancel().catch(() => {});
    const gaps = arrivals.slice(1).map((t, i) => t - arrivals[i]);
    const span = arrivals.length > 1 ? (arrivals[arrivals.length - 1] - arrivals[0]) / 1000 : 0;
    return { frames: arrivals.length, fps: span > 0 ? (arrivals.length - 1) / span : 0, gap: summarize(gaps), lag: summarize(lags) };
  }
  window.__dubla = {
    async raw() { window.__rawStream = await gum(); window.__raw = first(window.__rawStream); return window.__raw.getSettings(); },
    async caseA() { window.__s1 = await gum(); window.__out = first(window.__s1); },
    async caseB() { window.__s1 = await gum(); window.__s2 = await gum(); window.__out = first(window.__s2); },
    async caseC() { window.__s1 = await gum(); first(window.__s1).stop(); window.__s2 = await gum(); window.__out = first(window.__s2); },
    info() {
      const t = window.__out;
      const s = t.getSettings();
      return { kind: t.constructor.name, readyState: t.readyState, width: s.width, height: s.height, fps: s.frameRate, log: (window.__ddcLog || []).map((e) => e.what) };
    },
    async measure(ms, withRaw) {
      const [out, raw] = await Promise.all([readFor(window.__out, ms), withRaw ? readFor(window.__raw, ms) : null]);
      return { out, raw };
    },
  };
})()`;

async function runCase(name) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'teams-dubla-'));
  const context = await chromium.launchPersistentContext(path.join(tmp, 'profil'), {
    channel: 'chromium',
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`,
      `--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, ...extraArgs],
    ignoreDefaultArgs: ['--disable-extensions'],
    // Chromium își face un socket în TMPDIR și pică dacă drumul trece de 108 de caractere
    env: { ...process.env, TMPDIR: '/tmp' },
    viewport: { width: 1000, height: 700 },
  });
  const res = { case: name };
  try {
    const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 15000 }));
    const extensionId = new URL(sw.url()).host;
    const control = await context.newPage();
    await control.goto(`chrome-extension://${extensionId}/popup.html`);
    const storageSet = (obj) => control.evaluate((o) => chrome.storage.local.set(o), obj);
    // fiecare filă își scrie starea la cheia ei (status:<idFilă>): aici e una singură cu cameră, deci cea mai proaspătă
    const readStatus = () => control.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      let best = null;
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('status:') && value && (!best || value.t > best.t)) best = { ...value, tab: Number(key.slice(7)) };
      }
      return best;
    });
    await storageSet({ enabled: true, otherSites: false, debug: false });

    await context.route('https://teams.microsoft.com/**', (route) => route.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><meta charset="utf-8"><title>Teams de probă</title></head><body></body></html>',
    }));
    const page = await context.newPage();
    await page.goto(TEAMS_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(300);
    await page.evaluate(PAGE_SCRIPT);

    // reperul de întârziere: o cameră neatinsă, cerută cât comutatorul pentru alte site-uri e încă oprit
    res.rawSettings = await page.evaluate(() => window.__dubla.raw());
    // bifa, după încărcarea paginii, ca pe un Teams deschis
    await storageSet({ otherSites: true });
    await sleep(500);

    await page.evaluate((n) => ({ a: window.__dubla.caseA, b: window.__dubla.caseB, c: window.__dubla.caseC })[n](), name);
    res.info = await page.evaluate(() => window.__dubla.info());

    // modelele s-au încărcat și analiza rulează
    let status = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      status = await readStatus();
      if (status && Date.now() - status.t < 3000) break;
      await sleep(500);
    }
    if (!(status && Date.now() - status.t < 3000)) throw new Error('prelucrarea nu a pornit în 90 s');
    res.loadMs = Date.now() - t0;

    // videoul de probă începe cu camera goală și apoi intră omul (ca în run.mjs)
    const tSync = Date.now();
    let seenEmpty = false;
    while (Date.now() - tSync < 45000) {
      const s = await readStatus();
      if (s && !s.person) seenEmpty = true;
      // omul se ascunde doar cu fotografia camerei goale, luată din începutul gol al videoului
      if (s && s.person && seenEmpty && s.photo === 'good') break;
      await sleep(250);
    }
    await sleep(2000);

    // repaus
    res.idleStateBefore = (await readStatus())?.state;
    res.idle = await page.evaluate(([ms, raw]) => window.__dubla.measure(ms, raw), [SECONDS * 1000, !NO_RAW]);
    res.idleStatus = await readStatus();

    // omul ascuns: aceeași comandă ca din fereastra extensiei
    await storageSet({ cmd: { name: 'toggle', id: Date.now(), tab: (await readStatus()).tab } });
    let st = null;
    for (let i = 0; i < 40; i++) {
      st = await readStatus();
      if (st && st.state === 'absent') break;
      await sleep(250);
    }
    await sleep(2500);
    res.hiddenStateBefore = (await readStatus())?.state;
    res.hidden = await page.evaluate(([ms, raw]) => window.__dubla.measure(ms, raw), [SECONDS * 1000, !NO_RAW]);
    res.hiddenStatus = await readStatus();
    res.info.logAfter = await page.evaluate(() => window.__ddcLog.map((e) => e.what));
  } catch (err) {
    res.error = err.message;
  } finally {
    await context.close();
    await rm(tmp, { recursive: true, force: true });
  }
  return res;
}

const med = (xs) => { const s = xs.filter((x) => x != null && !Number.isNaN(x)).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const fmt = (xs, d = 1) => {
  const ok = xs.filter((x) => x != null && !Number.isNaN(x));
  if (!ok.length) return '-';
  return `${med(ok).toFixed(d)} (${Math.min(...ok).toFixed(d)}–${Math.max(...ok).toFixed(d)})`;
};

async function main() {
  const all = [];
  for (let run = 1; run <= RUNS; run++) {
    for (const c of CASES) {
      const t = Date.now();
      const r = await runCase(c);
      r.run = run;
      all.push(r);
      const dl = (m) => (m.raw ? `${(m.out.lag.median - m.raw.lag.median).toFixed(0)} ms` : '-');
      const line = r.error ? `EROARE ${r.error}` : [
        `repaus ${r.idle.out.fps.toFixed(1)} cadre/s, lag−reper ${dl(r.idle)}`,
        `ascuns ${r.hidden.out.fps.toFixed(1)} cadre/s, lag−reper ${dl(r.hidden)}`,
        `stare ${r.idleStateBefore}/${r.hiddenStateBefore}, după ${r.idleStatus?.state}/${r.hiddenStatus?.state}`,
      ].join('; ');
      console.log(`seria ${run}, cazul ${c} (${((Date.now() - t) / 1000).toFixed(0)} s): ${line}`);
      if (!r.error) console.log(`   jurnal pagină: ${r.info.log.join(' | ')}; ${r.info.kind} ${r.info.width}x${r.info.height}`);
    }
  }
  if (jsonOut) await writeFile(jsonOut, JSON.stringify(all, null, 2));

  console.log('\nmediană (minim–maxim) pe serii');
  const rows = [['caz', 'etapă', 'serii', 'cadre/s ieșite', 'pauza dintre cadre, mediană ms', 'pauza p95 ms', 'lag − reper ms', 'cadre/s analizate (iframe)', 'ms/cadru (iframe)', 'jurnal']];
  for (const c of CASES) {
    for (const stage of ['idle', 'hidden']) {
      const rs = all.filter((r) => r.case === c && !r.error);
      if (!rs.length) continue;
      const st = (r) => r[`${stage}Status`] || {};
      rows.push([c, stage === 'idle' ? 'repaus' : 'ascuns', String(rs.length),
        fmt(rs.map((r) => r[stage].out.fps)),
        fmt(rs.map((r) => r[stage].out.gap.median)),
        fmt(rs.map((r) => r[stage].out.gap.p95)),
        fmt(rs.map((r) => (r[stage].raw ? r[stage].out.lag.median - r[stage].raw.lag.median : null)), 1),
        fmt(rs.map((r) => st(r).fps)),
        fmt(rs.map((r) => st(r).ms)),
        [...new Set(rs.map((r) => (r.info.log.find((l) => l.startsWith('prin extensie')) ? r.info.log.filter((l) => l.startsWith('prin extensie')).map((l) => l.replace(/^prin extensie: [\dx]+, /, '')).join(' → ') : '?')))].join(' / ')]);
    }
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((x, i) => x.padEnd(w[i])).join('  '));
  const errs = all.filter((r) => r.error);
  if (errs.length) console.log(`\n${errs.length} rulări cu eroare: ${errs.map((e) => `${e.case}/${e.run}: ${e.error}`).join(' | ')}`);
  process.exit(errs.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
