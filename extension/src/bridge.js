// Lumea izolată a paginii: singurul loc de aici care vede API-urile extensiei.
// Face două lucruri pentru hook.js (care rulează în lumea paginii și nu le vede):
//   1. îi spune dacă extensia e pornită pe site-ul ăsta;
//   2. pune în pagină iframe-ul extensiei, în care se prelucrează imaginea.
(() => {
  const EVT_ASK = 'ddc:intreaba';
  const EVT_CFG = 'ddc:config';
  const EVT_FRAME = 'ddc:cere-iframe';
  const FRAME_ATTR = 'data-ddc-iframe';
  const EVT_NOW = 'ddc:acum';
  const EVT_NOW_ANSWER = 'ddc:acum-raspuns';

  const isMeet = location.hostname === 'meet.google.com';
  // Adresa se ia acum, cât scriptul e încă legat de extensie. Dacă extensia e reîncărcată cu
  // pagina deschisă, scriptul ăsta rămâne în pagină fără API-urile ei, dar adresa e aceeași:
  // cu ea, pagina își poate lua bucata nouă a extensiei fără să fie reîncărcată.
  let frameUrl = '';
  try { frameUrl = chrome.runtime.getURL('frame.html'); } catch {}

  function active(cfg) {
    const on = cfg.enabled !== false;
    return on && (isMeet || cfg.otherSites === true);
  }

  function answer(id) {
    let sent = false;
    const send = (value) => {
      if (sent) return;
      sent = true;
      document.dispatchEvent(new CustomEvent(EVT_CFG, { detail: JSON.stringify({ id, active: value }) }));
    };
    try {
      chrome.storage.local.get(['enabled', 'otherSites'], (cfg) => {
        send(chrome.runtime.lastError ? false : active(cfg || {}));
      });
    } catch {
      // extensia a fost reîncărcată sau scoasă cât pagina era deschisă
      send(false);
    }
  }

  document.addEventListener(EVT_ASK, (event) => answer(String(event.detail)));

  // Aceeași întrebare, cu răspuns pe loc (fără așteptare), din setările citite la încărcare și
  // ținute la zi. hook.js are nevoie de el în clipa în care pagina își face un generator video.
  // `null` = setările încă n-au fost citite.
  let known = null;
  try {
    chrome.storage.local.get(['enabled', 'otherSites'], (cfg) => {
      if (!chrome.runtime.lastError) known = cfg || {};
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !known) return;
      if (changes.enabled) known.enabled = changes.enabled.newValue;
      if (changes.otherSites) known.otherSites = changes.otherSites.newValue;
    });
  } catch {}
  document.addEventListener(EVT_NOW, (event) => {
    const detail = JSON.stringify({ id: String(event.detail), active: known ? active(known) : null });
    document.dispatchEvent(new CustomEvent(EVT_NOW_ANSWER, { detail }));
  });

  document.addEventListener(EVT_FRAME, (event) => {
    const token = String(event.detail);
    try {
      for (const old of document.querySelectorAll(`iframe[${FRAME_ATTR}]`)) old.remove();
      const iframe = document.createElement('iframe');
      if (!frameUrl) return;
      iframe.src = frameUrl;
      iframe.setAttribute(FRAME_ATTR, token);
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none;';
      document.documentElement.appendChild(iframe);
    } catch {
      // fără iframe, hook.js lasă camera neatinsă
    }
  });
})();
