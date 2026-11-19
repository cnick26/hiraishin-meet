// Service worker: scurtătura de la tastatură.
// Comanda ajunge la pagina de prelucrare prin chrome.storage, pe care ea îl ascultă.
// Setările nu au nevoie de valori de pornire: lipsa lor înseamnă „pornit”,
// „doar pe Meet”, „fără modul de reglaj”.

chrome.commands.onCommand.addListener((command) => {
  if (command === 'comuta') {
    chrome.storage.local.set({ cmd: { name: 'toggle', id: Date.now() } });
  }
});
