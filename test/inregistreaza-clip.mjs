// Înregistrează o singură dată, cu camera adevărată, clipul pe care rulează apoi
// probele automate: o fereastră cu imaginea camerei și indicații scrise mare,
// pas cu pas (stai, gestul, ieși din cadru, revino, mișcă-te, înclină capacul).
//
//   node test/inregistreaza-clip.mjs                  camera adevărată, pornește la SPAȚIU
//   --out=<folder>        unde salvează (implicit test/assets, care nu intră în git)
//   --nume=<nume>         numele fișierelor (implicit clip-real)
//   --latime= --inaltime= mărimea cerută camerei (implicit 1920×1080)
//   --fake=<fișier>       cameră falsă, ca să probezi scriptul fără camera adevărată
//   --auto                pornește singur, fără SPAȚIU
//   --repede              pași scurtați, doar pentru proba scriptului
//   --captura=<fișier>    o captură a ferestrei, la patru secunde de la pornire
//
// Extensia nu e încărcată aici: clipul e imaginea brută a camerei. Rămâne doar pe
// disc: <nume>.mjpeg (dat apoi browserului de probă drept cameră), <nume>.webm
// (înregistrarea de pornire) și <nume>.json (la ce secundă a fost fiecare indicație).

import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const outDir = path.resolve(opt('out') || path.join(root, 'test/assets'));
const name = opt('nume') || 'clip-real';
const fake = opt('fake') ? path.resolve(opt('fake')) : null;
const auto = args.includes('--auto');
const quick = args.includes('--repede');
const width = Number(opt('latime')) || 1920;
const height = Number(opt('inaltime')) || 1080;
const FPS = 30; // camera falsă a Chrome-ului redă fișierele .mjpeg la 30 de cadre pe secundă

const GEST = 'Fă gestul: arătătorul și mijlociul lipite, cu vârfurile la frunte. Ține o secundă.';
const STEPS = [
  { id: 'cadru', dur: 5, text: 'Stai în fața camerei, ca într-un apel.' },
  { id: 'gest1', dur: 5, text: GEST },
  { id: 'stai', dur: 4, text: 'Lasă mâna jos și stai pe loc.' },
  { id: 'gest2', dur: 5, text: 'Fă iar gestul la frunte. Ține o secundă.' },
  { id: 'iesi1', dur: 6, text: 'Ieși cu totul din cadru și rămâi afară.' },
  { id: 'revino1', dur: 4, text: 'Revino în fața camerei.' },
  { id: 'gest3', dur: 5, text: 'Fă gestul la frunte. Ține o secundă.' },
  { id: 'misca', dur: 8, text: 'Mâna jos. Mișcă-te: stânga, dreapta, apleacă-te, ridică mâinile.' },
  { id: 'gest4', dur: 5, text: 'Fă gestul la frunte. Ține o secundă.' },
  { id: 'capac', dur: 6, text: 'Înclină puțin capacul laptopului și lasă-l așa. Rămâi în cadru.' },
  { id: 'gest5', dur: 5, text: 'Fă gestul la frunte. Ține o secundă.' },
  { id: 'iesi2', dur: 5, text: 'Ieși cu totul din cadru și rămâi afară.' },
  { id: 'revino2', dur: 4, text: 'Revino în fața camerei.' },
  { id: 'lumina', dur: 8, text: 'Dacă ai o lampă la îndemână, aprinde-o sau stinge-o. Dacă nu, stai pe loc.' },
  { id: 'gest6', dur: 5, text: 'Fă gestul la frunte. Ține o secundă.' },
].map((s) => (quick ? { ...s, dur: Math.max(1, s.dur / 4) } : s));
const total = Math.round(STEPS.reduce((sum, s) => sum + s.dur, 0));

