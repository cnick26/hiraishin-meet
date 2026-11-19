// Desenul efectului, în WebGL2, pe un OffscreenCanvas.
//
// Ține trei lucruri pe placa video:
//   - cadrul curent al camerei;
//   - masca persoanei (mică, venită de la MediaPipe);
//   - „fundalul gol”: imaginea camerei fără om, adunată din zonele în care
//     masca spune că nu e nimeni. Unde omul a stat mereu, fundalul nu e
//     cunoscut și se umple din vecinătate (din nivelurile mip ale texturii).
//
// Convenție: în toate texturile, rândul t = 0 e marginea de sus a imaginii.

const VERT = `#version 300 es
in vec2 a_pos;
uniform float u_toCanvas;
out vec2 v_uv;
void main() {
  // pe canvas, y = +1 e sus; într-un framebuffer, y = -1 e rândul t = 0
  v_uv = vec2(a_pos.x * 0.5 + 0.5, u_toCanvas > 0.5 ? 0.5 - a_pos.y * 0.5 : a_pos.y * 0.5 + 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// Actualizarea fundalului gol: ia din cadru doar ce e sigur în afara omului.
const FRAG_PLATE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_frame;
uniform sampler2D u_mask;
uniform sampler2D u_prev;
uniform float u_rate;
uniform float u_aspect;
uniform float u_dilate;
uniform vec4 u_protect;     // x0, y0, x1, y1: zonă în care nu se adună nimic (x1 < x0 = fără)
uniform vec3 u_gain;        // cât s-a schimbat lumina camerei de la ultima corecție

float dilated(vec2 uv) {
  float m = texture(u_mask, uv).r;
  for (int i = 0; i < 8; i++) {
    float a = 6.2831853 * float(i) / 8.0;
    vec2 d = vec2(cos(a) / u_aspect, sin(a));
    m = max(m, texture(u_mask, uv + d * u_dilate).r);
    m = max(m, texture(u_mask, uv + d * u_dilate * 0.5).r);
  }
  return m;
}

void main() {
  vec4 prev = texture(u_prev, v_uv);
  vec3 f = texture(u_frame, v_uv).rgb;
  float bg = 1.0 - smoothstep(0.06, 0.3, dilated(v_uv));
  if (v_uv.x > u_protect.x && v_uv.x < u_protect.z && v_uv.y > u_protect.y && v_uv.y < u_protect.w) bg = 0.0;
  if (prev.a < 0.5) {
    o = bg > 0.6 ? vec4(f, 1.0) : vec4(0.0);
  } else {
    // ce e ascuns după om nu se poate reînvăța, dar urmează schimbarea de lumină a restului
    vec3 base = prev.rgb * mix(u_gain, vec3(1.0), bg);
    o = vec4(mix(base, f, bg * u_rate), 1.0);
  }
}`;

const FRAG_COMPOSE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_frame;
uniform sampler2D u_mask;
uniform sampler2D u_plate;
uniform float u_aspect;
uniform float u_maxLod;
uniform float u_time;
uniform float u_seed;
uniform vec3 u_fallback;    // culoarea medie a imaginii, pentru fundalul complet necunoscut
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

const vec3 HOT = vec3(1.0, 0.97, 0.78);
const vec3 YEL = vec3(1.0, 0.82, 0.18);
const vec3 AMB = vec3(1.0, 0.55, 0.08);

float hash(float n) { return fract(sin(n * 127.1 + u_seed * 311.7) * 43758.5453); }

