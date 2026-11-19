// Probă pentru extensia reîncărcată cât pagina de apel e deschisă (fără F5).
//
// La o actualizare sau o reîncărcare a extensiei, scripturile ei rămase în pagină pierd API-urile
// extensiei, iar iframe-ul ei e rupt de setări. Pagina trebuie să-și ia singură bucata nouă:
// fluxul de dinainte își revine, setările din fereastra extensiei îl comandă din nou, iar o cameră
// cerută de pagină după reîncărcare trece și ea prin extensie. Proba reîncarcă extensia prin al
// doilea `Extensions.loadUnpacked` (același folder, același id), cu pagina rămasă deschisă.
//
//   node test/e2e/reincarcare.mjs --video=<fișier .mjpeg cu un om>
//   --shots=<folder>  unde salvează fereastra extensiei (implicit test/e2e/.tmp/reincarcare)
//
// Verificări: starea filei înainte și după reîncărcare, cadrele care curg, comutatorul din setări
// (reglajul arată ovalul frunții, `enabled: false` îl oprește), comenzile date după reîncărcare,
// o cameră nouă cerută după reîncărcare și erorile din consola paginii.
//
// Merge doar în Google Chrome instalat (încărcarea prin protocol). Nu pornește camera reală și nu
// folosește profilul tău de Chrome.

