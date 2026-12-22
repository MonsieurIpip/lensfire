// Détection des joueurs et test de visée.
//
// 1. Un détecteur de personnes (EfficientDet-Lite0) repère les silhouettes, de
//    face comme de dos. Il analyse tour à tour l'image entière et des zooms sur
//    le centre de l'image (là où se trouve le viseur) : c'est ce qui permet de
//    toucher des joueurs lointains.
// 2. Chaque personne est suivie d'une image à l'autre. Entre deux analyses, le
//    gyroscope du téléphone recale les cadres quand on tourne la caméra.
// 3. Pour la personne visée, MediaPipe Pose affine la position de la tête, du
//    torse et des membres. Sans pose, on se rabat sur les proportions du cadre.
// 4. La tenue de chaque personne (couleurs du haut et du bas) est relevée pour
//    savoir de quel joueur il s'agit.

import { FilesetResolver, ObjectDetector, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';
import { MODELS, DETECTION, WASM_URL } from './config.js';
import { histNew, histAdd, histNorm, histColor } from './color.js';

let detector = null;
let poser = null;
let loading = null;
let fileset = null;
// ?cpu dans l'adresse force le calcul sur le processeur (dépannage).
let delegateUsed = new URLSearchParams(globalThis.location?.search || '').has('cpu') ? 'CPU' : 'GPU';
let poseModel = null;
let stepIdx = 0;
let lastRun = 0;
let frame = { w: 1280, h: 720 };
const perf = { ema: 0, n: 0 };

const TILE = 320;
const tile = document.createElement('canvas'); tile.width = tile.height = TILE;
const tctx = tile.getContext('2d', { willReadFrequently: false });
const sample = document.createElement('canvas');
const sctx = sample.getContext('2d', { willReadFrequently: true });
const pcan = document.createElement('canvas');
const pctx = pcan.getContext('2d');

const makeDetector = (delegate) => ObjectDetector.createFromOptions(fileset, {
  baseOptions: { modelAssetPath: MODELS.detector, delegate },
  runningMode: 'IMAGE',
  categoryAllowlist: ['person'],
  scoreThreshold: DETECTION.minScore,
  maxResults: 12,
});

const makePoser = (name, delegate) => PoseLandmarker.createFromOptions(fileset, {
  baseOptions: { modelAssetPath: MODELS[name], delegate },
  runningMode: 'IMAGE',
  numPoses: 1,
  minPoseDetectionConfidence: 0.4,
  minPosePresenceConfidence: 0.4,
});

export function initVision() {
  if (detector) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    fileset ||= await FilesetResolver.forVisionTasks(WASM_URL);
    try { detector = await makeDetector(delegateUsed); }
    catch { delegateUsed = 'CPU'; detector = await makeDetector('CPU'); }
    // La pose n'est qu'un affinage : elle se charge ensuite, sans bloquer le jeu.
    loadPoser();
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

async function loadPoser() {
  const name = delegateUsed === 'GPU' ? 'full' : 'lite';
  try { poser = await makePoser(name, delegateUsed); poseModel = name; }
  catch {
    try { poser = await makePoser('lite', 'CPU'); poseModel = 'lite'; } catch { poser = null; }
  }
}

// Le processeur graphique a lâché en cours de route : on repart sur le CPU.
async function fallbackCpu() {
  if (delegateUsed === 'CPU') return;
  delegateUsed = 'CPU';
  try { const next = await makeDetector('CPU'); try { detector?.close(); } catch { /* ignore */ } detector = next; } catch { /* on garde l'actuel */ }
}

export const visionModel = () => (detector ? `efficientdet-${delegateUsed.toLowerCase()}${poseModel ? `+pose-${poseModel}` : ''}` : null);
export const visionReady = () => !!detector;
export const visionSpeed = () => Math.round(perf.ema);

// ---------- Formes d'un corps ----------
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
  return { sh, hip, torsoLen, torsoR, head, limbs, thighs, limbR: torsoLen * 0.13, box: { x0, y0, x1, y1 }, posed: true, color: null, bottom: null, sig: null, playerId: null };
}

// Sans pose : formes déduites des proportions d'une personne dans son cadre.
// cut : le cadre touche le bas de l'image (jambes hors champ).
export function boxBody(box, cut = false) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0, cx = (box.x0 + box.x1) / 2;
  const r = Math.max(0.055 * h, Math.min(0.2 * w, 0.11 * h));
  const head = { x: cx, y: box.y0 + r * 1.15, r };
  const sh = { x: cx, y: box.y0 + r * 2.7 };
  const hipY = cut ? Math.max(sh.y + r * 2, box.y1 - r) : Math.min(box.y1 - r, Math.max(sh.y + r * 3, box.y0 + 0.54 * h));
  const hip = { x: cx, y: hipY };
  const torsoLen = Math.max(4, hip.y - sh.y);
  const torsoR = Math.min(2 * r, 0.45 * w);
  const limbs = [], thighs = [];
  if (!cut && box.y1 - hip.y > r * 2) {
    const knee = (hip.y + box.y1) / 2;
    for (const s of [-1, 1]) {
      const a = { x: cx + s * torsoR * 0.5, y: hip.y }, k = { x: cx + s * torsoR * 0.55, y: knee }, f = { x: cx + s * torsoR * 0.6, y: box.y1 };
      limbs.push([a, k], [k, f]); thighs.push([a, k]);
    }
  }
  return { sh, hip, torsoLen, torsoR, head, limbs, thighs, limbR: r * 0.9, box: { ...box }, posed: false, color: null, bottom: null, sig: null, playerId: null };
}

