// Service worker: scurtătura de la tastatură și curățenia stărilor rămase în chrome.storage.
// Comanda ajunge la pagina de prelucrare prin chrome.storage, pe care ea îl ascultă; fiecare filă
// are starea ei (`status:<idFilă>`) și primește doar comenzile date ei.
// Setările nu au nevoie de valori de pornire: lipsa lor înseamnă „pornit”,
// „doar pe Meet”, „fără modul de reglaj”.

// Scurtătura merge la fila activă din fereastra cu focus: acolo e omul care a apăsat-o.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'comuta') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id === undefined) return;
  chrome.storage.local.set({ cmd: { name: 'toggle', id: Date.now(), tab: tab.id } });
});

// Iframe-ul extensiei își cere aici id-ul filei, dacă nu-l poate afla singur.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === 'tab-id') sendResponse({ tab: sender.tab ? sender.tab.id : null });
});

// O filă închisă nu mai are cameră: starea ei nu trebuie să rămână în setări.
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.remove(`status:${tabId}`);
});

// La pornirea browserului și la instalare sau actualizare, filele de dinainte nu mai există
// (sau iframe-ul lor e rupt de extensie), iar cheia veche `status` nu se mai scrie.
async function clearStatuses() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((key) => key.startsWith('status'));
  if (keys.length) await chrome.storage.local.remove(keys);
}
chrome.runtime.onStartup.addListener(clearStatuses);
chrome.runtime.onInstalled.addListener(clearStatuses);
