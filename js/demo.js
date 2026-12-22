// Mode démo : affiche l'interface avec de faux joueurs, sans caméra ni réseau.
// Utile pour les captures d'écran et pour retoucher l'interface sur ordinateur.
//   ?demo=hud | scope | radar | lobby | end | ctf | koth | lobby-ctf | end-ctf

import { buildBody } from './vision.js';
import { css } from './color.js';
import { fakeHeading } from './compass.js';
import { RULES } from './config.js';
import { offsetPos } from './host.js';

const W = 1280, H = 720;

// Fabrique les 33 points d'une silhouette debout (coordonnées normalisées).
function figure(cx, top, height, lean = 0) {
  const u = height / 8, pts = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const set = (i, dx, dy) => { pts[i] = { x: (cx + dx * u + lean * dy * u * 0.1) / W, y: (top + dy * u) / H, visibility: 1 }; };
  set(0, 0, 0.55); set(7, 0.35, 0.5); set(8, -0.35, 0.5);
  set(11, 0.9, 1.5); set(12, -0.9, 1.5); set(13, 1.25, 2.6); set(14, -1.3, 2.5); set(15, 1.1, 3.6); set(16, -0.8, 3.3);
  set(23, 0.55, 4.1); set(24, -0.55, 4.1); set(25, 0.65, 5.9); set(26, -0.6, 5.9); set(27, 0.7, 7.7); set(28, -0.65, 7.7);
  return pts;
}

function paintScene(canvas, people) {
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, H * 0.6);
  sky.addColorStop(0, '#6fb1e8'); sky.addColorStop(1, '#d9ecf7');
  c.fillStyle = sky; c.fillRect(0, 0, W, H);
  c.fillStyle = '#7d9a78';
  c.beginPath(); c.moveTo(0, 400);
  for (let x = 0; x <= W; x += 40) c.lineTo(x, 380 - 40 * Math.sin(x / 170) - 25 * Math.sin(x / 60));
  c.lineTo(W, H); c.lineTo(0, H); c.fill();
  for (const [x, s] of [[120, 1.2], [330, 0.8], [900, 0.9], [1130, 1.3], [640, 0.6]]) {
    c.fillStyle = '#5a4634'; c.fillRect(x - 8 * s, 300, 16 * s, 150 * s);
    c.fillStyle = '#3f7a4a'; c.beginPath(); c.arc(x, 290, 70 * s, 0, 7); c.fill();
    c.fillStyle = '#4c8f58'; c.beginPath(); c.arc(x - 25 * s, 270, 45 * s, 0, 7); c.fill();
  }
  const g = c.createLinearGradient(0, 400, 0, H);
  g.addColorStop(0, '#6fae5c'); g.addColorStop(1, '#3f7f3a');
  c.fillStyle = g; c.fillRect(0, 430, W, H - 430);
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const { lm, color } of people) {
    const P = (i) => [lm[i].x * W, lm[i].y * H];
    const u = (lm[27].y - lm[0].y) * H / 7.2;
    const line = (a, b, w, col) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(...P(a)); c.lineTo(...P(b)); c.stroke(); };
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.ellipse(P(27)[0] - u * 0.6, P(27)[1] + u * 0.1, u * 1.6, u * 0.3, 0, 0, 7); c.fill();
    for (const [a, b] of [[23, 25], [25, 27], [24, 26], [26, 28]]) line(a, b, u * 0.55, '#2b3140');
    c.fillStyle = css(color); c.beginPath(); c.moveTo(...P(11)); c.lineTo(...P(12)); c.lineTo(...P(24)); c.lineTo(...P(23)); c.closePath(); c.fill();
    c.strokeStyle = css(color); c.lineWidth = u * 0.5; c.stroke();
    for (const [a, b] of [[11, 13], [12, 14]]) line(a, b, u * 0.45, css(color));
    for (const [a, b] of [[13, 15], [14, 16]]) line(a, b, u * 0.38, '#e0b08a');
    c.fillStyle = '#e0b08a'; c.beginPath(); c.arc(P(0)[0], P(0)[1] - u * 0.1, u * 0.55, 0, 7); c.fill();
  }
}