function distSeg(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

// pad : marge en pixels. Elle aide à toucher les cibles lointaines, qui ne font
// que quelques pixels de large.
export function hitZone(body, x, y, pad = 0) {
  const k = Math.max(0, pad - body.torsoR * 0.5); // aucune aide sur les cibles proches
  if (body.head && Math.hypot(x - body.head.x, y - body.head.y) <= body.head.r + k * 0.5) return 'head';
  if (distSeg(x, y, body.sh, body.hip) <= body.torsoR + k) return 'torso';
  for (const [a, b] of body.limbs) if (distSeg(x, y, a, b) <= body.limbR + k * 0.5) return 'limb';
  return null;
}

// Renvoie { body, zone } pour le corps le plus proche (le plus grand) touché au point x,y.
export function hitTest(bodies, x, y, pad = 0) {
  let best = null;
  for (const body of bodies) {
    const zone = hitZone(body, x, y, pad);
    if (zone && (!best || body.torsoLen > best.body.torsoLen)) best = { body, zone };
  }
  return best;
}

// ---------- Relevé de la tenue ----------
function sampleBand(hist, a, b, r, t0, t1, img, sw, sh, ox, oy, k) {
  const ax = b.x - a.x, ay = b.y - a.y, len = Math.hypot(ax, ay) || 1;
  const nx = -ay / len, ny = ax / len;
  for (let i = 0; i <= 9; i++) {
    const t = t0 + (t1 - t0) * i / 9;
    for (let j = -3; j <= 3; j++) {
      const x = Math.round((a.x + ax * t + nx * (j / 3) * r - ox) * k);
      const y = Math.round((a.y + ay * t + ny * (j / 3) * r - oy) * k);
      if (x < 0 || y < 0 || x >= sw || y >= sh) continue;
      const q = (y * sw + x) * 4;
      histAdd(hist, img[q], img[q + 1], img[q + 2]);
    }
  }
}

// Relève les couleurs du haut (torse) et du bas (cuisses) d'un corps, dans
// l'image d'origine pour garder un maximum de détail sur les joueurs lointains.
function readOutfit(body, source, w, h) {
  const x0 = Math.max(0, Math.floor(body.box.x0)), y0 = Math.max(0, Math.floor(body.box.y0));
  const bw = Math.min(w, Math.ceil(body.box.x1)) - x0, bh = Math.min(h, Math.ceil(body.box.y1)) - y0;
  if (bw < 3 || bh < 6) return null;
  const k = Math.min(1, 80 / bh);
  const sw = Math.max(2, Math.round(bw * k)), sh = Math.max(2, Math.round(bh * k));
  if (sample.width < sw) sample.width = sw;
  if (sample.height < sh) sample.height = sh;
  sctx.drawImage(source, x0, y0, bw, bh, 0, 0, sw, sh);
  const img = sctx.getImageData(0, 0, sw, sh).data;
  const kx = sw / bw;
  const top = histNew(), bottom = histNew();
  sampleBand(top, body.sh, body.hip, body.torsoR * 0.62, 0.12, 0.78, img, sw, sh, x0, y0, kx);
  for (const [a, b] of body.thighs) sampleBand(bottom, a, b, body.limbR * 0.8, 0.15, 0.9, img, sw, sh, x0, y0, kx);
  return { top, bottom };
}

// ---------- Suivi ----------
// Chaque personne détectée devient une « piste » : cadre lissé, identité votée,
// tenue moyennée sur plusieurs images.
let tracks = [];
let nextTrack = 1;

const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
function inter(a, b) {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
}
const iou = (a, b) => { const i = inter(a, b); return i / ((area(a) + area(b) - i) || 1); };
const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;

// Où se trouve le cadre d'une piste maintenant ? Le gyroscope donne le
// déplacement dû à la rotation de la caméra ; sans lui, on prolonge le mouvement.
function boxNow(t, now, ang) {
  let dx = 0, dy = 0;
  if (ang && t.ang) {
    const fovY = DETECTION.fov * frame.h / frame.w;
    dx = -wrap180(ang.yaw - t.ang.yaw) / DETECTION.fov * frame.w;
    dy = (ang.pitch - t.ang.pitch) / fovY * frame.h;
    if (Math.abs(dx) > frame.w || Math.abs(dy) > frame.h) { dx = 0; dy = 0; }
  } else {
    const dt = Math.min(250, now - t.seen);
    dx = t.vx * dt; dy = t.vy * dt;
  }
  return { x0: t.box.x0 + dx, y0: t.box.y0 + dy, x1: t.box.x1 + dx, y1: t.box.y1 + dy };
}

function updateTracks(dets, now, ang, fine) {
  const used = new Set();
  const preds = new Map(tracks.map((t) => [t, boxNow(t, now, ang)]));
  dets.sort((a, b) => b.score - a.score);
  for (const d of dets) {
    let best = null, bestS = 0;
    for (const t of tracks) {
      if (used.has(t)) continue;
      const p = preds.get(t);
      let s = iou(d.box, p);
      if (s < 0.2) {
        // Peu de recouvrement (cible lointaine, mouvement rapide) : on compare les centres.
        const dh = d.box.y1 - d.box.y0, ph = p.y1 - p.y0, ratio = dh / ph;
        const dist = Math.hypot((d.box.x0 + d.box.x1 - p.x0 - p.x1) / 2, (d.box.y0 + d.box.y1 - p.y0 - p.y1) / 2);
        s = ratio > 0.55 && ratio < 1.8 && dist < Math.max(dh, ph) * 0.45 ? 0.2 - dist / (Math.max(dh, ph) * 10) : 0;
      }
      if (s > bestS) { best = t; bestS = s; }
    }
    if (!best) {
      // Un morceau de quelqu'un déjà suivi (son buste vu dans un zoom) n'est pas une nouvelle personne.
      const part = tracks.some((t) => { const p = preds.get(t); return inter(d.box, p) > area(d.box) * 0.7 && area(d.box) < area(p) * 0.6; });
      if (part) continue;
      best = { id: nextTrack++, box: d.box, vx: 0, vy: 0, hits: 0, born: now, votes: {}, pid: null, top: null, bottom: null, sigN: 0, pose: null, fineAt: 0 };
      tracks.push(best); preds.set(best, d.box);
    } else {
      const p = preds.get(best), dt = Math.max(16, now - best.seen);
      // Un passage grossier ne doit pas dégrader un cadre obtenu en zoom juste avant.
      const a = !fine && now - best.fineAt < 400 ? 0.3 : 0.65;
      const nb = { x0: p.x0 + (d.box.x0 - p.x0) * a, y0: p.y0 + (d.box.y0 - p.y0) * a, x1: p.x1 + (d.box.x1 - p.x1) * a, y1: p.y1 + (d.box.y1 - p.y1) * a };
      if (!ang) {
        const vx = ((nb.x0 + nb.x1) - (best.box.x0 + best.box.x1)) / 2 / dt, vy = ((nb.y0 + nb.y1) - (best.box.y0 + best.box.y1)) / 2 / dt;
        best.vx += (vx - best.vx) * 0.5; best.vy += (vy - best.vy) * 0.5;
      }
      best.box = nb;
    }
    used.add(best);
    best.hits++; best.seen = now; best.score = d.score; best.ang = ang ? { ...ang } : null; best.cut = d.cut;
    if (fine) best.fineAt = now;
  }
  // Les pistes non revues suivent la caméra, puis disparaissent.
  for (const t of tracks) if (!used.has(t) && ang && t.ang) { t.box = preds.get(t); t.ang = { ...ang }; }
  // Sur un téléphone lent, un tour complet des passages prend plus de temps :
  // les pistes doivent survivre au moins jusqu'au passage suivant qui peut les revoir.
  const keep = Math.max(DETECTION.keepMs, perf.ema * 7.5);
  tracks = tracks.filter((t) => now - t.seen <= (t.hits > 1 ? keep : keep / 2)
    && t.box.x1 > -frame.w * 0.2 && t.box.x0 < frame.w * 1.2);
  // Deux pistes sur la même personne : on garde la plus ancienne.
  tracks = tracks.filter((t) => !tracks.some((o) => o !== t && o.id < t.id && iou(o.box, t.box) > 0.55));
  return used;
}

const confirmed = (t) => t.hits >= 2 || t.score >= DETECTION.sureScore;

function bodyOf(t, box) {
  let b = null;
  if (t.pose && lastRun - t.pose.at < DETECTION.poseKeepMs) {
    // Les points de la pose sont mémorisés par rapport au cadre : ils le suivent.
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    b = buildBody(t.pose.lm.map((l) => ({ x: (box.x0 + l.u * bw) / frame.w, y: (box.y0 + l.v * bh) / frame.h, visibility: l.vis })), frame.w, frame.h);
  }
  b ||= boxBody(box, t.cut);
  b.track = t; b.playerId = t.pid; b.stale = t.seen !== lastRun; b.score = t.score;
  if (t.top) { b.sig = { top: t.top, bottom: t.bottom }; b.color = t.color; b.bottom = t.bottomColor; }
  return b;
}

// Corps suivis, replacés à l'instant présent (à appeler à chaque image affichée).
export function currentBodies(ang = null) {
  const now = performance.now();
  return tracks.filter(confirmed).map((t) => bodyOf(t, boxNow(t, now, ang)));
}

// Identité stable : on vote sur plusieurs images plutôt que de croire une seule.
export function voteIdentity(body, playerId) {
  const t = body.track;
  if (!t) return playerId;
  for (const k of Object.keys(t.votes)) { t.votes[k] *= 0.88; if (t.votes[k] < 0.05) delete t.votes[k]; }
  if (playerId && !body.stale) t.votes[playerId] = (t.votes[playerId] || 0) + 1;
  let best = null, score = 0.6;
  for (const [k, v] of Object.entries(t.votes)) if (v > score) { best = k; score = v; }
  t.pid = best;
  return best;
}

function blend(old, cur, a) {
  if (!cur) return old;
  if (!old) return cur;
  return old.map((x, i) => x + (cur[i] - x) * a);
}

function refreshOutfit(t, source) {
  const body = bodyOf(t, t.box);
  const o = readOutfit(body, source, frame.w, frame.h);
  if (!o) return;
  const top = histNorm(o.top, 12);
  if (!top) return;
  const a = t.sigN < 4 ? 0.5 : 0.2;
  t.top = blend(t.top, top, a);
  t.bottom = blend(t.bottom, histNorm(o.bottom, 12), a);
  t.color = histColor(o.top) || t.color;
  t.bottomColor = histNorm(o.bottom, 12) ? histColor(o.bottom) : t.bottomColor || null;
  t.sigN++;
}

// Affine la personne visée avec MediaPipe Pose (tête, torse, bras, jambes).
function refinePose(t, source) {
  const bw = t.box.x1 - t.box.x0, bh = t.box.y1 - t.box.y0;
  const m = 0.12, x0 = Math.max(0, t.box.x0 - bw * m), y0 = Math.max(0, t.box.y0 - bh * m);
  const x1 = Math.min(frame.w, t.box.x1 + bw * m), y1 = Math.min(frame.h, t.box.y1 + bh * m);
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 8 || ch < 8) return;
  const k = Math.min(2, 256 / Math.max(cw, ch));
  const pw = Math.max(8, Math.round(cw * k)), ph = Math.max(8, Math.round(ch * k));
  if (pcan.width !== pw || pcan.height !== ph) { pcan.width = pw; pcan.height = ph; }
  pctx.drawImage(source, x0, y0, cw, ch, 0, 0, pw, ph);
  let res;
  try { res = poser.detect(pcan); } catch { return; }
  const lm = res.landmarks?.[0];
  if (!lm) return;
  const pts = lm.map((l) => ({ x: (x0 + l.x * cw) / frame.w, y: (y0 + l.y * ch) / frame.h, visibility: l.visibility }));
  const b = buildBody(pts, frame.w, frame.h);
  if (!b) return;
  // La pose doit coller au cadre du détecteur, sinon on ne lui fait pas confiance.
  const cx = (b.sh.x + b.hip.x) / 2, cy = (b.sh.y + b.hip.y) / 2;
  if (cx < t.box.x0 || cx > t.box.x1 || cy < t.box.y0 || cy > t.box.y1) return;
  if (b.torsoLen < bh * 0.12 || b.torsoLen > bh * 0.75) return;
  t.pose = { at: lastRun, lm: pts.map((p) => ({ u: (p.x * frame.w - t.box.x0) / bw, v: (p.y * frame.h - t.box.y0) / bh, vis: p.visibility ?? 1 })) };
}