const PAGE_URL = 'https://inregistrare.dispari-din-cadru.test/';
const PAGE = `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>Dispari din cadru: înregistrarea clipului de probă</title>
<style>
html,body{margin:0;height:100%;background:#0d0d0f;color:#f2f2f2;font-family:system-ui,sans-serif;overflow:hidden}
body{display:flex;flex-direction:column}
video{flex:1;min-height:0;width:100%;object-fit:contain;transform:scaleX(-1)}
#top{padding:22px 32px 18px;background:#000;transition:background .5s}
#top.schimb{background:#7a5a00;transition:none}
#count{float:right;margin-left:28px;font-weight:800;font-size:clamp(60px,9vw,150px);line-height:.9;color:#ffe14d;font-variant-numeric:tabular-nums}
#now{font-weight:750;font-size:clamp(32px,4.4vw,76px);line-height:1.12}
#next{margin-top:12px;font-size:clamp(18px,1.6vw,28px);color:#b9b9c2}
#bar{clear:both;margin-top:16px;height:8px;border-radius:4px;background:#333}
#fill{display:block;height:100%;width:100%;border-radius:4px;background:#ffe14d}
#foot{padding:12px 32px;background:#000;font-size:20px;color:#d8d8de}
#dot{display:inline-block;width:14px;height:14px;border-radius:50%;background:#555;margin-right:10px;vertical-align:-1px}
#dot.rec{background:#f03a3a}
</style></head><body>
<div id="top"><div id="count"></div><div id="now">Pornesc camera…</div><div id="next"></div><div id="bar"><i id="fill"></i></div></div>
<video id="v" autoplay muted playsinline></video>
<div id="foot"><span id="dot"></span><span id="foottext">Încă nu se înregistrează.</span></div>
<script>
const CFG = __CFG__;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let queue = Promise.resolve();
function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
function show(now, next) { $('now').textContent = now; $('next').textContent = next || ''; }
function waitStart() {
  return new Promise((resolve) => {
    const go = (e) => {
      if (e.type === 'keydown' && e.code !== 'Space') return;
      e.preventDefault();
      removeEventListener('keydown', go); removeEventListener('pointerdown', go);
      resolve();
    };
    addEventListener('keydown', go); addEventListener('pointerdown', go);
  });
}
async function main() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: CFG.width }, height: { ideal: CFG.height }, frameRate: { ideal: 30 } } });
  } catch (e) {
    const busy = e.name === 'NotReadableError' || e.name === 'AbortError';
    show('Camera nu a pornit.', busy ? 'O folosește altă fereastră (un apel deschis?). Închide-o acolo și apasă R aici.' : e.name + ': ' + e.message + '. Apasă R ca să încerc iar.');
    addEventListener('keydown', (ev) => { if (ev.code === 'KeyR') location.reload(); });
    window.__note('camera nu a pornit: ' + e.name + ' ' + e.message);
    return;
  }
  const track = stream.getVideoTracks()[0];
  const settings = track.getSettings();
  $('v').srcObject = stream;
  window.__note('camera: ' + track.label + ', ' + settings.width + 'x' + settings.height + ' la ' + Math.round(settings.frameRate || 0) + ' cadre/s');
  if (!CFG.auto) {
    show('Apasă SPAȚIU când ești gata.', 'Te înregistrez ' + CFG.total + ' de secunde, cu indicații scrise aici, una după alta. Stai ca într-un apel. Clipul rămâne doar pe discul tău.');
    await waitStart();
  }
  for (let n = 3; n > 0 && !CFG.auto; n--) { show('Începem în ' + n + '…', 'Prima indicație: ' + CFG.steps[0].text); await sleep(1000); }

  const mime = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 24000000 });
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size) queue = queue.then(() => toBase64(ev.data)).then((b64) => window.__chunk(b64));
  };
  const started = new Promise((resolve) => { recorder.onstart = () => resolve(performance.now()); });
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start(1000);
  const t0 = await started;
  $('dot').className = 'rec';
  const marks = [];
  for (let i = 0; i < CFG.steps.length; i++) {
    const step = CFG.steps[i];
    marks.push({ id: step.id, text: step.text, at: Math.round(performance.now() - t0) / 1000, dur: step.dur });
    const after = CFG.steps[i + 1];
    show(step.text, after ? 'Urmează: ' + after.text : 'Urmează: gata.');
    $('foottext').textContent = 'Se înregistrează, doar pe discul tău. Pasul ' + (i + 1) + ' din ' + CFG.steps.length + '.';
    $('top').classList.add('schimb');
    setTimeout(() => $('top').classList.remove('schimb'), 350);
    const begin = performance.now();
    const end = begin + step.dur * 1000;
    while (performance.now() < end) {
      const left = end - performance.now();
      $('count').textContent = String(Math.ceil(left / 1000));
      $('fill').style.width = (100 * left / (end - begin)).toFixed(1) + '%';
      await sleep(80);
    }
  }
  const seconds = Math.round(performance.now() - t0) / 1000;
  recorder.stop();
  await stopped;
  await queue;
  track.stop();
  $('dot').className = '';
  $('count').textContent = '';
  $('fill').style.width = '0';
  $('foottext').textContent = 'Înregistrarea s-a oprit.';
  show('Gata, mulțumesc.', 'Fereastra se închide singură.');
  window.__done({ marks, seconds, mime, width: settings.width, height: settings.height, frameRate: settings.frameRate || null });
}
main().catch((e) => { show('Ceva s-a rupt: ' + e.message, 'Închide fereastra și spune ce scrie aici.'); window.__note('eroare: ' + e.message); });
</script></body></html>`.replace('__CFG__', JSON.stringify({ steps: STEPS, total, auto, width, height }));

