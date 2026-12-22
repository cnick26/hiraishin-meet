// Cioara ca trup 3D: plasa ei (trup, cioc, ochi, fiecare pană) și shader-ul care o mișcă pe oase.
// Pasărea privește spre +X, cu +Y în sus și +Z spre aripa ei stângă; trupul are cam o unitate.

const lerp = (a, b, k) => a + (b - a) * k;
function dice(seed) {
  let a = seed;
  return () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
}

// x, înălțimea mijlocului, raza în înalt, raza în lat
const BODY = [[-0.46, 0.03, 0.03, 0.035], [-0.36, 0.01, 0.075, 0.08], [-0.2, -0.015, 0.14, 0.14], [0, -0.035, 0.19, 0.18], [0.15, -0.02, 0.185, 0.175],
  [0.27, 0.03, 0.155, 0.145], [0.36, 0.075, 0.13, 0.12], [0.44, 0.105, 0.128, 0.116], [0.52, 0.105, 0.108, 0.096], [0.585, 0.09, 0.066, 0.058]];
const BEAK = [[0.53, 0.09, 0.07, 0.052], [0.62, 0.092, 0.066, 0.042], [0.71, 0.076, 0.048, 0.028], [0.785, 0.042, 0.025, 0.014], [0.82, 0.006, 0.003, 0.003]];

function ringAt(rows, k) {
  const f = Math.min(rows.length - 1.0001, k * (rows.length - 1));
  const i = Math.floor(f), t = f - i;
  const p = (j) => rows[Math.max(0, Math.min(rows.length - 1, j))];
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  return b.map((_, n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t));
}

export const STRIDE = 12;   // fel, parte, u, v | 4 numere | 4 numere

