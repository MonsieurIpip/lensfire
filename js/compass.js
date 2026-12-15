// Boussole : direction (cap) vers laquelle pointe la caméra arrière, en degrés
// depuis le nord. Sert à savoir quel joueur se trouve dans la direction visée.

let heading = null;
let stamp = 0;
let started = false;

const RAD = Math.PI / 180;

function onOrientation(e) {
  let alpha;
  if (typeof e.webkitCompassHeading === 'number') alpha = 360 - e.webkitCompassHeading; // iPhone
  else if (e.absolute && e.alpha != null) alpha = e.alpha;                              // Android
  else return;
  if (e.beta == null || e.gamma == null) return;
  const a = alpha * RAD, b = e.beta * RAD, g = e.gamma * RAD;
  // Axe Z de l'appareil (sortant de l'écran) exprimé dans le repère est/nord/haut.
  const zx = Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g);
  const zy = Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g);
  // La caméra arrière regarde dans la direction opposée.
  const east = -zx, north = -zy;
  if (Math.hypot(east, north) < 0.25) return; // téléphone à plat : cap indéfini
  const h = (Math.atan2(east, north) / RAD + 360) % 360;
  if (heading === null) heading = h;
  else {
    const d = ((h - heading + 540) % 360) - 180; // lissage sur le plus court chemin
    heading = (heading + d * 0.25 + 360) % 360;
  }
  stamp = Date.now();
}

// À appeler depuis un clic : l'iPhone exige une autorisation explicite.
export function initCompass() {
  if (started) return;
  started = true;
  const listen = () => {
    if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onOrientation);
    else window.addEventListener('deviceorientation', onOrientation);
  };
  try {
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      D.requestPermission().then((r) => { if (r === 'granted') listen(); }).catch(() => {});
    } else if (D) listen();
  } catch { /* pas de boussole */ }
}

// Cap actuel, ou null si la boussole ne répond pas.
export function getHeading() {
  return heading !== null && (stamp === Infinity || Date.now() - stamp < 3000) ? heading : null;
}

// Mode démo : cap fixe, sans capteur.
export function fakeHeading(h) {
  heading = h; stamp = Infinity;
}