// Passages successifs. zoom : portion centrale analysée ; side : carré collé au
// bord gauche (-1) ou droit (1) de l'image, pour voir aussi sur les côtés.
const CYCLE = [{ zoom: DETECTION.focusZoom }, { zoom: 1 }, { zoom: 1, side: -1 }, { zoom: DETECTION.focusZoom }, { zoom: 1 }, { zoom: 1, side: 1 }];
const CYCLE_SCAN = [{ zoom: 1 }];
const CYCLE_SCOPE = [{ zoom: DETECTION.scopeZoom }, { zoom: 2 }, { zoom: DETECTION.scopeZoom }, { zoom: 1 }];

// Analyse une image de la vidéo et renvoie la liste des corps suivis.
//   opts.scoped : lunette de sniper (on zoome davantage sur le centre)
//   opts.ang    : { yaw, pitch } de la caméra en degrés (gyroscope), ou null
export function detect(source, opts = {}) {
  const w = source.videoWidth || source.width, h = source.videoHeight || source.height;
  if (!detector || !w || !h) return [];
  const ang = opts.ang || null;
  const now = performance.now();
  if (w !== frame.w || h !== frame.h) { frame = { w, h }; tracks = []; }
  const cycle = opts.scan ? CYCLE_SCAN : opts.scoped ? CYCLE_SCOPE : CYCLE;
  const pass = cycle[stepIdx++ % cycle.length];

  const ch = h / pass.zoom, cw = Math.min(w, ch);
  const ox = pass.side ? (pass.side < 0 ? 0 : w - cw) : (w - cw) / 2, oy = (h - ch) / 2;
  tctx.drawImage(source, ox, oy, cw, ch, 0, 0, TILE, TILE);
  let res;
  try { res = detector.detect(tile); }
  catch { fallbackCpu(); return currentBodies(ang); }
  lastRun = now;

  const dets = [];
  const edge = TILE * 0.012;
  for (const d of res.detections || []) {
    const b = d.boundingBox; if (!b) continue;
    const score = d.categories?.[0]?.score ?? 0;
    // Une personne coupée par le bord d'un zoom sera mieux vue par un passage plus
    // large. Exception : un joueur tout proche, plus grand que le passage le plus large.
    const big = pass.zoom === 1 && b.height > TILE * 0.6;
    if (!big) {
      if (ox > 1 && b.originX < edge) continue;
      if (ox + cw < w - 1 && b.originX + b.width > TILE - edge) continue;
      if (oy > 1 && (b.originY < edge || b.originY + b.height > TILE - edge)) continue;
    }
    const box = { x0: ox + b.originX / TILE * cw, y0: oy + b.originY / TILE * ch, x1: ox + (b.originX + b.width) / TILE * cw, y1: oy + (b.originY + b.height) / TILE * ch };
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    if (bh < h * 0.025 || bw > bh * 2.2 || bw < bh * 0.12) continue;
    dets.push({ box, score, cut: box.y1 > h * 0.985 });
  }
  const seen = updateTracks(dets, now, ang, pass.zoom > 1);

  // Tenues : d'abord les personnes proches du viseur.
  const cx = w / 2, cy = h / 2;
  const near = (t) => Math.hypot((t.box.x0 + t.box.x1) / 2 - cx, (t.box.y0 + t.box.y1) / 2 - cy);
  const fresh = [...seen].filter(confirmed).sort((a, b) => near(a) - near(b));
  for (const t of fresh.slice(0, 4)) refreshOutfit(t, source);

  // Pose de la personne visée, si le téléphone suit le rythme.
  const every = perf.ema > DETECTION.slowMs * 1.5 ? 0 : perf.ema > DETECTION.slowMs ? 4 : 2;
  if (poser && every && stepIdx % every === 0) {
    const target = tracks.filter((t) => confirmed(t) && t.box.y1 - t.box.y0 > h * 0.07)
      .map((t) => ({ t, d: Math.max(0, Math.abs((t.box.x0 + t.box.x1) / 2 - cx) - (t.box.x1 - t.box.x0) / 2) }))
      .filter((o) => o.d < w * 0.08).sort((a, b) => a.d - b.d)[0];
    if (target) refinePose(target.t, source);
  }

  const took = performance.now() - now;
  perf.ema = perf.n++ ? perf.ema + (took - perf.ema) * 0.1 : took;
  return currentBodies(ang);
}

export function resetTracking() { tracks = []; stepIdx = 0; }

// Scan d'une tenue : renvoie la tenue de la personne la plus proche, ou null.
//   { top, bottom } : couleurs dominantes (pour l'affichage)
//   sig : { top, bottom } répartitions de couleurs (pour la reconnaissance)
//   samples : nombre d'images déjà cumulées
export function scanOutfit(source) {
  const bodies = detect(source, { scan: true }).filter((b) => !b.stale && b.sig);
  if (!bodies.length) return null;
  // La personne cadrée : grande et proche du centre de l'image.
  const rank = (c) => (c.box.y1 - c.box.y0) / frame.h - Math.abs((c.box.x0 + c.box.x1) / 2 - frame.w / 2) / frame.w * 2.5;
  const b = bodies.reduce((m, c) => (rank(c) > rank(m) ? c : m));
  return { top: b.color, bottom: b.bottom, sig: b.sig, samples: b.track.sigN, box: b.box, frame: { ...frame } };
}
