// Détection des corps (MediaPipe Pose Landmarker) et test de visée.

import { FilesetResolver, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';
import { MODEL_URL, WASM_URL, MAX_BODIES } from './config.js';

let landmarker = null;
let loading = null;
let lastTs = 0;

const sample = document.createElement('canvas');
const sctx = sample.getContext('2d', { willReadFrequently: true });
const SAMPLE_W = 192;

export function initVision() {
  if (landmarker) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numPoses: MAX_BODIES,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try { landmarker = await make('GPU'); }
    catch { landmarker = await make('CPU'); }
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

export const visionReady = () => !!landmarker;

const LIMBS = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
const VIS = 0.4;

// Transforme les 33 points d'une pose en formes simples (en pixels de l'image).
export function buildBody(lm, w, h) {
  const p = lm.map((l) => ({ x: l.x * w, y: l.y * h, v: l.visibility ?? 1 }));
  const ls = p[11], rs = p[12];
  if (ls.v < VIS || rs.v < VIS) return null;
  const sh = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
  const shW = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  let hip, hipW = 0;
  if (p[23].v >= VIS && p[24].v >= VIS) {
    hip = { x: (p[23].x + p[24].x) / 2, y: (p[23].y + p[24].y) / 2 };
    hipW = Math.hypot(p[23].x - p[24].x, p[23].y - p[24].y);
  } else {
    // Hanches hors champ : on les estime sous les épaules.
    const len = Math.max(shW * 1.5, h * 0.12);
    hip = { x: sh.x, y: sh.y + len };
  }
  const torsoLen = Math.hypot(hip.x - sh.x, hip.y - sh.y);
  if (torsoLen < 4) return null;
  const torsoR = Math.max(shW, hipW, torsoLen * 0.5) / 2 * 1.1;

  const nose = p[0];
  let head = null;
  if (nose.v >= VIS) {
    const earD = (p[7].v >= VIS && p[8].v >= VIS) ? Math.hypot(p[7].x - p[8].x, p[7].y - p[8].y) : 0;
    head = { x: nose.x, y: nose.y - torsoLen * 0.04, r: Math.max(earD * 0.75, torsoLen * 0.2) };
  }
  const limbs = [];
  for (const [a, b] of LIMBS) if (p[a].v >= VIS && p[b].v >= VIS) limbs.push([p[a], p[b]]);

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of p) {
    if (q.v < VIS) continue;
    x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
  }
  if (head) { y0 = Math.min(y0, head.y - head.r * 1.2); }
  x0 = Math.min(x0, sh.x - torsoR); x1 = Math.max(x1, sh.x + torsoR);
  y1 = Math.max(y1, hip.y);
  return { sh, hip, torsoLen, torsoR, head, limbs, limbR: torsoLen * 0.13, box: { x0, y0, x1, y1 }, color: null, playerId: null };
}

function distSeg(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

export function hitZone(body, x, y) {
  if (body.head && Math.hypot(x - body.head.x, y - body.head.y) <= body.head.r) return 'head';
  if (distSeg(x, y, body.sh, body.hip) <= body.torsoR) return 'torso';
  for (const [a, b] of body.limbs) if (distSeg(x, y, a, b) <= body.limbR) return 'limb';
  return null;
}

// Renvoie { body, zone } pour le corps le plus proche (le plus grand) touché au point x,y.
export function hitTest(bodies, x, y) {
  let best = null;
  for (const body of bodies) {
    const zone = hitZone(body, x, y);
    if (zone && (!best || body.torsoLen > best.body.torsoLen)) best = { body, zone };
  }
  return best;
}

// Couleur moyenne du haut du corps, lue dans une copie réduite de l'image.
function torsoColor(body, img, w, h) {
  const k = sample.width / w;
  let r = 0, g = 0, b = 0, n = 0;
  const ax = body.hip.x - body.sh.x, ay = body.hip.y - body.sh.y;
  const nx = -ay / body.torsoLen, ny = ax / body.torsoLen;
  for (let t = 0.15; t <= 0.7; t += 0.11) {
    for (let s = -0.5; s <= 0.5; s += 0.25) {
      const x = Math.round((body.sh.x + ax * t + nx * s * body.torsoR) * k);
      const y = Math.round((body.sh.y + ay * t + ny * s * body.torsoR) * k);
      if (x < 0 || y < 0 || x >= sample.width || y >= sample.height) continue;
      const i = (y * sample.width + x) * 4;
      r += img[i]; g += img[i + 1]; b += img[i + 2]; n++;
    }
  }
  return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : null;
}

// Analyse une image de la vidéo. Renvoie la liste des corps visibles.
export function detect(video) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!landmarker || !w || !h) return [];
  let ts = performance.now();
  if (ts <= lastTs) ts = lastTs + 1;
  lastTs = ts;
  let res;
  try { res = landmarker.detectForVideo(video, ts); } catch { return []; }
  const bodies = [];
  for (const lm of res.landmarks || []) {
    const b = buildBody(lm, w, h);
    if (b) bodies.push(b);
  }
  if (bodies.length) {
    const sw = SAMPLE_W, sh = Math.max(1, Math.round(SAMPLE_W * h / w));
    if (sample.width !== sw || sample.height !== sh) { sample.width = sw; sample.height = sh; }
    sctx.drawImage(video, 0, 0, sw, sh);
    const img = sctx.getImageData(0, 0, sw, sh).data;
    for (const b of bodies) b.color = torsoColor(b, img, w, h);
  }
  return bodies;
}

// Couleur moyenne du carré central d'une vidéo (scan du t-shirt).
export function centerColor(video, frac = 0.12) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return null;
  const c = document.createElement('canvas'); c.width = 24; c.height = 24;
  const x = c.getContext('2d');
  const s = Math.min(w, h) * frac;
  x.drawImage(video, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 24, 24);
  const d = x.getImageData(0, 0, 24, 24).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}
