// Proba automată: încarcă extensia într-un Chromium de probă, cu cameră falsă
// și profil temporar, și verifică pe o pagină care cere camera că fluxul primit
// e cel trecut prin extensie.
//
//   node test/e2e/run.mjs                    pagină locală servită ca meet.google.com, cu CSP-ul Meet
//   node test/e2e/run.mjs --url=<adresă>     aceeași probă pe o pagină reală (fără login, fără clicuri)
//   --video=<fișier .mjpeg sau .y4m>         imaginea camerei false (altfel, modelul de test al Chromium)
//   --shots=<folder>                         unde salvează cadrele (implicit test/e2e/.tmp/cadre)
//   --headed                                 cu fereastră
//   --software                               desen pe procesor, fără placa video (lent; doar ca să vezi că nu se rupe)
//   --chrome-arg=<flag>                      flag în plus pentru browser (se poate repeta)
//
// Nu pornește camera reală și nu folosește profilul tău de Chrome.

import { chromium } from 'playwright';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const extensionDir = path.join(root, 'extension');
const tmpDir = path.join(here, '.tmp');

const args = process.argv.slice(2);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const LOCAL_URL = 'https://meet.google.com/proba-locala';
const targetUrl = opt('url') || LOCAL_URL;
const isLocal = targetUrl === LOCAL_URL;
const video = opt('video') ? path.resolve(opt('video')) : null;
const shotsDir = path.resolve(opt('shots') || path.join(tmpDir, 'cadre'));
const headed = args.includes('--headed');
const extraArgs = args.filter((a) => a.startsWith('--chrome-arg=')).map((a) => a.slice(13));
// fără fereastră, Chromium desenează pe procesor dacă nu i se cere placa video
if (!args.includes('--software')) extraArgs.unshift('--enable-gpu');

