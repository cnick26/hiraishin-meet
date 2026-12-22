// Starea efectului: present -> vanishing -> absent -> returning -> present.
// Logică pură, cu timpul dat de apelant. Fără DOM, fără API-uri de Node.

export const TIMINGS = Object.freeze({
  outMs: 700, // durata tranziției vanishing
  inMs: 700, // durata tranziției returning
  flashPeakMs: 80, // fulgerul urcă 0 -> 1 până aici
  flashEndMs: 450, // fulgerul ajunge înapoi la 0 aici
  fadeStartMs: 60, // persoana începe să se schimbe aici
  fadeEndMs: 200, // persoana a terminat de schimbat aici
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function createEffectState(options = {}) {
  let outMs = options.outMs ?? TIMINGS.outMs;
  let inMs = options.inMs ?? TIMINGS.inMs;
  let state = 'present';
  let startT = 0;

  // Încheie tranziția dacă timpul ei a trecut.
  function advance(t) {
    if (state === 'vanishing' && t - startT >= outMs) state = 'absent';
    else if (state === 'returning' && t - startT >= inMs) state = 'present';
  }

  // `timings` ({ outMs, inMs }) schimbă duratele de la tranziția asta încolo: fiecare skin le are pe ale lui.
  function trigger(t, timings = null) {
    advance(t);
    if (state === 'present') state = 'vanishing';
    else if (state === 'absent') state = 'returning';
    else return false;
    if (timings) { outMs = timings.outMs; inMs = timings.inMs; }
    startT = t;
    return true;
  }

  function tick(t) {
    advance(t);
    if (state === 'present') return { state, phase: 0, personOpacity: 1, flash: 0 };
    if (state === 'absent') return { state, phase: 0, personOpacity: 0, flash: 0 };

    const duration = state === 'vanishing' ? outMs : inMs;
    const e = Math.min(Math.max(t - startT, 0), duration);
    const flash = e <= TIMINGS.flashPeakMs
      ? e / TIMINGS.flashPeakMs
      : 1 - (e - TIMINGS.flashPeakMs) / (TIMINGS.flashEndMs - TIMINGS.flashPeakMs);
    const fade = (e - TIMINGS.fadeStartMs) / (TIMINGS.fadeEndMs - TIMINGS.fadeStartMs);
    return {
      state,
      phase: clamp01(e / duration),
      personOpacity: clamp01(state === 'vanishing' ? 1 - fade : fade),
      flash: clamp01(flash),
    };
  }

  function reset() {
    state = 'present';
    startT = 0;
  }

  return {
    trigger,
    tick,
    reset,
    get state() {
      return state;
    },
  };
}
