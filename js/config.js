// Réglages du jeu. Tout ce qui touche à l'équilibrage se trouve ici.

export const VERSION = '1.0.0';

// Préfixe des identifiants PeerJS (évite les collisions avec d'autres applis).
export const PEER_PREFIX = 'lensfire-v1-';

// Serveurs ICE pour WebRTC. Ajoute un serveur TURN ici si des joueurs
// n'arrivent pas à se connecter en 4G/5G (voir README).
export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const MODEL_URL = new URL('../vendor/models/pose_landmarker_lite.task', import.meta.url).href;
export const WASM_URL = new URL('../vendor/tasks-vision/wasm', import.meta.url).href;

export const MAX_PLAYERS = 10;
export const MAX_BODIES = 5;

// spread : dispersion en fraction de la hauteur de l'image (divisée par 2 en visée).
export const WEAPONS = {
  pistol: { name: 'Pistolet', img: 'assets/pistol.svg', dmg: 14, mag: 12, reserve: Infinity, rate: 260, reload: 1200, auto: false, spread: 0.012, zoom: 1.3, scope: false, sound: 'pistol' },
  rifle: { name: 'Fusil', img: 'assets/rifle.svg', dmg: 10, mag: 30, reserve: 90, rate: 110, reload: 2000, auto: true, spread: 0.028, zoom: 1.6, scope: false, sound: 'rifle' },
  sniper: { name: 'Sniper', img: 'assets/sniper.svg', dmg: 60, mag: 5, reserve: 15, rate: 1300, reload: 2800, auto: false, spread: 0.06, zoom: 3.5, scope: true, sound: 'sniper' },
};
export const WEAPON_ORDER = ['rifle', 'sniper', 'pistol'];

export const HIT_MULT = { head: 2, torso: 1, limb: 0.6 };

export const RULES = {
  shieldMax: 50,
  healAmount: 50,
  healTime: 4000,        // ms sans tirer pour se soigner
  healsStart: 2,
  healsMax: 3,
  killShield: 25,        // bouclier rendu par élimination
  killAmmo: { rifle: 30, sniper: 3 },
  supplyEvery: 90000,    // ravitaillement général
  supplyAmmo: { rifle: 30, sniper: 3 },
  zoneMin: 12,           // rayon final de la zone (m)
  zoneDps: 5,
  stormDps: 4,
  stormDelayWithZone: 60000,
  maxDmgPerHit: 130,
};

// Seuil de ressemblance des couleurs (0 = identique, 1+ = très différent).
export const COLOR_MATCH_MAX = 0.45;
