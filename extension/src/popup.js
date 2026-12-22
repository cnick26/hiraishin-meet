// Extension popup: master toggle, manual controls, and per-tab live status read from
// chrome.storage.local (`status:<tabId>` written once per second by frame.js).

import { SKINS, skinId } from './skins.js';

const $ = (id) => document.getElementById(id);
const FRESH_MS = 3500;

const STATE_TEXT = {
  present: 'In frame',
  vanishing: 'Vanishing...',
  absent: 'Hidden (others see empty room)',
  returning: 'Returning...',
};

const PHOTO_TEXT = {
  good: 'Empty background ready. Gesture is armed.',
  none: 'No empty room photo yet. Step completely out of frame for 2 seconds.',
  stale: 'Camera or lighting shifted. Step out of frame for 2 seconds to recapture.',
};

let tabId = null;

async function findTab() {
  const wanted = new URLSearchParams(location.search).get('tab');
  if (wanted !== null && Number.isInteger(Number(wanted))) return Number(wanted);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ? tab.id : null;
}

async function refresh() {
  const all = await chrome.storage.local.get(null);
  const status = tabId === null ? undefined : all[`status:${tabId}`];
  const otherFresh = Object.entries(all).some(([key, value]) => key.startsWith('status:') && key !== `status:${tabId}`
    && value && !value.error && Date.now() - value.t < FRESH_MS);
  render(status, all.enabled !== false, otherFresh);
}

async function load() {
  tabId = await findTab();
  const cfg = await chrome.storage.local.get(['enabled', 'otherSites', 'debug', 'skin']);
  $('enabled').checked = cfg.enabled !== false;
  $('otherSites').checked = cfg.otherSites === true;
  $('debug').checked = cfg.debug === true;
  $(`skin-${skinId(cfg.skin)}`).checked = true;
  $('gesture-hint').textContent = SKINS[skinId(cfg.skin)].gestureHint;
  await refresh();

  try {
    const commands = await chrome.commands.getAll();
    const c = commands.find((x) => x.name === 'comuta');
    const el = $('shortcut');
    el.textContent = '';
    if (c && c.shortcut) {
      el.append('Shortcut: ');
      const kbd = document.createElement('kbd');
      kbd.textContent = c.shortcut;
      el.append(kbd);
    } else {
      el.textContent = 'Set a shortcut in chrome://extensions/shortcuts';
    }
  } catch {
    $('shortcut').textContent = '';
  }
}

function setTone(tone) {
  $('status').dataset.tone = tone;
}

function render(status, enabled, otherFresh) {
  const fresh = status && !status.error && Date.now() - status.t < FRESH_MS;
  const line = $('status-line');
  const text = $('plate-text');
  const meta = $('meta-line');
  const blocked = fresh && status.state === 'present' && status.photo !== 'good';
  $('toggle').disabled = !enabled || !fresh || blocked;
  $('relearn').disabled = !enabled || !fresh;

  $('diag').hidden = true;
  if (!enabled) {
    setTone('idle');
    line.textContent = 'Paused (camera untouched)';
    text.hidden = true;
    meta.hidden = true;
    return;
  }
  if (status && status.error && Date.now() - status.t < 10 * 60 * 1000) {
    setTone('error');
    line.textContent = 'Processing unavailable (camera untouched)';
    text.hidden = false;
    text.textContent = `Browser error: ${status.error}`;
    meta.hidden = true;
    return;
  }
  if (!fresh) {
    setTone('idle');
    line.textContent = otherFresh
      ? 'Active in another tab'
      : 'Waiting for a call camera...';
    text.hidden = true;
    meta.hidden = true;
    return;
  }

  if (status.state === 'absent' || status.state === 'vanishing') setTone('hidden');
  else if (status.photo === 'good') setTone('ok');
  else setTone('warn');

  line.textContent = STATE_TEXT[status.state] || STATE_TEXT.present;
  $('toggle').textContent = status.state === 'absent' ? 'Return' : 'Vanish';

  text.hidden = false;
  text.textContent = PHOTO_TEXT[status.photo] || PHOTO_TEXT.none;

  const seen = [
    status.person ? 'person' : 'empty',
    status.face ? 'face' : 'no face',
    status.hands ? `${status.hands} hand${status.hands > 1 ? 's' : ''}` : 'no hands',
  ].join(' · ');
  meta.hidden = false;
  meta.textContent = `${status.delegate || 'GPU'} · ${status.fps} fps · ${status.width}x${status.height} · ${seen}`;

  $('diag').hidden = !status.diag;
  if (status.diag) $('diag').textContent = describe(status.diag);
}

function describe(diag) {
  if (!diag.face) return 'Debug: no face detected (cannot locate the gesture zone).';
  if (!diag.hands.length) return 'Debug: no hand detected.';
  const mark = (ok) => (ok ? 'OK' : 'NO');
  return diag.hands.map((h, i) => `Hand ${i + 1}: index ${mark(h.indexExtended)} (${h.index}), `
    + `middle ${mark(h.middleExtended)} (${h.middle}), ring ${mark(h.ringCurled)} (${h.ring}), `
    + `pinky ${mark(h.pinkyCurled)} (${h.pinky}), tips ${mark(h.tipsTogether)} (${h.tips}), `
    + `zone ${mark(h.inZone)}, gesture ${mark(h.pose && h.inZone)}.`).join(' ');
}

function bindToggle(id, key) {
  $(id).addEventListener('change', (e) => chrome.storage.local.set({ [key]: e.target.checked }));
}

bindToggle('enabled', 'enabled');
bindToggle('otherSites', 'otherSites');
bindToggle('debug', 'debug');

for (const input of document.querySelectorAll('input[name="skin"]')) {
  input.addEventListener('change', () => {
    chrome.storage.local.set({ skin: input.value });
    $('gesture-hint').textContent = SKINS[skinId(input.value)].gestureHint;
  });
}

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
setInterval(refresh, 1500);

load();
