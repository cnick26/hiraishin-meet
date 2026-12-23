// Proba automată: încarcă extensia într-un Chromium de probă, cu cameră falsă
// și profil temporar, și verifică pe o pagină care cere camera că fluxul primit
// e cel trecut prin extensie.
//
//   node test/e2e/run.mjs                    pagină locală servită ca meet.google.com, cu CSP-ul Meet
//   node test/e2e/run.mjs --url=<adresă>     aceeași probă pe o pagină reală (fără login, fără clicuri)
//   --video=<fișier .mjpeg sau .y4m>         imaginea camerei false (altfel, modelul de test al Chromium)
//   --shots=<folder>                         unde salvează cadrele (implicit test/e2e/.tmp/cadre)
//   --marime=<lățime>x<înălțime>             mărimea cerută camerei pe pagina locală (implicit 1280x720)
//   --skin=<flash|crows|kamui>               skin-ul efectului (implicit flash)
//   --other-sites                            pornește și comutatorul pentru alte site-uri (Zoom, Teams) și nu cere ca pagina să fie Meet
//   --chrome                                 în Google Chrome instalat, nu în Chromium-ul Playwright
//   --headed                                 cu fereastră
//   --software                               desen pe procesor, fără placa video (lent; doar ca să vezi că nu se rupe)
//   --chrome-arg=<flag>                      flag în plus pentru browser (se poate repeta)
//
// Nu pornește camera reală și nu folosește profilul tău de Chrome.

import { chromium } from 'playwright';
import { SKINS } from '../../extension/src/skins.js';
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
const skin = opt('skin') || 'flash';
// cât ține o tranziție la skin-ul ales (skins.js): proba așteaptă după ea, nu după cele 700 ms ale fulgerului
const TRANSITION_MS = Math.max(SKINS[skin].outMs, SKINS[skin].inMs);
const headed = args.includes('--headed');
const useChrome = args.includes('--chrome');
const otherSites = args.includes('--other-sites');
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
// Verificările care cer omul ascuns. Fără imaginea camerei goale extensia nu ascunde pe nimeni (pe
// modelul de test al browserului nu există cadru gol din care s-o ia): atunci ele se sar, cu motivul.
let canHide = true;
const checkHidden = (name, ok, detail = '') => {
  if (canHide) check(name, ok, detail);
  else console.log(`SARE  ${name}  [fără imaginea camerei goale omul nu poate fi ascuns]`);
};

// Funcțiile de măsurare puse în pagină. Fără innerHTML: pagina are Trusted Types.
const HELPERS = `(() => {
  if (window.__proba) return;
  let video = document.createElement('video');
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
    // ia în primire un <video> pe care pagina și l-a făcut singură din camera cerută de ea
    adopt() {
      const own = [...document.querySelectorAll('video')].find((v) => v !== video && v.srcObject
        && v.srcObject.getVideoTracks && v.srcObject.getVideoTracks().length > 0 && v.videoWidth > 0);
      if (!own) return null;
      P.stream = own.srcObject;
      video.remove();
      video = own;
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
    // un cadru ținut minte sub un nume și cât diferă cadrul curent de el: media pe toată imaginea
    // și cea mai mare medie pe un pătrat de 32 de puncte (o urmă rămasă într-un loc iese aici)
    keepAs(name) { P.draw(); (P.named = P.named || {})[name] = { w: canvas.width, h: canvas.height, d: ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice() }; },
    residue(name) {
      P.draw();
      const ref = P.named && P.named[name];
      if (!ref || ref.w !== canvas.width || ref.h !== canvas.height) return null;
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      // lumina de ansamblu se egalează întâi: camera își schimbă expunerea, iar asta nu e „urmă”
      const sums = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < d.length; i += 16) for (let c = 0; c < 3; c++) { sums[c] += ref.d[i + c]; sums[3 + c] += d[i + c]; }
      const gain = [0, 1, 2].map((c) => (sums[c] > 0 ? sums[3 + c] / sums[c] : 1));
      const B = 32; let total = 0, n = 0, worst = 0, at = null;
      for (let by = 0; by + B <= ref.h; by += B) for (let bx = 0; bx + B <= ref.w; bx += B) {
        let sum = 0;
        for (let y = by; y < by + B; y += 2) for (let x = bx; x < bx + B; x += 2) {
          const i = (y * ref.w + x) * 4;
          for (let c = 0; c < 3; c++) sum += Math.abs(d[i + c] - Math.min(255, ref.d[i + c] * gain[c]));
        }
        const mean = sum / (B * B / 4 * 3);
        total += mean; n++;
        if (mean > worst) { worst = mean; at = [bx, by]; }
      }
      return { mean: total / n, worst, at, gain };
    },
    forget(keep) { for (const k of Object.keys(P.named || {})) if (k !== keep) delete P.named[k]; },
    // nota extensiei de pe pagină (felul ei; textul e într-un loc închis paginii)
    note() { const el = document.querySelector('[data-ddc-nota]'); return el ? el.getAttribute('data-ddc-nota') : ''; },
    notes: [],   // toate notele arătate de la încărcarea paginii, în ordine
    stop() { if (P.stream) for (const t of P.stream.getTracks()) t.stop(); },
    // clonează fluxul ca întreg, oprește originalul și arată clona
    async swapToClone() {
      const copy = P.stream.clone();
      for (const t of P.stream.getTracks()) t.stop();
      const info = await P.attach(copy);
      return info;
    },
    removeExtensionFrame() {
      const f = document.querySelector('iframe[data-ddc-iframe]');
      if (f) f.remove();
      return !!f;
    },
    gpu() {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'necunoscut';
      } catch (e) { return 'fără WebGL2: ' + e.message; }
    },
  };
  window.__proba = P;
  const remember = () => { const kind = P.note(); if (kind && kind !== P.notes.at(-1)) P.notes.push(kind); };
  remember();
  new MutationObserver(remember).observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ['data-ddc-nota'] });
})()`;