import { chromium } from 'playwright';
import { mkdir, rm } from 'node:fs/promises';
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
const shotsDir = path.resolve(opt('shots') || path.join(tmpDir, 'reincarcare'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'OK  ' : 'PICĂ'}  ${name}${detail !== '' ? `  [${detail}]` : ''}`);
};

// Pagina de apel de probă: își cere camera la încărcare și o arată într-un <video>.
const PAGE = `<!doctype html><meta charset="utf-8"><video id="v" autoplay muted playsinline></video><script>
const v = document.getElementById('v');
const c = document.createElement('canvas'); c.width = 640; c.height = 360;
const x = c.getContext('2d', { willReadFrequently: true });
let stream = null;
const P = window.__p = {
  // oprește camera de până acum (dacă e una) și cere alta, cum face o pagină de apel la oprit și pornit
  async open() {
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
    v.srcObject = stream;
    await v.play();
    return P.info();
  },
  info() {
    const t = stream.getVideoTracks()[0];
    return { isGenerator: typeof MediaStreamTrackGenerator === 'function' && t instanceof MediaStreamTrackGenerator, kind: t.constructor.name, readyState: t.readyState };
  },
  // cadre pe secundă, plus câte cadre au ovalul albastru al frunții (modul de reglaj): puncte albastre peste un prag
  measure(ms) {
    return new Promise((resolve) => {
      let n = 0, withOval = 0; const start = performance.now();
      const tick = (now) => {
        x.drawImage(v, 0, 0, 640, 360); const d = x.getImageData(0, 0, 640, 360).data; let blue = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 110 && d[i + 1] > 140 && d[i + 1] < 215 && d[i + 2] > 225) blue++;
        n++; if (blue > 60) withOval++;
        if (now - start >= ms) resolve({ frames: n, fps: n / ((now - start) / 1000), withOval, withoutOval: n - withOval });
        else v.requestVideoFrameCallback(tick);
      };
      v.requestVideoFrameCallback(tick);
    });
  },
};
window.__ready = P.open();
</script>`;

const fmt = (m) => `${m.frames} cadre (${m.fps.toFixed(1)}/s), ${m.withOval} cu oval, ${m.withoutOval} fără`;

async function main() {
  await rm(shotsDir, { recursive: true, force: true });
  await mkdir(shotsDir, { recursive: true });
  const profile = path.join(tmpDir, `profil-reincarcare-${Date.now()}`);
  const launchArgs = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-gpu', '--enable-unsafe-extension-debugging'];
  if (video) launchArgs.push(`--use-file-for-fake-video-capture=${video}`);
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: true,
    args: launchArgs,
    ignoreDefaultArgs: ['--disable-extensions'],
  });
  const issues = [];
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    const load = async () => (await cdp.send('Extensions.loadUnpacked', { path: extensionDir })).id;
    const extensionId = await load();

    // fereastra extensiei, deschisă ca filă: de aici se citesc și se scriu setările
    let control = null;
    const openControl = async (tab) => {
      control = await context.newPage();
      await control.goto(`chrome-extension://${extensionId}/popup.html${tab ? `?tab=${tab}` : ''}`);
    };
    const storageSet = (obj) => control.evaluate((o) => chrome.storage.local.set(o), obj);
    // fiecare filă își scrie starea la `status:<idFilă>`: iau pe cea mai proaspătă, cu id-ul filei în `tab`
    const readStatus = () => control.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      let best = null;
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('status:') && value && (!best || value.t > best.t)) best = { ...value, tab: Number(key.slice(7)) };
      }
      return best;
    });
    const freshStatus = async (after = 0) => {
      const s = await readStatus();
      return s && !s.error && Date.now() - s.t < 3000 && s.t > after ? s : null;
    };
    const waitStatus = async (ms, after = 0) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const s = await freshStatus(after);
        if (s) return { s, secs: (Date.now() - t0) / 1000 };
        await sleep(250);
      }
      return { s: null, secs: ms / 1000 };
    };
    // omul în cadru și fotografia camerei goale bună (clipul are cadrul gol 2,5 s la fiecare 30 s, iar
    // fotografia se ia din el); după ce starea o arată, mai aștept puțin, ca omul să fie întreg în cadru
    const waitReady = async (ms, after = 0) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const s = await freshStatus(after);
        if (s && s.person && s.photo === 'good') { await sleep(1500); return s; }
        await sleep(250);
      }
      return null;
    };
    let tab = null;
    const sendCmd = (name) => storageSet({ cmd: { name, id: Date.now(), tab } });
    // comanda „toggle” și starea la care trebuie să ajungă fila
    const toggleTo = async (wanted) => {
      await sendCmd('toggle');
      await sleep(1500);
      let s = null;
      for (let i = 0; i < 10; i++) {
        s = await readStatus();
        if (s && s.state === wanted) break;
        await sleep(250);
      }
      return s ? s.state : 'fără stare';
    };

    await openControl();
    await storageSet({ enabled: true, otherSites: false, debug: false });
    control.on('console', (m) => { if (m.type() === 'error') issues.push(`[fereastra extensiei] ${m.text()}`); });

    await context.route('https://meet.google.com/**', (r) => r.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: PAGE,
    }));
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') issues.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => issues.push(`[eroare de pagină] ${e.message.slice(0, 300)}`));
    await page.goto('https://meet.google.com/proba-reincarcare');
    const before = await page.evaluate(() => window.__ready);

    // 1. înainte de reîncărcare
    const first = await waitStatus(90000);
    check('înainte de reîncărcare: pagina are fluxul trecut prin extensie și starea filei e proaspătă',
      before.isGenerator && !!first.s, `${before.kind}; ${first.s ? `status:${first.s.tab} după ${first.secs.toFixed(1)} s` : 'fără stare'}`);
    if (!first.s) throw new Error('prelucrarea nu a pornit');
    tab = first.s.tab;
    await control.goto(`chrome-extension://${extensionId}/popup.html?tab=${tab}`);

    // 2. reîncărcarea extensiei, pagina rămâne deschisă
    await control.close();
    const tReload = Date.now();
    const sameId = (await load()) === extensionId;
    await openControl(tab);
    await page.bringToFront();
    console.log(`      (extensia reîncărcată prin protocol, același id: ${sameId ? 'da' : 'nu'})`);
    control.on('console', (m) => { if (m.type() === 'error') issues.push(`[fereastra extensiei] ${m.text()}`); });
    const second = await waitStatus(15000, tReload);
    const flow = await page.evaluate(() => window.__p.measure(3000));
    check('după reîncărcare, fără F5: starea filei e iar proaspătă în cel mult 15 s',
      !!second.s && second.s.tab === tab, second.s ? `status:${second.s.tab} după ${second.secs.toFixed(1)} s` : 'fără stare nouă în 15 s');
    check('după reîncărcare cadrele curg', flow.fps >= 10, `${flow.fps.toFixed(1)} cadre/s (${flow.frames} în 3 s)`);
    await control.screenshot({ path: path.join(shotsDir, '01-fereastra-extensiei-dupa-reincarcare.png') }).catch(() => {});
    // pagina de apel rămâne cea din față: într-o filă ascunsă browserul îi rărește cadrele și măsurătorile ar ieși false
    await page.bringToFront();

    // 3. comenzile după reîncărcare, cu fotografia camerei goale luată și omul în cadru
    const ready = await waitReady(70000, tReload);
    check('după reîncărcare, fotografia camerei goale e luată și omul e în cadru', !!ready, ready ? `imaginea camerei goale: ${ready.photo}` : 'fără, în 70 s');
    const hidden = await toggleTo('absent');
    check('o comandă „toggle” dată după reîncărcare îl ascunde', hidden === 'absent', `stare ${hidden}`);
    const back = await toggleTo('present');
    check('a doua comandă îl aduce înapoi', back === 'present', `stare ${back}`);

    // 4. comutatorul din setări, pe pagina rămasă: reglajul arată ovalul frunții, `enabled: false` îl oprește
    await storageSet({ debug: true });
    await sleep(1500);
    const withDebug = await page.evaluate(() => window.__p.measure(2500));
    check('cu reglajul pornit, ovalul frunții se vede în cadre', withDebug.withOval >= withDebug.frames * 0.5, fmt(withDebug));
    await storageSet({ enabled: false });
    await sleep(1500);
    const off = await page.evaluate(() => window.__p.measure(2500));
    check('cu `enabled: false` ovalul nu mai apare în niciun cadru', off.withOval === 0 && off.fps >= 10, fmt(off));
    await storageSet({ enabled: true, debug: false });
    await sleep(1500);

    // 5. camera cerută de pagină după reîncărcare: oprește camera veche și cere una nouă, fără F5
    const tNew = Date.now();
    const fresh = await page.evaluate(() => window.__p.open());
    const newFlow = await page.evaluate(() => window.__p.measure(2000));
    const third = await waitStatus(15000, tNew);
    check('camera nouă, cerută după reîncărcare, trece prin extensie', fresh.isGenerator, fresh.kind);
    check('după camera nouă, starea filei e proaspătă în cel mult 15 s', !!third.s && third.s.tab === tab,
      third.s ? `status:${third.s.tab} după ${third.secs.toFixed(1)} s` : 'fără stare nouă în 15 s');
    check('cu camera nouă cadrele curg', newFlow.fps >= 10, `${newFlow.fps.toFixed(1)} cadre/s`);
    const ready2 = await waitReady(70000, tNew);
    check('cu camera nouă, fotografia camerei goale e bună și omul e în cadru', !!ready2, ready2 ? `imaginea camerei goale: ${ready2.photo}` : 'fără, în 70 s');
    const hidden2 = await toggleTo('absent');
    check('cu camera nouă, o comandă „toggle” îl ascunde', hidden2 === 'absent', `stare ${hidden2}`);
    const back2 = await toggleTo('present');
    check('cu camera nouă, a doua comandă îl aduce înapoi', back2 === 'present', `stare ${back2}`);

    // 6. consola paginii: nu ascund nimic, listez tot ce a apărut
    const errors = issues.filter((m) => !m.startsWith('[warning]'));
    const warnings = issues.filter((m) => m.startsWith('[warning]'));
    check('fără erori în consola paginii', errors.length === 0, errors.length ? [...new Set(errors)].slice(0, 5).join(' | ') : `0 erori, ${warnings.length} avertismente`);
    if (warnings.length) console.log(`avertismente (${warnings.length}):\n  ${[...new Set(warnings)].slice(0, 8).join('\n  ')}`);
  } catch (err) {
    check('proba a ajuns la capăt', false, err.message);
  } finally {
    await context.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
  console.log(`\nverificări: ${passed} trecute, ${failed} picate. Capturi în ${shotsDir}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