/** Plasa: { vertices: Float32Array, indices: Uint16Array }. Felul: 0 trup, 1 pană de aripă, 2 pană de coadă, 3 cioc, 4 ochi, 5 pană de pe trup. */
export function buildCrow() {
  const rnd = dice(4711);
  const vertices = [], indices = [];
  const add = (...v) => (vertices.push(...v), vertices.length / STRIDE - 1);
  const grid = (rows, cols, make) => {
    const at = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) at.push(make(i / rows, j / cols));
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = at[i * (cols + 1) + j], b = at[i * (cols + 1) + j + 1], c = at[(i + 1) * (cols + 1) + j], d = at[(i + 1) * (cols + 1) + j + 1];
        indices.push(a, b, c, b, d, c);
      }
    }
  };
  const surface = (rows, k, a) => {
    const [x, y, ry, rz] = ringAt(rows, k);
    const [x2, y2, ry2] = ringAt(rows, Math.min(1, k + 0.01));
    const slope = -(ry2 - ry) / Math.max(1e-4, x2 - x);
    const n = [slope, Math.cos(a) / Math.max(ry, 1e-3), Math.sin(a) / Math.max(rz, 1e-3)];
    const m = Math.hypot(n[1], n[2]);
    n[1] /= m; n[2] /= m;
    const l = Math.hypot(...n);
    return { p: [x, y + ry * Math.cos(a), rz * Math.sin(a)], n: n.map((q) => q / l), down: (y2 - y) / Math.max(1e-4, x2 - x) };
  };
  for (const [rows, kind, n, m] of [[BODY, 0, 30, 20], [BEAK, 3, 14, 12]]) {
    grid(n, m, (k, j) => { const { p, n: q } = surface(rows, k, j * Math.PI * 2); return add(kind, 0, k, j * 2 - 1, ...p, 0, ...q, 0.5); });
  }
  // ochii
  for (const side of [-1, 1]) {
    grid(8, 10, (i, j) => {
      const a = i * Math.PI, b = j * Math.PI * 2;
      const n = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
      return add(4, side, i, j, 0.507 + 0.018 * n[0], 0.13 + 0.029 * n[1], side * 0.088 + 0.024 * n[2], 0, ...n, 1);
    });
  }
  // penele mărunte de pe trup, dinspre coadă spre cap, ușor ridicate, ca silueta să fie zburlită
  for (let i = 0; i < 330; i++) {
    const k = lerp(0.1, 0.9, i / 330) + 0.02 * (rnd() - 0.5);
    const a = rnd() * Math.PI * 2;
    const { p, n } = surface(BODY, k, a);
    const head = Math.max(0, (k - 0.72) / 0.18);
    const long = lerp(0.17, 0.06, Math.min(1, head)) * lerp(0.8, 1.25, rnd()), wide = lerp(0.045, 0.02, Math.min(1, head));
    const lift = lerp(0.1, 0.34, rnd() ** 2);
    const back = [-1, 0, 0].map((q, c) => q - n[c] * -n[0]);
    const bl = Math.hypot(...back);
    const b = back.map((q, c) => q / bl + n[c] * lift);
    const across = [n[1] * b[2] - n[2] * b[1], n[2] * b[0] - n[0] * b[2], n[0] * b[1] - n[1] * b[0]];
    const shade = lerp(0.35, 0.8, rnd());
    grid(2, 1, (t, v) => {
      const w = (v * 2 - 1) * wide * Math.sin(Math.PI * Math.min(1, 0.22 + 0.72 * t)) ;
      return add(5, 0, t, v * 2 - 1, ...p.map((q, c) => q + n[c] * 0.004 + b[c] * long * t - n[c] * lift * long * 0.5 * t * t + across[c] * w), 0, ...n, shade);
    });
  }
  // aripile: s = locul de pe os, unghiul față de os, lungimea, lățimea | înălțimea stratului, cât e în spatele osului, nuanța, cât e de vârf
  for (const side of [-1, 1]) {
    const feather = (s, deg, len, width, layer, chord, shade, tip) => grid(5, 1, (t, v) => add(1, side, t, v * 2 - 1, s, deg * Math.PI / 180, len, width, layer, chord, shade, tip));
    for (let i = 0; i < 12; i++) { const t = i / 11; feather(0.02 + 0.6 * t, lerp(98, 74, t), lerp(0.62, 0.66, t), 0.07, 0.001 * i, 0, lerp(0.35, 0.6, rnd()), 0.3 * t); }
    for (let i = 0; i < 10; i++) { const t = i / 9; feather(0.64 + 0.36 * t, 70 - 62 * t ** 0.85, 0.7 + 0.22 * Math.sin(Math.PI * (0.2 + 0.6 * t)), lerp(0.066, 0.046, t), 0.012 + 0.001 * i, 0, lerp(0.4, 0.65, rnd()), 0.4 + 0.6 * t); }
    [[20, 0.3, 0.05, 0.016], [22, 0.19, 0.042, 0.024], [24, 0.12, 0.034, 0.031], [24, 0.075, 0.03, 0.036]].forEach(([n, len, width, layer], row) => {
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        feather(t, lerp(94, 20, t ** 2.2) + 7 * (rnd() - 0.5), len * lerp(0.85, 1.2, rnd()) * lerp(1, 1.25, t), width, layer + 0.0004 * i, -0.012 * row, lerp(0.5, 0.95, rnd()), 0.2 * t);
      }
    });
  }
  // coada: unghi, lungime, lățime, strat
  for (let i = 0; i < 11; i++) {
    const t = (i - 5) / 5;
    grid(4, 1, (u, v) => add(2, 0, u, v * 2 - 1, t * 0.3, 0.56 - 0.1 * t * t, 0.05, 0.004 * (5 - Math.abs(i - 5)), 0, 0, lerp(0.35, 0.6, rnd()), 0.5));
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

export const CROW_VERT = `#version 300 es
layout(location = 0) in vec4 a_what;    // fel, parte, u (în lung), v (în lat)
layout(location = 1) in vec4 a_one;
layout(location = 2) in vec4 a_two;
uniform mat4 u_view;        // lumea -> ecran
uniform mat4 u_model;       // pasărea -> lume
uniform float u_flap;       // locul din bătaia de aripi, în radiani
uniform float u_force;      // cât de larg bate
uniform vec2 u_tuck;        // cât e lipită de trup aripa din dreapta, respectiv din stânga
uniform vec3 u_neck;        // capul: în lături, în sus, răsucit
uniform vec2 u_tail;        // coada: în lături, în sus
uniform float u_shadow;     // 1 = desenează umbra: pasărea culcată pe om, dinspre lumina de sus din stânga
out vec3 v_world;
out vec3 v_normal;
out vec2 v_uv;
out float v_shade;
flat out float v_kind;
mat3 yaw(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 pitch(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 roll(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

void main() {
  float kind = a_what.x, side = a_what.y, u = a_what.z, v = a_what.w;
  vec3 p, n;
  if (kind == 1.0) {
    float tuck = side < 0.0 ? u_tuck.x : u_tuck.y;
    // umărul conduce, cotul vine după el, palma la urmă; la urcare aripa se strânge spre trup
    float beat = u_force * (1.0 - tuck);
    float rise = max(0.0, cos(u_flap - 0.5)) * beat;
    float s = a_one.x;
    vec3 at = vec3(0.17, 0.085, side * 0.1), T = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      float q = i < 6 ? s * (float(i) + 0.5) / 6.0 : s;
      float lag = 1.35 * smoothstep(0.1, 1.0, q);
      float up = 0.12 + beat * (0.72 * sin(u_flap - lag) + 0.32 * smoothstep(0.4, 1.0, q) * sin(u_flap - lag));
      up = mix(up, -0.22, tuck);
      // cotul împinge înainte, palma trage înapoi
      float elbow = smoothstep(0.3, 0.62, q);
      float sweep = mix(-0.28 - 0.35 * rise, 0.22 + 0.95 * rise, elbow);
      sweep = mix(sweep, mix(1.2, 1.5, elbow), tuck);
      T = vec3(-sin(sweep), sin(up) * cos(sweep), side * cos(up) * cos(sweep));
      if (i < 6) at += T * s * 0.74 / 6.0 * mix(1.0, 0.62, tuck);
    }
    float twist = -0.3 * beat * cos(u_flap - 1.35 * s) * (0.3 + s);   // muchia din față coboară când aripa împinge
    vec3 B = normalize(vec3(-1.0, 0.0, 0.0) - T * dot(vec3(-1.0, 0.0, 0.0), T) + vec3(0.0, mix(0.0, -0.9, tuck), 0.0));
    B = normalize(B - T * dot(B, T));
    vec3 N = normalize(cross(B, T)) * side;
    if (N.y < 0.0 && tuck < 0.5) N = -N;
    B = normalize(B + N * twist);
    N = normalize(cross(B, T)) * side;
    float angle = mix(a_one.y, 1.35, 0.42 * rise * a_two.w);
    angle = mix(angle, 0.05 + 0.18 * a_one.y, tuck);
    vec3 D = cos(angle) * T + sin(angle) * B;
    vec3 W = normalize(cross(N, D));
    float len = a_one.z * mix(1.0, 0.8, tuck), t = u * len;
    // penele se îndoaie sub aer: vârful rămâne în urma aripii
    float bend = (0.55 * beat * cos(u_flap - 0.4 - 1.35 * s) + 0.1) * (0.35 + a_two.w);
    float shape = smoothstep(0.0, 0.16, u) * mix(1.0, 0.7, a_two.w * smoothstep(0.35, 0.7, u));
    p = at + B * a_two.y + N * (a_two.x + 0.05 * sin(3.14159 * min(1.0, u * 0.9)) * len) + D * t - N * bend * t * t * 0.9 + W * v * a_one.w * (0.35 + 0.65 * shape);
    n = normalize(N + W * v * 0.45 + D * (bend * t * 1.2 - 0.12));
    v_shade = a_two.z;
  } else if (kind == 2.0) {
    mat3 r = yaw(u_tail.x) * pitch(u_tail.y);
    float a = a_one.x, t = u * a_one.y;
    vec3 D = vec3(-cos(a), 0.0, sin(a)), W = vec3(D.z, 0.0, -D.x);
    float shape = smoothstep(0.0, 0.3, u);
    p = vec3(-0.36, 0.03, 0.0) + r * (D * t + W * v * a_one.z * (0.3 + 0.8 * shape) + vec3(0.0, a_one.w - 0.5 * a * a * u + 0.25 * u_tail.y * t * t, 0.0));
    n = r * normalize(vec3(0.0, 1.0, 0.0) + W * v * 0.45);
    v_shade = a_two.z;
  } else {
    p = a_one.xyz;
    n = a_two.xyz;
    v_shade = a_two.w;
    // gâtul se îndoaie treptat, iar partea din spate se leagănă împreună cu coada
    float k = smoothstep(0.12, 0.42, p.x);
    vec3 base = vec3(0.2, 0.02, 0.0);
    mat3 r = yaw(u_neck.x * k) * pitch(u_neck.y * k) * roll(u_neck.z * k);
    p = base + r * (p - base);
    n = r * n;
    float h = smoothstep(-0.05, -0.45, a_one.x);
    mat3 w = yaw(u_tail.x * 0.4 * h) * pitch(u_tail.y * 0.4 * h);
    p = w * p;
    n = w * n;
  }
  vec4 world = u_model * vec4(p, 1.0);
  v_world = world.xyz;
  v_normal = mat3(u_model) * n;
  v_uv = vec2(u, v);
  v_kind = kind;
  if (u_shadow > 0.5) world = vec4(world.xy + vec2(0.3, -0.55) * max(world.z, 0.0), 0.0, 1.0);
  gl_Position = u_view * world;
}`;

export const CROW_FRAG = `#version 300 es
precision highp float;
in vec3 v_world;
in vec3 v_normal;
in vec2 v_uv;
in float v_shade;
flat in float v_kind;
uniform vec3 u_eye;         // unde e camera
uniform vec4 u_hole;        // gaura: mijlocul ei și jumătate din lățime; ce e în spatele planului ei se vede doar prin ea
uniform float u_tall;       // cât e de înaltă față de lățime (gura și ochii întredeschiși sunt niște migdale)
uniform float u_shadow;
uniform float u_free;       // 0 = abia iese; 0.5 = a trecut cu aripile; 1 = nu e nicio gaură
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  float out_ = v_world.z - u_hole.z;
  if (u_free < 0.5) {
    // locul din plan prin care trece privirea spre punctul ăsta, față de marginea găurii
    vec2 at = mix(u_eye.xy, v_world.xy, (u_eye.z - u_hole.z) / (u_eye.z - v_world.z)) - u_hole.xy;
    float rim = length(at / (u_hole.w * vec2(1.0, u_tall)));
    if (out_ < 0.0) {
      if (rim > 0.95) discard;
    } else if (u_free < 0.25 && rim > 1.0 && length(at) * (1.0 - 1.0 / rim) > 0.9 * out_) discard;   // abia iese: nu străpunge pielea pe lângă gaură
  }
  bool plume = v_kind == 1.0 || v_kind == 2.0 || v_kind == 5.0;
  float u = v_uv.x, v = v_uv.y;
  if (plume) {
    // vârful rotunjit al penei
    float cap = (u - 0.86) / 0.14;
    if (cap > 0.0 && cap * cap + v * v * 0.9 > 1.0) discard;
  }
  if (u_shadow > 0.5) {
    // umbra: în roșu ce e lipit de om (margine clară), în verde ce s-a depărtat (tot mai moale și mai slabă)
    if (out_ < 0.0) discard;
    float far = smoothstep(0.03, 0.22, out_);
    o = vec4(1.0 - far, far * (1.0 - 0.6 * smoothstep(0.25, 0.9, out_)), 0.0, 1.0);
    return;
  }
  vec3 V = normalize(u_eye - v_world);
  vec3 N = normalize(v_normal);
  if (dot(N, V) < 0.0) N = -N;
  vec3 key = normalize(vec3(-0.45, 0.8, 0.5)), back = normalize(vec3(0.6, 0.55, -0.6));
  float d = max(dot(N, key), 0.0);
  float s = pow(max(dot(N, normalize(key + V)), 0.0), 22.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * (0.35 + 0.65 * max(dot(N, back), 0.0));
  vec3 col = vec3(0.0022, 0.0023, 0.0027);
  if (v_kind == 4.0) {
    // roșu de sânge, închis și mat: nu lucește, doar se stinge puțin spre margine
    col = vec3(0.30, 0.0008, 0.005) * (0.35 + 0.65 * abs(dot(N, V)));
  } else if (v_kind == 3.0) {
    col += vec3(0.012, 0.012, 0.013) * d + vec3(0.035, 0.036, 0.04) * s + vec3(0.018, 0.019, 0.022) * rim;
    col *= 1.0 - 0.7 * smoothstep(0.035, 0.0, abs(abs(v) - 0.42)) * step(0.05, u);
  } else {
    float barb = 1.0;
    if (plume) {
      barb = 0.82 + 0.18 * sin((u * 90.0 + abs(v) * 16.0));
      barb *= mix(0.55, 1.15, smoothstep(0.0, 0.75, u));
      barb *= 1.0 - 0.85 * smoothstep(0.55, 1.0, abs(v));   // marginea întunecată desparte penele una de alta
      col += vec3(0.011, 0.011, 0.012) * smoothstep(0.09, 0.0, abs(v)) * v_shade;
    }
    // mat: aproape numai lumină împrăștiată, fără luciu
    col += (vec3(0.021, 0.0212, 0.023) * d + vec3(0.004) * s) * barb * (0.35 + v_shade) + vec3(0.010, 0.0105, 0.012) * rim * barb;
  }
  // lângă gaură, umbra ei
  if (u_free < 0.5 && v_kind != 4.0) col *= smoothstep(-0.9, 0.35, out_) * 0.9 + 0.1;
  o = vec4(pow(col, vec3(0.62)), 1.0);
}`;

// ---- mișcarea ----

const smooth = (x, a, b) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };

