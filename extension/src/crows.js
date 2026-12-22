// Stolul de ciori: de unde din om pleacă fiecare, când și încotro, plus harta după care se rupe omul.
// Păsările sunt trupuri 3D (crow3d.js), desenate de render.js.

export const FLOATS = 9;            // pe pasăre: x, y, pornirea (0..1 din ceas), mărimea, încotro x, încotro y, sămânța, felul, cât îi ia să scape (ms)
export const MOUTH = 0, EYE = 1, BURST = 2, PIECE = 3;   // iese din gură, dintr-un ochi, din trup prin gaura ei, din trupul deja negru

const lerp = (a, b, k) => a + (b - a) * k;

export const OUT_MS = 3900;         // cât ține dispariția; ceasul stolului merge de la 0 la 1 peste ea


// Pe timpii din clip (0 = secunda 19): ochii și gura se înnegresc, la 0,65 iese ciocul din gură, la 1,3 prima
// scapă cu aripile în V, apoi vine a doua din gură și câte una din ochi. Începe încet și sfârșește ca o explozie: din
// trup se ivesc una după alta, tot mai des, fiecare prin gaura ei, iar pe la 2,8 scapă toate deodată, cu tot cu bucățile
// în care s-a înnegrit omul. Toate se chinuie să iasă, nu numai prima: altfel par date pe repede înainte. `at` = locul din trup: -1..1 de la o margine la alta a omului, 0..1 de la bărbie în jos;
// `ms` = când începe să iasă, `hold` = cât se chinuie până scapă, `dir` = încotro o ia apoi (dreapta, jos),
// `size` = lungimea ei, în mărimi de față.
const BIRDS = [
  { kind: MOUTH, ms: 420, hold: 950, dir: [-0.9, 0.35], size: 2.4 },
  { kind: MOUTH, ms: 1180, hold: 900, dir: [0.95, 0.1], size: 2.2 },
  { kind: EYE, eye: 1, ms: 1330, hold: 900, dir: [-0.8, -0.7], size: 2.2 },
  { kind: EYE, eye: 2, ms: 1650, hold: 900, dir: [0.9, -0.5], size: 2.2 },
  { kind: BURST, at: [-0.5, 0.2], ms: 1720, hold: 980, dir: [-1, 0.0], size: 3.3 },
  { kind: BURST, at: [0.55, 0.28], ms: 1850, hold: 920, dir: [1, -0.05], size: 3.4 },
  { kind: BURST, at: [0.0, 0.42], ms: 1960, hold: 860, dir: [-0.5, -0.85], size: 3.5 },
  { kind: BURST, at: [0.5, 0.62], ms: 2050, hold: 810, dir: [0.95, 0.4], size: 3.0 },
  { kind: BURST, at: [-0.6, 0.66], ms: 2120, hold: 770, dir: [-1, 0.3], size: 3.4 },
  { kind: BURST, at: [0.1, 0.9], ms: 2180, hold: 740, dir: [0.6, -0.8], size: 3.5 },
  { kind: PIECE, at: [0.75, 0.08], ms: 2220, hold: 700, dir: [0.85, -0.65], size: 2.4 },
  { kind: PIECE, at: [-0.85, 0.4], ms: 2250, hold: 700, dir: [-0.9, -0.55], size: 2.6 },
  { kind: PIECE, at: [0.0, 0.08], ms: 2280, hold: 700, dir: [0.15, -1], size: 2.3 },
  { kind: PIECE, at: [0.9, 0.5], ms: 2300, hold: 700, dir: [1, -0.35], size: 2.5 },
  { kind: PIECE, at: [-0.25, 0.65], ms: 2320, hold: 700, dir: [-0.35, 0.9], size: 2.6 },
  { kind: PIECE, at: [0.85, 0.88], ms: 2350, hold: 700, dir: [0.8, 0.7], size: 2.5 },
  { kind: PIECE, at: [-0.8, 0.95], ms: 2370, hold: 700, dir: [-0.85, 0.65], size: 2.5 },
];
export const CROWS = BIRDS.length;

/**
 * Stolul, câte FLOATS numere pe pasăre.
 * `mask` e masca persoanei (255 = om), `bbox` dreptunghiul ei, `face` (faceFrame) unde sunt ochii și gura.
 */
