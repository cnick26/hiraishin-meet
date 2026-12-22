// Kamui (skin-ul Obito): omul duce degetele la un ochi, iar celălalt trage totul în el, ca o gaură neagră.
// Întâi vântul, apoi hainele, care se rup în fâșii și se rotesc în jurul lui, și capul odată cu ele. La întoarcere, același
// film dat înapoi. Un singur desen peste tot cadrul, în locul celui obișnuit (render.js).

export const SMOOTH_MASK = `// Masca are doar 256 de puncte pe lățime. Întinsă liniar pe un cadru de 1920, marginea ei iese în
// trepte; citită cu o curbă (B-spline cubic, din patru citiri liniare), iese rotunjită.
float smoothMask(vec2 uv) {
  vec2 size = vec2(textureSize(u_mask, 0));
  vec2 p = uv * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (p - 0.5 + w1 / g0) / size;
  vec2 b = (p + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * texture(u_mask, a).r + g1.x * texture(u_mask, vec2(b.x, a.y)).r)
       + g1.y * (g0.x * texture(u_mask, vec2(a.x, b.y)).r + g1.x * texture(u_mask, b).r);
}`;

// Fiecare punct al imaginii întreabă de unde vine. Trupul curge spre ochi ca apa într-o scurgere: inelul de la
// distanța r a fost la sqrt(r² + cât s-a scurs). Pe drum unghiul lui se deschide, până înconjoară ochiul din toate
// părțile, și se rupe în fâșii; cele de pe margini (mânecile) pleacă primele, mijlocul pieptului ultimul. Capul e un
// strat aparte, sub fâșii: se strânge și el în ochi, odată cu ele.
export const FRAG_KAMUI = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_frame;
uniform sampler2D u_mask;
uniform sampler2D u_plate;
uniform float u_aspect;
uniform vec2 u_plateFit;
uniform vec3 u_plateGain;
uniform vec4 u_face;        // mijlocul dintre ochi (x * aspect, y) și direcția spre bărbie
uniform float u_chin;       // unde se termină capul, de la ochi în jos, în mărimi de față
uniform float u_size;       // mărimea feței
uniform vec2 u_eye;         // ochiul care trage (x * aspect, y)
uniform float u_axis;       // în ce direcție e trupul, de la ochi
uniform float u_half;       // cât se întinde el de o parte și de alta a direcției ăsteia
uniform float u_reach;      // cât e până la cel mai depărtat loc din el
uniform float u_clock;      // 0 = omul întreg, 1 = a intrat tot
uniform float u_wind;
uniform float u_wall;       // cât s-a trecut de la peretele din cameră la fotografia lui
uniform int u_layer;        // ca în FRAG_COMPOSE: 2 = doar omul și vântul, cu transparență, peste fundalul pus de pagină

const float PI = 3.14159265;
const float STRIPS = 6.0;

${SMOOTH_MASK}