// Cât a ieșit, în lungimi de pasăre: împinge, alunecă înapoi, împinge iar mai tare. FREE = clipa în care scapă.
const FREE = 1.75;
const KEYS = [[0.1, -1.0], [0.4, -0.5], [0.55, -0.6], [0.8, -0.24], [0.95, -0.34], [1.22, 0.04], [1.36, -0.03], [FREE, 0.46]];
function heave(t) {
  if (t <= KEYS[0][0]) return KEYS[0][1];
  for (let i = 1; i < KEYS.length; i++) if (t < KEYS[i][0]) return lerp(KEYS[i - 1][1], KEYS[i][1], smooth(t, KEYS[i - 1][0], KEYS[i][0]));
  return KEYS[KEYS.length - 1][1];
}

/**
 * Unde e și cum stă o cioară. Lumea: planul omului e z = 0, înălțimea imaginii e 1, +y în sus, camera la +z.
 * @param {object} bird from [x, y], size, dir [dreapta, jos], seed, hold (secunde până scapă), burst (iese din trup: pornește cu capul deja la suprafață)
 * @param {number} seconds de când a început să iasă
 * @param {number} facing 1 = iese; -1 = același drum, parcurs invers, cu capul spre om
 */
export function pose(bird, seconds, facing = 1) {
  const { from, size, dir, seed, burst, rise = 0.5, hold } = bird;   // rise = cât ține ciocul în sus la ieșire
  // fiecare are firea ei: ritmul, puterea, partea pe care o ia
  const own = (k) => { const v = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
  // cele din trup pornesc cu capul deja la suprafață
  const t = (burst ? 0.9 + (FREE - 0.9) * Math.min(1, seconds / hold) : FREE * Math.min(1, seconds / hold)) + Math.max(0, seconds - hold);
  const tilt = (seed - 0.5) * 0.5;
  // bătaia de aripi: dese și largi la desprindere, apoi mai rare; în locul din bătaie `sin` = 1 e aripa sus
  const pace = 1.55 + 0.45 * own(1);
  const beats = (at) => {
    const free = Math.max(0, at - 1.5);
    const turns = 0.42 * smooth(at, 0.95, 1.6) + pace * free + 0.55 * (1 - Math.exp(-1.7 * free)) + (burst ? 0.3 * seed : 0);
    const phase = -0.9 + 2 * Math.PI * turns;
    return phase + 0.28 * Math.cos(phase);   // zăbovește cu aripile sus și le trage repede în jos
  };
  const heading = (at) => {
    const over = burst ? 1 : smooth(at, 0.95, 1.7), off = smooth(at, FREE - (burst ? 0.35 : -0.1), FREE + 0.75);
    const lean = burst ? [dir[0] * 0.55, -dir[1] * 0.55, 0.75] : [-0.12 + tilt * 0.4, -0.42, 0.9];
    const way = [lerp(lerp(tilt * 0.4, lean[0], over), dir[0], off), lerp(lerp(0.3 * rise * smooth(at, 0.4, 0.75), lean[1], over), -dir[1] + 0.12, off), lerp(lerp(0.95, lean[2], over), 0.26, off)];
    // nu zboară drept: se lasă puțin când scapă, până prind aripile aer, apoi drumul i se curbează
    const flown = Math.max(0, at - FREE), veer = (0.3 + 0.35 * own(2)) * smooth(flown, 0.1, 0.8) * Math.sin(flown * (1.7 + own(3)) + 6.28 * own(4));
    const sink = 0.4 * smooth(flown, 0, 0.18) * (1 - smooth(flown, 0.25, 0.7));
    return norm([way[0] * Math.cos(veer) - way[1] * Math.sin(veer), way[0] * Math.sin(veer) + way[1] * Math.cos(veer) - sink, way[2]]);
  };
  // se opintește și se odihnește, fiecare când îi vine
  const work = t >= FREE ? t : t + 0.07 * Math.sin(t * 5.2 + 6.28 * own(5)) * smooth(t, 0.5, 0.9) * (1 - smooth(t, 1.4, FREE));
  const out = heave(Math.min(work, FREE));
  let way = heading(Math.min(t, FREE));
  let p = [from[0] + way[0] * size * out, from[1] + way[1] * size * out, way[2] * size * out];
  if (t > FREE) {
    const end = t - FREE, n = 32;
    for (let i = 0; i < n; i++) {
      const at = end * (i + 0.5) / n, h = heading(FREE + at);
      const push = 1 - 0.3 * Math.cos(beats(FREE + at) - 0.4) * smooth(at, 0, 0.3);   // împinge când coboară aripile
      const speed = push * (burst ? 0.4 + 2.4 * smooth(at, 0, 0.9) : 0.25 + 2.3 * smooth(at, 0.1, 1.1));   // cele din trup țâșnesc
      p = p.map((x, j) => x + h[j] * speed * end / n);
    }
    way = heading(t);
  }
  if (!burst && facing > 0) p[1] -= 0.1 * size * (1 - smooth(t, 0.6, 1.2));   // capul stă mai sus decât trupul: ciocul să iasă prin mijlocul găurii
  const quick = 0.8 + 0.4 * own(6), strain = 0.45 + 0.55 * smooth(Math.sin(t * 4.6 * quick + 6.28 * own(7)), -0.5, 0.6);
  const fight = strain * (burst ? 0.85 * smooth(t, 0.9, 1.05) : smooth(t, 0.55, 0.85)) * (1 - smooth(t, 1.35, 1.8));
  const flap = facing * beats(t);
  // unele planează după ce au luat viteză
  const glide = own(8) > 0.55 ? 0.65 * smooth(t, FREE + 0.55, FREE + 0.85) * (1 - smooth(t, FREE + 1.15, FREE + 1.5)) : 0;
  const force = lerp(0.8, 1.15, smooth(t, 1.4, 1.8)) * lerp(1, 0.82 + 0.12 * own(9), smooth(t, FREE + 0.3, FREE + 1)) * (1 - glide);
  // o aripă scapă înaintea celeilalte
  const late = 0.1 + 0.16 * own(10), first = own(11) < 0.5 ? [0, late] : [late, 0];
  const tuck = first.map((wait) => 1 - smooth(t, 0.95 + wait, 1.4 + wait));
  const yaw = fight * (0.2 * Math.sin(t * 8.5 * quick + seed * 9) + 0.1 * Math.sin(t * 13.7 * quick + 1));
  // se smulge cu pieptul în sus, apoi se întinde la zbor; trupul se leagănă invers față de aripi
  const pit = fight * (0.16 * Math.sin(t * 7.1 * quick + 2) + 0.06 * Math.sin(t * 15)) + 0.3 * smooth(t, 1.45, FREE + 0.05) * (1 - smooth(t, FREE + 0.15, FREE + 0.8)) + 0.07 * force * Math.sin(beats(t) + 0.6) * smooth(t, 1.5, 2.0);
  // se înclină în viraj după cât de strâns îl ia
  const before = heading(t - 0.09), after = heading(t + 0.09);
  const curve = (after[0] * before[2] - after[2] * before[0]) / 0.18;
  const turn = -Math.max(-0.95, Math.min(0.95, 0.65 * curve)) * smooth(t, FREE - 0.2, FREE + 0.3);
  const roll = facing * turn + fight * 0.45 * Math.sin(t * 6.3 * quick + 1) + (burst ? (seed - 0.5) * 1.2 * (1 - 0.6 * smooth(t, FREE, FREE + 0.8)) : 0);
  // ciocul se ivește întors într-o parte, apoi începe să se zbată; capul se mută scurt și stă, ca la păsări
  const snap = (x) => Math.tanh(2.6 * Math.sin(x)) / Math.tanh(2.6);
  const aside = burst || facing < 0 ? 0 : Math.sign(dir[0]) * (rise ? 0.25 : 0.15) * smooth(t, 0.3, 0.5) * (1 - smooth(t, 0.6, 0.9));
  const neck = [aside + fight * 0.5 * snap(t * 7.4 * quick + 0.5) - 0.2 * turn, (burst ? 0 : 0.5 * rise * smooth(t, 0.45, 0.75) * (1 - smooth(t, 0.75, 1.4))) + fight * 0.32 * snap(t * 6.1 * quick) + 0.1 - 0.8 * (pit - fight * 0.16 * Math.sin(t * 7.1 * quick + 2)) * smooth(t, 1.45, FREE), fight * 0.4 * Math.sin(t * 5.1)];
  const tail = [-yaw * 1.2 + 0.25 * turn, 0.1 + 0.16 * Math.sin(flap - 1.6) * force];
  p[1] -= 0.075 * size * Math.sin(flap - 0.35) * force * smooth(t, 1.5, 2.0);   // trupul saltă când aripile împing
  let X = way.map((v) => v * facing), Z = norm(cross(X, [0, 1, 0])), Y = cross(Z, X);
  X = norm(X.map((x, i) => x + Z[i] * yaw + Y[i] * pit));
  Z = norm(cross(X, Y));
  Y = cross(Z, X);
  const c = Math.cos(roll), s = Math.sin(roll);
  const up = Y.map((y, i) => y * c + Z[i] * s), left = Z.map((z, i) => z * c - Y[i] * s);
  // la întoarcere aripile strânse rămân în urmă: se adună pe lângă trup, ca să încapă în gaură
  const slim = facing > 0 || burst ? 1 : lerp(0.25, 1, smooth(t, 0.75, 1.45)), low = facing > 0 || burst ? 1 : lerp(0.3, 1, smooth(t, 0.6, 1.3));
  const model = new Float32Array([...X.map((v) => v * size), 0, ...up.map((v) => v * size * low), 0, ...left.map((v) => v * size * slim), 0, ...p, 1]);
  return { model, flap, force, tuck, neck, tail };
}
