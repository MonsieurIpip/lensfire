// Réglages du jeu. Tout ce qui touche à l'équilibrage se trouve ici.

export const VERSION = '1.5.0';

// Préfixe des identifiants PeerJS (évite les collisions avec d'autres applis).
export const PEER_PREFIX = 'lensfire-v1-';

// Serveurs ICE pour WebRTC. Ajoute un serveur TURN ici si des joueurs
// n'arrivent pas à se connecter en 4G/5G (voir README).
export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

// Modèles de détection (tous embarqués, aucun téléchargement externe) :
//   detector : EfficientDet-Lite0, repère les personnes de près comme de loin
//   full / lite : MediaPipe Pose, affine la tête et les membres de la cible visée
export const MODELS = {
  detector: new URL('../vendor/models/efficientdet_lite0.tflite', import.meta.url).href,
  full: new URL('../vendor/models/pose_landmarker_full.task', import.meta.url).href,
  lite: new URL('../vendor/models/pose_landmarker_lite.task', import.meta.url).href,
};
export const DETECTION = {
  minScore: 0.32,    // confiance minimale du détecteur de personnes
  sureScore: 0.5,    // au-delà, une personne est affichée dès la première image
  focusZoom: 3,      // zoom d'analyse sur le centre de l'image (portée)
  scopeZoom: 5,      // idem dans la lunette du sniper
  keepMs: 650,       // durée pendant laquelle un corps perdu reste suivi
  poseKeepMs: 700,   // durée de validité d'une pose
  slowMs: 110,       // au-delà de ce temps moyen par image, la pose est allégée
  fov: 65,           // champ de vision horizontal approximatif de la caméra (degrés)
  aimAssist: 0.011,  // marge de tir sur les cibles lointaines (fraction de la hauteur d'image)
};
export const WASM_URL = new URL('../vendor/tasks-vision/wasm', import.meta.url).href;

export const MAX_PLAYERS = 10;

// spread : dispersion en fraction de la hauteur de l'image (divisée par 2 en visée).
export const WEAPONS = {
  pistol: { name: 'Pistolet', dmg: 14, mag: 12, reserve: Infinity, rate: 260, reload: 1200, auto: false, spread: 0.012, zoom: 1.3, scope: false, sound: 'pistol' },
  rifle: { name: 'Fusil', dmg: 10, mag: 30, reserve: 90, rate: 110, reload: 2000, auto: true, spread: 0.028, zoom: 1.6, scope: false, sound: 'rifle' },
  sniper: { name: 'Sniper', dmg: 60, mag: 5, reserve: 15, rate: 1300, reload: 2800, auto: false, spread: 0.06, zoom: 3.5, scope: true, sound: 'sniper' },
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
  // Radar : révèle les ennemis (position GPS) sur la minimap et dans la caméra.
  radarStart: 1,         // charges au départ
  radarMax: 2,
  radarTime: 8000,       // durée d'un scan (ms)
  radarRange: 80,        // rayon de la minimap (m) ; au-delà, flèche au bord
};

// Modes de jeu. Les modes à objectif se jouent en deux équipes, avec réapparition.
export const MODES = {
  br: { name: 'Battle royale', short: 'Battle royale', teams: false },
  ctf: { name: 'Capture du drapeau', short: 'Drapeau', teams: true },
  koth: { name: 'Roi de la colline', short: 'Colline', teams: true },
};

export const TEAMS = [
  { name: 'Rouge', fem: 'Rouge', color: [235, 64, 52] },
  { name: 'Bleu', fem: 'Bleue', color: [45, 125, 245] },
];

export const OBJ = {
  respawn: 10000,        // ms avant de revenir en jeu (modes à objectif)
  flagRadius: 12,        // m : distance pour ramasser / déposer un drapeau
  flagReturn: 30000,     // ms avant qu'un drapeau tombé retourne à sa base
  flagCaptures: 3,       // captures pour gagner
  flagSpacing: 60,       // m : écart base / centre si les drapeaux n'ont pas été posés
  hillRadius: 15,        // m : rayon de la colline
  hillTarget: 120,       // points (1 par seconde de contrôle) pour gagner
};

// Seuil de ressemblance entre une tenue observée et une tenue scannée
// (0 = identique, 1 = rien en commun).
export const OUTFIT_MATCH_MAX = 0.3;
