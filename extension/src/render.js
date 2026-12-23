// Desenul efectului, în WebGL2, pe un OffscreenCanvas.
//
// Ține trei lucruri pe placa video:
//   - cadrul curent al camerei;
//   - masca persoanei (mică, venită de la MediaPipe);
//   - fotografia camerei goale: un cadru luat cât nu era nimeni în imagine
//     (vezi core/photo.js). Poate avea altă mărime decât cadrul; la desen se
//     decupează centrat pe formatul lui (u_plateFit) și se aduce la lumina de
//     acum a camerei (u_plateGain).
//
// Convenție: în toate texturile, rândul t = 0 e marginea de sus a imaginii.
//
// Skin-ul cu ciori mai are o trecere: stolul, desenat în 3D (crow3d.js) într-o imagine mai mică și lipit
// peste cadru, ca filmat cu aceeași cameră. Se pregătește abia când e ales (prepare).

import { BURST, PIECE, EYE, FLOATS, MOUTH, OUT_MS } from './crows.js';
import { CROW_FRAG, CROW_VERT, STRIDE, buildCrow, pose } from './crow3d.js';
import { FRAG_KAMUI, SMOOTH_MASK, eyeOf, pullOf } from './kamui.js';
import { DEFAULT_SKIN, SKINS } from './skins.js';

const FLOCK_LINES = 480;    // câte rânduri are desenul stolului, oricât de mare ar fi cadrul

