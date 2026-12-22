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
//   --skin=<flash|crows|kamui>  skin-ul efectului (implicit flash); la celelalte se verifică doar că se văd peste verde
//   --doar=<variante> doar variantele numite, despărțite prin virgulă
//
// Variantele încercate:
//   main       pagina prelucrează pe firul ei
//   worker     pagina își mută fluxurile într-un worker
//   altitimpi  pagina își pune alți timpi pe cadre (recunoașterea cade pe mărime)
//   fara       pagina își ia generatorul pe lângă extensie: etajul lipsește, iar luminile rămân
//              la cameră și sunt tăiate (plasa de siguranță: nimic nu se rupe)
//   oprita     extensia e oprită din comutator la încărcarea paginii: generatorul paginii rămâne neatins
//   decupat    pagina mărește imaginea camerei de 1,28 ori și o decupează necentrat (de la 2,5% din
//              lățime și 10% din înălțime), cum face încadrarea automată a lui Meet: luminile trebuie
//              să cadă tot pe om, nu unde era el în imaginea camerei
//   miscat     o decupare care se schimbă încet în timp, cu mărirea între 1,25 și 1,85
//
// Nu pornește camera reală și nu folosește profilul tău de Chrome.

import { chromium } from 'playwright';
import { SKINS } from '../../extension/src/skins.js';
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
const skin = opt('skin') || 'flash';
const EFFECT_WAIT_MS = SKINS[skin].outMs + 600, RETURN_WAIT_MS = SKINS[skin].inMs + 600;
const useChrome = !args.includes('--chromium');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// „Cadrele curg”: pagina de probă își desenează singură fiecare cadru și proba îl mai citește o dată,
// deci ritmul ei stă pe la 20-30 pe secundă și atinge uneori 19,9. Pragul întreabă dacă imaginea curge, nu cât de repede.
const MIN_FPS = 15;
let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'OK  ' : 'PICĂ'}  ${name}${detail !== '' ? `  [${detail}]` : ''}`);
};

// Decuparea făcută de pagină, pe variante: mărirea și de unde începe fereastra (părți din lățime și înălțime).
// Cifrele din „decupat” sunt cele măsurate în Meet-ul adevărat, cu încadrarea automată pornită.
const CROPS = { decupat: { s: 1.28, ox: 0.025, oy: 0.10 }, miscat: { moving: true } };
let plain = null; // unde cad luminile fără decupare (varianta main): locul omului în imaginea camerei

// Codul „paginii de apel”. Fără CSP: partea asta a extensiei nu atinge regulile de securitate ale paginii.
const pageHtml = (variant) => `<!doctype html><meta charset="utf-8"><video id="v" autoplay muted playsinline></video><script>
const variant = ${JSON.stringify(variant)};
const CROP = ${JSON.stringify(CROPS[variant] || null)};
const WORK = ${'`'}
  function start(readable, writable, retime, crop) {
    let c = null, x = null;
    readable.pipeThrough(new TransformStream({ transform(frame, ctl) {
      const w = frame.displayWidth, h = frame.displayHeight;
      if (!c || c.width !== w) { c = new OffscreenCanvas(w, h); x = c.getContext('2d', { alpha: false }); }
      x.fillStyle = 'rgb(0,160,0)'; x.fillRect(0, 0, w, h);
      const sx = Math.round(w * 0.2), sw = Math.round(w * 0.6);
      // decuparea paginii: punctul p al camerei ajunge la (p - o) * s
      let s = 1, ox = 0, oy = 0;
      if (crop && crop.moving) {
        // în Meet-ul adevărat mărirea a fost măsurată o dată 1,28 și altă dată 1,72: aici trece prin amândouă
        // și, ca încadrarea automată, ține omul (aflat cam la 45% din lățime) în mijlocul imaginii
        const k = (Math.sin(performance.now() / 16000 * 6.2832) + 1) / 2;
        s = 1.25 + 0.6 * k;
        ox = Math.min(Math.max(0.45 - 0.5 / s, 0), 1 - 1 / s); oy = Math.min(Math.max(0.5 - 0.45 / s, 0), 1 - 1 / s);
      } else if (crop) { s = crop.s; ox = crop.ox; oy = crop.oy; }
      self.__cropNow = { s, ox, oy };
      x.drawImage(frame, ox * w + sx / s, oy * h, sw / s, h / s, sx, 0, sw, h);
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
    const worker = new Worker(URL.createObjectURL(new Blob([WORK + 'onmessage = (e) => start(e.data.readable, e.data.writable, e.data.retime, null);'], { type: 'text/javascript' })));
    const readable = proc.readable, writable = gen.writable;
    worker.postMessage({ readable, writable, retime }, [readable, writable]);
  } else {
    (0, eval)(WORK); start(proc.readable, gen.writable, retime, CROP);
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
// În afara benzii din mijloc pagina pune verde plin (roșu și albastru zero): orice altceva acolo sunt
// lumini puse după ea. Pragul e jos, ca fulgerul de la revenire, scurt și slab pe margini, să fie prins
// pe mai multe cadre, nu pe unul singur.
window.__measure = (ms, grab) => new Promise((resolve) => {
  const v = document.getElementById('v'); const start = performance.now();
  let n = 0, maxLit = 0, litFrames = 0, lastLit = 0, shot = null;
  const tick = (now) => {
    x.drawImage(v, 0, 0, 320, 180); const d = x.getImageData(0, 0, 320, 180).data;
    let lit = 0, tot = 0;
    for (let yy = 0; yy < 180; yy++) for (let xx = 0; xx < 320; xx++) {
      if (xx > 60 && xx < 260) continue;
      const i = (yy * 320 + xx) * 4; tot++;
      if (d[i] > 24 || d[i + 2] > 24 || d[i + 1] < 90) lit++; // sau ciori: negru peste verde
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
// Unde cad luminile în imaginea ieșită din pagină, în puncte ale ei: la începutul dispariției
// silueta omului se face lumină. Față de cadrul ținut minte înainte (__base), punctele luminate
// tare (haina închisă devenită albă) fac o pată; mijlocul ei e locul luminilor. Fulgerul luminează
// și peretele, dar mult mai puțin, deci nu intră în pată.
const lc = document.createElement('canvas'); lc.width = 320; lc.height = 180;
const lx = lc.getContext('2d', { willReadFrequently: true });
const lumaOf = (d) => { const o = new Float32Array(320 * 180); for (let i = 0, j = 0; i < o.length; i++, j += 4) o[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; return o; };
window.__base = () => { lx.drawImage(document.getElementById('v'), 0, 0, 320, 180); window.__baseLuma = lumaOf(lx.getImageData(0, 0, 320, 180).data); };
window.__lights = (ms) => new Promise((resolve) => {
  const v = document.getElementById('v'); const start = performance.now();
  const k = v.videoWidth / 320; const base = window.__baseLuma;
  let best = 0, spot = null, crop = null;
  const tick = (now) => {
    lx.drawImage(v, 0, 0, 320, 180); const cur = lumaOf(lx.getImageData(0, 0, 320, 180).data);
    // doar rândurile camerei dintre 30% și 85% din înălțime: sunt în imagine la orice decupare de aici,
    // deci pata e tăiată la fel cu și fără mărire și mijlocul ei se poate compara
    const cn = self.__cropNow || { s: 1, ox: 0, oy: 0 };
    const y0 = Math.max(0, Math.round((0.30 - cn.oy) * cn.s * 180)), y1 = Math.min(180, Math.round((0.85 - cn.oy) * cn.s * 180));
    let n = 0, sxx = 0, syy = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = 0; xx < 320; xx++) {
      const i = yy * 320 + xx;
      if (cur[i] - base[i] > 110) { n++; sxx += xx; syy += yy; }
    }
    if (n > best) { best = n; spot = { x: (sxx / n) * k, y: (syy / n) * k }; crop = self.__cropNow ? { ...self.__cropNow } : null; }
    if (now - start >= ms) {
      const enough = best >= 320 * 180 * 0.005;
      resolve({ x: enough ? spot.x : null, y: enough ? spot.y : null, share: best / (320 * 180), width: v.videoWidth, height: v.videoHeight, crop });
    } else v.requestVideoFrameCallback(tick);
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
    await control.evaluate((on) => chrome.storage.local.set({ enabled: on.enabled, debug: false, skin: on.skin }), { enabled, skin });
    // fiecare filă își scrie starea la `status:<idFilă>`: iau pe cea mai proaspătă, cu id-ul filei în `tab`
    const readStatus = () => control.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      let best = null;
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('status:') && value && (!best || value.t > best.t)) best = { ...value, tab: Number(key.slice(7)) };
      }
      return best;
    });
    const status = async () => (await readStatus()) || {};
    // comanda se dă filei care și-a scris starea (pagina de probă e singura cu cameră)
    const toggle = async () => {
      const tab = (await readStatus())?.tab;
      await control.evaluate((tab) => chrome.storage.local.set({ cmd: { name: 'toggle', id: Date.now(), tab } }), tab);
    };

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
      check('cu extensia oprită, cadrele curg prin lanțul paginii', flow.fps >= MIN_FPS && flow.litFrames === 0, `${flow.fps.toFixed(1)} cadre/s`);
      check('fără erori în consolă', errors.length === 0, errors.length ? [...new Set(errors)].slice(0, 3).join(' | ') : '0 erori');
      return;
    }

    const expectLate = { main: 'ts', worker: 'ts', altitimpi: 'size', fara: undefined, decupat: 'ts', miscat: 'ts' }[variant];
    // omul se ascunde doar cu fotografia camerei goale: videoul de probă începe cu camera goală,
    // deci aștept până e luată și omul e în cadru (videoul se reia la fiecare 30 de secunde)
    if (video) {
      const t0 = Date.now();
      let ready = false;
      while (Date.now() - t0 < 50000) {
        const s = await status();
        if (s.photo === 'good' && s.person) { ready = true; break; }
        await sleep(300);
      }
      check('fotografia camerei goale e luată și omul e în cadru', ready, `după ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      await sleep(1500);
    }
    const st = await status();
    check(staged ? 'imaginea de după pagină e recunoscută ca fiind a camerei' : 'fără etaj, nimic nu e socotit „după pagină”',
      st.late === expectLate, `late=${st.late ?? 'nimic'}, așteptat ${expectLate ?? 'nimic'}`);

    await page.evaluate(() => window.__band());
    const rest = await page.evaluate(() => window.__measure(2000));
    check('în repaus cadrele curg și peste verde nu e nimic', rest.fps >= MIN_FPS && rest.litFrames === 0, `${rest.fps.toFixed(1)} cadre/s, ${rest.litFrames} cadre cu lumini`);

    await page.evaluate(() => window.__base());
    await toggle();
    const [out, spot] = await page.evaluate((ms) => Promise.all([window.__measure(ms, true), window.__lights(ms)]), EFFECT_WAIT_MS);
    if (out.shot) await writeFile(path.join(shotsDir, `${variant}-dispare.jpg`), Buffer.from(out.shot.split(',')[1], 'base64'));
    if (staged) check('la dispariție luminile se văd peste verde (puse după pagină)', out.litFrames >= 1 && out.maxLit > 1, `${out.litFrames} cadre, cel mult ${out.maxLit.toFixed(1)}% din verde luminat; ${out.fps.toFixed(1)} cadre/s`);
    else check('fără etaj, luminile rămân la cameră și pagina le taie', out.litFrames === 0, `${out.litFrames} cadre cu lumini peste verde`);
    check('la sfârșitul dispariției nu rămâne nicio lumină', out.lastLit < 0.5, `${out.lastLit.toFixed(1)}%`);

    // locul luminilor: fără decupare e locul omului în imaginea camerei; cu decupare trebuie să fie
    // locul omului în imaginea decupată, adică (p - o) * s
    if (video && variant === 'main' && skin === 'flash') {
      plain = spot.x !== null ? spot : null;
      check('locul luminilor se poate măsura (pata de lumină a siluetei)', !!plain,
        `x=${spot.x === null ? '?' : spot.x.toFixed(0)}, y=${spot.y === null ? '?' : spot.y.toFixed(0)} din ${spot.width}×${spot.height}; pata are ${(spot.share * 100).toFixed(1)}% din imagine`);
    }
    if (video && CROPS[variant] && skin === 'flash') {
      const truth = spot.crop;
      const seen = (await status()).crop || null;
      if (!plain || !truth || spot.x === null) {
        check('locul luminilor cu decupare se poate măsura', false,
          `fără decupare: ${plain ? 'da' : 'nu'}; decuparea paginii: ${truth ? 'da' : 'nu'}; x=${spot.x}, y=${spot.y}`);
      } else {
        const px = plain.x / plain.width, py = plain.y / plain.height;
        const wantX = (px - truth.ox) * truth.s * spot.width;
        const wantY = (py - truth.oy) * truth.s * spot.height;
        const after = Math.hypot(spot.x - wantX, spot.y - wantY);
        const before = Math.hypot(plain.x - wantX, plain.y - wantY);
        check('cu decupare, luminile cad pe om', after <= (CROPS[variant].moving ? 30 : 20),
          `pata de lumină e la ${after.toFixed(0)} puncte de locul lui (x ${spot.x.toFixed(0)} față de ${wantX.toFixed(0)}, y ${spot.y.toFixed(0)} față de ${wantY.toFixed(0)}, pe ${spot.width}×${spot.height}); nepotrivită ar cădea la ${before.toFixed(0)} puncte`);
        // cifra fină, doar la decuparea care stă pe loc (starea se scrie o dată pe secundă, deci la una care
        // se mișcă cifra din ea e deja în urmă): unde ajunge locul omului cu decuparea folosită de extensie
        if (!CROPS[variant].moving) {
          const off = seen ? Math.hypot(((px - seen[1]) * seen[0] - (px - truth.ox) * truth.s) * spot.width,
            ((py - seen[2]) * seen[0] - (py - truth.oy) * truth.s) * spot.height) : Infinity;
          check('decuparea folosită de extensie e cea a paginii', off <= 12,
            `folosit ${seen ? seen.join(', ') : 'nimic'}; adevărat ${truth.s.toFixed(3)}, ${truth.ox.toFixed(3)}, ${truth.oy.toFixed(3)}; pe locul omului asta înseamnă ${Number.isFinite(off) ? off.toFixed(1) : '?'} puncte`);
        }
      }
    }

    const hiddenFor = await page.evaluate(() => window.__measure(2000));
    const bandOut = await page.evaluate(() => window.__band());
    check('cât ești ascuns, peste verde nu e nimic', hiddenFor.litFrames === 0, `${hiddenFor.fps.toFixed(1)} cadre/s`);
    if (video) check('în banda din mijloc omul a dispărut', bandOut > 20, `diferență medie ${bandOut.toFixed(1)} din 255`);
    check('starea e „ascuns”', (await status()).state === 'absent');

    await toggle();
    const back = await page.evaluate((ms) => window.__measure(ms), RETURN_WAIT_MS);
    if (staged) check('la revenire luminile se văd peste verde', back.litFrames >= 1 && back.maxLit > 1, `${back.litFrames} cadre, cel mult ${back.maxLit.toFixed(1)}%`);
    else check('fără etaj, nici la revenire nu apar lumini peste verde', back.litFrames === 0);
    const after = await page.evaluate(() => window.__measure(2000));
    const bandIn = await page.evaluate(() => window.__band());
    check('după revenire cadrele curg și peste verde nu e nimic', after.fps >= MIN_FPS && after.litFrames === 0, `${after.fps.toFixed(1)} cadre/s`);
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
// variantele cu decupare se compară cu „main”, deci ea rulează și când n-a fost cerută
if (only && only.some((v) => CROPS[v]) && !only.includes('main')) only.unshift('main');
for (const variant of ['main', 'worker', 'altitimpi', 'fara', 'oprita', 'decupat', 'miscat'].filter((v) => !only || only.includes(v))) {
  try {
    await runVariant(variant);
  } catch (err) {
    check(`varianta ${variant} a rulat până la capăt`, false, String(err && err.message).split('\n')[0]);
  }
}
console.log(`\nverificări: ${passed} trecute, ${failed} picate. Cadre salvate în ${shotsDir}`);
process.exit(failed ? 1 : 0);
