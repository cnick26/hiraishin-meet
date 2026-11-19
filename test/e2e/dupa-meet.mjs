// Probă pentru luminile puse după prelucrarea paginii de apel.
//
// Meet își trece imaginea camerei prin prelucrarea lui (fundal virtual, estompare) și o scrie
// într-un generator al lui; din acela pleacă imaginea proprie și cea trimisă celorlalți. Pagina
// locală de aici imită lanțul: cititor pe imaginea camerei → un „fundal virtual” care păstrează
// din cameră doar o bandă din mijloc și pune verde plin în rest → generator → clonă arătată.
// Luminile efectului (fulgerul, inelul) trebuie să se vadă și peste verde, adică puse DUPĂ
// prelucrarea paginii; desenate la cameră, ar fi tăiate.
//
//   node test/e2e/dupa-meet.mjs --video=<fișier .mjpeg cu un om>
//   --chromium        în Chromium-ul Playwright, nu în Google Chrome instalat
//   --shots=<folder>  unde salvează câte un cadru din dispariție (implicit test/e2e/.tmp/dupa-meet)
//   --doar=<variante> doar variantele numite, despărțite prin virgulă
//
// Variantele încercate:
//   main       pagina prelucrează pe firul ei
//   worker     pagina își mută fluxurile într-un worker
//   altitimpi  pagina își pune alți timpi pe cadre (recunoașterea cade pe mărime)
//   fara       pagina își ia generatorul pe lângă extensie: etajul lipsește, iar luminile rămân
//              la cameră și sunt tăiate (plasa de siguranță: nimic nu se rupe)
//   oprita     extensia e oprită din comutator la încărcarea paginii: generatorul paginii rămâne neatins
//
// Nu pornește camera reală și nu folosește profilul tău de Chrome.

import { chromium } from 'playwright';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(here, '../../extension');
const tmpDir = path.join(here, '.tmp');

const args = process.argv.slice(2);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const video = opt('video') ? path.resolve(opt('video')) : null;
const shotsDir = path.resolve(opt('shots') || path.join(tmpDir, 'dupa-meet'));
const useChrome = !args.includes('--chromium');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'OK  ' : 'PICĂ'}  ${name}${detail !== '' ? `  [${detail}]` : ''}`);
};

// Codul „paginii de apel”. Fără CSP: partea asta a extensiei nu atinge regulile de securitate ale paginii.
const pageHtml = (variant) => `<!doctype html><meta charset="utf-8"><video id="v" autoplay muted playsinline></video><script>
const variant = ${JSON.stringify(variant)};
const WORK = ${'`'}
  function start(readable, writable, retime) {
    let c = null, x = null;
    readable.pipeThrough(new TransformStream({ transform(frame, ctl) {
      const w = frame.displayWidth, h = frame.displayHeight;
      if (!c || c.width !== w) { c = new OffscreenCanvas(w, h); x = c.getContext('2d', { alpha: false }); }
      x.fillStyle = 'rgb(0,160,0)'; x.fillRect(0, 0, w, h);
      const sx = Math.round(w * 0.3), sw = Math.round(w * 0.4);
      x.drawImage(frame, sx, 0, sw, h, sx, 0, sw, h);
      const out = new VideoFrame(c, { timestamp: retime ? Math.round(performance.now() * 1000) : frame.timestamp });
      frame.close();
      ctl.enqueue(out);
    } })).pipeTo(writable).catch(() => {});
  }
