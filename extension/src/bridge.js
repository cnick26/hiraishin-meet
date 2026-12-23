// Lumea izolată a paginii: singurul loc de aici care vede API-urile extensiei.
// Face trei lucruri:
//   1. îi spune lui hook.js (care rulează în lumea paginii și nu vede API-urile extensiei)
//      dacă extensia e pornită pe site-ul ăsta;
//   2. pune în pagină iframe-ul extensiei, în care se prelucrează imaginea;
//   3. arată omului, pe pagina apelului, notele trimise de iframe (ce are de făcut ca să poată dispărea).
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
  // iframe-ul extensiei își trimite notele de pe această origine; nimic altceva nu e primit
  let frameOrigin = '';
  try { frameOrigin = new URL(frameUrl).origin; } catch {}

  function active(cfg) {
    const on = cfg.enabled !== false;
    return on && (isMeet || cfg.otherSites === true);
  }

  // Setările ținute la zi din storage cât legătura cu extensia e vie; `null` = încă n-au fost citite.
  // După o reîncărcare a extensiei storage nu mai răspunde, iar camerele pornite de atunci se
  // hotărăsc după ultimele setări citite, nu după „oprit”.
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

  function answer(id) {
    let sent = false;
    const send = (value) => {
      if (sent) return;
      sent = true;
      document.dispatchEvent(new CustomEvent(EVT_CFG, { detail: JSON.stringify({ id, active: value }) }));
    };
    try {
      chrome.storage.local.get(['enabled', 'otherSites'], (cfg) => {
        if (!chrome.runtime.lastError) send(active(cfg || {}));
        else send(known ? active(known) : false);
      });
    } catch {
      // extensia a fost reîncărcată sau scoasă cât pagina era deschisă
      send(known ? active(known) : false);
    }
  }

  document.addEventListener(EVT_ASK, (event) => answer(String(event.detail)));

  // Aceeași întrebare, cu răspuns pe loc (fără așteptare), din setările de mai sus. hook.js are
  // nevoie de el în clipa în care pagina își face un generator video.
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

  // ---- nota pentru om ----
  // Un rând fix, sus, doar în pagina asta. Pagina de apel (Meet) are politică strictă de conținut și
  // Trusted Types: stilurile vin dintr-o foaie de stil construită, textul se pune cu textContent, iar
  // drumul ăsta nu folosește chrome.*, ca să meargă și după ce extensia a fost reîncărcată.
  const NOTE_CSS = `
    :host { all: initial; position: fixed; top: 18px; left: 0; right: 0; z-index: 2147483647;
      display: flex; justify-content: center; pointer-events: none; }
    .note { box-sizing: border-box; max-width: min(520px, calc(100vw - 32px)); margin: 0 16px;
      padding: 11px 16px 11px 14px; background: rgb(16 24 40 / 0.92); color: #f8fafc;
      border: 1px solid rgb(255 255 255 / 0.1); border-left: 3px solid #ffd12e;
      border-radius: 10px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.4);
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); pointer-events: none;
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      opacity: 0; transform: translateY(-6px); transition: opacity 0.22s ease, transform 0.22s ease; }
    .note.on { opacity: 1; transform: translateY(0); }
    .title { font-size: 10.5px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase;
      color: #ffd12e; margin-bottom: 3px; }
    @media (prefers-reduced-motion: reduce) { .note { transition: none; transform: none; } }`;
  const NOTE_ATTR = 'data-ddc-nota';
  const NOTE_MAX_MS = 120000;
  const NOTE_DEFAULT_MS = 10000;
  let noteHost = null;
  let noteBox = null;
  let noteText = null;
  let noteTimer = 0;

  function noteElements() {
    if (noteHost) return;
    noteHost = document.createElement('div');
    const root = noteHost.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(NOTE_CSS);
    root.adoptedStyleSheets = [sheet];
    noteBox = document.createElement('div');
    noteBox.className = 'note';
    noteBox.setAttribute('role', 'status');
    noteBox.setAttribute('aria-live', 'polite');
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = 'Vanish no Jutsu';
    noteText = document.createElement('div');
    noteBox.append(title, noteText);
    root.append(noteBox);
    document.documentElement.appendChild(noteHost);
  }

  function hideNote() {
    clearTimeout(noteTimer);
    if (!noteHost) return;
    noteHost.removeAttribute(NOTE_ATTR);
    noteBox.classList.remove('on');
  }

  function showNote(kind, text, ms) {
    clearTimeout(noteTimer);
    noteElements();
    noteText.textContent = text;
    noteHost.setAttribute(NOTE_ATTR, kind);
    void noteBox.offsetWidth; // la prima arătare, apariția lină pornește de la opacitatea 0
    noteBox.classList.add('on');
    noteTimer = setTimeout(hideNote, ms);
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!frameOrigin || event.origin !== frameOrigin) return;
    if (!data || data.tag !== 'ddc' || data.type !== 'notice') return;
    const text = typeof data.text === 'string' ? data.text.slice(0, 400) : '';
    if (!text) { hideNote(); return; }
    const ms = Number(data.ms);
    showNote(String(data.kind || '').slice(0, 32), text, Number.isFinite(ms) && ms > 0 ? Math.min(ms, NOTE_MAX_MS) : NOTE_DEFAULT_MS);
  });
})();