// mărimea cerută camerei de pagina locală (camera falsă dă cel mult mărimea videoului de probă)
const pageSize = (opt('marime') || '1280x720').split('x').map(Number);
const LOCAL_PAGE = `<!doctype html>
<html lang="ro"><head><meta charset="utf-8"><title>Pagină de probă</title></head>
<body>
<script nonce="proba123">
  // cere camera și microfonul la încărcare, cum face pagina de dinaintea unui apel
  window.__pageStreamPromise = navigator.mediaDevices.getUserMedia({
    audio: true,
    video: { width: { ideal: ${pageSize[0]} }, height: { ideal: ${pageSize[1]} }, frameRate: { ideal: 30 } },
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
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...extraArgs,
  ];
  // Google Chrome nu mai primește --load-extension din linia de comandă (din versiunea 137):
  // acolo extensia se încarcă prin protocolul de depanare, după pornire.
  if (useChrome) launchArgs.push('--enable-unsafe-extension-debugging');
  else launchArgs.push(`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`);
  if (video) launchArgs.push(`--use-file-for-fake-video-capture=${video}`);

  const context = await chromium.launchPersistentContext(profile, {
    channel: useChrome ? 'chrome' : 'chromium',
    headless: !headed,
    args: launchArgs,
    // Playwright pornește browserul cu extensiile oprite; aici avem nevoie de ele
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1000, height: 700 },
  });
  const consoleIssues = [];   // erori: pică proba
  const consoleWarnings = []; // avertismente: se listează
  const foreignRequests = [];
  const result = { url: targetUrl, video, checks };

  try {
    const browserVersion = context.browser()?.version() ?? 'necunoscută';
    result.browser = browserVersion;
    console.log(`browser: ${useChrome ? 'Google Chrome' : 'Chromium'} ${browserVersion}${headed ? '' : ' (fără fereastră)'}`);

    // identitatea extensiei: în Chromium o dă service worker-ul; în Chrome, încărcarea prin protocol
    let extensionId;
    let sw = null;
    if (useChrome) {
      const cdp = await context.browser().newBrowserCDPSession();
      extensionId = (await cdp.send('Extensions.loadUnpacked', { path: extensionDir })).id;
    } else {
      sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 15000 }));
      extensionId = new URL(sw.url()).host;
    }
    // setările se citesc și se scriu dintr-o pagină a extensiei, ca din fereastra ei de comenzi
    const control = await context.newPage();
    await control.goto(`chrome-extension://${extensionId}/popup.html`);
    const storageSet = (obj) => control.evaluate((o) => chrome.storage.local.set(o), obj);
    const storageGet = (key) => control.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k]), key);
    // fiecare filă își scrie starea la `status:<idFilă>`: iau pe cea mai proaspătă, cu id-ul filei în `tab`
    const readStatus = () => control.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      let best = null;
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('status:') && value && (!best || value.t > best.t)) best = { ...value, tab: Number(key.slice(7)) };
      }
      return best;
    });
    // comenzile se dau unei file; pagina de probă își află id-ul când scrie prima stare
    let pageTab = null;
    const sendCmd = (name) => storageSet({ cmd: { name, id: Date.now(), tab: pageTab } });
    // pe Zoom și Teams comutatorul se bifează abia după ce pagina s-a încărcat, cum face un om
    // care îl pornește cu apelul deschis: trebuie să prindă fără reîncărcarea paginii
    await storageSet({ enabled: true, otherSites: false, debug: false, skin });
    const manifest = await control.evaluate(() => chrome.runtime.getManifest());
    check('extensia s-a încărcat', manifest.name === 'Vanish no Jutsu', `„${manifest.name}” ${manifest.version}`);
    control.on('console', (m) => { if (m.type() === 'error') consoleIssues.push(`[fereastra extensiei] ${m.text()}`); });
    control.on('pageerror', (e) => consoleIssues.push(`[fereastra extensiei] ${e.message}`));

    context.on('request', (req) => {
      const u = req.url();
      let from = '';
      try { from = req.frame().url(); } catch {}
      let worker = '';
      try { worker = req.serviceWorker()?.url() ?? ''; } catch {}
      // „ale noastre” = pornite din iframe-ul extensiei sau din service worker-ul ei, nu din pagina gazdă
      const ours = from.startsWith('chrome-extension://') || worker.startsWith('chrome-extension://');
      const internal = u.startsWith('chrome-extension://') || u.startsWith('data:') || u.startsWith('blob:');
      if (ours && !internal) foreignRequests.push(u);
    });
    if (sw) sw.on('console', (m) => {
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
      const wanted = new URL(targetUrl).hostname;
      const stayed = otherSites
        ? /(^|\.)zoom\.us$|^teams\.(microsoft\.com|live\.com|cloud\.microsoft)$/.test(host)
        : host === 'meet.google.com';
      check(otherSites ? 'pagina a rămas pe un site pe care rulează extensia' : 'pagina a rămas pe meet.google.com', stayed, finalUrl.slice(0, 120));
      if (!stayed) throw new Error(`pagina a plecat de pe ${wanted} pe ${host}; extensia nu rulează acolo`);
      result.title = await page.title();
      const csp = await page.evaluate(async () => {
        const r = await fetch(location.href, { credentials: 'omit' }).catch(() => null);
        return r ? r.headers.get('content-security-policy') : null;
      });
      result.csp = csp;
      console.log(`titlu: ${result.title}`);
      console.log(`CSP-ul paginii: ${csp}`);
    }
    if (otherSites) {
      await storageSet({ otherSites: true });
      await sleep(300);
      console.log('comutatorul pentru Zoom și Teams: bifat după încărcarea paginii');
    }
    // dacă pagina a cerut ea însăși camera, iframe-ul extensiei e deja pus
    result.pageAskedCamera = await page.evaluate(() => !!document.querySelector('iframe[data-ddc-iframe]'));
    // pe pagina reală, camera cerută de pagină rămâne a ei: proba nu o poate opri
    const pageHoldsCamera = !isLocal && result.pageAskedCamera;
    if (!isLocal) console.log(`pagina a cerut singură camera înainte de probă: ${result.pageAskedCamera ? 'da' : 'nu'}`);
    await page.evaluate(HELPERS);
    result.gpu = await page.evaluate(() => window.__proba.gpu());
    console.log(`placa video văzută de pagină: ${result.gpu}`);

    // 1. fluxul primit de pagină
    let info = null;
    let adopted = false;
    if (isLocal) {
      info = await page.evaluate(async () => window.__proba.attach(await window.__pageStreamPromise));
    } else if (pageHoldsCamera) {
      // aplicația de apel a cerut ea camera: măsor chiar imaginea pe care și-o arată ea
      for (let i = 0; i < 20 && !info; i++) {
        info = await page.evaluate(() => window.__proba.adopt());
        if (!info) await sleep(500);
      }
      adopted = !!info;
      check('cererea de cameră făcută de pagina însăși a trecut prin extensie', true,
        'iframe-ul extensiei era pus înainte ca proba să ceară ceva');
      if (adopted) {
        console.log('      (pagina își arată camera într-un <video>; proba măsoară chiar acea imagine)');
      } else {
        console.log('      (pagina a cerut camera, dar nu o arată nicăieri; proba își cere un flux al ei, pe lângă al paginii)');
        info = await page.evaluate(() => window.__proba.open({
          audio: false,
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        }));
      }
    } else {
      info = await page.evaluate(() => window.__proba.open({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      }));
    }
    result.stream = info;
    result.adopted = adopted;
    if (!isLocal) await page.screenshot({ path: path.join(shotsDir, '00-pagina.png') }).catch(() => {});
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
      status = await readStatus();
      if (status && Date.now() - status.t < 3000) break;
      await sleep(500);
    }
    const loaded = !!status && Date.now() - status.t < 3000;
    if (loaded) {
      pageTab = status.tab;
      // fereastra extensiei, deschisă ca filă pentru capturi, arată fila paginii de probă
      await control.goto(`chrome-extension://${extensionId}/popup.html?tab=${pageTab}`);
    }
    result.loadMs = Date.now() - t0;
    check('modelele s-au încărcat și analiza rulează', loaded,
      loaded ? `după ${((Date.now() - t0) / 1000).toFixed(1)} s, pe ${status.delegate}` : 'fără stare în 90 s');
    if (!loaded) throw new Error('pagina de prelucrare nu a pornit');

    // videoul de probă începe cu camera goală și apoi intră omul: aștept începutul lui,
    // ca fotografia camerei goale să fie luată și omul să fie în cadru pe toată durata probei
    if (video) {
      const tSync = Date.now();
      let seenEmpty = false;
      while (Date.now() - tSync < 45000) {
        const s = await readStatus();
        if (s && !s.person) seenEmpty = true;
        if (s && s.person && s.photo === 'good' && (seenEmpty || pageHoldsCamera)) break;
        await sleep(250);
      }
      await sleep(2000);
      status = await readStatus();
      console.log(`      (potrivit cu videoul de probă în ${((Date.now() - tSync) / 1000).toFixed(1)} s; om în cadru: ${status.person}, imaginea camerei goale: ${status.photo})`);
    }

    // 3. repaus: cadrele curg neatinse
    const idle = await page.evaluate(() => window.__proba.fps(5000));
    result.fpsIdle = idle.fps;
    check('în repaus cadrele curg', idle.fps >= 10, `${idle.fps.toFixed(1)} cadre/s (${idle.frames} în 5 s)`);
    await sleep(1500);
    status = await readStatus();
    result.statusIdle = status;
    console.log(`stare în repaus: ${JSON.stringify(status)}`);
    await saveShot(page, '01-repaus');
    await control.screenshot({ path: path.join(shotsDir, '01-fereastra-extensiei.png') }).catch(() => {});
    // 3b. fără imaginea camerei goale, omul nu e ascuns: i se spune pe pagină ce are de făcut
    if (video && isLocal) {
      await sendCmd('relearn');
      await sleep(3600);
      status = await readStatus();
      // nota nepoftită vine cel mult o dată la două minute: dacă videoul a pornit cu omul în cadru, a apărut deja
      const asked = await page.evaluate(() => window.__proba.note() || (window.__proba.notes.includes('need') ? 'need' : ''));
      check('cu imaginea camerei goale uitată și omul în cadru, pagina arată nota care îi cere să iasă', status.photo === 'none' && asked === 'need',
        `imaginea camerei goale: ${status.photo}; nota: ${asked || 'niciuna'}`);
      await sendCmd('toggle');
      const flow = await page.evaluate(() => window.__proba.fps(1200));
      status = await readStatus();
      const refused = await page.evaluate(() => window.__proba.note());
      await saveShot(page, '03b-refuzat');
      await page.screenshot({ path: path.join(shotsDir, '03b-pagina-cu-nota.png') }).catch(() => {});
      await control.screenshot({ path: path.join(shotsDir, '03b-fereastra-extensiei-fara-fotografie.png') }).catch(() => {});
      // cadrele neatinse vin în ritmul camerei; un efect pornit le-ar fi rărit
      check('fără imaginea camerei goale, comanda nu ascunde pe nimeni și camera trece neatinsă',
        status.state === 'present' && refused === 'refused' && flow.fps >= 24,
        `stare ${status.state}; nota: ${refused || 'niciuna'}; ${flow.fps.toFixed(1)} cadre/s`);

      // videoul se reia: cadrul e iar gol, fotografia se ia singură și nota spune că se poate.
      // Din cadrele goale țin unul minte: cu el se compară apoi imaginea „ascuns”.
      const tWait = Date.now();
      const taken = [];
      let sawReady = false;
      let again = null;
      let emptyAt = 0;
      while (Date.now() - tWait < 60000) {
        if ((await page.evaluate(() => window.__proba.note())) === 'ready') sawReady = true;
        again = await readStatus();
        if (again && !again.person && !emptyAt) emptyAt = Date.now();
        if (emptyAt && again && !again.person && taken.length < 14) {
          const name = `gol-${taken.length}`;
          await page.evaluate((n) => window.__proba.keepAs(n), name);
          taken.push({ name, at: Date.now() });
        }
        if (emptyAt && again && again.person && again.photo === 'good') break;
        await sleep(200);
      }
      const tPerson = Date.now();
      for (let i = 0; i < 8 && !sawReady; i++) { await sleep(250); sawReady = (await page.evaluate(() => window.__proba.note())) === 'ready'; }
      check('după ce cadrul a fost iar gol, fotografia e luată din nou și nota spune că acum se poate',
        !!again && again.photo === 'good' && sawReady, `după ${((tPerson - tWait) / 1000).toFixed(1)} s; imaginea camerei goale: ${again ? again.photo : '?'}; nota „gata” văzută: ${sawReady ? 'da' : 'nu'}`);
      // starea vine cu până la o secundă întârziere, iar omul intră în cadru treptat: iau cadrul
      // ținut minte cu cel puțin două secunde înainte ca starea să-l arate pe om
      const early = taken.filter((c) => c.at <= tPerson - 2000);
      const pick = early.length ? early[early.length - 1] : taken[0];
      if (pick) { result.emptyRef = pick.name; await page.evaluate((n) => window.__proba.forget(n), pick.name); }
      await sleep(2500);
    }

    const idleStats = await page.evaluate(() => window.__proba.stats());
    await page.evaluate(() => window.__proba.keep());

    // 4. dispariția
    canHide = ((await readStatus()) || {}).photo === 'good';
    await sendCmd('toggle');
    const out = [];
    const tOut = Date.now();
    let shot = 0;
    while (Date.now() - tOut < TRANSITION_MS + 400) {
      const s = await page.evaluate(() => window.__proba.stats());
      out.push({ ms: Date.now() - tOut, luma: s.luma, yellow: s.yellow });
      if (Date.now() - tOut >= shot * TRANSITION_MS / 28) await saveShot(page, `02-dispare-${String(shot++).padStart(2, '0')}-${String(Date.now() - tOut).padStart(4, '0')}ms`);
    }
    const peakLuma = Math.max(...out.map((s) => s.luma));
    const peakYellow = Math.max(...out.map((s) => s.yellow));
    result.vanish = { idleLuma: idleStats.luma, peakLuma, idleYellow: idleStats.yellow, peakYellow, samples: out.length };
    if (skin === 'crows') {
      // ciorile nu luminează imaginea: stolul o întunecă
      const lowLuma = Math.min(...out.map((s) => s.luma));
      result.vanish.lowLuma = lowLuma;
      checkHidden('la dispariție se văd ciorile', lowLuma < idleStats.luma - 3,
        `luminozitate ${idleStats.luma.toFixed(1)} → minim ${lowLuma.toFixed(1)}`);
    } else if (skin === 'kamui') {
      // omul nu se stinge deodată: între imaginea cu el și camera goală sunt multe cadre pe jumătate
      const from = idleStats.luma, to = out.at(-1).luma;
      const between = out.filter((s) => (s.luma - from) / (to - from) > 0.1 && (s.luma - from) / (to - from) < 0.9).length;
      result.vanish.between = between;
      checkHidden('la dispariție omul se scurge treptat', Math.abs(to - from) > 2 && between >= 4,
        `luminozitate ${from.toFixed(1)} → ${to.toFixed(1)}, ${between} cadre între ele din ${out.length}`);
    } else {
      checkHidden('la dispariție se vede fulgerul', peakLuma > idleStats.luma + 8 || peakYellow > idleStats.yellow + 0.01,
        `luminozitate ${idleStats.luma.toFixed(1)} → vârf ${peakLuma.toFixed(1)}; galben aprins ${(idleStats.yellow * 100).toFixed(2)}% → ${(peakYellow * 100).toFixed(2)}%`);
    }

    await sleep(1200);
    status = await readStatus();
    checkHidden('după dispariție starea e „absent”', status && status.state === 'absent', status ? status.state : 'fără stare');
    if (!canHide) {
      check('fără imaginea camerei goale, comanda nu ascunde pe nimeni', status && status.state === 'present' && status.photo !== 'good',
        status ? `stare ${status.state}; imaginea camerei goale: ${status.photo}` : 'fără stare');
    }
    const absent = await page.evaluate(() => window.__proba.fps(5000));
    result.fpsAbsent = absent.fps;
    check('cât ești ascuns, cadrele prelucrate curg', absent.fps >= 5, `${absent.fps.toFixed(1)} cadre/s (${absent.frames} în 5 s)`);
    status = await readStatus();
    result.statusAbsent = status;
    console.log(`stare ascuns: ${JSON.stringify(status)}`);
    await saveShot(page, '03-ascuns');
    if (adopted) await page.screenshot({ path: path.join(shotsDir, '03-pagina-ascuns.png') }).catch(() => {});
    result.diffAbsent = await page.evaluate(() => window.__proba.diff());
    if (status.person) {
      check('imaginea fără om diferă de cea cu om', result.diffAbsent > 2, `diferență medie ${result.diffAbsent.toFixed(1)} din 255`);
    } else {
      console.log(`      (în imagine nu e niciun om; diferența față de repaus: ${result.diffAbsent.toFixed(1)})`);
    }
    if (result.emptyRef) {
      const left = await page.evaluate((n) => window.__proba.residue(n), result.emptyRef);
      result.residue = left;
      check('cât ești ascuns, imaginea e camera goală, fără nicio urmă din om', !!left && left.mean < 3 && left.worst < 10,
        left ? `diferență față de camera goală, cu lumina egalată: ${left.mean.toFixed(2)} din 255 în medie, ${left.worst.toFixed(2)} în cel mai rău pătrat de 32 de puncte (la ${left.at}); lumina ${left.gain.map((g) => g.toFixed(2)).join(', ')}` : 'fără cadru de comparat');
    }
    const dimsAbsent = await page.evaluate(() => window.__proba.info());
    check('dimensiunea rămâne aceeași și cu efectul pornit',
      dimsAbsent.videoWidth === info.videoWidth && dimsAbsent.videoHeight === info.videoHeight,
      `${dimsAbsent.videoWidth}×${dimsAbsent.videoHeight}`);

    await control.screenshot({ path: path.join(shotsDir, '03-fereastra-extensiei-ascuns.png') }).catch(() => {});

    // 5. revenirea
    await sendCmd('toggle');
    const tIn = Date.now();
    shot = 0;
    const back = [];
    while (Date.now() - tIn < TRANSITION_MS + 400) {
      const s = await page.evaluate(() => window.__proba.stats());
      back.push(s.luma);
      if (Date.now() - tIn >= shot * TRANSITION_MS / 28) await saveShot(page, `04-revine-${String(shot++).padStart(2, '0')}-${String(Date.now() - tIn).padStart(4, '0')}ms`);
    }
    await sleep(1200);
    status = await readStatus();
    check('după revenire starea e „present”', status && status.state === 'present', status ? status.state : 'fără stare');
    await saveShot(page, '05-revenit');

    // modul de reglaj: punctele mâinii și zona frunții desenate peste imagine
    await storageSet({ debug: true });
    await sleep(1200);
    await saveShot(page, '05-reglaj');
    await storageSet({ debug: false });
    await sleep(600);
    const after = await page.evaluate(() => window.__proba.fps(3000));
    result.fpsAfter = after.fps;
    check('după revenire cadrele curg iar neatinse', after.fps >= 10, `${after.fps.toFixed(1)} cadre/s`);

    if (pageHoldsCamera) {
      await page.screenshot({ path: path.join(shotsDir, '06-pagina-la-final.png') }).catch(() => {});
      console.log('      (pagina ține și ea camera pornită: pașii cu oprit, repornit și comutatorul se probează pe pagina locală)');
      await page.evaluate(() => window.__proba.stop()).catch(() => {});
    } else {
    // 6. camera oprită: analiza se oprește și ea
    await page.evaluate(() => window.__proba.stop());
    await sleep(2500);
    const s1 = await readStatus();
    await sleep(2500);
    const s2 = await readStatus();
    check('la oprirea camerei, analiza se oprește', s1 && s2 && s1.t === s2.t, 'starea nu se mai actualizează');

    // 7. camera repornită (aplicația de apel o reface la oprit/pornit sau la schimbarea camerei)
    const again = await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 640 }, height: { ideal: 360 } } }));
    const againFps = await page.evaluate(() => window.__proba.fps(3000));
    result.again = { info: again, fps: againFps.fps };
    check('la repornirea camerei, fluxul nou trece iar prin extensie', again.isGenerator && againFps.fps >= 10,
      `${again.kind}, ${again.videoWidth}×${again.videoHeight}, ${againFps.fps.toFixed(1)} cadre/s`);
    await sleep(2500);
    const s3 = await readStatus();
    check('analiza repornește pe fluxul nou', s3 && s3.t > s2.t && s3.width === again.videoWidth, s3 ? `${s3.width}×${s3.height}` : 'fără stare');

    // 7b. fluxul clonat de pagină: clona rămâne vie după oprirea originalului, iar oprirea ei stinge camera
    const cloned = await page.evaluate(() => window.__proba.swapToClone());
    const clonedFps = await page.evaluate(() => window.__proba.fps(2500));
    check('o clonă a fluxului rămâne vie după ce originalul e oprit', cloned.readyState === 'live' && clonedFps.fps >= 10,
      `${clonedFps.fps.toFixed(1)} cadre/s pe clonă`);
    await page.evaluate(() => window.__proba.stop());
    await sleep(2500);
    const c1 = await readStatus();
    await sleep(2500);
    const c2 = await readStatus();
    check('la oprirea clonei, camera e eliberată', c1 && c2 && c1.t === c2.t, 'starea nu se mai actualizează');

    // 8. oprită din comutator: camera rămâne neatinsă, iar comenzile nu fac nimic
    await storageSet({ enabled: false });
    await sleep(300);
    const off = await page.evaluate(() => window.__proba.open({ video: true }));
    check('cu extensia oprită, pagina primește camera neatinsă', !off.isGenerator && off.kind === 'MediaStreamTrack', off.kind);
    await sendCmd('toggle');
    await sleep(300);
    await page.evaluate(() => window.__proba.stop());
    await storageSet({ enabled: true });

    // 8b. camera oprită și repornită pe loc cât omul e ascuns: reapare în cadru
    await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } }));
    let sr = null;
    for (let i = 0; i < 40; i++) {
      sr = await readStatus();
      if (sr && !sr.error && Date.now() - sr.t < 1500 && sr.width === 1280) break;
      await sleep(250);
    }
    const before = sr ? sr.state : 'fără stare';
    await sendCmd('toggle');
    await sleep(TRANSITION_MS + 1100); // tranziția și încă o scriere a stării (una pe secundă)
    const hiddenState = (await readStatus())?.state;
    await page.evaluate(() => window.__proba.stop());
    await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } }));
    const tRe = Date.now();
    for (let i = 0; i < 40; i++) {
      sr = await readStatus();
      if (sr && !sr.error && sr.t > tRe + 300) break;
      await sleep(250);
    }
    check('comanda dată cât extensia era oprită nu a ascuns pe nimeni', before === 'present', before);
    checkHidden('camera oprită și repornită pe loc cât omul e ascuns îl readuce în cadru',
      hiddenState === 'absent' && sr && sr.state === 'present',
      `${before} → ${hiddenState} → oprit, repornit → ${sr ? sr.state : 'fără stare'}`);
    await page.evaluate(() => window.__proba.stop());
    await sleep(300);

    // 9. prelucrarea se rupe cât omul e ascuns: nu iese niciun cadru brut; după 3 s extensia renunță
    await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } }));
    let st = null;
    for (let i = 0; i < 40; i++) {
      st = await readStatus();
      if (st && !st.error && Date.now() - st.t < 1500 && st.width === 1280) break;
      await sleep(250);
    }
    check('la o nouă pornire a camerei omul e în cadru', st && st.state === 'present', st ? st.state : 'fără stare');
    await sendCmd('toggle');
    await sleep(TRANSITION_MS + 1100); // tranziția și încă o scriere a stării (una pe secundă)
    st = await readStatus();
    await page.evaluate(() => window.__proba.keep());
    const removed = await page.evaluate(() => window.__proba.removeExtensionFrame());
    await sleep(300);
    const held = await page.evaluate(() => window.__proba.fps(1500));
    const heldDiff = await page.evaluate(() => window.__proba.diff());
    checkHidden('cu prelucrarea ruptă cât omul e ascuns, rămâne ultima imagine desenată', removed && st.state === 'absent' && heldDiff < 0.5 && held.fps < 8,
      `stare ${st.state}; diferență față de imaginea ascunsă ${heldDiff.toFixed(2)} din 255; ${held.fps.toFixed(1)} cadre/s`);
    await sleep(2500);
    const freed = await page.evaluate(() => window.__proba.fps(2000));
    check('după 3 secunde fără prelucrare, camera merge iar neatinsă', freed.fps >= 10, `${freed.fps.toFixed(1)} cadre/s`);
    await page.evaluate(() => window.__proba.stop());
    const fresh = await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } }));
    let st2 = null;
    const tNew = Date.now();
    for (let i = 0; i < 60; i++) {
      st2 = await readStatus();
      if (st2 && !st2.error && st2.t > tNew) break;
      await sleep(250);
    }
    check('la următoarea pornire a camerei, prelucrarea pornește din nou, cu omul în cadru',
      fresh.isGenerator && st2 && st2.t > tNew && st2.state === 'present', st2 ? st2.state : 'fără stare');
    await page.evaluate(() => window.__proba.stop());
    }

    // 10. două file cu apel deschis: fiecare cu starea ei, iar o comandă merge doar la fila căreia i-a fost dată
    if (isLocal && video) {
      const allStatuses = () => control.evaluate(async () => {
        const all = await chrome.storage.local.get(null);
        return Object.entries(all).filter(([key, value]) => key.startsWith('status:') && value)
          .map(([key, value]) => ({ ...value, tab: Number(key.slice(7)) }));
      });
      const statusOf = async (tab) => (await allStatuses()).find((x) => x.tab === tab) || null;
      const freshOnes = async () => (await allStatuses()).filter((x) => !x.error && Date.now() - x.t < 3000);

      // la pasul 9 prima filă și-a oprit camera: o pornește din nou, iar a doua filă își cere camera la încărcare
      const page2 = await context.newPage();
      page2.on('console', (m) => {
        if (m.type() === 'error') consoleIssues.push(`[error, fila 2] ${m.text()}`);
        else if (m.type() === 'warning') consoleWarnings.push(m.text());
      });
      page2.on('pageerror', (e) => consoleIssues.push(`[eroare de pagină, fila 2] ${e.message}`));
      await page2.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page2.evaluate(HELPERS);
      await page2.evaluate(async () => window.__proba.attach(await window.__pageStreamPromise));
      await page.evaluate(() => window.__proba.open({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } }));

      // fotografia camerei goale se ia la fiecare filă separat, din cadrul gol al clipului; aștept ca
      // în ambele file omul să fie iar în cadru, cu fotografia bună, și dau comenzile imediat după
      // (clipul are cadrul gol doar 2,5 s la fiecare 30 s)
      const tTwo = Date.now();
      const emptySeen = new Set();
      let pair = null;
      while (Date.now() - tTwo < 90000 && !pair) {
        const now = await freshOnes();
        for (const x of now) if (!x.person) emptySeen.add(x.tab);
        const first = now.find((x) => x.tab === pageTab);
        const second = now.find((x) => x.tab !== pageTab);
        if (first && second && [first, second].every((x) => emptySeen.has(x.tab) && x.person && x.photo === 'good')) pair = { first, second };
        else await sleep(250);
      }
      console.log(`      (două file cu omul în cadru și fotografia bună după ${((Date.now() - tTwo) / 1000).toFixed(1)} s: ${pair ? 'da' : 'nu'})`);
      const tab2 = pair ? pair.second.tab : null;

      const keys = await freshOnes();
      check('două file au fiecare starea ei', !!pair && keys.length === 2 && new Set(keys.map((x) => x.tab)).size === 2,
        `chei ${keys.map((x) => `status:${x.tab} (${x.state}, fotografie ${x.photo}, ${x.person ? 'om' : 'gol'}, cadru gol văzut: ${emptySeen.has(x.tab) ? 'da' : 'nu'})`).join(', ') || 'niciuna'}`);

      let afterFirst = null;
      let afterSecond = null;
      let backFirst = null;
      if (pair) {
        await sendCmd('toggle');
        await sleep(TRANSITION_MS + 800);
        // starea se scrie o dată pe secundă: dacă ultima scriere a prins dispariția la mijloc, mai aștept puțin
        for (let i = 0; i < 8; i++) {
          afterFirst = await statusOf(pageTab);
          if (afterFirst && afterFirst.state === 'absent') break;
          await sleep(250);
        }
        afterSecond = await statusOf(tab2);
        await page2.screenshot({ path: path.join(shotsDir, '07-a-doua-fila.png') }).catch(() => {});
        await control.screenshot({ path: path.join(shotsDir, '07-fereastra-extensiei-prima-fila-ascunsa.png') }).catch(() => {});
        // și înapoi, ca prima filă să rămână cum era
        await sendCmd('toggle');
        await sleep(TRANSITION_MS);
        for (let i = 0; i < 16; i++) {
          backFirst = await statusOf(pageTab);
          if (backFirst && backFirst.state === 'present' && Date.now() - backFirst.t < 2000) break;
          await sleep(250);
        }
      }
      check('comanda dată unei file nu o atinge pe cealaltă',
        !!afterFirst && afterFirst.state === 'absent' && !!afterSecond && afterSecond.state === 'present' && !!backFirst && backFirst.state === 'present',
        `prima filă: ${afterFirst ? afterFirst.state : '?'}, a doua: ${afterSecond ? afterSecond.state : '?'}; după a doua comandă prima: ${backFirst ? backFirst.state : '?'}`);

      await page2.close();
      const tClose = Date.now();
      let gone = false;
      for (let i = 0; i < 12 && !gone; i++) {
        await sleep(250);
        gone = tab2 !== null && !(await statusOf(tab2));
      }
      check('la închiderea unei file, starea ei dispare', gone,
        `${tab2 === null ? 'a doua filă nu a ajuns la stare' : `status:${tab2} ${gone ? 'șters' : 'tot acolo'} după ${((Date.now() - tClose) / 1000).toFixed(1)} s`}`);
      await page.evaluate(() => window.__proba.stop());
    }

    await sleep(500);
    result.consoleIssues = consoleIssues;
    result.consoleWarnings = consoleWarnings;
    result.foreignRequests = foreignRequests;
    const ownIssues = isLocal ? consoleIssues : consoleIssues.filter((m) => /Vanish no Jutsu|chrome-extension:/.test(m));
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
