// Mână și față sintetice, în formatul MediaPipe (x, y normalizate 0..1), pentru testele de gest.
//
// Geometria se construiește în pixeli proporționali (x * aspect, y), apoi se normalizează înapoi.
// Unghiurile sunt în grade, în sensul acelor de ceasornic pe ecran.

export const DEFAULT_ASPECT = 16 / 9;

const rotate = (vx, vy, deg) => {
  const r = (deg * Math.PI) / 180;
  return [vx * Math.cos(r) - vy * Math.sin(r), vx * Math.sin(r) + vy * Math.cos(r)];
};

// Mâna, în unități de palmă (dist(0, 9) = 1); u spre dreapta, v spre vârfurile degetelor.
const FINGERS = {
  index: { mcp: [-0.3, 0.97], len: [0.45, 0.25, 0.22], first: 5 },
  middle: { mcp: [0, 1], len: [0.5, 0.28, 0.24], first: 9 },
  ring: { mcp: [0.28, 0.95], len: [0.47, 0.27, 0.23], first: 13 },
  pinky: { mcp: [0.55, 0.85], len: [0.35, 0.2, 0.2], first: 17 },
};
const MIDDLE_TIP_V = 1 + 0.5 + 0.28 + 0.24;
const THUMB_OUT = [[-0.3, 0.25], [-0.62, 0.5], [-0.9, 0.7], [-1.15, 0.85]];
const THUMB_IN = [[-0.3, 0.25], [-0.45, 0.5], [-0.35, 0.65], [-0.2, 0.75]];

function straightFinger({ mcp, len }) {
  const pip = [mcp[0], mcp[1] + len[0]];
  const dip = [pip[0], pip[1] + len[1]];
  return [pip, dip, [dip[0], dip[1] + len[2]]];
}

function curledFinger({ mcp, len }) {
  return [
    [mcp[0], mcp[1] + 0.7 * len[0]],
    [mcp[0], mcp[1] + 0.45 * len[0]],
    [mcp[0], mcp[1] + 0.1 * len[0]],
  ];
}

// Index întins spre un vârf dat (pentru a controla distanța dintre vârfurile 8 și 12).
function fingerToTip({ mcp, len }, tip) {
  const total = len[0] + len[1] + len[2];
  const at = (f) => [mcp[0] + (tip[0] - mcp[0]) * f, mcp[1] + (tip[1] - mcp[1]) * f];
  return [at(len[0] / total), at((len[0] + len[1]) / total), tip];
}

// Mână de 21 de puncte.
//   x, y     poziția (normalizată) a mijlocului vârfurilor 8 și 12 când sunt întinse
//   size     mărimea palmei dist(0, 9), în unități de înălțime a imaginii
//   rotation rotația în plan, în grade (0 = degetele în sus)
//   mirror   oglindire stânga-dreapta
//   fingers  care degete sunt întinse (true) sau strânse (false)
//   tipGap   distanța dintre vârfurile 8 și 12, în palme (când ambele sunt întinse)
export function makeHand({
  x,
  y,
  size = 0.16,
  rotation = 0,
  mirror = false,
  fingers = {},
  tipGap = 0.15,
  aspect = DEFAULT_ASPECT,
}) {
  const f = { thumb: false, index: true, middle: true, ring: false, pinky: false, ...fingers };
  const local = new Array(21);
  local[0] = [0, 0];

  (f.thumb ? THUMB_OUT : THUMB_IN).forEach((pt, i) => {
    local[1 + i] = pt;
  });

  const middleTip = [0, MIDDLE_TIP_V];
  for (const [name, def] of Object.entries(FINGERS)) {
    let joints;
    if (!f[name]) joints = curledFinger(def);
    else if (name === 'index' && f.middle) joints = fingerToTip(def, [middleTip[0] - tipGap, middleTip[1]]);
    else joints = straightFinger(def);
    local[def.first] = def.mcp;
    joints.forEach((pt, i) => {
      local[def.first + 1 + i] = pt;
    });
  }

  const refU = f.index && f.middle ? -tipGap / 2 : 0;
  return local.map(([u, v]) => {
    const du = (mirror ? -1 : 1) * (u - refU);
    const [rx, ry] = rotate(du * size, -(v - MIDDLE_TIP_V) * size, rotation);
    return { x: (x * aspect + rx) / aspect, y: y + ry, z: 0 };
  });
}

// Față sintetică: x, y = mijlocul ochilor; eyeDist = distanța dintre ochi (unități de înălțime);
// tilt = înclinarea capului, în grade.
export function facePoint({ x, y, eyeDist, tilt = 0, aspect = DEFAULT_ASPECT }, along, up) {
  const [rx, ry] = rotate(along * eyeDist, -up * eyeDist, tilt);
  return { x: (x * aspect + rx) / aspect, y: y + ry };
}

// along = în distanțe-între-ochi, dinspre ochiul drept spre cel stâng; up = spre frunte.
export function makeFace(spec) {
  return {
    rightEye: facePoint(spec, -0.5, 0),
    leftEye: facePoint(spec, 0.5, 0),
    nose: facePoint(spec, 0, -0.55),
    mouth: facePoint(spec, 0, -1.15),
  };
}

// Rulează detectorul pe cadre la `fps`, `durationMs` ms. build(ms) întoarce { hands, face }.
// Întoarce rezultatele cu momentul cadrului: [{ t, pose, progress, triggered }].
export function simulate(detector, build, { durationMs, fps = 30, startMs = 0, aspect = DEFAULT_ASPECT }) {
  const frames = Math.round((durationMs * fps) / 1000);
  const results = [];
  for (let i = 0; i < frames; i++) {
    const ms = (i * 1000) / fps;
    const { hands = [], face = null } = build(ms);
    const t = startMs + ms;
    results.push({ t, ...detector.update({ t, aspect, hands, face }) });
  }
  return results;
}

export const triggerTimes = (results) => results.filter((r) => r.triggered).map((r) => r.t);