vec3 plateFill(vec2 uv) {
  vec4 acc = textureLod(u_plate, uv, 0.0);
  if (acc.a > 0.999) return acc.rgb;
  for (int i = 1; i <= 12; i++) {
    float l = float(i);
    if (l > u_maxLod) break;
    vec4 s = textureLod(u_plate, uv, l);
    float w = (1.0 - acc.a) * clamp(s.a * 3.0, 0.0, 1.0);
    acc.rgb += w * s.rgb / max(s.a, 1e-4);
    acc.a += w;
    if (acc.a > 0.995) break;
  }
  // nimic învățat nicăieri: o culoare plină, nu imaginea camerei (în care e omul)
  if (acc.a < 0.01) return u_fallback;
  return acc.rgb / acc.a;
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
  if (u_layer != 2) {
    col = texture(u_frame, uvb).rgb;
    if (u_plateMix > 0.001) col = mix(col, plateFill(uvb), u_plateMix);
  }

  // persoana, strânsă pe orizontală spre o linie de lumină
  if (u_personOpacity > 0.001 && u_plateMix > 0.001) {
    vec2 sc = vec2(mix(1.0, 0.015, u_squeeze), mix(1.0, 1.3, u_squeeze));
    vec2 uvp = c + (v_uv - c) / sc;
    if (uvp.x >= 0.0 && uvp.x <= 1.0 && uvp.y >= 0.0 && uvp.y <= 1.0) {
      float pm = smoothstep(0.3, 0.7, texture(u_mask, uvp).r);
      float soft = softMask(uvp);
      // silueta devine lumină: miez alb-gălbui, margini galbene
      vec3 light = mix(YEL, HOT, smoothstep(0.6, 1.0, soft));
      if (u_layer != 2) {
        vec3 pc = mix(texture(u_frame, uvp).rgb, light, u_tint);
        col = mix(col, pc, pm * u_personOpacity);
      } else {
        // în stratul de lumini silueta apare întreagă, ca lumină: arată la fel și dacă pagina
        // de apel a păstrat-o în imagine, și dacă a tăiat-o
        lit += light * (u_tint * pm * u_personOpacity);
      }
      float halo = soft * (1.0 - pm * 0.8);
      lit += mix(AMB, YEL, 0.7) * halo * u_tint * u_personOpacity * 1.2;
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
    o = vec4(min(lit, vec3(a)), a);
  } else {
    o = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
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

function program(gl, fragSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fragSrc));
  gl.bindAttribLocation(p, 0, 'a_pos');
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

  const plateProg = program(gl, FRAG_PLATE);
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

  function texture(minFilter) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  const frameTex = texture(gl.LINEAR);
  const maskTex = texture(gl.LINEAR);
  // până vine prima mască, textura ei e un singur punct gol („nimeni în imagine”)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
  const plates = [texture(gl.LINEAR_MIPMAP_LINEAR), texture(gl.LINEAR_MIPMAP_LINEAR)];
  const fbos = [gl.createFramebuffer(), gl.createFramebuffer()];
  const probeFbo = gl.createFramebuffer();

  let width = 0;
  let height = 0;
  let maxLod = 0;
  let current = 0; // indexul texturii de fundal valabile
  let maskW = 0;
  let maskH = 0;
  let hasMask = false;
  const seed = Math.random();

  function allocate(w, h) {
    width = w;
    height = h;
    canvas.width = w;
    canvas.height = h;
    maxLod = Math.floor(Math.log2(Math.max(w, h)));
    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, plates[i]);
      gl.texStorage2D(gl.TEXTURE_2D, maxLod + 1, gl.RGBA8, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plates[i], 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    resetPlate();
  }

  function resetPlate() {
    if (!width) return;
    gl.clearColor(0, 0, 0, 0);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[i]);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, plates[i]);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Încarcă un cadru (ImageBitmap). La schimbarea dimensiunii, fundalul se ia de la capăt. */
  function setFrame(bitmap) {
    if (bitmap.width !== width || bitmap.height !== height) {
      // texStorage2D e definitiv: la altă dimensiune, texturile de fundal se refac
      if (width) {
        for (let i = 0; i < 2; i++) {
          gl.deleteTexture(plates[i]);
          plates[i] = texture(gl.LINEAR_MIPMAP_LINEAR);
        }
      }
      allocate(bitmap.width, bitmap.height);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frameTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  }

  /** Masca persoanei: Uint8Array w*h, 255 = om, rândul 0 sus. */
  function setMask(data, w, h) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    if (w !== maskW || h !== maskH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      maskW = w;
      maskH = h;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, data);
    }
    hasMask = true;
  }

  function bind(unit, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  /**
   * Adună în fundalul gol ce e în afara măștii încărcate cu setMask.
   * @param {number} rate cât din cadrul nou intră la o trecere, 0..1
   * @param {number[]|null} protect [x0,y0,x1,y1]: zonă lăsată neatinsă
   * @param {number[]|null} gain [r,g,b]: corecție de lumină pentru ce e ascuns după om
   */
  function learnPlate(rate, protect = null, gain = null) {
    if (!hasMask || !width) return;
    const next = 1 - current;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[next]);
    gl.viewport(0, 0, width, height);
    gl.useProgram(plateProg.p);
    gl.bindVertexArray(vao);
    bind(0, frameTex);
    bind(1, maskTex);
    bind(2, plates[current]);
    const u = plateProg.u;
    gl.uniform1f(u.u_toCanvas, 0);
    gl.uniform1i(u.u_frame, 0);
    gl.uniform1i(u.u_mask, 1);
    gl.uniform1i(u.u_prev, 2);
    gl.uniform1f(u.u_rate, rate);
    gl.uniform1f(u.u_aspect, width / height);
    gl.uniform1f(u.u_dilate, 0.035);
    if (protect) gl.uniform4f(u.u_protect, protect[0], protect[1], protect[2], protect[3]);
    else gl.uniform4f(u.u_protect, 1, 1, 0, 0);
    if (gain) gl.uniform3f(u.u_gain, gain[0], gain[1], gain[2]);
    else gl.uniform3f(u.u_gain, 1, 1, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    current = next;
    bind(2, plates[current]);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** Cât din fundal e cunoscut, 0..1. Citește un singur pixel (ultimul nivel mip). */
  function plateCoverage() {
    if (!width) return 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, probeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plates[current], maxLod);
    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px[3] / 255;
  }

  /**
   * Desenează cadrul de ieșire și îl întoarce ca ImageBitmap.
   * @param {object} fx parametrii din timeline.js plus: center {x,y}, bbox [x0,y0,x1,y1],
   *   charge 0..1, tip {x,y}|null, time (secunde), debug {points:[{x,y}], zone}|null,
   *   layer 0|1|2 (totul; imaginea fără lumini; doar luminile, cu transparență)
   */
  function compose(fx) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(composeProg.p);
    gl.bindVertexArray(vao);
    bind(0, frameTex);
    bind(1, maskTex);
    bind(2, plates[current]);
    const u = composeProg.u;
    gl.uniform1f(u.u_toCanvas, 1);
    gl.uniform1i(u.u_frame, 0);
    gl.uniform1i(u.u_mask, 1);
    gl.uniform1i(u.u_plate, 2);
    gl.uniform1f(u.u_aspect, width / height);
    gl.uniform1f(u.u_maxLod, maxLod);
    gl.uniform1f(u.u_time, fx.time % 1000);
    gl.uniform1f(u.u_seed, seed);
    gl.uniform2f(u.u_center, fx.center.x, fx.center.y);
    gl.uniform4f(u.u_bbox, fx.bbox[0], fx.bbox[1], fx.bbox[2], fx.bbox[3]);
    gl.uniform1f(u.u_plateMix, fx.plateMix);
    const fb = fx.fallback || [0.5, 0.5, 0.5];
    gl.uniform3f(u.u_fallback, fb[0], fb[1], fb[2]);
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
    return canvas.transferToImageBitmap();
  }

  /** Eliberează tot ce ține pe placa video. După asta, obiectul nu mai e de folosit. */
  function dispose() {
    lost = true;
    try {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch {}
    canvas.width = 1;
    canvas.height = 1;
  }

  return {
    setFrame, setMask, learnPlate, plateCoverage, resetPlate, compose, dispose,
    get lost() { return lost; },
    get software() { return software; },
    get width() { return width; },
    get height() { return height; },
  };
}
