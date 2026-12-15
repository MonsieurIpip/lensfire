// Détection des corps (MediaPipe Pose Landmarker) et test de visée.

import { FilesetResolver, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';
import { MODELS, DETECTION, WASM_URL, MAX_BODIES } from './config.js';

let landmarker = null;
let loading = null;
let fileset = null;
let lastTs = 0;
let modelName = null;
let delegateUsed = 'GPU';
let switching = false;
const perf = { sum: 0, n: 0 };

const sample = document.createElement('canvas');
const sctx = sample.getContext('2d', { willReadFrequently: true });
const SAMPLE_W = 192;

// Image recadrée sur le centre, utilisée quand le joueur vise (voir detect).
const crop = document.createElement('canvas');
const cctx = crop.getContext('2d');

async function createLandmarker(name) {
  fileset ||= await FilesetResolver.forVisionTasks(WASM_URL);
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODELS[name], delegate },
    runningMode: 'VIDEO',
    numPoses: MAX_BODIES,
    minPoseDetectionConfidence: DETECTION.minConfidence,
    minPosePresenceConfidence: DETECTION.minConfidence,
    minTrackingConfidence: DETECTION.minConfidence,
  });
  let lm;
  try { lm = await make(delegateUsed); }
  catch { delegateUsed = 'CPU'; lm = await make('CPU'); }
  return lm;
}

export function initVision() {
  if (landmarker) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    // Sans GPU, le modèle complet serait trop lent : on part directement en lite.
    try { landmarker = await createLandmarker('full'); modelName = delegateUsed === 'CPU' ? 'full-cpu' : 'full'; }
    catch { landmarker = await createLandmarker('lite'); modelName = 'lite'; }
    if (modelName === 'full-cpu') downgrade();
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// Bascule sur le modèle rapide, sans interrompre le jeu.
async function downgrade() {
  if (switching || modelName === 'lite') return;
  switching = true;
  try {
    const next = await createLandmarker('lite');
    const old = landmarker;
    landmarker = next; modelName = 'lite';
    try { old?.close(); } catch { /* ignore */ }
  } catch { /* on garde le modèle actuel */ }
  switching = false;
}

export const visionModel = () => modelName;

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

// ---------- Suivi des corps d'une image à l'autre ----------
// Chaque corps détecté est rattaché à une « piste ». Une piste survit à quelques
// images ratées (le cadre ne clignote plus) et mémorise l'identité du joueur.
let tracks = [];
let nextTrack = 1;

function trackBodies(bodies, now) {
  const free = new Set(tracks);
  for (const b of bodies) {
    const cx = (b.sh.x + b.hip.x) / 2, cy = (b.sh.y + b.hip.y) / 2;
    let best = null, bestD = Infinity;
    for (const t of free) {
      const d = Math.hypot(cx - t.cx, cy - t.cy);
      if (d < Math.max(b.torsoLen, t.body.torsoLen) * 1.5 && d < bestD) { best = t; bestD = d; }
    }
    if (best) free.delete(best);
    else { best = { id: nextTrack++, votes: {} }; tracks.push(best); }
    Object.assign(best, { cx, cy, body: b, seen: now });
    b.track = best; b.stale = false;
  }
  tracks = tracks.filter((t) => now - t.seen <= DETECTION.keepMs);
  // Les pistes perdues depuis peu restent visibles (et touchables).
  for (const t of tracks) if (t.seen !== now) { t.body.stale = true; bodies.push(t.body); }
  return bodies;
}

// Identité stable : on vote sur plusieurs images plutôt que de croire une seule.
export function voteIdentity(body, playerId) {
  const t = body.track;
  if (!t) return playerId;
  for (const k of Object.keys(t.votes)) { t.votes[k] *= 0.85; if (t.votes[k] < 0.05) delete t.votes[k]; }
  if (playerId && !body.stale) t.votes[playerId] = (t.votes[playerId] || 0) + 1;
  let best = null, score = 0.6;
  for (const [k, v] of Object.entries(t.votes)) if (v > score) { best = k; score = v; }
  return best;
}

// Analyse une image de la vidéo. Renvoie la liste des corps visibles.
// zoom > 1 (visée) : seul le centre de l'image est analysé, agrandi, ce qui
// permet de détecter des joueurs plus lointains.
export function detect(video, zoom = 1) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!landmarker || !w || !h) return [];
  let ts = performance.now();
  if (ts <= lastTs) ts = lastTs + 1;
  lastTs = ts;

  let source = video, ox = 0, oy = 0, cw = w, ch = h;
  if (zoom >= DETECTION.zoomFrom) {
    cw = Math.round(w / zoom); ch = Math.round(h / zoom); ox = Math.round((w - cw) / 2); oy = Math.round((h - ch) / 2);
    const k = Math.min(2, 640 / cw);
    const tw = Math.round(cw * k), th = Math.round(ch * k);
    if (crop.width !== tw || crop.height !== th) { crop.width = tw; crop.height = th; }
    cctx.drawImage(video, ox, oy, cw, ch, 0, 0, tw, th);
    source = crop;
  }

  let res;
  const t0 = performance.now();
  try { res = landmarker.detectForVideo(source, ts); } catch { return trackBodies([], ts); }
  // Mesure de la vitesse : si le téléphone ne suit pas, on passe au modèle lite.
  if (modelName === 'full' && !switching) {
    perf.sum += performance.now() - t0; perf.n++;
    if (perf.n >= DETECTION.slowFrames) {
      if (perf.sum / perf.n > DETECTION.slowMs) downgrade();
      perf.sum = 0; perf.n = 0;
    }
  }

  const bodies = [];
  for (const lm of res.landmarks || []) {
    // Les points sont exprimés dans l'image analysée : on revient à l'image entière.
    const pts = source === video ? lm : lm.map((l) => ({ x: (ox + l.x * cw) / w, y: (oy + l.y * ch) / h, visibility: l.visibility }));
    const b = buildBody(pts, w, h);
    if (b) bodies.push(b);
  }
  if (bodies.length) {
    const sw = SAMPLE_W, sh = Math.max(1, Math.round(SAMPLE_W * h / w));
    if (sample.width !== sw || sample.height !== sh) { sample.width = sw; sample.height = sh; }
    sctx.drawImage(video, 0, 0, sw, sh);
    const img = sctx.getImageData(0, 0, sw, sh).data;
    for (const b of bodies) readOutfit(b, img, w);
  }
  return trackBodies(bodies, ts);
}

// Scan d'une tenue : renvoie { top, bottom } du corps le plus proche, ou null.
export function scanOutfit(video) {
  const bodies = detect(video).filter((b) => !b.stale);
  if (!bodies.length) return null;
  const b = bodies.reduce((m, c) => (c.torsoLen > m.torsoLen ? c : m));
  return b.color ? { top: b.color, bottom: b.bottom } : null;
}