function run(cmd, cmdArgs) {
  const res = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw new Error(`${cmd} nu a pornit: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`${cmd} a ieșit cu ${res.status}: ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`);
  return res.stdout;
}

async function main() {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('lipsește ffmpeg (transformă înregistrarea în fișierul pe care îl redă camera falsă)');
  mkdirSync(outDir, { recursive: true });
  const webm = path.join(outDir, `${name}.webm`);
  const mjpeg = path.join(outDir, `${name}.mjpeg`);
  const json = path.join(outDir, `${name}.json`);
  rmSync(webm, { force: true });

  const profile = path.join(root, 'test/e2e/.tmp', `profil-inregistrare-${Date.now()}`);
  const launchArgs = ['--use-fake-ui-for-media-stream', '--start-maximized'];
  if (fake) launchArgs.push('--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${fake}`);
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: false,
    args: launchArgs,
    viewport: null,
  });

  let meta = null;
  try {
    let finish;
    const finished = new Promise((resolve) => { finish = resolve; });
    context.on('close', () => finish(null));
    await context.route(`${PAGE_URL}**`, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
    const page = context.pages()[0] || await context.newPage();
    await page.exposeFunction('__chunk', (b64) => { appendFileSync(webm, Buffer.from(b64, 'base64')); });
    await page.exposeFunction('__note', (text) => { console.log(text); });
    await page.exposeFunction('__done', (data) => { finish(data); });
    page.on('pageerror', (e) => console.log(`eroare în pagină: ${e.message}`));
    page.on('close', () => finish(null));
    await page.goto(PAGE_URL);
    await page.bringToFront();
    console.log(fake ? `cameră falsă: ${fake}` : 'camera adevărată; fereastra așteaptă SPAȚIU');
    if (opt('captura')) setTimeout(() => page.screenshot({ path: path.resolve(opt('captura')) }).catch(() => {}), 4000);
    meta = await finished;
    if (meta) await new Promise((r) => setTimeout(r, 1500));
  } finally {
    await context.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }

  if (!meta) {
    console.log('Fereastra s-a închis înainte de sfârșit: nu am un clip întreg.');
    rmSync(webm, { force: true });
    process.exitCode = 1;
    return;
  }

  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-an', '-vf', `fps=${FPS}`, '-c:v', 'mjpeg', '-q:v', '4', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', mjpeg]);
  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'json', mjpeg])).streams[0];
  const frames = Number(probe.nb_read_frames);
  writeFileSync(json, `${JSON.stringify({
    fisier: path.basename(mjpeg),
    latime: probe.width,
    inaltime: probe.height,
    cadrePeSecunda: FPS,
    cadre: frames,
    secunde: Math.round(frames / FPS * 100) / 100,
    camera: { latime: meta.width, inaltime: meta.height, cadrePeSecunda: meta.frameRate },
    pasi: meta.marks,
  }, null, 2)}\n`);

  const mb = (file) => `${(statSync(file).size / 1e6).toFixed(0)} MB`;
  console.log(`clip: ${mjpeg} (${probe.width}×${probe.height}, ${frames} cadre, ${(frames / FPS).toFixed(1)} s, ${mb(mjpeg)})`);
  console.log(`înregistrarea de pornire: ${webm} (${mb(webm)}, ${meta.mime})`);
  console.log(`pașii, cu secunda fiecăruia: ${json}`);
  const expected = meta.seconds * FPS;
  if (Math.abs(frames - expected) > FPS * 2) {
    console.log(`ATENȚIE: am ${frames} cadre, mă așteptam la vreo ${Math.round(expected)}; clipul și secundele pașilor s-ar putea să nu se potrivească.`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`Înregistrarea a eșuat: ${e.message}`);
  process.exitCode = 1;
});
