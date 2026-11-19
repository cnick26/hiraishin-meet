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

const vec3 HOT = vec3(1.0, 0.97, 0.78);
const vec3 YEL = vec3(1.0, 0.82, 0.18);
const vec3 AMB = vec3(1.0, 0.55, 0.08);

float hash(float n) { return fract(sin(n * 127.1 + u_seed * 311.7) * 43758.5453); }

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
    if (u_plateMix > 0.001) col = mix(col, texture(u_plate, clamp(vec2(0.5) + (uvb - vec2(0.5)) * u_plateFit, 0.0, 1.0)).rgb * u_plateGain, u_plateMix);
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

  let width = 0;
  let height = 0;
  let maskW = 0;
  let maskH = 0;
  let hasPhoto = false;
  const seed = Math.random();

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
  }

  function bind(unit, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  /**
   * Desenează cadrul de ieșire și îl întoarce ca ImageBitmap.
   * @param {object} fx parametrii din timeline.js plus: center {x,y}, bbox [x0,y0,x1,y1],
   *   charge 0..1, tip {x,y}|null, time (secunde), debug {points:[{x,y}], zone}|null,
   *   layer 0|1|2 (totul; imaginea fără lumini; doar luminile, cu transparență),
   *   plateFit [sx,sy] (implicit [1,1]) și plateGain [r,g,b] (implicit [1,1,1]) pentru fotografie
   */
  function compose(fx) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(composeProg.p);
    gl.bindVertexArray(vao);
    bind(0, frameTex);
    bind(1, maskTex);
    bind(2, photoTex);
    const u = composeProg.u;
    gl.uniform1f(u.u_toCanvas, 1);
    gl.uniform1i(u.u_frame, 0);
    gl.uniform1i(u.u_mask, 1);
    gl.uniform1i(u.u_plate, 2);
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
    setFrame, setMask, setPhoto, clearPhoto, compose, snapshot, dispose,
    get hasPhoto() { return hasPhoto; },
    get lost() { return lost; },
    get software() { return software; },
    get width() { return width; },
    get height() { return height; },
  };
}