const MEET_CSP = [
  "script-src 'nonce-proba123' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:;object-src 'none';base-uri 'self'",
  "require-trusted-types-for 'script'",
].join(', ');

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? 'OK  ' : 'PICĂ'}  ${name}${detail ? `  [${detail}]` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Funcțiile de măsurare puse în pagină. Fără innerHTML: pagina are Trusted Types.
const HELPERS = `(() => {
  if (window.__proba) return;
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.autoplay = true;
  video.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:180px;';
  (document.body || document.documentElement).appendChild(video);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const P = {
    stream: null,
    async open(constraints) {
      P.stream = await navigator.mediaDevices.getUserMedia(constraints);
      return P.attach(P.stream);
    },
    async attach(stream) {
      P.stream = stream;
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => video.requestVideoFrameCallback(r));
      return P.info();
    },
    info() {
      const t = P.stream.getVideoTracks()[0];
      return {
        kind: t.constructor.name,
        isGenerator: typeof MediaStreamTrackGenerator === 'function' && t instanceof MediaStreamTrackGenerator,
        label: t.label,
        readyState: t.readyState,
        settings: t.getSettings(),
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        audioTracks: P.stream.getAudioTracks().length,
        streamId: P.stream.id,
      };
    },
    fps(ms) {
      return new Promise((resolve) => {
        let n = 0; const start = performance.now();
        const tick = (now) => {
          n++;
          if (now - start >= ms) resolve({ frames: n, fps: n / ((now - start) / 1000) });
          else video.requestVideoFrameCallback(tick);
        };
        video.requestVideoFrameCallback(tick);
      });
    },
    draw() {
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
    },
    grab() { P.draw(); return canvas.toDataURL('image/jpeg', 0.9); },
    // luminozitatea medie și cât din imagine e galben aprins
    stats() {
      P.draw();
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0, yellow = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        sum += 0.299 * r + 0.587 * g + 0.114 * b; n++;
        if (r > 200 && g > 160 && b < 0.82 * g) yellow++;
      }
      return { luma: sum / n, yellow: yellow / n, t: performance.now() };
    },
    // cât diferă cadrul curent de unul păstrat (0..255, medie pe pixel)
    keep() { P.draw(); P.kept = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice(); },
    diff() {
      P.draw();
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      if (!P.kept || P.kept.length !== d.length) return -1;
      let sum = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) { sum += Math.abs(d[i] - P.kept[i]) + Math.abs(d[i+1] - P.kept[i+1]) + Math.abs(d[i+2] - P.kept[i+2]); n += 3; }
      return sum / n;
    },
    stop() { if (P.stream) for (const t of P.stream.getTracks()) t.stop(); },
    gpu() {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'necunoscut';
      } catch (e) { return 'fără WebGL2: ' + e.message; }
    },
  };
  window.__proba = P;
})()`;

const LOCAL_PAGE = `<!doctype html>
<html lang="ro"><head><meta charset="utf-8"><title>Pagină de probă</title></head>
<body>
<script nonce="proba123">
  // cere camera și microfonul la încărcare, cum face pagina de dinaintea unui apel
  window.__pageStreamPromise = navigator.mediaDevices.getUserMedia({
    audio: true,
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
</script>
</body></html>`;

async function saveShot(page, name) {
  const dataUrl = await page.evaluate(() => window.__proba.grab());
  const file = path.join(shotsDir, `${name}.jpg`);
  await writeFile(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return file;
}

async function main() {
  await rm(shotsDir, { recursive: true, force: true });
  await mkdir(shotsDir, { recursive: true });
  const profile = path.join(tmpDir, `profil-${Date.now()}`);
  const launchArgs = [
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...extraArgs,
  ];
  if (video) launchArgs.push(`--use-file-for-fake-video-capture=${video}`);

  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: !headed,
    args: launchArgs,
    viewport: { width: 1000, height: 700 },
  });
  const consoleIssues = [];   // erori: pică proba
  const consoleWarnings = []; // avertismente: se listează
  const foreignRequests = [];
  const result = { url: targetUrl, video, checks };

  try {
    const browserVersion = context.browser()?.version() ?? 'necunoscută';
    result.browser = browserVersion;
    console.log(`browser: Chromium ${browserVersion}${headed ? '' : ' (fără fereastră)'}`);

    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extensionId = new URL(sw.url()).host;
    const storageSet = (obj) => sw.evaluate((o) => chrome.storage.local.set(o), obj);
    const storageGet = (key) => sw.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k]), key);
    await storageSet({ enabled: true, otherSites: false, debug: false });
    check('extensia s-a încărcat, cu service worker', true, sw.url().replace(extensionId, '<id>'));

    context.on('request', (req) => {
      const u = req.url();
      let from = '';
      try { from = req.frame().url(); } catch {}
      const ours = from.startsWith('chrome-extension://') || (req.serviceWorker() && true);
      const internal = u.startsWith('chrome-extension://') || u.startsWith('data:') || u.startsWith('blob:');
      if (ours && !internal) foreignRequests.push(u);
    });
    sw.on('console', (m) => {
      if (m.type() === 'error') consoleIssues.push(`[service worker] ${m.text()}`);
      else if (m.type() === 'warning') consoleWarnings.push(`[service worker] ${m.text()}`);
    });

    if (isLocal) {
      await context.route('https://meet.google.com/**', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: { 'content-security-policy': MEET_CSP },
        body: LOCAL_PAGE,
      }));
    }

    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleIssues.push(`[error] ${m.text()}`);
      else if (m.type() === 'warning') consoleWarnings.push(m.text());
    });
    page.on('pageerror', (e) => consoleIssues.push(`[eroare de pagină] ${e.message}`));

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(isLocal ? 300 : 4000);
    const finalUrl = page.url();
    result.finalUrl = finalUrl;
    console.log(`pagina: ${finalUrl}`);
    if (!isLocal) {
      const host = new URL(finalUrl).hostname;
      check('pagina a rămas pe meet.google.com', host === 'meet.google.com', finalUrl);
      if (host !== 'meet.google.com') throw new Error(`pagina a plecat pe ${host}; extensia nu rulează acolo`);
      result.title = await page.title();
      const csp = await page.evaluate(async () => {
        const r = await fetch(location.href, { credentials: 'omit' }).catch(() => null);
        return r ? r.headers.get('content-security-policy') : null;
      });
      result.csp = csp;
      console.log(`titlu: ${result.title}`);
      console.log(`CSP-ul paginii: ${csp}`);
    }
    await page.evaluate(HELPERS);
    result.gpu = await page.evaluate(() => window.__proba.gpu());
    console.log(`placa video văzută de pagină: ${result.gpu}`);

    // 1. fluxul primit de pagină
    let info;
    if (isLocal) {
      info = await page.evaluate(async () => window.__proba.attach(await window.__pageStreamPromise));
    } else {
      info = await page.evaluate(() => window.__proba.open({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      }));
    }
    result.stream = info;
    check('pagina a primit un flux trecut prin extensie', info.isGenerator, info.kind);
    check('track-ul arată ca al camerei (nume și setări)', !!info.label && !!info.settings.deviceId,
      `„${path.basename(info.label)}”, ${info.settings.width}×${info.settings.height} la ${Math.round(info.settings.frameRate)} cadre/s`);
    check('dimensiunea imaginii e păstrată', info.videoWidth === info.settings.width && info.videoHeight === info.settings.height,
      `ieșire ${info.videoWidth}×${info.videoHeight}, cameră ${info.settings.width}×${info.settings.height}`);
    if (isLocal) check('microfonul a rămas în flux, neatins', info.audioTracks === 1, `${info.audioTracks} track audio`);

    // 2. iframe-ul extensiei și modelele
    const frameThere = await page.evaluate(() => !!document.querySelector('iframe[data-ddc-iframe]'));
    check('iframe-ul extensiei e în pagină', frameThere);
    let status = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      status = await storageGet('status');
      if (status && Date.now() - status.t < 3000) break;
      await sleep(500);
    }
    const loaded = !!status && Date.now() - status.t < 3000;
    result.loadMs = Date.now() - t0;
    check('modelele s-au încărcat și analiza rulează', loaded,
      loaded ? `după ${((Date.now() - t0) / 1000).toFixed(1)} s, pe ${status.delegate}` : 'fără stare în 90 s');
    if (!loaded) throw new Error('pagina de prelucrare nu a pornit');

    // videoul de probă începe cu camera goală și apoi intră omul: aștept începutul lui,
    // ca fundalul să fie învățat și omul să fie în cadru pe toată durata probei
    if (video) {
      const tSync = Date.now();
      let seenEmpty = false;
      while (Date.now() - tSync < 45000) {
        const s = await storageGet('status');
        if (s && !s.person) seenEmpty = true;
        if (s && s.person && seenEmpty) break;
        await sleep(250);
      }
      await sleep(2000);
      status = await storageGet('status');
      console.log(`      (potrivit cu începutul videoului în ${((Date.now() - tSync) / 1000).toFixed(1)} s; om în cadru: ${status.person}, fundal învățat: ${status.coverage}%)`);
    }

    // 3. repaus: cadrele curg neatinse
    const idle = await page.evaluate(() => window.__proba.fps(5000));
    result.fpsIdle = idle.fps;
    check('în repaus cadrele curg', idle.fps >= 10, `${idle.fps.toFixed(1)} cadre/s (${idle.frames} în 5 s)`);
    await sleep(1500);
    status = await storageGet('status');
    result.statusIdle = status;
    console.log(`stare în repaus: ${JSON.stringify(status)}`);
    await saveShot(page, '01-repaus');
    const idleStats = await page.evaluate(() => window.__proba.stats());
    await page.evaluate(() => window.__proba.keep());

    // 4. dispariția
    await storageSet({ cmd: { name: 'toggle', id: Date.now() } });
    const out = [];
    const tOut = Date.now();
    let shot = 0;
    while (Date.now() - tOut < 1100) {
      const s = await page.evaluate(() => window.__proba.stats());
      out.push({ ms: Date.now() - tOut, luma: s.luma, yellow: s.yellow });
      if (shot < 28) await saveShot(page, `02-dispare-${String(shot++).padStart(2, '0')}-${String(Date.now() - tOut).padStart(4, '0')}ms`);
    }
    const peakLuma = Math.max(...out.map((s) => s.luma));
    const peakYellow = Math.max(...out.map((s) => s.yellow));
    result.vanish = { idleLuma: idleStats.luma, peakLuma, idleYellow: idleStats.yellow, peakYellow, samples: out.length };
    check('la dispariție se vede fulgerul', peakLuma > idleStats.luma + 8 || peakYellow > idleStats.yellow + 0.01,
      `luminozitate ${idleStats.luma.toFixed(1)} → vârf ${peakLuma.toFixed(1)}; galben aprins ${(idleStats.yellow * 100).toFixed(2)}% → ${(peakYellow * 100).toFixed(2)}%`);

    await sleep(1200);
    status = await storageGet('status');
    check('după dispariție starea e „absent”', status && status.state === 'absent', status ? status.state : 'fără stare');
    const absent = await page.evaluate(() => window.__proba.fps(5000));
    result.fpsAbsent = absent.fps;
    check('cât ești ascuns, cadrele prelucrate curg', absent.fps >= 5, `${absent.fps.toFixed(1)} cadre/s (${absent.frames} în 5 s)`);
    status = await storageGet('status');
    result.statusAbsent = status;
    console.log(`stare ascuns: ${JSON.stringify(status)}`);
    await saveShot(page, '03-ascuns');
    result.diffAbsent = await page.evaluate(() => window.__proba.diff());
    if (status.person) {
      check('imaginea fără om diferă de cea cu om', result.diffAbsent > 2, `diferență medie ${result.diffAbsent.toFixed(1)} din 255`);
    } else {
      console.log(`      (în imagine nu e niciun om; diferența față de repaus: ${result.diffAbsent.toFixed(1)})`);
    }
    const dimsAbsent = await page.evaluate(() => window.__proba.info());
    check('dimensiunea rămâne aceeași și cu efectul pornit',
      dimsAbsent.videoWidth === info.videoWidth && dimsAbsent.videoHeight === info.videoHeight,
      `${dimsAbsent.videoWidth}×${dimsAbsent.videoHeight}`);

    // 5. revenirea
    await storageSet({ cmd: { name: 'toggle', id: Date.now() } });
    const tIn = Date.now();
    shot = 0;
    const back = [];
    while (Date.now() - tIn < 1100) {
      const s = await page.evaluate(() => window.__proba.stats());
      back.push(s.luma);
      if (shot < 28) await saveShot(page, `04-revine-${String(shot++).padStart(2, '0')}-${String(Date.now() - tIn).padStart(4, '0')}ms`);
    }
    await sleep(1200);
    status = await storageGet('status');
    check('după revenire starea e „present”', status && status.state === 'present', status ? status.state : 'fără stare');
    await saveShot(page, '05-revenit');
    const after = await page.evaluate(() => window.__proba.fps(3000));
    result.fpsAfter = after.fps;
    check('după revenire cadrele curg iar neatinse', after.fps >= 10, `${after.fps.toFixed(1)} cadre/s`);

    // 6. camera oprită: analiza se oprește și ea
    await page.evaluate(() => window.__proba.stop());
    await sleep(2500);
    const s1 = await storageGet('status');
    await sleep(2500);
    const s2 = await storageGet('status');
    check('la oprirea camerei, analiza se oprește', s1 && s2 && s1.t === s2.t, 'starea nu se mai actualizează');

    // 7. camera repornită (aplicația de apel o reface la oprit/pornit sau la schimbarea camerei)
    const again = await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 640 }, height: { ideal: 360 } } }));
    const againFps = await page.evaluate(() => window.__proba.fps(3000));
    result.again = { info: again, fps: againFps.fps };
    check('la repornirea camerei, fluxul nou trece iar prin extensie', again.isGenerator && againFps.fps >= 10,
      `${again.kind}, ${again.videoWidth}×${again.videoHeight}, ${againFps.fps.toFixed(1)} cadre/s`);
    await sleep(2500);
    const s3 = await storageGet('status');
    check('analiza repornește pe fluxul nou', s3 && s3.t > s2.t && s3.width === again.videoWidth, s3 ? `${s3.width}×${s3.height}` : 'fără stare');

    // 8. oprită din comutator: camera rămâne neatinsă
    await page.evaluate(() => window.__proba.stop());
    await storageSet({ enabled: false });
    await sleep(300);
    const off = await page.evaluate(() => window.__proba.open({ video: true }));
    check('cu extensia oprită, pagina primește camera neatinsă', !off.isGenerator && off.kind === 'MediaStreamTrack', off.kind);
    await page.evaluate(() => window.__proba.stop());
    await storageSet({ enabled: true });

    await sleep(500);
    result.consoleIssues = consoleIssues;
    result.consoleWarnings = consoleWarnings;
    result.foreignRequests = foreignRequests;
    const ownIssues = isLocal ? consoleIssues : consoleIssues.filter((m) => /Dispari din cadru|chrome-extension:/.test(m));
    check(isLocal ? 'fără erori în consolă' : 'fără erori în consolă venite de la extensie',
      ownIssues.length === 0,
      ownIssues.length ? ownIssues.slice(0, 5).join(' | ') : `0 erori${isLocal ? '' : ` ale extensiei, ${consoleIssues.length} ale paginii`}, ${consoleWarnings.length} avertismente`);
    check('extensia nu a făcut nicio cerere în afara ei', foreignRequests.length === 0,
      foreignRequests.length ? foreignRequests.slice(0, 5).join(' | ') : '0 cereri');
  } catch (err) {
    check('proba a ajuns la capăt', false, err.message);
    result.consoleIssues = consoleIssues;
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }

  const failed = checks.filter((c) => !c.ok).length;
  result.passed = checks.length - failed;
  result.failed = failed;
  await writeFile(path.join(tmpDir, isLocal ? 'rezultat-local.json' : 'rezultat-real.json'), JSON.stringify(result, null, 2));
  console.log('');
  if (result.fpsIdle !== undefined) {
    console.log(`cadre pe secundă: în repaus ${result.fpsIdle.toFixed(1)}; ascuns (prelucrate) ${result.fpsAbsent?.toFixed(1) ?? '-'}; după revenire ${result.fpsAfter?.toFixed(1) ?? '-'}`);
  }
  if (consoleIssues.length) console.log(`erori în consolă (${consoleIssues.length}):\n  ${consoleIssues.slice(0, 12).join('\n  ')}`);
  if (consoleWarnings.length) {
    const kinds = new Map();
    for (const w of consoleWarnings) {
      const key = w.replace(/^W\d+ [\d:.]+ \d+ /, '').replace(/\[\.WebGL-0x[0-9a-f]+\]/, '[WebGL]').replace(/ \(this message will no longer repeat\)/, '');
      kinds.set(key, (kinds.get(key) || 0) + 1);
    }
    console.log(`avertismente în consolă (${consoleWarnings.length}, pe feluri):\n  ${[...kinds].map(([k, n]) => `${n}× ${k}`).join('\n  ')}`);
  }
  console.log(`verificări: ${result.passed} trecute, ${failed} picate. Cadre salvate în ${shotsDir}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