const VERT = `#version 300 es
in vec2 a_pos;
uniform float u_toCanvas;
out vec2 v_uv;
void main() {
  // pe canvas, y = +1 e sus; într-un framebuffer, y = -1 e rândul t = 0
  v_uv = vec2(a_pos.x * 0.5 + 0.5, u_toCanvas > 0.5 ? 0.5 - a_pos.y * 0.5 : a_pos.y * 0.5 + 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_COMPOSE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_frame;
uniform sampler2D u_mask;
uniform sampler2D u_plate;
uniform sampler2D u_tear;   // harta ruperii (drawTear)
uniform float u_aspect;
uniform float u_time;
uniform float u_seed;
uniform vec2 u_plateFit;    // cu cât se înmulțesc coordonatele față de centru, ca fotografia să intre pe formatul cadrului
uniform vec3 u_plateGain;   // cât s-a schimbat lumina camerei de la fotografie
uniform vec2 u_center;
uniform vec4 u_bbox;        // x0, y0, x1, y1 ale persoanei
uniform float u_plateMix;
uniform float u_personOpacity;
uniform float u_squeeze;
uniform float u_tint;
uniform float u_flash;
uniform float u_beam;
uniform float u_beamWidth;
uniform float u_ringRadius;
uniform float u_ringIntensity;
uniform float u_sparkTime;
uniform float u_sparkIntensity;
uniform float u_charge;
uniform vec2 u_tip;
uniform int u_layer;        // 0 = totul într-o imagine; 1 = imaginea fără lumini; 2 = doar luminile, cu transparență
uniform float u_debug;
uniform vec2 u_dbgPts[42];
uniform int u_dbgCount;
uniform vec4 u_dbgZone;     // cx, cy, a, b (în spațiul x * aspect)
uniform vec4 u_dbgAxes;     // ux, uy, sx, sy

// culorile luminilor, date de skin: miezul, mijlocul și marginea
uniform vec3 u_hot;
uniform vec3 u_mid;
uniform vec3 u_edge;
#define HOT u_hot
#define YEL u_mid
#define AMB u_edge

uniform float u_ink;        // cât de neagră e silueta (skin-ul cu ciori)
uniform float u_dissolve;   // ceasul ruperii, 0..1
uniform float u_back;       // 1 = omul se întoarce
const vec3 INK = vec3(0.025, 0.025, 0.04);

// fața împinsă de ciori (skin-ul cu ciori): faceFrame din crows.js
uniform float u_melt;
uniform float u_push;       // cât s-a deschis gura pentru ciorile care trec prin ea
uniform vec2 u_gape;        // cât s-a căscat ochiul din stânga imaginii, respectiv cel din dreapta
uniform vec4 u_drift;       // cât s-a mutat omul de la începutul efectului: capul, respectiv trupul (x * aspect, y)
uniform vec2 u_neckline;    // între ce înălțimi se trece de la mișcarea capului la a trupului
uniform sampler2D u_shade;  // umbrele stolului pe om: roșu = aproape, verde = departe
uniform float u_shades;     // 1 = sunt umbre
uniform vec3 u_spots[6];    // găurile din trup: x * aspect, y, raza
uniform vec4 u_face;        // mijlocul dintre ochi (x * aspect, y) și direcția spre bărbie
uniform vec3 u_faceSize;    // jumătate din distanța dintre ochi, distanța până la gură (ambele în mărimi de față), mărimea feței

float hash(float n) { return fract(sin(n * 127.1 + u_seed * 311.7) * 43758.5453); }

float cellHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + u_seed * 57.3) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cellHash(i), cellHash(i + vec2(1.0, 0.0)), f.x),
             mix(cellHash(i + vec2(0.0, 1.0)), cellHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

${SMOOTH_MASK}
// Hainele nu se taie, se întind: tot ce era în mijloc ajunge în jurul găurii, tot mai puțin deplasat spre
// depărtare. Întoarce de unde vine locul v (față de mijlocul găurii); rho = 1 pe marginea ei.
vec2 stretched(vec2 v, vec2 r, out float rho) {
  rho = length(v / r);
  float far = 1.0 - 1.0 / max(rho * rho, 1.0);
  return v * mix(sqrt(far), 1.0, smoothstep(2.0, 4.0, rho));
}

// Distanța până la găurile din ochi și din gură, în mărimi de față (0, 0 = între ochi, y spre bărbie), negativă
// înăuntru. Fața nu se mișcă, nu se întinde și nu se înnegrește dinainte: fiecare gaură se deschide din nimic,
// odată cu cioara care iese prin ea.
float facial(vec2 q) {
  float dist = 9.0;
  if (u_push > 0.01) {
    vec2 r = vec2(0.42, 0.36) * u_push;
    dist = (length((q - vec2(0.0, u_faceSize.y + 0.1 * u_push)) / r) - 1.0) * r.y;
  }
  float open = q.x < 0.0 ? u_gape.x : u_gape.y;
  if (open > 0.01) {
    vec2 r = vec2(0.3, 0.24) * open;
    dist = min(dist, (length(vec2(abs(q.x) - u_faceSize.x, q.y + 0.01) / r) - 1.0) * r.y);
  }
  return dist;
}

// Unde era locul ăsta din om la începutul efectului: rupturile și găurile sunt ale lui, deci se mută cu el.
vec2 still(vec2 p) {
  return p - mix(u_drift.xy, u_drift.zw, smoothstep(u_neckline.x, u_neckline.y, p.y));
}

// cu cât înainte să plece (și cât după ce s-a întors) e neagră o bucată din om, din durata efectului
const float BLACK = 0.08;

// Cât mai e până se schimbă locul, din harta ruperii (drawTear). Pozitiv = omul e acolo.
float remains(vec2 p) {
  float left = texture(u_tear, p / vec2(u_aspect, 1.0)).r - u_dissolve;
  return u_back > 0.5 ? -left : left;
}

float softMask(vec2 uv) {
  float m = texture(u_mask, uv).r;
  for (int i = 0; i < 8; i++) {
    float a = 6.2831853 * (float(i) + 0.5) / 8.0;
    vec2 d = vec2(cos(a) / u_aspect, sin(a));
    m += texture(u_mask, uv + d * 0.02).r + texture(u_mask, uv + d * 0.045).r;
  }
  return m / 17.0;
}

void main() {
  vec2 c = u_center;
  vec2 dv = v_uv - c;
  dv.x *= u_aspect;
  float dist = length(dv);

  // unda: un inel care împinge puțin imaginea din spate
  float ring = exp(-pow((dist - u_ringRadius) / 0.04, 2.0)) * u_ringIntensity;
  vec2 n = dist > 1e-4 ? dv / dist : vec2(0.0);
  n.x /= u_aspect;
  vec2 uvb = clamp(v_uv - n * ring * 0.022, 0.0, 1.0);

  // Luminile se adună separat de imagine: când pagina de apel își pune propriul fundal peste
  // imaginea camerei, ele se desenează după ea, dintr-un strat aparte (u_layer 2).
  vec3 col = vec3(0.0);
  vec3 lit = vec3(0.0);
  float dark = 0.0;         // cât acoperă silueta neagră, pentru stratul de lumini
  if (u_layer != 2) {
    col = texture(u_frame, uvb).rgb;
    if (u_plateMix > 0.001) col = mix(col, texture(u_plate, clamp(vec2(0.5) + (uvb - vec2(0.5)) * u_plateFit, 0.0, 1.0)).rgb * u_plateGain, u_plateMix);
  }

  // persoana, strânsă pe orizontală spre o linie de lumină
  if (u_personOpacity > 0.001 && u_plateMix > 0.001) {
    vec2 sc = vec2(mix(1.0, 0.015, u_squeeze), mix(1.0, 1.3, u_squeeze));
    vec2 uvp = c + (v_uv - c) / sc;
    if (uvp.x >= 0.0 && uvp.x <= 1.0 && uvp.y >= 0.0 && uvp.y <= 1.0) {
      float pm = smoothstep(0.40, 0.60, smoothMask(uvp));
      float soft = u_tint + u_ink > 0.001 ? softMask(uvp) : 0.0; // scumpă, iar ciorile n-o folosesc
      // Ciorile își fac loc prin gură, prin ochi și prin trup, apoi omul se desface în ele: în jurul fiecăreia se
      // face negru, iar de unde a plecat rămâne gol.
      float ink = u_ink;
      float bruise = 0.0;
      float body = pm;
      vec2 from = uvp;
      if (u_melt > 0.001) {
        float d = u_faceSize.z;
        vec2 p = vec2(uvp.x * u_aspect, uvp.y), down = u_face.zw, right = vec2(down.y, -down.x);
        vec2 s = still(p);
        float gone = 0.0, stays = 1.0;
        if (u_dissolve > 0.0) {
          float e = 0.1 * d, left = remains(s);
          vec2 slope = vec2(remains(s + vec2(e, 0.0)) - remains(s - vec2(e, 0.0)), remains(s + vec2(0.0, e)) - remains(s - vec2(0.0, e))) / (2.0 * e);
          float steep = max(length(slope) * d, 0.04);
          // cât mai e până la gol și până la negru, în mărimi de față; marginea negrului e zdrențuită ca penele
          float rough = 0.0;
          if (min(abs(left), abs(left - BLACK)) < 0.12 * steep) rough = 0.10 * (noise(s / d * 3.0) - 0.5) + 0.07 * (noise(s / d * 8.0 + 17.0) - 0.5);
          stays = smoothstep(-0.008, 0.008, left / steep + 0.5 * rough);
          gone = 1.0 - smoothstep(-0.05, 0.05, left);
          ink = max(ink, 1.0 - smoothstep(-0.015, 0.015, (left - BLACK) / steep + rough));
        }
        vec2 src = p, q = vec2(dot(p - u_face.xy, right), dot(p - u_face.xy, down)) / d;
        float hd = 9.0, rho, near = 0.0;
        bool close = all(greaterThan(uvp, u_bbox.xy - 0.1)) && all(lessThan(uvp, u_bbox.zw + 0.1));
        if (close) {
          // găurile din trup împing hainele din jur, dar nu și gâtul sau fața
          float cloth = smoothstep(u_faceSize.y + 0.8, u_faceSize.y + 1.4, q.y);
          for (int i = 0; i < 6; i++) {
            vec3 spot = u_spots[i];
            vec2 v = p - spot.xy;
            float reach = length(v);
            if (spot.z < 1e-3 || reach > 4.7 * spot.z || stays < 0.004) continue;   // mai departe hainele stau pe loc
            // marginea nu e un cerc: se abate după direcție, fiecare gaură altfel
            vec2 w = v / max(reach, 1e-5);
            float turn = float(i) * 1.7;
            vec2 r = vec2(spot.z * (1.0 + 0.1 * dot(vec2(w.x * w.x - w.y * w.y, 2.0 * w.x * w.y), vec2(cos(turn), sin(turn))) + 0.08 * w.y * (3.0 - 4.0 * w.y * w.y) * sin(turn + 1.0)));
            src += (stretched(v, r, rho) - v) * cloth;
            hd = min(hd, (rho - 1.0) * r.x / d);
          }
          from = src / vec2(u_aspect, 1.0);
          if (abs(q.x) < 2.0 && abs(q.y) < 2.5) hd = min(hd, facial(q));
          // Masca e grosolană și taie din păr, deci omul nu se decupează după ea: cadrul camerei rămâne neatins până
          // se rupe locul. Ea spune doar ce e om (acolo ruptura are margine și e neagră) și ce e peretele din spate
          // (acolo camera goală vine pe nesimțite).
          near = smoothMask(from);
        }
        body = smoothstep(0.25, 0.50, near);
        from = mix(uvp, from, smoothstep(0.40, 0.60, near));
        ink = max(ink, close ? 1.0 - smoothstep(-0.016, 0.016, hd) : 0.0) * body;
        bruise = body * mix(0.3, 0.5, u_push) * exp(-max(hd, 0.0) / mix(0.03, 0.07, u_push));
        pm = mix(1.0 - gone, stays, body);
      }
      // silueta devine lumină: miez alb-gălbui, margini galbene
      vec3 light = mix(YEL, HOT, smoothstep(0.6, 1.0, soft));
      if (u_layer != 2) {
        vec3 skin = texture(u_frame, from).rgb;
        skin *= 1.0 - bruise;
        vec3 pc = mix(mix(skin, light, u_tint), INK, ink);
        if (u_shades > 0.5) {
          // ciorile lasă umbră pe om: clară lângă el, moale când se depărtează (înmuiată dinainte, FRAG_SOFT)
          vec2 sum = texture(u_shade, vec2(uvp.x, 1.0 - uvp.y)).rg;
          pc *= 1.0 - body * max(0.72 * sum.r, 0.55 * sum.g);
        }
        col = mix(col, pc, pm * u_personOpacity);
      } else {
        // în stratul de lumini silueta apare întreagă, ca lumină: arată la fel și dacă pagina
        // de apel a păstrat-o în imagine, și dacă a tăiat-o
        lit += light * (u_tint * pm * u_personOpacity);
        dark = ink * pm * u_personOpacity;
      }
      float halo = soft * (1.0 - pm * 0.8);
      lit += mix(AMB, YEL, 0.7) * halo * u_tint * u_personOpacity * 1.2;
      // lumina siluetei negre stă doar în jurul ei: peste ea ar face-o roșie
      lit += YEL * soft * (1.0 - pm) * 0.45 * u_ink * u_personOpacity;
    }
  }

  // raza verticală în care se strânge persoana
  if (u_beam > 0.001) {
    float bx = (v_uv.x - c.x) * u_aspect;
    float top = u_bbox.y - 0.22;
    float ey = smoothstep(top - 0.12, top + 0.12, v_uv.y);
    float core = exp(-pow(bx / u_beamWidth, 2.0));
    float glow = exp(-pow(bx / (u_beamWidth * 6.0 + 0.02), 2.0)) * 0.45;
    float flicker = 0.9 + 0.1 * sin(v_uv.y * 90.0 - u_time * 50.0);
    lit += (HOT * core + YEL * glow) * ey * u_beam * flicker;
  }

  lit += mix(YEL, HOT, 0.35) * ring * 0.55;

  // scânteile
  if (u_sparkIntensity > 0.001) {
    float sparks = 0.0;
    for (int i = 0; i < 28; i++) {
      float fi = float(i);
      vec2 p0 = vec2(mix(u_bbox.x, u_bbox.z, 0.2 + 0.6 * hash(fi)),
                     mix(u_bbox.y, u_bbox.w, hash(fi + 50.0)));
      p0.x = mix(p0.x, c.x, 0.45);
      vec2 dir = normalize(vec2(hash(fi + 100.0) - 0.5, hash(fi + 150.0) - 0.8));
      float speed = 0.12 + 0.3 * hash(fi + 200.0);
      float life = 0.55 + 0.45 * hash(fi + 250.0);
      float t = clamp(u_sparkTime / life, 0.0, 1.0);
      float e = 1.0 - (1.0 - t) * (1.0 - t);
      vec2 p = p0 + vec2(dir.x / u_aspect, dir.y) * speed * e;
      p.y += 0.1 * t * t;
      vec2 q = v_uv - p;
      q.x *= u_aspect;
      float size = (0.0035 + 0.006 * hash(fi + 300.0)) * (1.0 - 0.7 * t);
      float a = (1.0 - t) * (0.75 + 0.25 * sin(u_time * 45.0 + fi * 2.4));
      float d2 = dot(q, q);
      sparks += a * (exp(-d2 / (size * size)) + 0.22 * exp(-d2 / (size * size * 14.0)));
    }
    lit += mix(AMB, HOT, 0.6) * sparks * u_sparkIntensity;
  }

  // lumina care se adună la vârful degetelor cât e ținut gestul
  if (u_charge > 0.001) {
    vec2 q = v_uv - u_tip;
    q.x *= u_aspect;
    float d2 = dot(q, q);
    float r = mix(0.008, 0.03, u_charge);
    float ang = atan(q.y, q.x);
    float rays = pow(abs(sin(ang * 3.0 + u_time * 7.0)), 10.0) * exp(-d2 / (r * r * 30.0)) * 0.55;
    lit += (HOT * exp(-d2 / (r * r)) + YEL * (0.45 * exp(-d2 / (r * r * 9.0)) + rays)) * u_charge;
  }
  if (u_layer == 0) col += lit;

  // fulgerul: toată imaginea se luminează, mai tare lângă persoană
  if (u_flash > 0.001) {
    float fl = u_flash * (0.35 + 0.65 * exp(-dist * dist / 0.16));
    if (u_layer == 0) {
      col = col * (1.0 + 0.3 * fl);
      col = mix(col, vec3(1.0, 0.88, 0.4), 0.42 * fl);
      col += HOT * 0.2 * fl * fl;
    } else if (u_layer == 2) {
      // adunat peste imagine, fulgerul nu o mai poate și întuneca; rămâne partea care luminează
      lit += vec3(1.0, 0.88, 0.4) * 0.42 * fl + HOT * 0.2 * fl * fl;
    }
  }

  // modul de reglaj: punctele mâinii și zona frunții
  if (u_debug > 0.5 && u_layer != 2) {
    vec2 p = vec2(v_uv.x * u_aspect, v_uv.y);
    for (int i = 0; i < 42; i++) {
      if (i >= u_dbgCount) break;
      vec2 q = vec2(u_dbgPts[i].x * u_aspect, u_dbgPts[i].y);
      float d = length(p - q);
      int k = i - (i / 21) * 21;
      vec3 pcol = (k == 8 || k == 12) ? vec3(1.0, 0.2, 0.2) : vec3(0.2, 1.0, 0.4);
      col = mix(col, pcol, 1.0 - smoothstep(0.006, 0.009, d));
    }
    if (u_dbgZone.z > 0.0) {
      vec2 d = p - u_dbgZone.xy;
      float u = dot(d, u_dbgAxes.xy) / u_dbgZone.z;
      float v = dot(d, u_dbgAxes.zw) / u_dbgZone.w;
      float e = abs(sqrt(u * u + v * v) - 1.0);
      col = mix(col, vec3(0.2, 0.7, 1.0), 1.0 - smoothstep(0.02, 0.05, e));
    }
  }

  if (u_layer == 2) {
    // lumina acoperă imaginea de dedesubt pe măsura tăriei ei: peste ea se pune cu „lumini + imagine × (1 − tărie)”
    float a = clamp(max(lit.r, max(lit.g, lit.b)), 0.0, 1.0);
    // iar silueta neagră o acoperă, sub lumini
    float cover = dark * (1.0 - a);
    o = vec4(min(lit, vec3(a)) + INK * cover, a + cover);
  } else {
    o = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
}`;