export function runDemo(mode, api) {
  const players = {
    host: { name: 'Antoine', color: [40, 85, 200], bottom: [43, 49, 64], host: true, hp: 72, shield: 25, alive: true, kills: 2, dmg: 214, heals: 1, place: 0, sig: {}, gps: true },
    p2: { name: 'Léa', color: [220, 40, 45], bottom: [43, 49, 64], hp: 100, shield: 50, alive: true, kills: 1, dmg: 130, heals: 2, place: 0 },
    p3: { name: 'Max', color: [245, 215, 50], bottom: [200, 190, 170], hp: 40, shield: 0, alive: true, kills: 0, dmg: 60, heals: 0, place: 0 },
    p4: { name: 'Sofia', color: [50, 170, 80], bottom: null, hp: 0, shield: 0, alive: false, kills: 0, dmg: 35, heals: 0, place: 4 },
  };
  const now = Date.now();
  const state = { phase: 'lobby', settings: { mode: 'br', duration: 300, zone: 150, hp: 100, hide: 20 }, players, pos: {}, t0: now - 96000, stormAt: now + 204000, zone: null, winner: null, now };
  // Modes à objectif : Antoine et Max (Bleue) contre Léa et Sofia (Rouge).
  const team = /ctf|koth/.test(mode);
  if (team) {
    const c = { lat: 48.8462, lon: 2.3371 };
    Object.assign(players.host, { team: 1, caps: 1, hillTime: 0 }); Object.assign(players.p3, { team: 1, caps: 0, hillTime: 0 });
    Object.assign(players.p2, { team: 0, caps: 1, hillTime: 0 }); Object.assign(players.p4, { team: 0, caps: 0, hillTime: 0, alive: false, respawnAt: now + 6000 });
    state.settings.mode = mode.includes('koth') ? 'koth' : 'ctf';
    state.points = { flags: [null, offsetPos(c, -40, -10)], hill: null };
    state.endAt = now + 412000;
    if (state.settings.mode === 'ctf') {
      const b0 = offsetPos(c, -40, -10), b1 = offsetPos(c, 55, 30);
      state.score = [1, 1];
      state.flags = [
        { base: b1, at: b1, state: 'base', carrier: null, droppedAt: 0 },
        { base: b0, at: offsetPos(c, 26, 4), state: 'carried', carrier: 'p2', droppedAt: 0 },
      ];
    } else {
      state.score = [31, 47];
      state.hill = { ...offsetPos(c, 30, 22), r: 15, owner: 1, contested: false };
      Object.assign(players.host, { hillTime: 31 }); Object.assign(players.p3, { hillTime: 22 }); Object.assign(players.p2, { hillTime: 25 });
    }
  }

  const fake = { id: 'host', code: 'K7XQ2', isHost: true, send() {}, close() {}, game: { s: state, setSettings() {}, start() {}, toLobby() {} } };
  api.setSession(fake);
  api.me.outfit = { top: players.host.color, bottom: players.host.bottom, sig: null }; api.me.name = 'Antoine';

  if (mode === 'lobby' || mode === 'lobby-ctf') {
    api.setPos({ lat: 48.8462, lon: 2.3371, acc: 4 });
    for (const k of ['p2', 'p3']) Object.assign(players[k], { sig: {}, gps: true });
    api.enterLobby(); api.onState(state);
    if (location.hostname === 'localhost') document.getElementById('share-url').textContent = 'https://monsieuripip.github.io/lensfire/?room=K7XQ2';
    setTimeout(() => { document.getElementById('lobby-error').textContent = ''; }, 300);
    return;
  }
  if (mode === 'end') {
    Object.assign(players.host, { place: 1, kills: 3, dmg: 322 }); Object.assign(players.p2, { place: 2, alive: false }); Object.assign(players.p3, { place: 3, alive: false });
    api.onState({ ...state, phase: 'ended', winner: 'host' });
    return;
  }
  if (mode === 'end-ctf') {
    Object.assign(players.host, { caps: 2, kills: 4, dmg: 388 }); Object.assign(players.p3, { caps: 1 });
    api.onState({ ...state, score: [1, 3], phase: 'ended', winTeam: 1 });
    return;
  }

  // Positions GPS fictives autour d'un parc : Léa droit devant, Max à gauche, plus loin.
  const base = { lat: 48.8462, lon: 2.3371 };
  const at = (north, east) => ({ lat: base.lat + north / 111320, lon: base.lon + east / (111320 * Math.cos(base.lat * Math.PI / 180)) });
  state.pos = { host: base, p2: at(26, 4), p3: at(40, -8), p4: at(-60, 50) };
  state.zone = { ...at(-20, 15), r0: 150 };
  if (team) state.zone = null;
  api.setPos(base); fakeHeading(8);
  players.host.radar = 1;
  if (mode === 'radar') {
    players.host.radarUntil = now + RULES.radarTime * 0.7 + 1500;
    Object.assign(players.p4, { alive: true, hp: 80, shield: 25, place: 0 }); // cachée derrière les arbres
    state.pos.p4 = at(52, 30);
  }

  const scope = mode === 'scope';
  const defs = scope
    ? [{ id: 'p2', lm: figure(640, 262, 250) }, { id: 'p3', lm: figure(980, 330, 170) }]
    : team ? [{ id: 'p2', lm: figure(640, 285, 360) }, { id: 'p3', lm: figure(260, 330, 230, 1) }]
      : [{ id: 'p2', lm: figure(640, 215, 420) }, { id: 'p3', lm: figure(250, 330, 230, 1) }];
  const bg = document.getElementById('demo-bg');
  paintScene(bg, defs.map((d) => ({ lm: d.lm, color: players[d.id].color })));
  bg.classList.remove('hidden'); document.getElementById('video').classList.add('hidden');
  api.local.fakeBodies = defs.map((d) => Object.assign(buildBody(d.lm.map((l) => ({ ...l })), W, H), { fixedId: d.id }));
  api.local.frame = { w: W, h: H };
  api.onState({ ...state, phase: 'playing' });
  setTimeout(() => {
    if (state.settings.mode === 'ctf') {
      api.onEvent({ t: 'ev', e: 'kill', killer: 'host', victim: 'p4', head: true });
      api.onEvent({ t: 'ev', e: 'flag', act: 'take', team: 1, by: 'p2' });
    } else if (state.settings.mode === 'koth') {
      api.onEvent({ t: 'ev', e: 'kill', killer: 'p3', victim: 'p4', head: false });
    } else if (mode !== 'radar') {
      api.onEvent({ t: 'ev', e: 'kill', killer: 'p2', victim: 'p4', head: true });
      api.onEvent({ t: 'ev', e: 'kill', killer: 'host', victim: 'p4', head: false });
    }
    document.getElementById('toast').classList.remove('on');
    if (scope) { api.switchWeapon(); setTimeout(() => { api.local.aiming = true; api.applyAim(); }, 250); }
  }, 200);
}