float ramp(float x, float a, float b) { return clamp((x - a) / (b - a), 0.0, 1.0); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec2 along(float a) { return vec2(cos(a), sin(a)); }
float wrapped(float a) { return a - 2.0 * PI * floor((a + PI) / (2.0 * PI)); }

// pragul e jos: părul nu se taie, vine cu puțin perete în jur, iar peretele e același și dedesubt
float person(vec2 uv) { return smoothstep(0.08, 0.40, smoothMask(uv)); }

// cât ține de cap locul ăsta din cadru; extra = cu cât coboară sub bărbie
float headness(vec2 p, float extra, float wide) {
  vec2 v = (p - u_face.xy) / u_size, down = u_face.zw;
  float y = dot(v, down), x = abs(dot(v, vec2(down.y, -down.x)));
  return (1.0 - smoothstep(u_chin + extra - 0.15, u_chin + extra + 0.2, y)) * (1.0 - smoothstep(wide, wide + 0.4, x));
}

void main() {
  vec2 p = vec2(v_uv.x * u_aspect, v_uv.y), v = p - u_eye;
  float r = max(length(v), 1e-4), th = atan(v.y, v.x), c = u_clock * 0.85, far = u_reach * u_reach * 1.06;
  float core = 0.3 * u_size;

  // --- trupul ---
  float flow = pow(ramp(c, 0.06, 0.78), 2.0) * far, near = flow / (r * r + flow);
  float turn = 2.4 * smoothstep(0.04, 0.45, c) * 0.5 * log((r * r + flow + core * core) / (r * r + core * core));
  float phi = wrapped(th + turn - u_axis + 0.16 * near * sin(5.0 * log(r) + 30.0 * c));   // fâșiile flutură
  float place = (phi / PI * 0.5 + 0.5) * STRIPS + 0.25, id = floor(place), across = abs(fract(place) * 2.0 - 1.0);
  float late = 1.0 - abs((id + 0.25) / STRIPS * 2.0 - 1.0), odd = hash(vec2(id, 3.7));
  float gone = pow(ramp(c, 0.06 + 0.20 * late + 0.04 * odd, 0.62 + 0.14 * late + 0.05 * odd), 2.2) * far;
  float r0 = sqrt(r * r + gone), a0 = u_axis + phi / mix(1.0, PI / u_half, near);
  // fâșiile se subțiază cât sunt trase, cu marginea zdrențuită
  float cut = smoothstep(0.10, 0.50, c) * smoothstep(0.05, 0.6, near);
  float width = 1.12 - cut * (0.55 + 0.25 * odd) + 0.55 * cut * (noise(vec2(id * 9.1 + sign(fract(place) - 0.5) * 3.0, r0 * 15.0)) - 0.5) + 0.25 * cut * (noise(vec2(id * 5.3, r0 * 50.0)) - 0.5);
  float soft = min(0.1, 0.0022 * STRIPS / (PI * r));
  float strip = 1.0 - smoothstep(width - soft, width + soft, across);
  vec3 cloth = vec3(0.0);
  float body = 0.0;
  if (strip > 0.002 && c < 0.97) {
    float arc = min(0.35, 0.0012 * r0 / r) + 0.05 * near * (1.0 - c);   // mișcarea, cum o vede o cameră
    float hem = 0.03 + 0.14 * noise(vec2(a0 * 14.0, 3.0)) + 0.05 * noise(vec2(a0 * 60.0, 9.0));
    for (int i = 0; i < 4; i++) {
      vec2 q = u_eye + along(a0 + arc * (float(i) - 1.5) / 3.0) * r0, uv = q / vec2(u_aspect, 1.0);
      // sub marginea de jos camera nu mai vede: hainele se continuă puțin, oglindite, și se termină zdrențuit
      float below = uv.y - 1.0;
      vec2 at = vec2(uv.x, below > 0.0 ? 1.0 - below : uv.y);
      float w = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * (1.0 - smoothstep(hem - 0.008, hem + 0.008, below));
      if (w > 0.0) w *= person(at) * (1.0 - headness(q, 0.0, 1.6));
      cloth += texture(u_frame, at).rgb * w;
      body += w;
    }
    cloth /= max(body, 1e-3);
    body *= 0.25 * strip;
    cloth *= 1.0 - 0.45 * cut * across * across / max(width * width, 0.05);   // rotunjite, nu plate
  }

  // --- capul ---: e tras odată cu hainele, sub ele, și intră cu ultimele fâșii
  float shut = ramp(c, 0.24, 0.82), hr = sqrt(r * r + shut * shut * 2.0 * u_size * u_size) / (1.0 - 0.65 * shut);
  float ht = th + 3.2 * shut * 0.5 * log((hr * hr + core * core) / (r * r + core * core));
  vec2 hq = u_eye + along(ht) * hr, huv = hq / vec2(u_aspect, 1.0);
  float head = 0.0;
  vec3 face = vec3(0.0);
  if (shut < 0.999 && all(greaterThanEqual(huv, vec2(0.0))) && all(lessThanEqual(huv, vec2(1.0)))) {
    head = headness(hq, 0.45 - 0.35 * smoothstep(0.4, 0.75, c), 2.0) * person(huv);
    face = texture(u_frame, huv).rgb;
  }

  // --- vântul ---: dâre lungi care se rotesc spre ochi, mai închise și mai deschise ca aerul din jur
  float lane = th - 1.5 * log(r), pull = 3.0 * log(r) + 16.0 * c;
  float gust = 0.5 * noise(along(lane) * 5.0 + vec2(1.0, 0.7) * 0.5 * pull) + 0.3 * noise(along(lane + 0.3) * 16.0 + vec2(-0.6, 1.0) * 0.7 * pull + 20.0) + 0.2 * noise(along(lane) * 38.0 + vec2(0.8, 0.5) * pull + 50.0);
  float breeze = u_wind * smoothstep(0.02, 0.16, r) * (1.0 - smoothstep(0.55, 1.15, r));
  float dark = breeze * 0.26 * smoothstep(0.50, 0.82, gust), light = breeze * 0.20 * smoothstep(0.50, 0.20, gust);
  // și linii subțiri, negre, întrerupte, care vin de departe și intră în ochi
  for (int i = 0; i < 9; i++) {
    float n = float(i), h = hash(vec2(n, 1.3)), life = fract(c * 2.6 + h);
    float bend = 1.15 + 0.7 * hash(vec2(n, 5.1)), off = wrapped(th - bend * log(r) - n * 2.0 * PI / 9.0 - 1.7 * h);
    // departe, linia e din liniuțe puse pieziș; aproape de ochi se leagă
    float beat = r * (24.0 + 16.0 * h) + 0.8 * noise(vec2(r * 30.0, n)), loose = smoothstep(0.06, 0.30, r);
    float gap = abs(off * r / sqrt(1.0 + bend * bend) + 0.011 * loose * (fract(beat) - 0.5));
    float tip = 0.95 * pow(1.0 - life, 1.4), tail = tip + 0.10 + 0.34 * (1.0 - life);
    float line = smoothstep(tip - 0.01, tip + 0.02, r) * (1.0 - smoothstep(tail - 0.12, tail, r));
    line *= mix(1.0, smoothstep(0.0, 0.15, fract(beat)) * (1.0 - smoothstep(0.75, 0.95, fract(beat))) * step(0.22, hash(vec2(floor(beat), n))), loose);
    dark = max(dark, u_wind * 0.8 * line * (1.0 - smoothstep(0.0010, 0.0028, gap)));
  }
  float hole = u_size * 0.17 * smoothstep(0.05, 0.2, c) * (1.0 - smoothstep(0.95, 1.0, u_clock));
  dark = max(dark, (1.0 - smoothstep(0.5 * hole, hole + 0.003, r)) * step(0.001, hole));

  // --- peretele ---: și el e tras spre ochi, iar dârele îl unduiesc
  vec3 behind = vec3(0.0);
  if (u_layer != 2) {
    float bend = exp(-r * r / 0.10) * u_wind * (1.0 - smoothstep(0.4, 0.85, r));
    float a = th + 1.1 * bend + 0.05 * breeze * (gust - 0.5);
    vec2 uv = clamp((u_eye + along(a) * r * (1.0 + 0.5 * bend)) / vec2(u_aspect, 1.0), 0.0, 1.0);
    vec3 empty = texture(u_plate, clamp(vec2(0.5) + (uv - vec2(0.5)) * u_plateFit, 0.0, 1.0)).rgb * u_plateGain;
    behind = mix(texture(u_frame, v_uv).rgb, empty, u_wall);
  }

  if (u_layer == 1) { o = vec4(clamp(behind, 0.0, 1.0), 1.0); return; }
  vec3 col = mix(behind, face, head);
  float cover = head;
  col = mix(col, cloth, body);
  cover += (1.0 - cover) * body;
  if (u_layer == 2) {
    // culorile sunt deja înmulțite cu acoperirea: behind e negru aici
    float shade = dark + (1.0 - dark) * light;
    o = vec4(col * (1.0 - dark) * (1.0 - light) + vec3(light), cover + (1.0 - cover) * shade);
  } else {
    o = vec4(clamp(mix(col, vec3(1.0), light) * (1.0 - dark), 0.0, 1.0), 1.0);
  }
}`;

/** Ochiul drept al omului, ca la Obito: în imaginea camerei (neoglindită) e cel din stânga. Celălalt e 1. */
export const RIGHT = -1;

/** Ochiul liber, cel la care nu sunt duse degetele: el trage. `face` și `tip` cum vin de la modele, în coordonate 0..1. Fără ele, cel drept. */
export function freeEye(face, tip, aspect) {
  if (!face || !tip) return RIGHT;
  const far = (eye) => Math.hypot((tip.x - eye.x) * aspect, tip.y - eye.y);
  return far(face.leftEye) > far(face.rightEye) ? -RIGHT : RIGHT;
}

/** Unde e ochiul care trage tot, x înmulțit cu formatul. */
export function eyeOf(face, side = RIGHT) {
  return [face.x + side * face.down[1] * face.half, face.y - side * face.down[0] * face.half];
}

/**
 * Cum stă trupul față de ochi, după dreptunghiul omului: `axis` = direcția lui, `half` = cât se întinde de o parte și
 * de alta a ei, `reach` = cât e până la colțul cel mai depărtat. Cel care iese din cadru pe jos se socotește mai lung.
 * `side` = ochiul care trage.
 */
export function pullOf(face, bbox, aspect, side = RIGHT) {
  const eye = eyeOf(face, side), low = bbox[3] > 0.96 ? 1.2 : bbox[3] + 0.02, shoulder = Math.min(low, face.y + face.mouth + 1.3 * face.d);
  const angle = (x, y) => Math.atan2(y - eye[1], x * aspect - eye[0]);
  const axis = angle((bbox[0] + bbox[2]) / 2, low);
  const corners = [bbox[0], bbox[2]].flatMap((x) => [[x, shoulder], [x, low]]);
  const away = corners.map(([x, y]) => Math.abs(Math.atan2(Math.sin(angle(x, y) - axis), Math.cos(angle(x, y) - axis))));
  return { side, axis, half: Math.min(2.4, Math.max(0.7, ...away)) + 0.1, reach: Math.max(...corners.map(([x, y]) => Math.hypot(x * aspect - eye[0], y - eye[1]))) + 0.02 };
}