export function makeFlock({ mask, w, h, bbox, aspect = 16 / 9, face = faceFrame(null, aspect, bbox), random = Math.random }) {
  const inside = [];
  for (let i = 0; i < w * h; i++) if (mask[i] > 127) inside.push(i);
  const [x0, y0, x1, y1] = bbox;
  const useMask = inside.length > w * h * 0.005;
  const out = new Float32Array(CROWS * FLOATS);
  const pick = () => {
    if (!useMask) return [lerp(x0, x1, random()), lerp(y0, y1, random())];
    const at = inside[Math.min(inside.length - 1, Math.floor(random() * inside.length))];
    return [((at % w) + random()) / w, (Math.floor(at / w) + random()) / h];
  };
  const onPerson = ([x, y]) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    return !useMask || mask[Math.min(h - 1, Math.floor(y * h)) * w + Math.min(w - 1, Math.floor(x * w))] > 127;
  };
  // un loc căzut pe lângă om (stă aplecat, e tăiat de marginea imaginii) se trage spre mijlocul lui
  const settle = (p) => {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (let k = 0; k <= 1; k += 0.1) {
      const q = [lerp(p[0], c[0], k), lerp(p[1], c[1], k)];
      if (onPerson(q)) return q;
    }
    return pick();
  };
  // locul din trup: rândul se ia între bărbie și marginea de jos, iar în el, cât e omul de lat acolo
  const chin = face.y + face.mouth + 0.9 * face.d;
  const top = y1 - chin > 1.5 * face.d ? chin : y0;
  const onBody = ([side, down]) => {
    const y = lerp(top, y1, down), row = Math.min(h - 1, Math.floor(y * h)) * w;
    let a = w, b = -1;
    if (useMask) for (let i = 0; i < w; i++) if (mask[row + i] > 127) { a = Math.min(a, i); b = i; }
    const [l, r] = b >= a ? [a / w, (b + 1) / w] : [x0, x1];
    return [lerp(l, r, (side + 1) / 2), y];
  };
  BIRDS.forEach((bird, n) => {
    const hole = bird.kind === MOUTH ? face.holes[0] : bird.kind === EYE ? face.holes[bird.eye] : null;
    const at = settle(hole ? [hole.x, hole.y] : onBody(bird.at));
    out.set([...at, bird.ms / OUT_MS, bird.size * face.d * lerp(0.94, 1.06, random()), ...bird.dir, random(), bird.kind, bird.hold], n * FLOATS);
  });
  return out;
}

// Netezește harta: media pe 3 puncte, pe lat și pe înalt.
function softened(data, w, h) {
  const wide = new Float32Array(data.length), out = new Float32Array(data.length);
  for (let j = 0, k = 0; j < h; j++) for (let x = 0; x < w; x++, k++) wide[k] = (data[x ? k - 1 : k] + 2 * data[k] + data[x < w - 1 ? k + 1 : k]) / 4;
  for (let k = 0; k < data.length; k++) out[k] = (wide[k >= w ? k - w : k] + 2 * wide[k] + wide[k + w < data.length ? k + w : k]) / 4;
  return out;
}

// Nimic nu dispare singur, departe de ciori: golul se întinde numai din `seeds`, locurile lor. Un punct pleacă
// abia după unul de lângă el.
function spread(own, w, h, seeds) {
  const data = new Float32Array(own.length).fill(9);
  for (const k of seeds) data[k] = own[k];
  for (let pass = 0; pass < 8; pass++) {
    const down = pass & 1 ? -1 : 1, across = pass & 2 ? -1 : 1;
    for (let b = 0; b < h; b++) {
      const j = down > 0 ? b : h - 1 - b;
      for (let a = 0; a < w; a++) {
        const i = across > 0 ? a : w - 1 - a, k = j * w + i;
        const side = a ? data[k - across] : 9, over = b ? data[k - down * w] : 9;
        data[k] = Math.min(data[k], Math.max(own[k], Math.min(side, over)));
      }
    }
  }
  return data;
}

/**
 * Harta ruperii: când se schimbă fiecare loc din om, în ceasul tranziției (0..1), un număr pe punct. La plecare
 * atunci dispare, la întoarcere (`back`) atunci apare. Se întinde din gaura fiecărei ciori, după ce a trecut ea.
 */
