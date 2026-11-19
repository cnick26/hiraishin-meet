// Service worker: valorile de pornire și scurtătura de la tastatură.
// Comenzile ajung la pagina de prelucrare prin chrome.storage, pe care ea îl ascultă.

chrome.runtime.onInstalled.addListener(async () => {
  const cfg = await chrome.storage.local.get(['enabled', 'otherSites', 'debug']);
  await chrome.storage.local.set({
    enabled: cfg.enabled !== false,
    otherSites: cfg.otherSites === true,
    debug: cfg.debug === true,
  });
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'comuta') {
    chrome.storage.local.set({ cmd: { name: 'toggle', id: Date.now() } });
  }
});
