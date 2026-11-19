// Fereastra mică a extensiei: pornit/oprit, comenzile și starea filei active, citită din
// chrome.storage, unde o scrie pagina de prelucrare a fiecărei file o dată pe secundă (`status:<idFilă>`).

const $ = (id) => document.getElementById(id);
const FRESH_MS = 3500;

const STATE_TEXT = {
  present: 'Ești în cadru',
  vanishing: 'Dispari…',
  absent: 'Ești ascuns: ceilalți văd camera goală',
  returning: 'Revii…',
};

// Ce spune fereastra despre fotografia camerei goale, după `status.photo`.
const PHOTO_TEXT = {
  good: 'Am imaginea camerei goale: gestul te ascunde.',
  none: 'N-am încă imaginea camerei goale. Ieși două secunde cu totul din cadru.',
  stale: 'Imaginea camerei goale nu mai e bună (s-a mișcat camera sau s-a schimbat lumina). Ieși iar două secunde din cadru.',
};

let tabId = null;

// Fila căreia îi arată fereastra: cea activă din fereastra curentă; cu `?tab=<id>` în adresă (cum o
// deschid probele, ca filă obișnuită) e cea din adresă.
async function findTab() {
  const wanted = new URLSearchParams(location.search).get('tab');
  if (wanted !== null && Number.isInteger(Number(wanted))) return Number(wanted);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ? tab.id : null;
}

// Starea filei ei și, separat, dacă altă filă scrie acum una proaspătă.
async function refresh() {
  const all = await chrome.storage.local.get(null);
  const status = tabId === null ? undefined : all[`status:${tabId}`];
  const otherFresh = Object.entries(all).some(([key, value]) => key.startsWith('status:') && key !== `status:${tabId}`
    && value && !value.error && Date.now() - value.t < FRESH_MS);
  render(status, all.enabled !== false, otherFresh);
}

async function load() {
  tabId = await findTab();
  const cfg = await chrome.storage.local.get(['enabled', 'otherSites', 'debug']);
  $('enabled').checked = cfg.enabled !== false;
  $('otherSites').checked = cfg.otherSites === true;
  $('debug').checked = cfg.debug === true;
  await refresh();

  try {
    const commands = await chrome.commands.getAll();
    const c = commands.find((x) => x.name === 'comuta');
    $('shortcut').textContent = c && c.shortcut
      ? `De la tastatură: ${c.shortcut}.`
      : 'Scurtătura de la tastatură se alege în chrome://extensions/shortcuts.';
  } catch {
    $('shortcut').textContent = '';
  }
}

function render(status, enabled, otherFresh) {
  const fresh = status && !status.error && Date.now() - status.t < FRESH_MS;
  const line = $('status-line');
  const text = $('plate-text');
  // cât ești în cadru, „Dispari” nu merge fără o fotografie bună; „Revino” merge mereu
  const blocked = fresh && status.state === 'present' && status.photo !== 'good';
  $('toggle').disabled = !enabled || !fresh || blocked;
  $('relearn').disabled = !enabled || !fresh;

  $('diag').hidden = true;
  if (!enabled) {
    line.textContent = 'Oprită. Camera merge neatinsă.';
    text.hidden = true;
    return;
  }
  if (status && status.error && Date.now() - status.t < 10 * 60 * 1000) {
    line.textContent = 'Prelucrarea imaginii nu merge pe calculatorul ăsta. Camera merge neatinsă.';
    text.hidden = false;
    text.textContent = `Ce a spus browserul: ${status.error}`;
    return;
  }
  if (!fresh) {
    line.textContent = otherFresh
      ? 'În fila asta nu merge nicio cameră prin extensie. Camera merge în altă filă.'
      : 'Aștept o cameră pornită într-un apel.';
    text.hidden = true;
    return;
  }
  line.textContent = STATE_TEXT[status.state] || STATE_TEXT.present;
  $('toggle').textContent = status.state === 'absent' ? 'Revino' : 'Dispari';
  text.hidden = false;
  const seen = [
    status.person ? 'te văd' : 'nu văd pe nimeni',
    status.face ? 'fața da' : 'fața nu',
    status.hands ? `mâini: ${status.hands}` : 'nicio mână',
  ].join(', ');
  text.textContent = `${PHOTO_TEXT[status.photo] || PHOTO_TEXT.none} Acum: ${seen}. ${status.fps} analize/s, ${status.width}×${status.height}.`;
  $('diag').hidden = !status.diag;
  if (status.diag) $('diag').textContent = describe(status.diag);
}

// Modul de reglaj: ce condiție a gestului e îndeplinită, cu cifra măsurată lângă.
function describe(diag) {
  if (!diag.face) return 'Reglaj: nu văd fața, deci nu știu unde e fruntea.';
  if (!diag.hands.length) return 'Reglaj: nu văd nicio mână.';
  const mark = (ok) => (ok ? 'da' : 'NU');
  return diag.hands.map((h, i) => `Reglaj, mâna ${i + 1}: arătător întins ${mark(h.indexExtended)} (${h.index}), `
    + `mijlociu întins ${mark(h.middleExtended)} (${h.middle}), inelar strâns ${mark(h.ringCurled)} (${h.ring}), `
    + `mic strâns ${mark(h.pinkyCurled)} (${h.pinky}), vârfuri lipite ${mark(h.tipsTogether)} (${h.tips}), `
    + `la frunte ${mark(h.inZone)}.`).join(' ');
}

function bindToggle(id, key) {
  $(id).addEventListener('change', (e) => chrome.storage.local.set({ [key]: e.target.checked }));
}

bindToggle('enabled', 'enabled');
bindToggle('otherSites', 'otherSites');
bindToggle('debug', 'debug');

function sendCommand(name) {
  if (tabId === null) return;
  chrome.storage.local.set({ cmd: { name, id: Date.now(), tab: tabId } });
}
$('toggle').addEventListener('click', () => sendCommand('toggle'));
$('relearn').addEventListener('click', () => sendCommand('relearn'));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[`status:${tabId}`] || changes.enabled) refresh();
});
// ce scriu alte file (pentru rândul „camera merge în altă filă”) se vede la interval, nu la fiecare schimbare
setInterval(refresh, 1500);

load();