export function drawTear({ flock, bbox, aspect, face = faceFrame(null, aspect, bbox), back = false, random = Math.random }) {
  const h = 128, w = Math.round(h * aspect);
  let data = new Float32Array(w * h);
  // Harta se face într-un singur cadru, cel dintâi al efectului: întâmplarea se ia dintr-un tabel, nu se socotește
  const table = Float32Array.from({ length: 8192 }, random);
  const hash = (x, y) => table[(x + y * 211) & 8191];
  const noise = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y);
    const u = (x - i) ** 2 * (3 - 2 * (x - i)), v = (y - j) ** 2 * (3 - 2 * (y - j));
    return lerp(lerp(hash(i, j), hash(i + 1, j), u), lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
  };
  const [x0, y0, x1, y1] = bbox;
  // cât are de acoperit fiecare cioară din trup, în înălțimi de imagine
  const reach = Math.max(0.05, Math.sqrt(0.65 * (x1 - x0) * aspect * (y1 - y0) / CROWS));
  const spots = [];
  for (let i = 0; i < flock.length; i += FLOATS) {
    if (flock[i + 7] === MOUTH && flock[i + 7 + FLOATS] === MOUTH) continue;   // din gură ies două: contează a doua
    const free = flock[i + 8] / OUT_MS;
    spots.push([flock[i] * aspect, flock[i + 1], back ? 1 - (flock[i + 2] + free + 0.03) : flock[i + 2] + 0.88 * free, flock[i + 7] >= BURST]);
  }
  spots.sort((a, b) => a[2] - b[2]);   // cele dintâi întâi: cele de după ele se sar repede
  const [across, down, when, body] = [0, 1, 2, 3].map((n) => Float64Array.from(spots, (spot) => Number(spot[n])));
  const LATE = 0.68, END = back ? 0.8 : 0.88;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / h, y = (j + 0.5) / h, a = x / reach, b = y / reach;
      // marginile găurilor nu sunt cercuri
      const wx = x + reach * 0.5 * (noise(a * 1.5, b * 1.5) - 0.5);
      const wy = y + reach * 0.5 * (noise(a * 1.5 + 40, b * 1.5) - 0.5);
      // iar pe față, care e mică, se abat puțin
      const m = x / face.d, n = y / face.d;
      const fx = x + face.d * 0.55 * (noise(m * 1.4 + 5, n * 1.4) - 0.5), fy = y + face.d * 0.55 * (noise(m * 1.4 + 80, n * 1.4) - 0.5);
      let t = 9, wait = 0;
      for (let k = 0; k < spots.length; k++) {
        const at = when[k], burst = body[k] === 1;
        const dx = (burst ? wx : fx) - across[k], dy = (burst ? wy : fy) - down[k], r = Math.sqrt(dx * dx + dy * dy) / reach;
        // fața e mică: la plecare ruptura merge în ea mai încet, ca să rămână fâșii din ea până la sfârșit. La
        // întoarcere capul se întregește repede, cât ciorile mai sunt pe el: altfel îi rămâne în creștet o pată neagră
        if (at < t && !(burst && r > 1 && at + 0.2 * r >= t)) t = Math.min(t, at + (burst ? 0.2 * r ** 1.2 : (back ? 0.06 : 0.17) * r * reach / face.d));
        // ruptura altei ciori nu trece peste o gaură prin care încă iese (sau n-a intrat) a ei
        wait = Math.max(wait, at - 0.5 * r);
      }
      data[j * w + i] = Math.max(t, wait);
    }
  }
  // o dată pe harta brută, apoi iar, că netezirea poate lăsa câte o adâncitură
  const seeds = spots.map(([ex, ey]) => Math.min(h - 1, Math.max(0, Math.floor(ey * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(ex * h))));
  data = spread(softened(softened(spread(softened(data, w, h), w, h, seeds), w, h), w, h), w, h, seeds);
  let last = LATE;
  for (let j = Math.floor(y0 * h); j < y1 * h; j++) for (let i = Math.floor(x0 * w); i < x1 * w; i++) last = Math.max(last, data[j * w + i]);
  // colțurile îndepărtate se grăbesc, ca totul să se termine la timp, chiar și unde omul ajunge abia acum
  const hurry = Math.min(1, (END - LATE) / Math.max(1e-3, last - LATE));
  for (let i = 0; i < data.length; i++) if (data[i] > LATE) data[i] = Math.min(END, LATE + (data[i] - LATE) * hurry);
  return { data, w, h };
}