${'`'};
window.__ready = (async () => {
  const cam = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
  const camTrack = cam.getVideoTracks()[0];
  let Gen = window.MediaStreamTrackGenerator, Proc = window.MediaStreamTrackProcessor;
  if (variant === 'fara') {
    // constructorii unui cadru gol din pagină nu sunt atinși de extensie
    const f = document.createElement('iframe'); document.body.appendChild(f);
    Gen = f.contentWindow.MediaStreamTrackGenerator; Proc = f.contentWindow.MediaStreamTrackProcessor;
  }
  const proc = new Proc({ track: camTrack });
  const gen = new Gen({ kind: 'video' });
  const retime = variant === 'altitimpi';
  if (variant === 'worker') {
    const worker = new Worker(URL.createObjectURL(new Blob([WORK + 'onmessage = (e) => start(e.data.readable, e.data.writable, e.data.retime);'], { type: 'text/javascript' })));
    const readable = proc.readable, writable = gen.writable;
    worker.postMessage({ readable, writable, retime }, [readable, writable]);
  } else {
    (0, eval)(WORK); start(proc.readable, gen.writable, retime);
  }
  const selfView = gen.clone();
  window.__gen = gen; window.__cam = camTrack;
  const v = document.getElementById('v');
  v.srcObject = new MediaStream([selfView]);
  await v.play();
  return {
    isGenerator: gen instanceof MediaStreamTrackGenerator,
    selfView: selfView.constructor.name,
    // generatorul trecut prin extensie are fluxul de scriere pus pe el; cel neatins îl are doar pe prototip
    wrapped: !!Object.getOwnPropertyDescriptor(gen, 'writable'),
    camera: camTrack.constructor.name,
  };
})();
const c = document.createElement('canvas'); c.width = 320; c.height = 180;
const x = c.getContext('2d', { willReadFrequently: true });
// În afara benzii din mijloc pagina pune verde plin: orice altceva acolo sunt lumini puse după ea.
window.__measure = (ms, grab) => new Promise((resolve) => {
  const v = document.getElementById('v'); const start = performance.now();
  let n = 0, maxLit = 0, litFrames = 0, lastLit = 0, shot = null;
  const tick = (now) => {
    x.drawImage(v, 0, 0, 320, 180); const d = x.getImageData(0, 0, 320, 180).data;
    let lit = 0, tot = 0;
    for (let yy = 0; yy < 180; yy++) for (let xx = 0; xx < 320; xx++) {
      if (xx > 80 && xx < 240) continue;
      const i = (yy * 320 + xx) * 4; tot++;
      if (d[i] > 45 || d[i + 2] > 45) lit++;
    }
    const frac = lit / tot; n++; lastLit = frac;
    if (frac > 0.005) litFrames++;
    if (frac > maxLit) {
      maxLit = frac;
      if (grab) { const big = document.createElement('canvas'); big.width = v.videoWidth; big.height = v.videoHeight; big.getContext('2d').drawImage(v, 0, 0); shot = big.toDataURL('image/jpeg', 0.85); }
    }
    if (now - start >= ms) resolve({ frames: n, fps: n / ((now - start) / 1000), litFrames, maxLit: maxLit * 100, lastLit: lastLit * 100, shot });
    else v.requestVideoFrameCallback(tick);
  };
  v.requestVideoFrameCallback(tick);
});
// cât s-a schimbat banda din mijloc față de măsurătoarea dinainte (0..255)
window.__band = () => {
  const v = document.getElementById('v'); x.drawImage(v, 0, 0, 320, 180);
  const d = x.getImageData(120, 20, 80, 150).data; const prev = window.__bandPrev; window.__bandPrev = d;
  if (!prev) return -1;
  let s = 0; for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
  return s / (d.length / 4 * 3);
};
</script>`;

async function runVariant(variant) {
  console.log(`\n== ${variant}`);
  const launchArgs = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-gpu'];
  if (useChrome) launchArgs.push('--enable-unsafe-extension-debugging');
  else launchArgs.push(`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`);
  if (video) launchArgs.push(`--use-file-for-fake-video-capture=${video}`);
  const context = await chromium.launchPersistentContext(path.join(tmpDir, `profil-dupa-${variant}-${Date.now()}`), {
    channel: useChrome ? 'chrome' : 'chromium',
    headless: true,
    args: launchArgs,
    ignoreDefaultArgs: ['--disable-extensions'],
  });
  try {
    let extensionId;
    if (useChrome) {
      const cdp = await context.browser().newBrowserCDPSession();
      extensionId = (await cdp.send('Extensions.loadUnpacked', { path: extensionDir })).id;
    } else {
      const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 15000 }));
      extensionId = new URL(sw.url()).host;
    }
    const control = await context.newPage();
    await control.goto(`chrome-extension://${extensionId}/popup.html`);
    const enabled = variant !== 'oprita';
    await control.evaluate((on) => chrome.storage.local.set({ enabled: on, debug: false }), enabled);
    const status = () => control.evaluate(() => chrome.storage.local.get('status').then((r) => r.status || {}));
    const toggle = () => control.evaluate(() => chrome.storage.local.set({ cmd: { name: 'toggle', id: Date.now() } }));

    await context.route('https://meet.google.com/**', (r) => r.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: pageHtml(variant),
    }));
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => errors.push(`eroare de pagină: ${e.message.slice(0, 200)}`));
    await page.goto('https://meet.google.com/proba-dupa');
    const ready = await page.evaluate(() => window.__ready);
    const staged = variant !== 'fara' && variant !== 'oprita';
    check('pagina și-a făcut generatorul și îl arată printr-o clonă', ready.selfView === 'MediaStreamTrack', JSON.stringify(ready));
    check(staged ? 'generatorul paginii trece prin extensie' : 'generatorul paginii e neatins', ready.wrapped === staged, `wrapped=${ready.wrapped}`);
    await sleep(6000);

    if (variant === 'oprita') {
      check('cu extensia oprită, camera paginii e cea brută', ready.camera === 'MediaStreamTrack', ready.camera);
      const flow = await page.evaluate(() => window.__measure(2000));
      check('cu extensia oprită, cadrele curg prin lanțul paginii', flow.fps >= 20 && flow.litFrames === 0, `${flow.fps.toFixed(1)} cadre/s`);
      check('fără erori în consolă', errors.length === 0, errors.length ? [...new Set(errors)].slice(0, 3).join(' | ') : '0 erori');
      return;
    }

    const expectLate = { main: 'ts', worker: 'ts', altitimpi: 'size', fara: undefined }[variant];
    const st = await status();
    check(staged ? 'imaginea de după pagină e recunoscută ca fiind a camerei' : 'fără etaj, nimic nu e socotit „după pagină”',
      st.late === expectLate, `late=${st.late ?? 'nimic'}, așteptat ${expectLate ?? 'nimic'}`);

    await page.evaluate(() => window.__band());
    const rest = await page.evaluate(() => window.__measure(2000));
    check('în repaus cadrele curg și peste verde nu e nimic', rest.fps >= 20 && rest.litFrames === 0, `${rest.fps.toFixed(1)} cadre/s, ${rest.litFrames} cadre cu lumini`);

    await toggle();
    const out = await page.evaluate(() => window.__measure(1300, true));
    if (out.shot) await writeFile(path.join(shotsDir, `${variant}-dispare.jpg`), Buffer.from(out.shot.split(',')[1], 'base64'));
    if (staged) check('la dispariție luminile se văd peste verde (puse după pagină)', out.litFrames >= 1 && out.maxLit > 1, `${out.litFrames} cadre, cel mult ${out.maxLit.toFixed(1)}% din verde luminat`);
    else check('fără etaj, luminile rămân la cameră și pagina le taie', out.litFrames === 0, `${out.litFrames} cadre cu lumini peste verde`);
    check('la sfârșitul dispariției nu rămâne nicio lumină', out.lastLit < 0.5, `${out.lastLit.toFixed(1)}%`);

    const hiddenFor = await page.evaluate(() => window.__measure(2000));
    const bandOut = await page.evaluate(() => window.__band());
    check('cât ești ascuns, peste verde nu e nimic', hiddenFor.litFrames === 0, `${hiddenFor.fps.toFixed(1)} cadre/s`);
    if (video) check('în banda din mijloc omul a dispărut', bandOut > 20, `diferență medie ${bandOut.toFixed(1)} din 255`);
    check('starea e „ascuns”', (await status()).state === 'absent');

    await toggle();
    const back = await page.evaluate(() => window.__measure(1300));
    if (staged) check('la revenire luminile se văd peste verde', back.litFrames >= 1 && back.maxLit > 1, `${back.litFrames} cadre, cel mult ${back.maxLit.toFixed(1)}%`);
    else check('fără etaj, nici la revenire nu apar lumini peste verde', back.litFrames === 0);
    const after = await page.evaluate(() => window.__measure(2000));
    const bandIn = await page.evaluate(() => window.__band());
    check('după revenire cadrele curg și peste verde nu e nimic', after.fps >= 20 && after.litFrames === 0, `${after.fps.toFixed(1)} cadre/s`);
    if (video) check('în banda din mijloc omul a revenit', bandIn > 20, `diferență medie ${bandIn.toFixed(1)} din 255`);

    const stopped = await page.evaluate(async () => {
      window.__gen.stop(); window.__cam.stop();
      await new Promise((r) => setTimeout(r, 800));
      return { gen: window.__gen.readyState, cam: window.__cam.readyState };
    });
    check('pagina își poate opri generatorul și camera', stopped.gen === 'ended' && stopped.cam === 'ended', JSON.stringify(stopped));
    check('fără erori în consolă', errors.length === 0, errors.length ? [...new Set(errors)].slice(0, 3).join(' | ') : '0 erori');
  } finally {
    await context.close();
  }
}

await rm(shotsDir, { recursive: true, force: true });
await mkdir(shotsDir, { recursive: true });
if (!video) console.log('fără --video: camera falsă arată modelul de test al browserului, fără om; verificările pe banda din mijloc se sar');
const only = opt('doar') ? opt('doar').split(',') : null;
for (const variant of ['main', 'worker', 'altitimpi', 'fara', 'oprita'].filter((v) => !only || only.includes(v))) {
  try {
    await runVariant(variant);
  } catch (err) {
    check(`varianta ${variant} a rulat până la capăt`, false, String(err && err.message).split('\n')[0]);
  }
}
console.log(`\nverificări: ${passed} trecute, ${failed} picate. Cadre salvate în ${shotsDir}`);
process.exit(failed ? 1 : 0);
