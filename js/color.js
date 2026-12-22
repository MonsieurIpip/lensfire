// Reconnaissance des joueurs par leur tenue.
// Chaque tenue scannée devient une « signature » : la répartition des couleurs
// du haut et du bas (teintes + niveaux de gris), bien plus fiable qu'une seule
// couleur moyenne et tolérante aux changements de lumière.

export const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

// Couleur d'un joueur dont la tenue n'a pas encore été scannée.
export const NO_COLOR = [128, 134, 148];

export function rgb2hsv([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

// ---------- Signature de couleurs ----------
const HUES = 12, GRAYS = 4;
export const SIG_BINS = HUES + GRAYS;
const step = (x, a, b) => Math.max(0, Math.min(1, (x - a) / (b - a)));

export function histNew() {
  return { w: new Float32Array(SIG_BINS), rgb: new Float32Array(SIG_BINS * 3), n: 0 };
}

// Ajoute un pixel. Un pixel peu saturé compte en partie comme une teinte, en
// partie comme un gris : un jean bleu délavé reste reconnaissable à l'ombre.
export function histAdd(hist, r, g, b) {
  const [h, s, v] = rgb2hsv([r, g, b]);
  const chroma = step(s, 0.14, 0.38) * step(v, 0.1, 0.26);
  const put = (i, k) => { hist.w[i] += k; hist.rgb[i * 3] += r * k; hist.rgb[i * 3 + 1] += g * k; hist.rgb[i * 3 + 2] += b * k; };
  if (chroma > 0) {
    const x = h / (360 / HUES), i = Math.floor(x) % HUES, f = x - Math.floor(x);
    put(i, chroma * (1 - f)); put((i + 1) % HUES, chroma * f);
  }
  if (chroma < 1) {
    const x = Math.min(GRAYS - 1, v * (GRAYS - 1)), i = Math.floor(x), f = x - i;
    put(HUES + i, (1 - chroma) * (1 - f));
    if (f > 0) put(HUES + Math.min(GRAYS - 1, i + 1), (1 - chroma) * f);
  }
  hist.n++;
}

// Répartition normalisée (somme = 1), ou null si trop peu de pixels.
export function histNorm(hist, min = 8) {
  if (hist.n < min) return null;
  let sum = 0; for (const x of hist.w) sum += x;
  if (!sum) return null;
  return Array.from(hist.w, (x) => x / sum);
}

// Couleur dominante d'un relevé (pour l'afficher dans l'interface).
export function histColor(hist) {
  let best = -1, bw = 0;
  for (let i = 0; i < SIG_BINS; i++) if (hist.w[i] > bw) { bw = hist.w[i]; best = i; }
  if (best < 0) return null;
  return [0, 1, 2].map((k) => Math.round(hist.rgb[best * 3 + k] / bw));
}

// Étale un peu chaque teinte sur ses voisines : la lumière décale légèrement
// les couleurs, il ne faut pas que ça suffise à tromper la comparaison.
function soften(p) {
  const out = new Array(SIG_BINS);
  for (let i = 0; i < HUES; i++) out[i] = p[i] * 0.6 + (p[(i + 1) % HUES] + p[(i + HUES - 1) % HUES]) * 0.2;
  for (let i = 0; i < GRAYS; i++) {
    const a = p[HUES + Math.max(0, i - 1)], b = p[HUES + Math.min(GRAYS - 1, i + 1)];
    out[HUES + i] = p[HUES + i] * 0.5 + (a + b) * 0.25;
  }
  return out;
}

// Distance entre deux répartitions : 0 = identiques, 1 = rien en commun.
export function histDist(a, b) {
  if (!a || !b) return null;
  const A = soften(a), B = soften(b);
  let bc = 0, sa = 0, sb = 0;
  for (let i = 0; i < SIG_BINS; i++) { bc += Math.sqrt(A[i] * B[i]); sa += A[i]; sb += B[i]; }
  return 1 - Math.min(1, bc / Math.sqrt((sa * sb) || 1));
}

// Distance entre la tenue observée d'un corps et la signature d'un joueur.
// Le haut compte plus que le bas (beaucoup de joueurs portent un jean).
export function outfitDist(body, sig) {
  const top = histDist(body?.top, sig?.top);
  if (top === null) return null;
  const bot = histDist(body?.bottom, sig?.bottom);
  return bot === null ? top : top * 0.65 + bot * 0.35;
}

// Signature prête à être envoyée sur le réseau (entiers 0-255), et l'inverse.
export const packSig = (p) => (p ? p.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)) : null);
export function unpackSig(a) {
  if (!Array.isArray(a) || a.length !== SIG_BINS) return null;
  let sum = 0; for (const x of a) { if (!Number.isFinite(x) || x < 0) return null; sum += x; }
  return sum ? a.map((x) => x / sum) : null;
}

// Trouve le joueur qui correspond le mieux à un corps détecté.
//   candidates : [{ id, sig: { top, bottom }, bearing, dist, acc }]
//     bearing/dist : direction (degrés) et distance (m) du joueur d'après le GPS, ou null
//     acc : incertitude cumulée des deux positions GPS (m)
//   aimBearing : direction dans laquelle on voit ce corps (boussole), ou null
// La tenue donne le score de base. Le GPS départage : un joueur qui se trouve
// dans la direction visée gagne un bonus, un joueur ailleurs prend une pénalité.
export function matchPlayer(body, candidates, maxDist, aimBearing = null) {
  if (!body.sig) return null;
  const scored = [];
  for (const c of candidates) {
    let d = outfitDist(body.sig, c.sig);
    if (d === null) d = maxDist * 0.9; // tenue non scannée : possible, sans plus
    if (aimBearing !== null && c.bearing != null && c.dist > 4) {
      // Incertitude : boussole (~20°) + erreur GPS vue à cette distance.
      const sigma = 20 + Math.atan2(c.acc || 10, c.dist) * 180 / Math.PI;
      const diff = Math.abs(((c.bearing - aimBearing + 540) % 360) - 180);
      if (diff < sigma * 0.6) d -= 0.1;
      else d += Math.min(1, ((diff - sigma * 0.6) / (sigma * 1.4)) ** 2) * 0.3;
    }
    scored.push({ id: c.id, d });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => a.d - b.d);
  const best = scored[0];
  // Un seul adversaire possible : on est plus tolérant.
  if (scored.length === 1) return best.d <= maxDist * 1.5 ? best : null;
  // Deux tenues presque aussi plausibles : on préfère ne pas trancher.
  if (best.d > maxDist || scored[1].d - best.d < 0.04) return null;
  return best;
}