/**
 * Fața de acum, liniștită față de cea dinainte: tremurul detectorului se stinge, iar o mișcare adevărată trece
 * întreagă, fără întârziere.
 */
export function steadyFace(was, now) {
  if (!was) return now;
  const moved = Math.hypot(now.x - was.x, now.y - was.y) / now.d;
  const k = Math.min(1, 0.3 + 5 * moved), slow = 0.3;
  const down = [0, 1].map((i) => lerp(was.down[i], now.down[i], slow)), long = Math.hypot(...down) || 1;
  const size = (key) => lerp(was[key], now[key], slow);
  return { x: lerp(was.x, now.x, k), y: lerp(was.y, now.y, k), down: down.map((v) => v / long), half: size('half'), mouth: size('mouth'), d: size('d'), holes: now.holes };
}

/** Mijlocul umerilor și al pieptului (x * aspect), din masca persoanei; null dacă nu se vede destul din ele. */
export function torsoOf({ mask, w, h, aspect, face }) {
  const from = Math.max(0, Math.floor((face.y + face.mouth + 1.6 * face.d) * h)), to = Math.min(h, Math.ceil((face.y + face.mouth + 5 * face.d) * h));
  const columns = new Uint32Array(w);
  let total = 0;
  for (let y = from; y < to; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] > 127) { columns[x]++; total++; }
  if (total < 40) return null;
  // mijlocul care împarte omul în două, nu media: o mână ridicată abia îl mută
  for (let x = 0, sum = 0; x < w; x++) { sum += columns[x]; if (sum * 2 >= total) return (x + 1 - (sum - total / 2) / columns[x]) / w * aspect; }
  return null;
}

/**
 * Cât s-a mutat omul de la începutul efectului (`start` și `now`: { face, torso }), ca ciorile și rupturile să
 * meargă cu el: `head` și `body`, în unități din înălțimea imaginii, și înălțimile între care se trece de la una la alta.
 */
export function driftOf(start, now) {
  const head = [now.face.x - start.face.x, now.face.y - start.face.y];
  const seen = start.torso !== null && now.torso !== null;
  const chin = start.face.y + start.face.mouth;
  return { head, body: [seen ? now.torso - start.torso : 0.7 * head[0], 0.6 * head[1]], from: chin + 0.4 * start.face.d, to: chin + 2.2 * start.face.d };
}

/**
 * Fața, în unități din înălțimea imaginii: x, y = mijlocul dintre ochi (x înmulțit cu formatul), down =
 * direcția spre bărbie, half = jumătate din distanța dintre ochi, mouth = cât e până la gură, d = mărimea
 * feței. `holes` = gura și ochii, în coordonate 0..1. Fără față, o ghicește din dreptunghiul persoanei.
 */
export function faceFrame(found, aspect, bbox) {
  let r, l, m;
  if (found && found.rightEye && found.leftEye && found.mouth) {
    // în imagine, `r` e mereu ochiul din stânga
    [r, l, m] = [found.rightEye, found.leftEye, found.mouth].map((p) => ({ x: p.x * aspect, y: p.y }));
  } else {
    const d = Math.max(0.03, (bbox[3] - bbox[1]) * 0.1);
    m = { x: (bbox[0] + bbox[2]) / 2 * aspect, y: lerp(bbox[1], bbox[3], 0.28) };
    r = { x: m.x - d / 2, y: m.y - d };
    l = { x: m.x + d / 2, y: m.y - d };
  }
  const x = (r.x + l.x) / 2, y = (r.y + l.y) / 2;
  const mouth = Math.max(1e-3, Math.hypot(m.x - x, m.y - y));
  const eyes = Math.hypot(l.x - r.x, l.y - r.y);
  // din profil ochii se apropie: atunci mărimea o dă distanța până la gură
  return { x, y, down: [(m.x - x) / mouth, (m.y - y) / mouth], half: eyes / 2, mouth, d: Math.max(0.02, eyes, mouth * 0.85),
    holes: [m, r, l].map((p) => ({ x: p.x / aspect, y: p.y })) };
}
