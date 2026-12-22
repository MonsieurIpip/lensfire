// Boussole et gyroscope : direction vers laquelle pointe la caméra arrière.
//
// Deux informations en sortent :
//   - getAngles() : orientation de la caméra (lacet, tangage), fluide et rapide,
//     dans un repère quelconque. Sert à recaler les cadres quand on tourne.
//   - getHeading() : cap réel de la caméra en degrés depuis le nord. Sert à
//     savoir quel joueur se trouve dans la direction visée (avec le GPS).
//
// Le cap vient du magnétomètre, bruité et lent. On ne l'utilise donc que pour
// caler le gyroscope : cap = lacet du gyroscope + décalage, ce décalage étant
// une moyenne glissante. Résultat : un cap stable qui ne saute pas.

const RAD = Math.PI / 180;
const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
const norm360 = (d) => ((d % 360) + 360) % 360;

let started = false;
let granted = null;      // null = inconnu, true / false après la demande (iPhone)
let rel = null;          // { yaw, pitch, t } dans le repère du gyroscope
let offset = null;       // cap = rel.yaw + offset
let offsetN = 0;
let absOnly = null;      // { yaw, pitch, t } si l'appareil ne fournit que l'orientation absolue
let refStamp = 0;        // dernière référence au nord reçue
let fixed = null;        // mode démo

// Angles d'Euler (alpha, beta, gamma) -> directions utiles dans le repère de
// l'événement (x = est, y = nord, z = haut ; « nord » quelconque si non absolu).
function decode(alpha, beta, gamma) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  // Axe Z de l'appareil (sortant de l'écran) ; la caméra arrière regarde à l'opposé.
  const zx = ca * sg + sa * sb * cg, zy = sa * sg - ca * sb * cg, zz = cb * cg;
  // Axe Y de l'appareil (vers le haut du téléphone tenu en portrait).
  const yx = -sa * cb, yy = ca * cb, yz = sb;
  const flat = Math.hypot(zx, zy);
  return {
    yaw: flat > 0.2 ? norm360(Math.atan2(-zx, -zy) / RAD) : null, // caméra à l'horizontale ou presque
    pitch: Math.asin(Math.max(-1, Math.min(1, -zz))) / RAD,
    top: Math.hypot(yx, yy) > 0.35 ? norm360(Math.atan2(yx, yy) / RAD) : null,
    topUp: yz,
  };
}

// Nouvelle mesure du nord : met à jour le décalage gyroscope -> cap réel.
function reference(heading) {
  if (!rel || rel.yaw === null) return;
  const o = norm360(heading - rel.yaw);
  refStamp = Date.now();
  if (offset === null) { offset = o; offsetN = 1; return; }
  const d = wrap180(o - offset);
  offsetN++;
  // Rapide au début, puis lent : le magnétomètre ne doit pas faire trembler le cap.
  const k = offsetN < 20 ? 0.25 : Math.abs(d) > 60 ? 0.02 : 0.06;
  offset = norm360(offset + d * k);
}

function onRelative(e) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const d = decode(e.alpha, e.beta, e.gamma);
  const now = Date.now();
  if (d.yaw !== null) rel = { yaw: d.yaw, pitch: d.pitch, t: now };
  else if (rel) rel = { ...rel, pitch: d.pitch, t: now };
  if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading) && !(e.webkitCompassAccuracy < 0)) {
    // iPhone : le cap fourni est celui du haut du téléphone. On en déduit celui
    // de la caméra grâce à l'écart entre les deux dans le repère du gyroscope.
    if (d.top !== null && d.yaw !== null && Math.abs(d.topUp) < 0.8) reference(e.webkitCompassHeading + wrap180(d.yaw - d.top));
  } else if (e.absolute === true && d.yaw !== null) {
    reference(d.yaw); // l'événement est déjà orienté par rapport au nord
  }
}

function onAbsolute(e) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const d = decode(e.alpha, e.beta, e.gamma);
  if (d.yaw === null) return;
  const now = Date.now();
  if (rel && now - rel.t < 500) reference(d.yaw);
  else { absOnly = { yaw: d.yaw, pitch: d.pitch, t: now }; refStamp = now; }
}

function listen() {
  window.addEventListener('deviceorientation', onRelative);
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onAbsolute);
}

// À appeler depuis un clic : l'iPhone exige une autorisation explicite.
export function initCompass() {
  if (started && granted !== false) return;
  started = true;
  try {
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      D.requestPermission().then((r) => { granted = r === 'granted'; if (granted) listen(); }).catch(() => { granted = false; });
    } else if (D) { granted = true; listen(); }
  } catch { /* pas de capteur */ }
}

// Orientation de la caméra { yaw, pitch } en degrés, ou null sans capteur.
export function getAngles() {
  if (fixed !== null) return null;
  const now = Date.now();
  if (rel && now - rel.t < 500) return { yaw: rel.yaw, pitch: rel.pitch };
  if (absOnly && now - absOnly.t < 500) return { yaw: absOnly.yaw, pitch: absOnly.pitch };
  return null;
}

// Cap actuel de la caméra (degrés depuis le nord), ou null si la boussole ne répond pas.
export function getHeading() {
  if (fixed !== null) return fixed;
  const now = Date.now();
  if (rel && now - rel.t < 3000 && offset !== null) return norm360(rel.yaw + offset);
  if (absOnly && now - absOnly.t < 3000) return absOnly.yaw;
  return null;
}

// État pour l'interface : 'ok' | 'denied' | 'waiting'.
export function compassStatus() {
  if (getHeading() !== null) return 'ok';
  return granted === false ? 'denied' : 'waiting';
}

// Mode démo : cap fixe, sans capteur.
export function fakeHeading(h) { fixed = h; }
