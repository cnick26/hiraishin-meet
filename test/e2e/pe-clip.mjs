// Proba pe un clip real: extensia rulează pe clipul înregistrat cu test/inregistreaza-clip.mjs,
// dat browserului drept cameră, iar proba urmărește pas cu pas ce face ea: starea (în cadru,
// ascuns), fotografia camerei goale (lipsă, bună, căzută), nota de pe pagină și, cât omul e
// ascuns, cât mai seamănă imaginea cu camera goală din clip.
//
//   node test/e2e/pe-clip.mjs --video=test/assets/clip-real.mjpeg
//   --pasi=<fișier .json>   secunda fiecărei indicații (implicit: lângă clip, cu același nume)
//   --out=<folder>          unde salvează cadrele și raportul (implicit test/e2e/.tmp/pe-clip)
//   --extension=<folder>    altă copie a extensiei (de pildă una veche, pentru comparație)
//   --ture=<n>              de câte ori trece clipul (implicit 1; a doua oară fotografia există deja)
//
// Nu pornește camera adevărată și nu folosește profilul tău de Chrome. Omul din clip face gestul
// cu mâna lui: aici nu se trimite nicio comandă din fereastra extensiei.

import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const video = opt('video') ? path.resolve(opt('video')) : null;
if (!video || !existsSync(video)) {
  console.error('Lipsește clipul: --video=<fișier .mjpeg înregistrat cu test/inregistreaza-clip.mjs>');
  process.exit(2);
}
const stepsFile = opt('pasi') ? path.resolve(opt('pasi')) : video.replace(/\.mjpeg$/, '.json');
const clip = existsSync(stepsFile) ? JSON.parse(readFileSync(stepsFile, 'utf8')) : null;
const outDir = path.resolve(opt('out') || path.join(here, '.tmp/pe-clip'));
const extensionDir = path.resolve(opt('extension') || path.join(root, 'extension'));
const laps = Math.max(1, Number(opt('ture')) || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const steps = clip ? clip.pasi : [];
const clipSeconds = clip ? clip.secunde : 60;
const width = clip ? clip.latime : 1280;
const height = clip ? clip.inaltime : 720;
const stepAt = (t) => {
  const inLap = t % clipSeconds;
  let found = null;
  for (const s of steps) if (inLap >= s.at) found = s;
  return found ? found.id : '-';
};

const PAGE = `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>Probă pe clip</title></head><body>
<video id="v" autoplay muted playsinline style="width:640px"></video>
<script>
const v = document.getElementById('v');
const big = document.createElement('canvas');
const bx = big.getContext('2d', { willReadFrequently: true });
const small = document.createElement('canvas');
const named = {};
function draw() { big.width = v.videoWidth; big.height = v.videoHeight; bx.drawImage(v, 0, 0); }
window.__clip = {
  start: navigator.mediaDevices.getUserMedia({ video: { width: { ideal: ${width} }, height: { ideal: ${height} }, frameRate: { ideal: 30 } } })
    .then(async (s) => { v.srcObject = s; await v.play(); const st = s.getVideoTracks()[0].getSettings(); return { at: Date.now(), width: st.width, height: st.height, kind: s.getVideoTracks()[0].constructor.name }; }),
  shot() { small.width = 960; small.height = Math.round(960 * v.videoHeight / v.videoWidth); small.getContext('2d').drawImage(v, 0, 0, small.width, small.height); return small.toDataURL('image/jpeg', 0.85); },
  keepAs(name) { draw(); named[name] = { w: big.width, h: big.height, d: bx.getImageData(0, 0, big.width, big.height).data.slice() }; },
  // cât diferă cadrul de acum de unul ținut minte, cu lumina de ansamblu egalată: media pe toată
  // imaginea și cea mai mare medie pe un pătrat de 48 de puncte (o urmă rămasă într-un loc iese aici)
  residue(name) {
    const ref = named[name]; draw();
    if (!ref || ref.w !== big.width || ref.h !== big.height) return null;
    const d = bx.getImageData(0, 0, big.width, big.height).data;
    const sums = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < d.length; i += 16) for (let c = 0; c < 3; c++) { sums[c] += ref.d[i + c]; sums[3 + c] += d[i + c]; }
    const gain = [0, 1, 2].map((c) => (sums[c] > 0 ? sums[3 + c] / sums[c] : 1));
    const B = 48; let total = 0, n = 0, worst = 0, at = null;
    for (let by = 0; by + B <= ref.h; by += B) for (let x0 = 0; x0 + B <= ref.w; x0 += B) {
      let sum = 0;
      for (let y = by; y < by + B; y += 3) for (let x = x0; x < x0 + B; x += 3) {
        const i = (y * ref.w + x) * 4;
        for (let c = 0; c < 3; c++) sum += Math.abs(d[i + c] - Math.min(255, ref.d[i + c] * gain[c]));
      }
      const mean = sum / (B * B / 9 * 3);
      total += mean; n++;
      if (mean > worst) { worst = mean; at = [x0, by]; }
    }
    return { mean: total / n, worst, at };
  },
  note() { const el = document.querySelector('[data-ddc-nota]'); return el ? el.getAttribute('data-ddc-nota') : ''; },
};
</script></body></html>`;

async function main() {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const profile = path.join(here, '.tmp', `profil-clip-${Date.now()}`);
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-gpu',
      '--enable-unsafe-extension-debugging', `--use-file-for-fake-video-capture=${video}`],
    ignoreDefaultArgs: ['--disable-extensions'],
  });
  const samples = [];
  const hidden = [];
  let started = null;
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    const extensionId = (await cdp.send('Extensions.loadUnpacked', { path: extensionDir })).id;
    const control = await context.newPage();
    await control.goto(`chrome-extension://${extensionId}/popup.html`);
    await control.evaluate(() => chrome.storage.local.set({ enabled: true, debug: false }));
    // fiecare filă își scrie starea la `status:<idFilă>`: iau pe cea mai proaspătă, cu id-ul filei în `tab`
    const readStatus = () => control.evaluate(async () => {
      const all = await chrome.storage.local.get(null);
      let best = null;
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('status:') && value && (!best || value.t > best.t)) best = { ...value, tab: Number(key.slice(7)) };
      }
      return best;
    });

    await context.route('https://meet.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => errors.push(`eroare de pagină: ${e.message.slice(0, 200)}`));
    await page.goto('https://meet.google.com/proba-pe-clip');
    started = await page.evaluate(() => window.__clip.start);
    console.log(`clip: ${path.basename(video)}, ${width}×${height}, ${clipSeconds} s, ${steps.length} pași; pagina a primit ${started.width}×${started.height} (${started.kind})`);

    const saveShot = async (name) => {
      const url = await page.evaluate(() => window.__clip.shot());
      writeFileSync(path.join(outDir, `${name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
    };
    // din pașii „ieși din cadru” țin minte câte un cadru gol: cu el se compară imaginea „ascuns”
    const refs = steps.filter((s) => /^iesi/.test(s.id)).map((s) => ({ id: s.id, from: s.at + Math.min(3, s.dur * 0.55), to: s.at + s.dur - 0.4, taken: false }));
    let ref = null;
    let prevKey = '';
    let lastHiddenShot = -10;
    const total = clipSeconds * laps;
    for (;;) {
      const t = (Date.now() - started.at) / 1000;
      if (t > total + 0.5) break;
      const [st, note] = await Promise.all([readStatus(), page.evaluate(() => window.__clip.note())]);
      const fresh = st && Date.now() - st.t < 2500;
      const row = {
        t: Math.round(t * 100) / 100, step: stepAt(t), state: fresh ? st.state : '?', photo: fresh ? st.photo : '?',
        diff: fresh ? st.photoDiff : null, drops: fresh ? st.drops : null, person: fresh ? !!st.person : null,
        hands: fresh ? st.hands : null, fps: fresh ? st.fps : null, ms: fresh ? st.ms : null, note,
      };
      samples.push(row);
      const inLap = t % clipSeconds;
      for (const r of refs) {
        if (!r.taken && t < clipSeconds && inLap >= r.from && inLap <= r.to && fresh && !st.person) {
          await page.evaluate((n) => window.__clip.keepAs(n), r.id);
          await saveShot(`${t.toFixed(1).padStart(6, '0')}-camera-goala-${r.id}`);
          r.taken = true;
          ref = r.id;
        }
      }
      const key = `${row.state}|${row.photo}|${row.note}`;
      if (key !== prevKey) {
        prevKey = key;
        await saveShot(`${t.toFixed(1).padStart(6, '0')}-${row.step}-${row.state}-${row.photo}${row.note ? `-nota-${row.note}` : ''}`);
        console.log(`${t.toFixed(1).padStart(6)} s  ${row.step.padEnd(8)} ${String(row.state).padEnd(10)} fotografia ${String(row.photo).padEnd(5)} diferă ${row.diff ?? '?'}%  căderi ${row.drops ?? '?'}  nota: ${row.note || '-'}`);
      }
      if (row.state === 'absent' && t - lastHiddenShot >= 1) {
        lastHiddenShot = t;
        const left = ref ? await page.evaluate((n) => window.__clip.residue(n), ref) : null;
        hidden.push({ t: row.t, step: row.step, ref, left });
        await saveShot(`${t.toFixed(1).padStart(6, '0')}-${row.step}-ascuns`);
      }
      await sleep(120);
    }
    if (errors.length) console.log(`erori în consolă: ${[...new Set(errors)].slice(0, 5).join(' | ')}`);
  } finally {
    await context.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }

  // rezumatul pe pași
  console.log('\npas       | stări                     | fotografia        | diferă cel mult | căderi | note');
  const order = [...new Set(samples.map((s) => `${Math.floor(s.t / clipSeconds)}:${s.step}`))];
  const summary = [];
  for (const key of order) {
    const [lap, id] = key.split(':');
    const rows = samples.filter((s) => `${Math.floor(s.t / clipSeconds)}:${s.step}` === key);
    const uniq = (f) => [...new Set(rows.map(f).filter((v) => v !== null && v !== ''))];
    const drops = rows.map((r) => r.drops).filter((v) => v !== null);
    const line = {
      lap: Number(lap), step: id, from: rows[0].t, to: rows[rows.length - 1].t,
      states: uniq((r) => r.state), photo: uniq((r) => r.photo),
      maxDiff: Math.max(0, ...rows.map((r) => r.diff || 0)),
      drops: drops.length ? drops[drops.length - 1] - drops[0] : 0,
      notes: uniq((r) => r.note),
      fps: Math.round((rows.reduce((a, r) => a + (r.fps || 0), 0) / rows.length) * 10) / 10,
    };
    summary.push(line);
    console.log(`${(laps > 1 ? `${lap}:` : '') + id.padEnd(9)} | ${line.states.join(', ').padEnd(25)} | ${line.photo.join(', ').padEnd(17)} | ${String(line.maxDiff).padStart(6)}%         | ${String(line.drops).padStart(6)} | ${line.notes.join(', ') || '-'}`);
  }
  if (hidden.length) {
    console.log('\ncât e ascuns, față de camera goală din clip (din 255, cu lumina egalată):');
    for (const h of hidden) {
      console.log(`${String(h.t.toFixed(1)).padStart(6)} s  ${h.step.padEnd(8)} ${h.left ? `media ${h.left.mean.toFixed(2)}, cel mai rău pătrat ${h.left.worst.toFixed(2)} (la ${h.left.at}), față de ${h.ref}` : 'fără cadru gol de comparat'}`);
    }
  } else {
    console.log('\nomul nu a fost ascuns niciodată în clipul ăsta');
  }
  writeFileSync(path.join(outDir, 'raport.json'), `${JSON.stringify({ video: path.basename(video), started, summary, hidden, samples }, null, 1)}\n`);
  console.log(`\ncadre și raport în ${outDir}`);
}

main().catch((e) => {
  console.error(`Proba pe clip a eșuat: ${e.message}`);
  process.exitCode = 1;
});
