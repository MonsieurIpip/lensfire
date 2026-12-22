// Position GPS du joueur.
// La localisation démarre dès l'entrée dans le salon (le premier point GPS met
// souvent 10 à 30 secondes à arriver), reste active pendant toute la session et
// redémarre toute seule en cas d'erreur. Les points sont filtrés : un point
// imprécis ne fait pas sauter la position.

const listeners = new Set();
let watchId = null;
let retryTimer = 0;
let state = 'off';   // off | unsupported | searching | ok | denied
let est = null;      // { lat, lon, var (m²), t }
let lastFix = 0;
let fake = false;

const M_LAT = 111320;
const WALK = 3;      // m/s : vitesse maximale supposée d'un joueur entre deux points
const STALE = 15000; // ms sans nouveau point avant de considérer le GPS perdu

function emit() { for (const f of listeners) { try { f(geoStatus()); } catch { /* ignore */ } } }

function onFix(p) {
  const { latitude: lat, longitude: lon } = p.coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const acc = Math.max(3, Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : 30);
  const now = Date.now();
  if (!est) est = { lat, lon, var: acc * acc, t: now };
  else {
    // Filtre de Kalman simplifié : plus le point est précis, plus il pèse.
    const dt = Math.min(30, (now - est.t) / 1000);
    const v = est.var + (WALK * dt) ** 2;
    const k = v / (v + acc * acc);
    est = { lat: est.lat + (lat - est.lat) * k, lon: est.lon + (lon - est.lon) * k, var: v * (1 - k), t: now };
  }
  lastFix = now;
  state = 'ok';
  emit();
}

function onError(err) {
  if (err?.code === 1) { state = 'denied'; stopWatch(); emit(); return; }
  // Pas de signal ou délai dépassé : on garde la dernière position et on relance.
  if (state !== 'ok' || Date.now() - lastFix > STALE) state = 'searching';
  emit();
  stopWatch();
  clearTimeout(retryTimer);
  retryTimer = setTimeout(startWatch, 1500);
}

function startWatch() {
  if (watchId !== null || fake) return;
  try {
    watchId = navigator.geolocation.watchPosition(onFix, onError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 27000 });
  } catch { state = 'unsupported'; emit(); }
}

function stopWatch() {
  if (watchId !== null) { try { navigator.geolocation.clearWatch(watchId); } catch { /* ignore */ } watchId = null; }
}

// Lance la localisation (sans effet si elle tourne déjà). À appeler depuis un
// clic : c'est là que le navigateur demande l'autorisation.
export function startGeo() {
  if (fake) return;
  if (!('geolocation' in navigator) || !window.isSecureContext) { state = 'unsupported'; emit(); return; }
  if (watchId !== null) return;
  if (state !== 'ok') state = 'searching';
  clearTimeout(retryTimer);
  startWatch();
  emit();
}

export function stopGeo() {
  if (fake) return;
  clearTimeout(retryTimer); stopWatch();
  state = 'off'; est = null; emit();
}

// Position actuelle { lat, lon, acc } (acc = précision estimée en mètres), ou null.
export function getPos() {
  if (!est) return null;
  if (!fake && Date.now() - lastFix > STALE) return null;
  return { lat: est.lat, lon: est.lon, acc: Math.round(Math.sqrt(est.var) * 10) / 10 };
}

// État lisible par l'interface : { state, acc, text, short }.
export function geoStatus() {
  const pos = getPos();
  let s = state;
  if (s === 'ok' && !pos) s = 'searching';
  const acc = pos ? Math.max(1, Math.round(pos.acc)) : null;
  const text = {
    off: 'GPS arrêté',
    unsupported: 'GPS indisponible sur cet appareil (la page doit être ouverte en HTTPS)',
    searching: 'Recherche du signal GPS… Reste dehors, à ciel dégagé',
    denied: 'Localisation refusée. Autorise-la dans les réglages du navigateur, puis recharge la page',
    ok: `GPS actif, précision ±${acc} m`,
  }[s];
  const short = { off: 'GPS off', unsupported: 'Pas de GPS', searching: 'GPS…', denied: 'GPS refusé', ok: `±${acc} m` }[s];
  return { state: s, acc, text, short, good: s === 'ok' && acc <= 25 };
}

export function onGeo(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Attend une position exploitable. Renvoie la meilleure connue à l'échéance, ou null.
export function waitPos(timeout = 20000, goodAcc = 30) {
  startGeo();
  return new Promise((resolve) => {
    const ok = () => { const p = getPos(); return p && p.acc <= goodAcc ? p : null; };
    const first = ok();
    if (first || state === 'unsupported' || state === 'denied') return resolve(first || getPos());
    const off = onGeo(() => { const p = ok(); if (p || state === 'denied') done(p); });
    const timer = setTimeout(() => done(getPos()), timeout);
    function done(p) { clearTimeout(timer); off(); resolve(p); }
  });
}

// Mode démo : position fixe, sans capteur.
export function fakePos(p) {
  fake = true; state = 'ok'; lastFix = Date.now();
  est = { lat: p.lat, lon: p.lon, var: (p.acc || 4) ** 2, t: Date.now() };
  emit();
}

// Distance en mètres entre deux positions proches.
export function metersBetween(a, b) {
  const dy = (b.lat - a.lat) * M_LAT, dx = (b.lon - a.lon) * M_LAT * Math.cos(a.lat * Math.PI / 180);
  return Math.hypot(dx, dy);
}
