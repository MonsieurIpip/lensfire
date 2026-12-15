// Reconnaissance des joueurs par la couleur de leur haut.

export const PALETTE = [
  { name: 'Rouge', rgb: [220, 40, 45] },
  { name: 'Orange', rgb: [245, 130, 30] },
  { name: 'Jaune', rgb: [245, 215, 50] },
  { name: 'Vert', rgb: [50, 170, 80] },
  { name: 'Cyan', rgb: [40, 190, 210] },
  { name: 'Bleu', rgb: [40, 85, 200] },
  { name: 'Violet', rgb: [130, 70, 190] },
  { name: 'Rose', rgb: [240, 110, 170] },
  { name: 'Blanc', rgb: [235, 235, 235] },
  { name: 'Noir', rgb: [30, 30, 32] },
];

export const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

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

const achromatic = ([, s, v]) => s < 0.22 || v < 0.16;

// Distance entre deux couleurs, tolérante aux changements de luminosité :
// la teinte compte beaucoup, la luminosité presque pas.
export function colorDist(a, b) {
  const A = rgb2hsv(a), B = rgb2hsv(b);
  const aa = achromatic(A), ab = achromatic(B);
  if (aa && ab) return Math.abs(A[2] - B[2]) * 0.9;
  if (aa !== ab) {
    // Un tissu coloré dans l'ombre peut paraître presque gris : on reste strict.
    return 1 + Math.abs(A[1] - B[1]);
  }
  let dh = Math.abs(A[0] - B[0]); if (dh > 180) dh = 360 - dh;
  return (dh / 180) * 2.2 + Math.abs(A[1] - B[1]) * 0.15;
}

// Distance entre une tenue observée et la tenue déclarée d'un joueur.
// Le haut compte plus que le bas (beaucoup de joueurs portent un jean).
export function outfitDist(body, player) {
  const top = colorDist(body.color, player.color);
  if (!body.bottom || !player.bottom) return top;
  return top * 0.7 + colorDist(body.bottom, player.bottom) * 0.3;
}

// Trouve le joueur qui correspond le mieux à un corps détecté.
//   candidates : [{ id, color, bottom, bearing, dist }]
//     bearing/dist : direction (degrés) et distance (m) du joueur d'après le GPS, ou null
//   aimBearing : direction dans laquelle on voit ce corps (boussole), ou null
// La tenue donne le score de base. Le GPS départage : un joueur qui se trouve
// dans la direction visée gagne un bonus, un joueur ailleurs prend une pénalité.
export function matchPlayer(body, candidates, maxDist, aimBearing = null) {
  if (!body.color) return null;
  let best = null;
  for (const c of candidates) {
    let d = outfitDist(body, c);
    if (aimBearing !== null && c.bearing != null && c.dist > 6) {
      // Incertitude : boussole (~20°) + erreur GPS (~10 m) vue à cette distance.
      const sigma = 20 + Math.atan2(10, c.dist) * 180 / Math.PI;
      const diff = Math.abs(((c.bearing - aimBearing + 540) % 360) - 180);
      if (diff < sigma * 0.6) d -= 0.18;
      else d += Math.min(1, ((diff - sigma * 0.6) / (sigma * 1.4)) ** 2) * 0.5;
    }
    if (!best || d < best.d) best = { id: c.id, d };
  }
  if (!best) return null;
  if (candidates.length === 1) return best; // un seul adversaire possible
  return best.d <= maxDist ? best : null;
}