// Umbrele stolului, înmuiate la mărimea lor mică: făcut pentru fiecare punct al imaginii, asta ținea cât tot restul.
const FRAG_SOFT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_flock;
uniform float u_aspect;
out vec4 o;
void main() {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < 16; i++) {
    float turn = float(i) * 2.4, far = sqrt((float(i) + 0.5) / 16.0);
    vec2 to = vec2(cos(turn) / u_aspect, sin(turn)) * far;
    sum += vec2(texture(u_flock, v_uv + to * 0.008).r, texture(u_flock, v_uv + to * 0.03).g);
  }
  o = vec4(sum / 16.0, 0.0, 1.0);
}`;

// Stolul, desenat aparte cu marginile netezite, pus peste imagine. O cameră web nu vede negru curat și nici
// margini tăiate cu lama: păsările ies puțin moi, cu negrul ridicat și cu același fel de zgomot, ca să pară filmate.
const FRAG_PASTE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_flock;
uniform float u_time;
out vec4 o;
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + u_time) * 43758.5453) - 0.5; }
void main() {
  vec2 size = vec2(textureSize(u_flock, 0)), uv = vec2(v_uv.x, 1.0 - v_uv.y), e = 0.6 / size;
  vec4 c = 0.25 * (texture(u_flock, uv + e) + texture(u_flock, uv - e) + texture(u_flock, uv + vec2(e.x, -e.y)) + texture(u_flock, uv - vec2(e.x, -e.y)));
  if (c.a < 0.004) discard;
  vec2 cell = uv * size, k = floor(cell), f = smoothstep(0.0, 1.0, fract(cell));
  float g = mix(mix(grain(k), grain(k + vec2(1.0, 0.0)), f.x), mix(grain(k + vec2(0.0, 1.0)), grain(k + vec2(1.0, 1.0)), f.x), f.y);
  o = vec4(max(c.rgb * 0.92 + (vec3(0.018, 0.018, 0.022) + 0.045 * g) * c.a, 0.0), c.a);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('shader: ' + log);
  }
  return sh;
}

function program(gl, fragSrc, vertSrc = VERT) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vertSrc));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fragSrc));
  if (vertSrc === VERT) gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('program: ' + gl.getProgramInfoLog(p));
  const uniforms = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(p, name);
  }
  return { p, u: uniforms };
}

const BLUR = [0.2270, 0.1945, 0.1216, 0.0541, 0.0162]; // gaussian, sigma de vreo 1,8 puncte
let blurTmp = null;
let blurOut = null;

/** Netezește masca: modelul dă marginea în blocuri, care altfel se văd ca niște trepte. */
function blurMask(src, w, h) {
  if (!blurOut || blurOut.length !== src.length) {
    blurTmp = new Float32Array(src.length);
    blurOut = new Uint8Array(src.length);
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = src[row + x] * BLUR[0];
      for (let k = 1; k < BLUR.length; k++) v += (src[row + Math.max(0, x - k)] + src[row + Math.min(w - 1, x + k)]) * BLUR[k];
      blurTmp[row + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = blurTmp[y * w + x] * BLUR[0];
      for (let k = 1; k < BLUR.length; k++) v += (blurTmp[Math.max(0, y - k) * w + x] + blurTmp[Math.min(h - 1, y + k) * w + x]) * BLUR[k];
      blurOut[y * w + x] = v + 0.5;
    }
  }
  return blurOut;
}

export function createRenderer() {
  const canvas = new OffscreenCanvas(16, 16);
  const gl = canvas.getContext('webgl2', {
    // cu transparență: stratul de lumini (u_layer 2) iese cu ea; imaginea obișnuită iese plină
    alpha: true, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: true, preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('WebGL2 indisponibil');

  let software = false;
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    software = /swiftshader|llvmpipe|software/i.test(name);
  } catch {}

  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });

  const composeProg = program(gl, FRAG_COMPOSE);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  function texture() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  const frameTex = texture();
  const maskTex = texture();
  // până vine prima mască, textura ei e un singur punct gol („nimeni în imagine”)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
  const photoTex = texture();
  const tearTex = texture();
  const noShade = texture();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 0, 0, 255]));

  let width = 0;
  let height = 0;
  let maskW = 0;
  let maskH = 0;
  let hasPhoto = false;
  const seed = Math.random();

  // stolul: { prog, paste, soft, vao, count, target }, făcut când e ales skin-ul cu ciori; `false` = nu s-a putut
  let flock = null;
  let birds = [];

  // spirala lui Kamui, făcută când e ales skin-ul ei; `false` = nu s-a putut
  let kamui = null;

  /** Pregătește ce-i trebuie unui skin, ca primul lui efect să nu se împiedice. */
  function prepare(skin) {
    if (skin === 'kamui' && kamui === null) {
      try {
        kamui = program(gl, FRAG_KAMUI);
      } catch (err) {
        // fără spirală, omul doar dispare
        kamui = false;
        console.warn('[Vanish no Jutsu] kamui unavailable:', err);
      }
    }
    if (skin !== 'crows' || flock !== null) return;
    try {
      const prog = program(gl, CROW_FRAG, CROW_VERT);
      const paste = program(gl, FRAG_PASTE);
      const soft = program(gl, FRAG_SOFT);
      const mesh = buildCrow();
      const crowVao = gl.createVertexArray();
      gl.bindVertexArray(crowVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      for (const loc of [0, 1, 2]) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, STRIDE * 4, loc * 16);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(vao);
      flock = { prog, paste, soft, vao: crowVao, count: mesh.indices.length, target: null };
    } catch (err) {
      // fără stol, silueta tot se rupe și dispare
      gl.bindVertexArray(vao);
      flock = false;
      console.warn('[Vanish no Jutsu] crows unavailable:', err);
    }
  }

  /** Locurile de plecare ale stolului (makeFlock) și harta ruperii (drawTear), la începutul unei tranziții. */
  function setFlock(data, tear) {
    bind(4, tearTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, tear.w, tear.h, 0, gl.RED, gl.FLOAT, tear.data);
    birds = [];
    for (let i = 0; i < data.length; i += FLOATS) {
      const [x, y, start, size, dx, dy, seed_, kind, hold] = data.subarray(i, i + FLOATS);
      birds.push({ x, y, start: start * OUT_MS, size, dir: [dx, dy], seed: seed_, kind, hold: hold / 1000 });
    }
  }

  // Unde se desenează stolul: cu margini netezite și adâncime, la cel mult FLOCK_LINES rânduri. Mai fin decât atât ar
  // arăta mai bine decât camera, iar o placă video de laptop n-ar ține 30 de cadre pe secundă.
  function flockTarget() {
    const t = flock.target, k = Math.min(1, FLOCK_LINES / height), w = Math.round(width * k), h = Math.round(height * k);
    if (t && t.w === w && t.h === h) return t;
    if (t) {
      gl.deleteFramebuffer(t.smooth);
      gl.deleteFramebuffer(t.flat);
      gl.deleteRenderbuffer(t.color);
      gl.deleteRenderbuffer(t.depth);
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.dim);
      gl.deleteTexture(t.shade);
      gl.deleteFramebuffer(t.blur);
      gl.deleteTexture(t.softShade);
    }
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const buffer = (format) => {
      const b = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
      return b;
    };
    const color = buffer(gl.RGBA8), depth = buffer(gl.DEPTH_COMPONENT24);
    const smooth = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.activeTexture(gl.TEXTURE3);
    const tex = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const flat = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, flat);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    // umbrele: la jumătate din ea ajung, oricum se înmoaie
    const shade = texture(), sw = Math.max(1, w >> 1), sh = Math.max(1, h >> 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const dim = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, dim);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shade, 0);
    const softShade = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const blur = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, blur);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, softShade, 0);
    flock.target = { w, h, smooth, flat, color, depth, tex, dim, shade, blur, softShade, sw, sh };
    return flock.target;
  }

  // raza găurii din trup prin care iese o pasăre: se deschide cu puțin înaintea ei
  const spots = new Float32Array(18);
  function holeOf(bird, ms) {
    const k = Math.min(1, Math.max(0, (ms - bird.start + 200) / 380));
    return 0.24 * bird.size * k * k * (3 - 2 * k);
  }

  // Unde e fiecare pasăre acum și prin ce gaură iese.
  // Cât s-a mutat omul la înălțimea y, față de începutul efectului (`drift`, crows.js).
  function moved(fx, y) {
    const m = fx.drift;
    if (!m) return [0, 0];
    const k = Math.min(1, Math.max(0, (y - m.from) / (m.to - m.from))), t = k * k * (3 - 2 * k);
    return [m.head[0] + (m.body[0] - m.head[0]) * t, m.head[1] + (m.body[1] - m.head[1]) * t];
  }

  function arrange(fx) {
    const aspect = width / height, facing = fx.facing || 1, ms = fx.flockTime * OUT_MS;
    const world = (x, y) => [x - aspect / 2, 0.5 - y];
    const f = fx.face;
    const out = [];
    for (const bird of birds) {
      const seconds = (ms - bird.start) / 1000;
      if (seconds <= 0 || seconds > 3.2) continue;
      // Cât se chinuie să iasă, pasărea se mută cu omul. La plecare, odată scăpată, zboară singură de unde a fost
      // lăsată; la întoarcere îl nimerește din zbor, tot mai bine pe măsură ce se apropie.
      const flown = seconds - bird.hold;
      if (flown <= 0 || !bird.drift) bird.drift = moved(fx, bird.y);
      let shift = bird.drift;
      if (facing < 0 && flown > 0) {
        const k = Math.max(0, 1 - flown / 0.9), near = k * k * (3 - 2 * k);
        shift = moved(fx, bird.y).map((v) => v * near);
      }
      let at = world(bird.x * aspect + shift[0], bird.y + shift[1]), hole = 0.86 * holeOf(bird, ms), tall = 1;
      if (f && bird.kind !== BURST && bird.kind !== PIECE) {
        // mărimile sunt cele din facial(); cât e lipită, locul e chiar cel de pe față, că aceasta se și înclină
        const eye = bird.kind === EYE, left = bird.x * aspect < f.x - (fx.drift ? fx.drift.head[0] : 0);
        const open = Math.max(0.02, eye ? fx.gape[left ? 0 : 1] : fx.push);
        hole = (eye ? 0.3 : 0.42) * open * f.d;
        tall = eye ? 0.8 : 0.857;
        if (flown <= 0) {
          const side = left ? -1 : 1, low = f.mouth + 0.1 * open * f.d;
          at = eye ? world(f.x + side * f.down[1] * f.half, f.y - side * f.down[0] * f.half) : world(f.x + f.down[0] * low, f.y + f.down[1] * low);
          bird.seat = at;
        } else if (facing > 0 && bird.seat) at = bird.seat;
        else if (!eye) at[1] -= 0.1 * open * f.d;
      }
      out.push({ at, hole, tall, dims: bird.kind !== PIECE, free: seconds > 0.7 * bird.hold ? 0.5 : 0,
        ...pose({ ...bird, from: at, burst: bird.kind >= BURST, rise: bird.kind === MOUTH ? 0.55 : 0 }, seconds, facing) });
    }
    return out;
  }

  function drawBirds(list, shadow) {
    const u = flock.prog.u, aspect = width / height;
    gl.useProgram(flock.prog.p);
    gl.bindVertexArray(flock.vao);
    // camera stă la DIST de planul omului și vede exact înălțimea imaginii la adâncimea lui
    const DIST = 1.05, F = 2 * DIST, near = 0.03, far = 8;
    gl.uniformMatrix4fv(u.u_view, false, [F / aspect, 0, 0, 0, 0, F, 0, 0, 0, 0, -(far + near) / (far - near), -1,
      0, 0, (DIST * (far + near) - 2 * far * near) / (far - near), DIST]);
    gl.uniform3f(u.u_eye, 0, 0, DIST);
    gl.uniform1f(u.u_shadow, shadow ? 1 : 0);
    for (const q of list) {
      gl.uniformMatrix4fv(u.u_model, false, q.model);
      gl.uniform1f(u.u_flap, q.flap);
      gl.uniform1f(u.u_force, q.force);
      gl.uniform2f(u.u_tuck, q.tuck[0], q.tuck[1]);
      gl.uniform3f(u.u_neck, q.neck[0], q.neck[1], q.neck[2]);
      gl.uniform2f(u.u_tail, q.tail[0], q.tail[1]);
      gl.uniform4f(u.u_hole, q.at[0], q.at[1], 0, q.hole);
      gl.uniform1f(u.u_tall, q.tall);
      gl.uniform1f(u.u_free, q.free);
      gl.drawElements(gl.TRIANGLES, flock.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  // Umbrele pe om: intră în desenul lui, deci se fac înainte.
  function drawShadows(list) {
    const target = flockTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.dim);
    gl.viewport(0, 0, target.sw, target.sh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawBirds(list.filter((q) => q.dims), true);   // cele ieșite din trupul negru n-au pe ce lăsa umbră
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.blur);
    gl.useProgram(flock.soft.p);
    gl.bindVertexArray(vao);
    bind(3, target.shade);
    gl.uniform1f(flock.soft.u.u_toCanvas, 0);
    gl.uniform1i(flock.soft.u.u_flock, 3);
    gl.uniform1f(flock.soft.u.u_aspect, width / height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return target.softShade;
  }

  function drawFlock(list, time) {
    const target = flockTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.smooth);
    gl.viewport(0, 0, target.w, target.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    drawBirds(list, false);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.smooth);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.flat);
    gl.blitFramebuffer(0, 0, target.w, target.h, 0, 0, target.w, target.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(flock.paste.p);
    bind(3, target.tex);
    gl.uniform1f(flock.paste.u.u_toCanvas, 1);
    gl.uniform1i(flock.paste.u.u_flock, 3);
    gl.uniform1f(flock.paste.u.u_time, 6.28 * ((time * 1.618) % 1));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  }

  function allocate(w, h) {
    width = w;
    height = h;
    canvas.width = w;
    canvas.height = h;
  }

  /** Încarcă un cadru (ImageBitmap). Fotografia camerei goale rămâne: e a ei, cu mărimea ei. */
  function setFrame(bitmap) {
    if (bitmap.width !== width || bitmap.height !== height) allocate(bitmap.width, bitmap.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frameTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  }

  /** Fotografia camerei goale (ImageBitmap, orice mărime), cu aceeași orientare ca un cadru. */
  function setPhoto(bitmap) {
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, photoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    hasPhoto = true;
  }

  function clearPhoto() {
    if (!hasPhoto) return;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, photoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    hasPhoto = false;
  }

  /** Masca persoanei: Uint8Array w*h, 255 = om, rândul 0 sus. */
  function setMask(raw, w, h) {
    const data = blurMask(raw, w, h);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    if (w !== maskW || h !== maskH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      maskW = w;
      maskH = h;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, data);
    }
  }

  function bind(unit, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  function drawKamui(fx) {
    const { p, u } = kamui, aspect = width / height, f = fx.face;
    const pull = fx.pull || pullOf(f, fx.bbox, aspect), eye = eyeOf(f, pull.side);
    const fit = fx.plateFit || [1, 1], gain = fx.plateGain || [1, 1, 1];
    gl.useProgram(p);
    gl.uniform1f(u.u_toCanvas, 1);
    gl.uniform1i(u.u_frame, 0);
    gl.uniform1i(u.u_mask, 1);
    gl.uniform1i(u.u_plate, 2);
    gl.uniform1f(u.u_aspect, aspect);
    gl.uniform2f(u.u_plateFit, fit[0], fit[1]);
    gl.uniform3f(u.u_plateGain, gain[0], gain[1], gain[2]);
    gl.uniform4f(u.u_face, f.x, f.y, f.down[0], f.down[1]);
    gl.uniform1f(u.u_chin, f.mouth / f.d + 0.55);
    gl.uniform1f(u.u_size, f.d);
    gl.uniform2f(u.u_eye, eye[0], eye[1]);
    gl.uniform1f(u.u_axis, pull.axis);
    gl.uniform1f(u.u_half, pull.half);
    gl.uniform1f(u.u_reach, pull.reach);
    for (const key of ['clock', 'wind', 'wall']) gl.uniform1f(u[`u_${key}`], fx[key]);
    gl.uniform1i(u.u_layer, fx.layer || 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return canvas.transferToImageBitmap();
  }

  /**
   * Desenează cadrul de ieșire și îl întoarce ca ImageBitmap.
   * @param {object} fx parametrii din timeline.js plus: center {x,y}, bbox [x0,y0,x1,y1],
   *   charge 0..1, tip {x,y}|null, time (secunde), debug {points:[{x,y}], zone}|null,
   *   layer 0|1|2 (totul; imaginea fără lumini; doar luminile, cu transparență),
   *   skin (culorile luminilor), face (faceFrame din crows.js: fața care se topește), facing 1|-1 (stolul pleacă sau se întoarce),
   *   plateFit [sx,sy] (implicit [1,1]) și plateGain [r,g,b] (implicit [1,1,1]) pentru fotografie
   */
  function compose(fx) {
    if (fx.warp > 0 && kamui === null) prepare('kamui');
    const flying = fx.flock > 0 && flock && birds.length ? arrange(fx) : [];
    const shade = flying.length && fx.layer !== 2 ? drawShadows(flying) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.bindVertexArray(vao);
    bind(0, frameTex);
    bind(1, maskTex);
    bind(2, photoTex);
    if (fx.warp > 0 && fx.face && kamui) return drawKamui(fx);
    gl.useProgram(composeProg.p);
    bind(4, tearTex);
    bind(5, shade || noShade);
    const u = composeProg.u;
    gl.uniform1i(u.u_shade, 5);
    gl.uniform1f(u.u_shades, shade ? 1 : 0);
    gl.uniform1f(u.u_toCanvas, 1);
    gl.uniform1i(u.u_frame, 0);
    gl.uniform1i(u.u_mask, 1);
    gl.uniform1i(u.u_plate, 2);
    gl.uniform1i(u.u_tear, 4);
    gl.uniform1f(u.u_aspect, width / height);
    gl.uniform1f(u.u_time, fx.time % 1000);
    gl.uniform1f(u.u_seed, seed);
    gl.uniform2f(u.u_center, fx.center.x, fx.center.y);
    gl.uniform4f(u.u_bbox, fx.bbox[0], fx.bbox[1], fx.bbox[2], fx.bbox[3]);
    gl.uniform1f(u.u_plateMix, fx.plateMix);
    const fit = fx.plateFit || [1, 1];
    gl.uniform2f(u.u_plateFit, fit[0], fit[1]);
    const gain = fx.plateGain || [1, 1, 1];
    gl.uniform3f(u.u_plateGain, gain[0], gain[1], gain[2]);
    gl.uniform1f(u.u_personOpacity, fx.personOpacity);
    gl.uniform1f(u.u_squeeze, fx.squeeze);
    gl.uniform1f(u.u_tint, fx.tint);
    gl.uniform1f(u.u_flash, fx.flash);
    gl.uniform1f(u.u_beam, fx.beam);
    gl.uniform1f(u.u_beamWidth, fx.beamWidth);
    gl.uniform1f(u.u_ringRadius, fx.ringRadius);
    gl.uniform1f(u.u_ringIntensity, fx.ringIntensity);
    gl.uniform1f(u.u_sparkTime, fx.sparkTime);
    gl.uniform1f(u.u_sparkIntensity, fx.sparkIntensity);
    gl.uniform1f(u.u_ink, fx.ink || 0);
    gl.uniform1f(u.u_dissolve, fx.dissolve || 0);
    gl.uniform1f(u.u_back, fx.facing < 0 ? 1 : 0);
    const f = fx.face;
    gl.uniform1f(u.u_melt, f ? fx.melt || 0 : 0);
    gl.uniform1f(u.u_push, fx.push || 0);
    gl.uniform2f(u.u_gape, fx.gape ? fx.gape[0] : 0, fx.gape ? fx.gape[1] : 0);
    const m = fx.drift;
    gl.uniform4f(u.u_drift, m ? m.head[0] : 0, m ? m.head[1] : 0, m ? m.body[0] : 0, m ? m.body[1] : 0);
    gl.uniform2f(u.u_neckline, m ? m.from : 0, m ? m.to : 1);
    spots.fill(0);
    if (f && fx.flockTime > 0) {
      birds.filter((bird) => bird.kind === BURST).forEach((bird, i) => {
        const [dx, dy] = moved(fx, bird.y);
        spots.set([bird.x * width / height + dx, bird.y + dy, holeOf(bird, fx.flockTime * OUT_MS)], i * 3);
      });
    }
    gl.uniform3fv(u.u_spots, spots);
    gl.uniform4f(u.u_face, f ? f.x : 0, f ? f.y : 0, f ? f.down[0] : 0, f ? f.down[1] : 1);
    gl.uniform3f(u.u_faceSize, f ? f.half / f.d : 0.5, f ? f.mouth / f.d : 1, f ? f.d : 0.1);
    const { hot, mid, edge } = SKINS[fx.skin || DEFAULT_SKIN].palette;
    gl.uniform3f(u.u_hot, hot[0], hot[1], hot[2]);
    gl.uniform3f(u.u_mid, mid[0], mid[1], mid[2]);
    gl.uniform3f(u.u_edge, edge[0], edge[1], edge[2]);
    gl.uniform1i(u.u_layer, fx.layer || 0);
    gl.uniform1f(u.u_charge, fx.tip ? fx.charge : 0);
    gl.uniform2f(u.u_tip, fx.tip ? fx.tip.x : 0, fx.tip ? fx.tip.y : 0);
    const dbg = fx.debug;
    gl.uniform1f(u.u_debug, dbg ? 1 : 0);
    if (dbg) {
      const pts = new Float32Array(84);
      const n = Math.min(dbg.points.length, 42);
      for (let i = 0; i < n; i++) {
        pts[i * 2] = dbg.points[i].x;
        pts[i * 2 + 1] = dbg.points[i].y;
      }
      gl.uniform2fv(u.u_dbgPts, pts);
      gl.uniform1i(u.u_dbgCount, n);
      const z = dbg.zone;
      gl.uniform4f(u.u_dbgZone, z ? z.cx : 0, z ? z.cy : 0, z ? z.a : 0, z ? z.b : 0);
      gl.uniform4f(u.u_dbgAxes, z ? z.ux : 1, z ? z.uy : 0, z ? z.sx : 0, z ? z.sy : 1);
    } else {
      gl.uniform1i(u.u_dbgCount, 0);
      gl.uniform4f(u.u_dbgZone, 0, 0, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // în imaginea fără lumini (1) stolul lipsește: vine cu stratul pus după pagina de apel
    if (flying.length && fx.layer !== 1) drawFlock(flying, fx.time);
    return canvas.transferToImageBitmap();
  }

  /**
   * Cadrul curent al camerei, neatins, la mărimea lui, ca ImageBitmap. Trece prin același
   * desen ca imaginea de ieșire, cu toți parametrii efectului pe zero: orientarea și culorile
   * sunt cele ale unui cadru obișnuit.
   */
  function snapshot() {
    return compose({
      center: { x: 0.5, y: 0.5 }, bbox: [0, 0, 1, 1], time: 0, tip: null, charge: 0, debug: null, layer: 0,
      plateMix: 0, personOpacity: 0, squeeze: 0, tint: 0, flash: 0, beam: 0, beamWidth: 0.02,
      ringRadius: 0, ringIntensity: 0, sparkTime: 0, sparkIntensity: 0,
    });
  }

  /** Eliberează tot ce ține pe placa video. După asta, obiectul nu mai e de folosit. */
  function dispose() {
    lost = true;
    hasPhoto = false;
    try {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch {}
    canvas.width = 1;
    canvas.height = 1;
  }

  return {
    prepare, setFlock, setFrame, setMask, setPhoto, clearPhoto, compose, snapshot, dispose,
    get hasPhoto() { return hasPhoto; },
    get lost() { return lost; },
    get software() { return software; },
    get width() { return width; },
    get height() { return height; },
  };
}
