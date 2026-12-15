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

  const thighs = [];
  for (const [a, b] of [[23, 25], [24, 26]]) if (p[a].v >= VIS && p[b].v >= VIS) thighs.push([p[a], p[b]]);

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of p) {
    if (q.v < VIS) continue;
    x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
  }
  if (head) { y0 = Math.min(y0, head.y - head.r * 1.2); }
  x0 = Math.min(x0, sh.x - torsoR); x1 = Math.max(x1, sh.x + torsoR);
  y1 = Math.max(y1, hip.y);
  return { sh, hip, torsoLen, torsoR, head, limbs, thighs, limbR: torsoLen * 0.13, box: { x0, y0, x1, y1 }, color: null, bottom: null, playerId: null };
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

// Couleur moyenne le long d'un segment (a -> b), sur une bande de demi-largeur r,
// lue dans une copie réduite de l'image. acc cumule plusieurs segments.
function sampleSegment(acc, a, b, r, t0, t1, img, k) {
  const ax = b.x - a.x, ay = b.y - a.y, len = Math.hypot(ax, ay) || 1;
  const nx = -ay / len, ny = ax / len;
  for (let t = t0; t <= t1 + 1e-6; t += (t1 - t0) / 5) {
    for (let s = -0.5; s <= 0.5; s += 0.25) {
      const x = Math.round((a.x + ax * t + nx * s * r) * k);
      const y = Math.round((a.y + ay * t + ny * s * r) * k);
      if (x < 0 || y < 0 || x >= sample.width || y >= sample.height) continue;
      const i = (y * sample.width + x) * 4;
      acc[0] += img[i]; acc[1] += img[i + 1]; acc[2] += img[i + 2]; acc[3]++;
    }
  }
}
const mean = (acc) => (acc[3] ? [Math.round(acc[0] / acc[3]), Math.round(acc[1] / acc[3]), Math.round(acc[2] / acc[3])] : null);

// Relève la tenue d'un corps : couleur du haut (torse) et du bas (cuisses).
function readOutfit(body, img, w) {
  const k = sample.width / w;
  const top = [0, 0, 0, 0];
  sampleSegment(top, body.sh, body.hip, body.torsoR, 0.15, 0.7, img, k);
  body.color = mean(top);
  const bot = [0, 0, 0, 0];
  for (const [a, b] of body.thighs) sampleSegment(bot, a, b, body.limbR * 1.2, 0.25, 0.85, img, k);
  body.bottom = mean(bot);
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
    for (const b of bodies) readOutfit(b, img, w);
  }
  return bodies;
}

// Scan d'une tenue : renvoie { top, bottom } du corps le plus proche, ou null.
export function scanOutfit(video) {
  const bodies = detect(video);
  if (!bodies.length) return null;
  const b = bodies.reduce((m, c) => (c.torsoLen > m.torsoLen ? c : m));
  return b.color ? { top: b.color, bottom: b.bottom } : null;
}
