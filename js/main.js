// Lensfire : interface, boucle de jeu et HUD.

import { WEAPONS, WEAPON_ORDER, HIT_MULT, RULES, OUTFIT_MATCH_MAX, DETECTION, VERSION, MODES, TEAMS, OBJ } from './config.js';
import { css, NO_COLOR, matchPlayer, outfitDist, packSig, unpackSig } from './color.js';
import { unlockAudio, play, buzz } from './audio.js';
import { initVision, visionReady, detect, currentBodies, hitTest, scanOutfit, voteIdentity, resetTracking } from './vision.js';
import { hostSession, joinSession, normCode } from './net.js';
import { distanceM, bearingDeg, zoneRadius, isTeamMode } from './host.js';
import { initCompass, getHeading, getAngles } from './compass.js';
import { startGeo, getPos, geoStatus, onGeo, waitPos, fakePos } from './geo.js';
import { createWeaponView } from './weapon3d.js';
import { drawMinimap, drawRadarMarkers } from './radar.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');

// ---------- État local ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('lensfire.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lensfire.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const me = {
  name: store.get('name', ''),
  // Tenue scannée : { top, bottom } couleurs dominantes, sig = signature envoyée à l'hôte.
  outfit: store.get('outfit', null),
};
const myColor = () => me.outfit?.top || NO_COLOR;

const CAMERA_HFOV = DETECTION.fov;

const outfitHtml = (p, cls = '') => `<span class="outfit ${cls}"><i style="background:${css(p.color)}"></i><i ${p.bottom ? `style="background:${css(p.bottom)}"` : 'class="none"'}></i></span>`;
let weaponView = null;

let session = null;     // connexion multijoueur (null en entraînement)
let state = null;       // dernier état reçu de l'hôte
let training = false;
let stream = null;
let myPos = null;      // position GPS filtrée { lat, lon, acc }, tenue à jour par geo.js
let wakeLock = null;
let quitArmed = 0;

const local = {
  inGame: false, phase: null, clockOffset: 0,
  weapon: 'rifle', ammo: {}, reserve: {},
  lastShot: 0, reloading: false, reloadStart: 0, reloadUntil: 0,
  aiming: false, firing: false, healStart: 0,
  bodies: [], fakeBodies: null, lastDetect: 0, lastPos: 0, lastCount: null,
  score: 0, frame: { w: 1280, h: 720 },
};

const hostNow = () => Date.now() + local.clockOffset;
const myId = () => (training ? 'me' : session?.id);
const myPlayer = () => state?.players?.[myId()] || null;

// ---------- Équipes et objectifs ----------
const teamMode = () => isTeamMode(state);
const teamCss = (t) => css(TEAMS[t ? 1 : 0].color);
const teamName = (t) => `Équipe ${TEAMS[t ? 1 : 0].fem}`;
const isAlly = (pid) => teamMode() && pid !== myId() && state.players[pid]?.team === myPlayer()?.team;

// ---------- Écrans ----------
const SCREENS = ['home', 'howto', 'lobby', 'scan', 'loading', 'end'];
function show(name) {
  for (const s of SCREENS) $('screen-' + s).classList.toggle('hidden', s !== name);
}
function loading(text) { $('loading-text').textContent = text; show('loading'); }

let toastTimer = 0;
function toast(text, ms = 2200) {
  const t = $('toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

function goFullscreen() {
  const el = document.documentElement;
  try {
    const p = (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
    p?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
  } catch { /* non supporté (iPhone) */ }
}

async function keepAwake() {
  try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* ignore */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && local.inGame) keepAwake(); });

// ---------- Caméra ----------
async function ensureCamera() {
  if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live')) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Caméra indisponible : ouvre la page en HTTPS dans Chrome ou Safari.');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
    });
  } catch {
    throw new Error('Impossible d\'accéder à la caméra. Autorise-la dans les réglages du navigateur puis recharge la page.');
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
}

// Petit clic sur les boutons des menus.
document.addEventListener('click', (e) => { if (e.target.closest('.btn, .link, .chip-btn, .hud-btn')) { unlockAudio(); play('ui'); } }, true);

// ---------- Accueil ----------
$('in-name').value = me.name;
const roomParam = normCode(params.get('room'));
if (roomParam) $('in-code').value = roomParam;

function readName() {
  const n = $('in-name').value.trim().slice(0, 14);
  if (!n) { $('home-error').textContent = 'Choisis un pseudo.'; $('in-name').focus(); return null; }
  me.name = n; store.set('name', n);
  return n;
}

function netError(err) {
  const t = err?.type;
  if (t === 'peer-unavailable') return 'Partie introuvable. Vérifie le code.';
  if (t === 'network' || t === 'server-error' || t === 'socket-error') return 'Serveur de mise en relation injoignable. Vérifie ta connexion.';
  if (err?.message === 'timeout') return 'Connexion impossible. Essayez sur le même Wi-Fi (voir README).';
  return err?.message || 'Erreur de connexion.';
}

function bindSession(s) {
  session = s; training = false;
  s.onState = onState;
  s.onEvent = onEvent;
  s.onClose = (reason) => {
    leaveGame(); session = null; state = null;
    show('home'); $('home-error').textContent = reason || 'Déconnecté.';
  };
}

$('btn-create').onclick = async () => {
  unlockAudio(); initCompass(); const name = readName(); if (!name) return;
  startGeo(); goFullscreen(); loading('Création de la partie…');
  try {
    bindSession(await hostSession(name));
    sendMyOutfit(); enterLobby(); onState(session.game.s);
  } catch (err) { show('home'); $('home-error').textContent = netError(err); }
};

$('btn-join').onclick = async () => {
  unlockAudio(); const name = readName(); if (!name) return;
  const code = normCode($('in-code').value);
  if (code.length !== 5) { $('home-error').textContent = 'Entre le code à 5 caractères.'; return; }
  initCompass(); startGeo(); goFullscreen(); loading('Connexion à la partie…');
  try {
    bindSession(await joinSession(code, name));
    sendMyOutfit(); enterLobby(); onState(session.lastState);
  } catch (err) { show('home'); $('home-error').textContent = netError(err); }
};

$('btn-training').onclick = () => {
  unlockAudio(); initCompass(); goFullscreen();
  training = true; session = null;
  state = {
    phase: 'playing', settings: { hp: 100, duration: 0 }, zone: null, t0: Date.now(), stormAt: Infinity, now: Date.now(),
    players: { me: { name: me.name || 'Moi', color: myColor(), bottom: me.outfit?.bottom || null, hp: 100, shield: RULES.shieldMax, alive: true, kills: 0, heals: 0, dmg: 0 } },
  };
  local.clockOffset = 0;
  startGame();
};

$('btn-howto').onclick = () => show('howto');
document.querySelector('#screen-howto .back').onclick = () => show('home');
$('in-code').addEventListener('input', (e) => { e.target.value = normCode(e.target.value); });

// ---------- Salon ----------
function shareUrl() { return `${location.origin}${location.pathname}?room=${session.code}`; }

function enterLobby() {
  $('room-code').textContent = session.code;
  $('share-url').textContent = shareUrl();
  $('host-settings').classList.toggle('hidden', !session.isHost);
  $('lobby-wait').classList.toggle('hidden', session.isHost);
  $('btn-start').classList.toggle('hidden', !session.isHost);
  $('lobby-error').textContent = '';
  renderColors();
  show('lobby');
  // On prépare tout pendant que les joueurs arrivent.
  ensureCamera().catch((err) => { $('lobby-error').textContent = err.message; });
  initVision().catch(() => {});
}

function renderColors() {
  const o = me.outfit;
  $('my-color-preview').innerHTML = `<i ${o ? `style="background:${css(o.top)}"` : 'class="none"'}></i><i ${o?.bottom ? `style="background:${css(o.bottom)}"` : 'class="none"'}></i>`;
  $('outfit-hint').textContent = o
    ? 'Tenue enregistrée. Rescanne-la si tu changes de haut ou si la lumière change beaucoup.'
    : 'Demande à un joueur de te scanner (ou pose ton téléphone et recule) : sans tenue scannée, le jeu ne peut pas te reconnaître.';
}

function sendMyOutfit() {
  const o = me.outfit;
  if (o?.sig?.top) session?.send({ t: 'outfit', target: session.id, top: o.top, bottom: o.bottom, sig: o.sig });
}

// Deux tenues scannées se ressemblent-elles trop pour être distinguées ?
function outfitsClash(a, b) {
  if (!a?.sig || !b?.sig) return false;
  const d = outfitDist({ top: unpackSig(a.sig.top), bottom: unpackSig(a.sig.bottom) }, { top: unpackSig(b.sig.top), bottom: unpackSig(b.sig.bottom) });
  return d !== null && d < OUTFIT_MATCH_MAX * 0.6;
}

function renderLobby() {
  const ids = Object.keys(state.players);
  $('player-count').textContent = `(${ids.length})`;
  const list = $('player-list'); list.innerHTML = '';
  let clash = false;
  for (const id of ids) {
    const p = state.players[id];
    const close = ids.some((o) => o !== id && outfitsClash(p, state.players[o]));
    clash ||= close;
    const li = document.createElement('li');
    if (id === myId()) li.classList.add('me');
    const team = teamMode() ? `<span class="team-dot" style="background:${teamCss(p.team)}" title="${teamName(p.team)}"></span>` : '';
    const role = [id === myId() ? 'Toi' : '', p.host ? 'Hôte' : '', teamMode() ? teamName(p.team) : ''].filter(Boolean).join(' · ');
    const outfit = close ? ['warn', 'Trop proche'] : p.sig ? ['ok', 'Tenue'] : ['warn', 'À scanner'];
    li.innerHTML = `${team}${outfitHtml(p)}<div class="who"><b>${esc(p.name)}</b>${role ? `<small>${role}</small>` : ''}</div>`
      + `<span class="pills"><span class="pill ${outfit[0]}"><svg viewBox="0 0 24 24"><use href="#i-shirt"/></svg>${outfit[1]}</span>`
      + `<span class="pill ${p.gps ? 'ok' : ''}"><svg viewBox="0 0 24 24"><use href="#i-gps"/></svg>GPS</span></span>`;
    li.dataset.team = teamMode() ? p.team : '';
    list.appendChild(li);
  }
  if (teamMode()) {
    // Tri par équipe pour lire la composition d'un coup d'œil.
    [...list.children].sort((a, b) => a.dataset.team - b.dataset.team).forEach((li) => list.appendChild(li));
  }
  renderObjectiveLobby();
  const st = state.settings;
  if (session.isHost) {
    $('btn-start').disabled = ids.length < 2;
    $('btn-start').textContent = ids.length < 2 ? 'En attente d\'autres joueurs…' : `Lancer la partie · ${ids.length} joueurs`;
  } else {
    $('lobby-wait').textContent = teamMode()
      ? `En attente de l'hôte… ${MODES[st.mode].name}, ${Math.round(st.duration / 60)} min, ${st.hp} PV.`
      : `En attente de l'hôte… Partie de ${Math.round(st.duration / 60)} min, ${st.hp} PV, zone ${st.zone ? st.zone + ' m' : 'désactivée'}.`;
  }
  if (session.isHost && $('set-mode').value !== st.mode) $('set-mode').value = st.mode;
  $('field-zone').classList.toggle('hidden', teamMode());
  // Si l'hôte a enregistré ma tenue (scannée par un autre joueur), je la garde.
  const mine = state.players[myId()];
  if (mine?.sig && JSON.stringify(mine.sig) !== JSON.stringify(me.outfit?.sig)) {
    me.outfit = { top: mine.color, bottom: mine.bottom, sig: mine.sig }; store.set('outfit', me.outfit);
    renderColors();
  }
  void clash;
}

// Bloc « Objectif » du salon : règles du mode et pose des points GPS.
function renderObjectiveLobby() {
  const mode = state.settings.mode, box = $('obj-box');
  $('btn-team').classList.toggle('hidden', !teamMode());
  box.classList.toggle('hidden', !teamMode());
  if (!teamMode()) return;
  const mine = state.players[myId()]?.team ?? 0;
  const pts = state.points || { flags: [null, null], hill: null };
  const set = (pt) => (pt ? 'posé' : 'automatique');
  if (mode === 'ctf') {
    $('obj-desc').textContent = `Va toucher le drapeau adverse (à ${OBJ.flagRadius} m près), ramène-le à ta base pendant que ton drapeau y est. ${OBJ.flagCaptures} captures pour gagner. Éliminé, le porteur lâche le drapeau.`;
    $('btn-point-text').textContent = `Poser le drapeau ${TEAMS[mine].name} ici`;
    $('obj-status').innerHTML = [0, 1].map((t) => `<span style="color:${teamCss(t)}">Drapeau ${TEAMS[t].name}</span> : ${set(pts.flags[t])}`).join(' · ');
  } else {
    $('obj-desc').textContent = `Tiens la colline (${OBJ.hillRadius} m de rayon) sans adversaire dessus : 1 point par seconde. ${OBJ.hillTarget} points pour gagner. Si les deux équipes y sont, personne ne marque.`;
    $('btn-point-text').textContent = 'Poser la colline ici';
    $('obj-status').textContent = `Colline : ${pts.hill ? 'posée' : 'au point de départ de l\'hôte'}`;
  }
  if (mode === 'ctf' && (!pts.flags[0] || !pts.flags[1])) $('obj-status').innerHTML += `<br>Sans point posé, les bases sont à ${OBJ.flagSpacing} m au nord et au sud de l'hôte.`;
}

$('btn-team').onclick = () => {
  const p = myPlayer(); if (!p) return;
  session?.send({ t: 'team', team: p.team ? 0 : 1 });
};

$('btn-point').onclick = async () => {
  const b = $('btn-point'); b.disabled = true;
  $('btn-point-text').textContent = 'Position GPS…';
  const pos = await getPosition();
  b.disabled = false;
  if (!pos) { $('lobby-error').textContent = `${geoStatus().text}.`; renderObjectiveLobby(); return; }
  $('lobby-error').textContent = '';
  session?.send({ t: 'point', kind: state.settings.mode === 'ctf' ? 'flag' : 'hill', ...pos });
  toast('Point GPS enregistré');
};

$('btn-share').onclick = async () => {
  const url = shareUrl();
  const text = `Rejoins ma partie Lensfire ! Code : ${session.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Lensfire', text, url });
    else { await navigator.clipboard.writeText(url); const l = $('btn-share').querySelector('span'); l.textContent = 'Lien copié'; setTimeout(() => { l.textContent = 'Partager'; }, 2000); }
  } catch { /* partage annulé */ }
};

for (const [id, key] of [['set-duration', 'duration'], ['set-zone', 'zone'], ['set-hp', 'hp'], ['set-hide', 'hide']]) {
  $(id).onchange = () => session?.game?.setSettings({ [key]: +$(id).value });
}
$('set-mode').onchange = () => session?.game?.setSettings({ mode: $('set-mode').value });

// Position GPS exploitable, ou null. Attend le premier point s'il n'est pas encore arrivé.
const getPosition = (timeout = 20000) => waitPos(timeout, 35).then((p) => (p ? { lat: p.lat, lon: p.lon } : null));

// Le GPS tourne en continu dès le salon : on garde la position à jour, on
// l'envoie à l'hôte une fois par seconde et on affiche son état.
function renderGps() {
  const g = geoStatus();
  const el = $('gps-status');
  if (el) { el.textContent = g.text; el.dataset.state = g.state === 'ok' ? (g.good ? 'ok' : 'weak') : g.state; }
  const hud = $('gps-chip');
  if (hud) { hud.textContent = g.short; hud.dataset.state = g.state === 'ok' ? (g.good ? 'ok' : 'weak') : g.state; }
}
onGeo(() => { myPos = getPos(); renderGps(); });
setInterval(() => {
  myPos = getPos();
  if (session && myPos) session.send({ t: 'pos', lat: myPos.lat, lon: myPos.lon, acc: myPos.acc });
  renderGps();
}, 1000);

$('btn-start').onclick = async () => {
  if (!session?.isHost) return;
  unlockAudio();
  const g = session.game;
  g.setSettings({ mode: $('set-mode').value, duration: +$('set-duration').value, zone: +$('set-zone').value, hp: +$('set-hp').value, hide: +$('set-hide').value });
  const team = isTeamMode(g.s);
  let center = null;
  if (team || g.s.settings.zone > 0) {
    $('btn-start').disabled = true; $('btn-start').textContent = 'Position GPS…';
    center = await getPosition(12000);
    if (!center && !team) toast('GPS indisponible : la partie se joue sans zone.', 3000);
  }
  const problem = g.startProblem(center);
  if (problem || !g.start(center)) { $('lobby-error').textContent = problem || 'Impossible de lancer la partie.'; renderLobby(); }
};

$('btn-leave').onclick = () => { session?.close(); session = null; state = null; show('home'); };

// ---------- Scan d'une tenue ----------
// On vise un joueur : le jeu relève les couleurs de son haut et de son bas sur
// plusieurs images et en tire la signature qui servira à le reconnaître.
const SCAN_FRAMES = 6;
let scanTimer = 0, scanned = null;
$('btn-scan').onclick = async () => {
  try { await ensureCamera(); } catch (err) { $('lobby-error').textContent = err.message; return; }
  const sv = $('scan-video'); sv.srcObject = stream; sv.play().catch(() => {});
  const sel = $('scan-target');
  sel.innerHTML = Object.entries(state.players).map(([id, p]) => `<option value="${esc(id)}">${esc(p.name)}${id === myId() ? ' (moi)' : ''}</option>`).join('');
  // Par défaut, le premier joueur dont la tenue manque (on scanne rarement soi-même).
  sel.value = Object.keys(state.players).find((id) => id !== myId() && !state.players[id].sig) || myId();
  scanned = null; $('btn-scan-ok').disabled = true; $('scan-progress').style.width = '0%';
  $('scan-preview').innerHTML = '<i class="none"></i><i class="none"></i>';
  show('scan');
  resetTracking();
  initVision().catch(() => {});
  scanTimer = setInterval(() => {
    const status = $('scan-status');
    if (!visionReady()) { status.textContent = 'Chargement de la détection…'; return; }
    const o = sv.readyState >= 2 ? scanOutfit(sv) : null;
    if (!o) { status.textContent = 'Personne en vue. Recule pour cadrer le joueur de la tête aux genoux.'; return; }
    $('scan-preview').innerHTML = `<i style="background:${css(o.top)}"></i><i ${o.bottom ? `style="background:${css(o.bottom)}"` : 'class="none"'}></i>`;
    $('scan-progress').style.width = `${Math.min(100, Math.round(o.samples / SCAN_FRAMES * 100))}%`;
    if (o.samples < SCAN_FRAMES) { status.textContent = 'Analyse de la tenue… ne bouge pas'; return; }
    scanned = o; $('btn-scan-ok').disabled = false;
    status.textContent = o.bottom ? 'Tenue relevée. Tu peux valider.' : 'Haut relevé. Recule un peu pour voir aussi le bas, ou valide.';
  }, 160);
};
function closeScan() { clearInterval(scanTimer); $('scan-video').srcObject = null; resetTracking(); show('lobby'); }
$('btn-scan-ok').onclick = () => {
  if (scanned) {
    const target = $('scan-target').value;
    const outfit = { top: scanned.top, bottom: scanned.bottom, sig: { top: packSig(scanned.sig.top), bottom: packSig(scanned.sig.bottom) } };
    if (target === myId()) { me.outfit = outfit; store.set('outfit', outfit); renderColors(); }
    session?.send({ t: 'outfit', target, ...outfit });
    toast(`Tenue de ${state.players[target]?.name ?? '?'} enregistrée`);
  }
  closeScan();
};
$('btn-scan-cancel').onclick = closeScan;

// ---------- Réception de l'état ----------
function onState(s) {
  if (!s) return;
  const prev = local.phase;
  state = s;
  local.clockOffset = s.now - Date.now();
  local.phase = s.phase;
  if (s.phase === 'lobby') {
    if (prev !== 'lobby') { leaveGame(); show('lobby'); }
    renderLobby();
  } else if (s.phase === 'countdown' || s.phase === 'playing') {
    if (!local.inGame && myPlayer()) startGame();
    if (prev === 'countdown' && s.phase === 'playing') { play('go'); buzz(200); }
    renderHud();
  } else if (s.phase === 'ended') {
    if (prev !== 'ended') showEnd();
  }
}

function onEvent(ev) {
  const id = myId(), P = state?.players || {};
  const nm = (pid) => esc(P[pid]?.name ?? '?');
  if (ev.e === 'hurt') {
    if (ev.victim === id) {
      const f = $('damage-flash'); f.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
      play('hurt'); buzz(ev.cause === 'zone' || ev.cause === 'storm' ? 40 : 120);
      if (ev.cause === 'zone') toast('Tu es hors zone ! Reviens vers le centre.', 1500);
      local.healStart = 0;
    }
  } else if (ev.e === 'kill') {
    const cause = { zone: 'la zone', storm: 'la tempête', left: 'déconnexion' }[ev.cause];
    const line = document.createElement('div');
    line.innerHTML = ev.killer
      ? `<span class="k">${nm(ev.killer)}</span><span class="x${ev.head ? ' head' : ''}">${ev.head ? 'TÊTE' : '›'}</span><span class="v">${nm(ev.victim)}</span>`
      : `<span class="v">${nm(ev.victim)}</span><span class="x">›</span><span class="v">${cause || '?'}</span>`;
    $('killfeed').prepend(line); setTimeout(() => line.remove(), 6000);
    if (ev.killer === id) {
      play('kill'); buzz([60, 40, 60]); flashHit('kill');
      toast(`${P[ev.victim]?.name ?? '?'} éliminé · bouclier, munitions et soin récupérés`);
      addAmmo(RULES.killAmmo);
    }
    if (ev.victim === id) {
      play('dead'); buzz(600);
      $('dead-by').textContent = ev.killer ? `par ${P[ev.killer]?.name ?? '?'}` : `par ${cause || '?'}`;
    }
  } else if (ev.e === 'flag') {
    const myTeam = myPlayer()?.team;
    const fl = `<span class="v" style="color:${teamCss(ev.team)}">drapeau ${TEAMS[ev.team].name}</span>`;
    const by = ev.by ? `<span class="k">${nm(ev.by)}</span>` : '';
    const verb = { take: 'prend le', drop: 'lâche le', capture: 'capture le', return: 'ramène le' }[ev.act];
    const line = document.createElement('div');
    line.innerHTML = ev.by ? `${by}<span class="v">${verb}</span>${fl}` : `${fl}<span class="v">retourne à sa base</span>`;
    $('killfeed').prepend(line); setTimeout(() => line.remove(), 6000);
    if (ev.act === 'take' && ev.by === id) { toast('Tu as le drapeau ! Ramène-le à ta base.', 3500); play('supply'); buzz([80, 50, 80]); }
    else if (ev.act === 'take' && ev.team === myTeam) { toast('Ton drapeau a été volé !', 2500); play('beep'); buzz(150); }
    else if (ev.act === 'capture') {
      const scorer = 1 - ev.team;
      toast(`${teamName(scorer)} marque !`, 2500);
      play(scorer === myTeam ? 'win' : 'dead'); buzz(scorer === myTeam ? [60, 40, 60, 40, 120] : 300);
    } else if (ev.act === 'return' && ev.team === myTeam) { play('supply'); }
  } else if (ev.e === 'hill') {
    const myTeam = myPlayer()?.team;
    if (ev.contested) { toast('Colline contestée', 1500); play('beep'); }
    else if (ev.team >= 0) { toast(ev.team === myTeam ? 'Ton équipe tient la colline' : `${teamName(ev.team)} prend la colline`, 1800); play(ev.team === myTeam ? 'supply' : 'beep'); }
  } else if (ev.e === 'respawn' && ev.id === id) {
    respawnLocal();
  } else if (ev.e === 'supply') {
    if (myPlayer()?.alive) { addAmmo(RULES.supplyAmmo); play('supply'); toast('Ravitaillement · munitions et 1 kit de soin'); }
  } else if (ev.e === 'heal' && ev.id === id) {
    play('heal');
  } else if (ev.e === 'radar') {
    if (ev.id === id) {
      play('radar'); buzz(40);
      toast(`Radar actif · ennemis visibles ${Math.round(RULES.radarTime / 1000)} s`, 1800);
    } else if (myPlayer()?.alive) {
      const mine = myPlayer(), ally = mine.team != null && P[ev.id]?.team === mine.team;
      if (!ally) { play('radar'); buzz([30, 60, 30]); toast(`${P[ev.id]?.name ?? '?'} a lancé un radar : tu es repéré !`, 2200); }
    }
  }
}

// Retour en jeu après une élimination (modes à objectif) : chargeurs pleins.
function respawnLocal() {
  for (const [k, w] of Object.entries(WEAPONS)) { local.ammo[k] = w.mag; local.reserve[k] = Math.max(local.reserve[k], w.reserve); }
  local.reloading = false; weaponView?.setReloading(false);
  renderAmmo(); play('go'); buzz(150); toast('De retour en jeu !', 1500);
}

function addAmmo(pack) {
  for (const [w, n] of Object.entries(pack)) local.reserve[w] = Math.min(WEAPONS[w].reserve * 2, local.reserve[w] + n);
  renderAmmo();
}

// ---------- Partie ----------
async function startGame() {
  local.inGame = true;
  local.weapon = 'rifle'; local.aiming = false; local.firing = false; local.reloading = false;
  local.lastShot = 0; local.healStart = 0; local.bodies = []; local.score = 0; local.lastCount = null;
  for (const [k, w] of Object.entries(WEAPONS)) { local.ammo[k] = w.mag; local.reserve[k] = training ? Infinity : w.reserve; }
  document.body.classList.add('in-game');
  document.body.classList.toggle('training', training);
  document.body.classList.remove('dead', 'low-hp', 'aiming', 'scoped');
  $('stage').classList.remove('hidden');
  $('killfeed').innerHTML = '';
  $('tap-hint').classList.remove('gone');
  $('dead-overlay').classList.add('hidden');
  $('dead-note').textContent = 'Tu peux regarder la suite de la partie.';
  $('countdown').querySelector('small').textContent = teamMode() ? 'Rejoins ta base' : 'Cachez-vous';
  for (const s of SCREENS) $('screen-' + s).classList.add('hidden');
  weaponView ||= createWeaponView($('weapon-canvas'));
  weaponView.setReloading(false);
  applyWeapon(); renderHud(); keepAwake();
  requestAnimationFrame(loop);

  if (local.fakeBodies) return; // mode démo : pas de caméra
  try {
    await ensureCamera();
    if (!visionReady()) { toast('Chargement de la détection des corps…', 15000); await initVision(); toast('Détection prête !', 1200); }
  } catch (err) {
    toast(err.message || 'Erreur de chargement de la détection.', 8000);
  }
  if (session) startGeo();
}

function leaveGame() {
  if (!local.inGame) return;
  local.inGame = false; local.firing = false;
  document.body.classList.remove('in-game', 'dead', 'low-hp', 'aiming', 'scoped');
  $('stage').classList.add('hidden');
  $('view').style.transform = '';
  wakeLock?.release?.().catch(() => {});
}

$('btn-quit').onclick = () => {
  if (Date.now() - quitArmed > 2500) { quitArmed = Date.now(); toast('Appuie encore une fois pour quitter la partie.'); return; }
  leaveGame();
  if (training) { training = false; state = null; } else { session?.close(); session = null; state = null; }
  local.phase = null;
  show('home');
};

const canPlay = () => local.inGame && state?.phase === 'playing' && myPlayer()?.alive;

// ---------- Armes ----------
function applyWeapon() {
  const w = WEAPONS[local.weapon];
  weaponView?.setWeapon(local.weapon);
  $('weapon-name').textContent = w.name;
  applyAim(); renderAmmo();
}

function applyAim() {
  const w = WEAPONS[local.weapon];
  document.body.classList.toggle('aiming', local.aiming);
  document.body.classList.toggle('scoped', local.aiming && w.scope);
  $('scope').classList.toggle('hidden', !(local.aiming && w.scope));
  $('btn-aim').classList.toggle('active', local.aiming);
  $('view').style.transform = local.aiming ? `scale(${w.zoom})` : '';
  weaponView?.setAim(local.aiming, local.aiming && w.scope);
}

function renderAmmo() {
  const w = WEAPONS[local.weapon], res = local.reserve[local.weapon];
  $('ammo-cur').textContent = local.ammo[local.weapon];
  $('ammo-res').textContent = res === Infinity ? '∞' : res;
  $('ammo').classList.toggle('empty', local.ammo[local.weapon] === 0);
  void w;
}

function startReload() {
  const k = local.weapon, w = WEAPONS[k];
  if (local.reloading || local.ammo[k] >= w.mag || local.reserve[k] <= 0 || !canPlay()) return;
  local.reloading = true; local.reloadStart = performance.now(); local.reloadUntil = local.reloadStart + w.reload;
  local.healStart = 0;
  weaponView?.setReloading(true); play('reload', k);
  if (local.aiming && w.scope) { local.aiming = false; applyAim(); }
}

function finishReload() {
  const k = local.weapon, w = WEAPONS[k];
  const n = Math.min(w.mag - local.ammo[k], local.reserve[k]);
  local.ammo[k] += n; local.reserve[k] -= n;
  local.reloading = false;
  weaponView?.setReloading(false); play('reloadEnd', k); renderAmmo();
}

function switchWeapon() {
  if (!local.inGame) return;
  local.reloading = false; weaponView?.setReloading(false);
  local.aiming = false; local.healStart = 0;
  local.weapon = WEAPON_ORDER[(WEAPON_ORDER.indexOf(local.weapon) + 1) % WEAPON_ORDER.length];
  weaponView?.swap(); play('swap');
  applyWeapon();
  local.lastShot = performance.now() - WEAPONS[local.weapon].rate + 300; // court délai après changement
}

function restartAnim(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

function flashHit(kind) {
  const h = $('hitmarker');
  h.classList.toggle('head', kind === 'head'); h.classList.toggle('kill', kind === 'kill');
  restartAnim(h, 'on');
}

function floater(text, head) {
  const f = document.createElement('div');
  f.className = 'floater' + (head ? ' head' : ''); f.textContent = text;
  f.style.setProperty('--dx', `${Math.round(Math.random() * 60 - 10)}px`);
  $('floaters').appendChild(f); setTimeout(() => f.remove(), 800);
}

function tryFire() {
  if (!canPlay()) return;
  const now = performance.now(), k = local.weapon, w = WEAPONS[k];
  if (local.reloading || now - local.lastShot < w.rate) return;
  if (local.ammo[k] <= 0) {
    local.lastShot = now; play('empty');
    if (local.reserve[k] > 0) startReload(); else toast('Plus de munitions : change d\'arme !', 1200);
    return;
  }
  local.lastShot = now; local.healStart = 0;
  local.ammo[k]--; renderAmmo();
  $('tap-hint').classList.add('gone');
  play(w.sound); buzz(w.scope ? 80 : 25);
  weaponView?.fire(w.scope ? 1.5 : w.auto ? 0.6 : 1);
  const ch = $('crosshair'); ch.classList.add('kick'); setTimeout(() => ch.classList.remove('kick'), 90);

  const { w: vw, h: vh } = local.frame;
  const spread = (local.aiming ? (w.scope ? 0 : w.spread * 0.5) : w.spread) * vh;
  const ang = Math.random() * Math.PI * 2, rad = Math.sqrt(Math.random()) * spread;
  const hit = hitTest(local.bodies, vw / 2 + Math.cos(ang) * rad, vh / 2 + Math.sin(ang) * rad, vh * DETECTION.aimAssist);
  if (hit) {
    const head = hit.zone === 'head';
    const dmg = Math.round(w.dmg * HIT_MULT[hit.zone]);
    if (!training && isAlly(hit.body.playerId)) {
      toast(`${state.players[hit.body.playerId].name} est ton allié`, 1000);
      if (local.ammo[k] === 0) startReload();
      return;
    }
    if (training) {
      local.score += dmg; $('kill-count').textContent = local.score;
    } else if (hit.body.playerId) {
      session.send({ t: 'hit', target: hit.body.playerId, dmg, head, weapon: k });
    } else {
      toast('Joueur non reconnu : sa tenue ne correspond à personne.', 1200);
      if (local.ammo[k] === 0) startReload();
      return;
    }
    flashHit(head ? 'head' : ''); play(head ? 'head' : 'hit'); floater(dmg, head);
  }
  if (local.ammo[k] === 0) startReload();
}

// Tir : toucher l'écran n'importe où (hors boutons). Rester appuyé = tir auto.
const stage = $('stage');
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  e.preventDefault();
  unlockAudio();
  local.firing = true; tryFire();
});
for (const evName of ['pointerup', 'pointercancel', 'pointerleave']) stage.addEventListener(evName, () => { local.firing = false; });
stage.addEventListener('contextmenu', (e) => e.preventDefault());

$('btn-reload').onclick = startReload;
$('btn-switch').onclick = switchWeapon;
$('btn-aim').onclick = () => { if (local.reloading && WEAPONS[local.weapon].scope) return; local.aiming = !local.aiming; applyAim(); };
$('btn-radar').onclick = () => {
  const p = myPlayer();
  if (!canPlay() || training) return;
  if (radarLeft() > 0) return;
  if (!(p.radar > 0)) return toast('Plus de radar. Élimine un joueur ou attends le ravitaillement.', 1600);
  if (!myPos) return toast(`${geoStatus().text}. Le radar a besoin de ta position.`, 2400);
  session.send({ t: 'radar' });
};

// Fraction restante du scan radar en cours (0 = aucun).
function radarLeft() {
  const p = myPlayer();
  if (!p?.radarUntil || !p.alive) return 0;
  return Math.max(0, Math.min(1, (p.radarUntil - hostNow()) / RULES.radarTime));
}

$('btn-heal').onclick = () => {
  const p = myPlayer();
  if (!canPlay() || training || local.healStart) return;
  if (p.heals <= 0) return toast('Plus de kit de soin.', 1200);
  if (p.hp >= state.settings.hp) return toast('Tu as déjà tous tes PV.', 1200);
  local.healStart = performance.now();
};

// ---------- HUD ----------
function fmtTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderHud() {
  const p = myPlayer(); if (!p || !local.inGame) return;
  const maxHp = state.settings.hp;
  $('hp-fill').style.width = `${(p.hp / maxHp) * 100}%`;
  $('hp-text').textContent = Math.ceil(p.hp);
  $('shield-fill').style.width = `${(p.shield / RULES.shieldMax) * 100}%`;
  $('heal-count').textContent = p.heals;
  $('btn-heal').classList.toggle('hidden', training);
  $('btn-radar').classList.toggle('hidden', training);
  $('radar-count').textContent = p.radar ?? 0;
  $('btn-radar').classList.toggle('empty', !(p.radar > 0));
  $('shield-text').textContent = p.shield > 0 ? `+${Math.ceil(p.shield)}` : '';
  const located = !training && myPos && getHeading() !== null;
  $('player-tag').innerHTML = `${outfitHtml(p)}${esc(p.name)}${located ? '<svg viewBox="0 0 24 24"><use href="#i-compass"/></svg>' : ''}`;
  if (training) {
    $('alive-count').textContent = ''; $('alive-label').textContent = 'Entraînement';
    $('kill-count').textContent = local.score; $('kill-label').textContent = 'pts';
  } else if (teamMode()) {
    const sc = state.score || [0, 0], mine = p.team ? 1 : 0;
    $('alive-count').innerHTML = `<span style="color:${teamCss(mine)}">${sc[mine]}</span><i>–</i><span style="color:${teamCss(1 - mine)}">${sc[1 - mine]}</span>`;
    $('alive-label').textContent = `/ ${state.flags ? OBJ.flagCaptures : OBJ.hillTarget}`;
    $('kill-count').textContent = p.kills; $('kill-label').textContent = p.kills > 1 ? 'kills' : 'kill';
  } else {
    $('alive-count').textContent = Object.values(state.players).filter((q) => q.alive).length; $('alive-label').textContent = 'en vie';
    $('kill-count').textContent = p.kills; $('kill-label').textContent = p.kills > 1 ? 'kills' : 'kill';
  }
  $('player-tag').style.setProperty('--team', teamMode() ? teamCss(p.team) : 'transparent');
  document.body.classList.toggle('carrier', !!state.flags?.some((f) => f.carrier === myId()));
  document.body.classList.toggle('dead', !p.alive);
  document.body.classList.toggle('low-hp', p.alive && p.hp <= maxHp * 0.3);
  $('dead-overlay').classList.toggle('hidden', p.alive);
  if (!p.alive && local.aiming) { local.aiming = false; applyAim(); }
}

function renderClock() {
  const zi = $('zone-info'), now = hostNow();
  const cd = $('countdown');
  if (state.phase === 'countdown') {
    const n = Math.max(1, Math.ceil((state.t0 - now) / 1000));
    cd.classList.remove('hidden');
    if (n !== local.lastCount) { local.lastCount = n; $('countdown-num').textContent = n; if (n <= 5) play('beep'); }
  } else cd.classList.add('hidden');

  if (training) { zi.textContent = 'Vise un corps'; return; }
  renderObjective(now);
  let danger = false, text;
  if (state.phase === 'countdown') text = `Début dans ${fmtTime(state.t0 - now)}`;
  else if (teamMode()) {
    text = `${MODES[state.settings.mode].short} · ${fmtTime(state.endAt - now)}`;
    danger = state.endAt - now < 30000;
  } else if (now >= state.stormAt) { text = 'Tempête · tout le monde perd des PV'; danger = true; }
  else {
    text = fmtTime(state.stormAt - now);
    if (state.zone) {
      const r = zoneRadius(state, now);
      if (myPos) {
        const edge = r - distanceM(myPos, state.zone);
        if (edge < 0) { text += ` · Hors zone, ${Math.round(-edge)} m`; danger = true; }
        else text += ` · bord à ${Math.round(edge)} m`;
      } else text += ` · zone ${Math.round(r)} m`;
    }
  }
  zi.textContent = text; zi.classList.toggle('danger', danger);
  const me_ = myPlayer();
  if (teamMode() && me_ && !me_.alive) {
    $('dead-note').textContent = me_.respawnAt ? `Retour en jeu dans ${Math.max(0, Math.ceil((me_.respawnAt - now) / 1000))} s` : '';
  }
}

// Bandeau d'objectif : flèche (GPS + boussole) et distance vers le point à rejoindre.
function objectiveTarget() {
  const p = myPlayer(), me_ = myId(), P = state.players;
  if (!p) return null;
  const mine = p.team ? 1 : 0;
  if (state.flags) {
    const own = state.flags[mine], foe = state.flags[1 - mine];
    let alert = null;
    if (own.state === 'carried') alert = `${P[own.carrier]?.name ?? '?'} a volé ton drapeau !`;
    else if (own.state === 'dropped') alert = 'Ton drapeau est au sol : touche-le pour le ramener';
    if (foe.carrier === me_) {
      return { pt: own.base, r: OBJ.flagRadius, icon: 'flag', color: teamCss(mine), text: 'Ramène le drapeau à ta base', alert: own.state !== 'base' ? 'Ton drapeau doit être à ta base pour marquer' : null };
    }
    if (foe.carrier) return { pt: foe.at, r: OBJ.flagRadius, icon: 'flag', color: teamCss(mine), text: `Escorte ${P[foe.carrier]?.name ?? '?'}`, alert };
    return { pt: foe.at, r: OBJ.flagRadius, icon: 'flag', color: teamCss(1 - mine), text: foe.state === 'dropped' ? 'Drapeau ennemi au sol' : 'Drapeau ennemi', alert };
  }
  if (state.hill) {
    const h = state.hill;
    const text = h.contested ? 'Colline contestée' : h.owner < 0 ? 'Colline libre' : h.owner === mine ? 'Colline tenue par ton équipe' : `Colline tenue par l'équipe ${TEAMS[h.owner].fem}`;
    return { pt: h, r: h.r, icon: 'hill', color: h.owner >= 0 ? teamCss(h.owner) : '#fff', text, alert: null };
  }
  return null;
}

function renderObjective() {
  const box = $('objective'), al = $('obj-alert');
  const o = teamMode() && myPlayer()?.alive ? objectiveTarget() : null;
  box.classList.toggle('hidden', !o);
  al.classList.toggle('hidden', !o?.alert);
  if (!o) return;
  if (o.alert) al.textContent = o.alert;
  const pos = myPos, heading = getHeading();
  const dist = pos ? distanceM(pos, o.pt) : null;
  const arrow = $('obj-arrow');
  const on = dist !== null && dist <= o.r;
  arrow.classList.toggle('hidden', !pos || heading === null || on);
  if (pos && heading !== null) arrow.style.transform = `rotate(${bearingDeg(pos, o.pt) - heading}deg)`;
  $('obj-icon').innerHTML = `<use href="#i-${o.icon}"/>`;
  box.style.setProperty('--obj', o.color);
  box.classList.toggle('on', on);
  $('obj-text').textContent = `${o.text} · ${dist === null ? 'GPS…' : on ? 'sur place' : `${Math.round(dist)} m`}`;
}

function renderProgress(now) {
  const box = $('progress');
  let frac = -1, text = '';
  if (local.reloading) { frac = (now - local.reloadStart) / (local.reloadUntil - local.reloadStart); text = 'Rechargement…'; }
  else if (local.healStart) { frac = (now - local.healStart) / RULES.healTime; text = 'Soin… ne tire pas'; }
  box.classList.toggle('hidden', frac < 0);
  if (frac >= 0) { $('progress-fill').style.width = `${Math.min(1, frac) * 100}%`; $('progress-text').textContent = text; }
}

// ---------- Boucle de jeu ----------
function identify(bodies) {
  if (training) { for (const b of bodies) b.playerId = 'dummy'; return; }
  const id = myId();
  // GPS + boussole : où se trouve chaque adversaire par rapport à moi ?
  const heading = getHeading();
  const located = myPos && heading !== null;
  const now = hostNow();
  const cands = Object.entries(state.players).filter(([pid, p]) => pid !== id && p.alive).map(([pid, p]) => {
    // Position trop ancienne : on ne s'y fie pas.
    const pos = located && state.pos?.[pid] && now - (state.pos[pid].t ?? now) < 12000 ? state.pos[pid] : null;
    return {
      id: pid, sig: p.sig ? { top: unpackSig(p.sig.top), bottom: unpackSig(p.sig.bottom) } : null,
      bearing: pos ? bearingDeg(myPos, pos) : null, dist: pos ? distanceM(myPos, pos) : 0,
      acc: pos ? Math.hypot(myPos.acc || 10, pos.acc || 10) : 0,
    };
  });
  for (const b of bodies) {
    if (b.fixedId !== undefined) { b.playerId = b.fixedId; continue; }
    // Direction dans laquelle on voit ce corps : cap de la caméra + décalage dans l'image.
    const aim = located ? (heading + (((b.sh.x + b.hip.x) / 2) / local.frame.w - 0.5) * CAMERA_HFOV + 360) % 360 : null;
    // Corps non revu sur cette image : on garde l'identité déjà votée.
    const seen = b.stale ? null : matchPlayer(b, cands, OUTFIT_MATCH_MAX, aim)?.id ?? null;
    const voted = voteIdentity(b, seen);
    b.playerId = voted && state.players[voted]?.alive ? voted : seen;
    if (b.track) b.track.pid = b.playerId;
  }
}

function drawOverlay() {
  const W = stage.clientWidth, H = stage.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (overlay.width !== Math.round(W * dpr) || overlay.height !== Math.round(H * dpr)) { overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr); }
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, W, H);
  const { w: vw, h: vh } = local.frame;
  const sc = Math.max(W / vw, H / vh), ox = (W - vw * sc) / 2, oy = (H - vh * sc) / 2;
  const zoom = local.aiming ? WEAPONS[local.weapon].zoom : 1;
  octx.lineWidth = 3 / zoom; octx.lineJoin = 'round';
  octx.font = `700 ${17 / zoom}px "Barlow Condensed", system-ui, sans-serif`; octx.textAlign = 'center';
  for (const b of local.bodies) {
    const p = b.playerId && state.players[b.playerId];
    const col = training ? '#ffb020' : p ? (teamMode() ? teamCss(p.team) : css(p.color)) : 'rgba(255,255,255,.55)';
    const x0 = b.box.x0 * sc + ox, y0 = b.box.y0 * sc + oy, x1 = b.box.x1 * sc + ox, y1 = b.box.y1 * sc + oy;
    const c = Math.min(22, (x1 - x0) / 3, (y1 - y0) / 3);
    octx.strokeStyle = col; octx.shadowColor = '#000'; octx.shadowBlur = 4;
    octx.beginPath();
    octx.moveTo(x0, y0 + c); octx.lineTo(x0, y0); octx.lineTo(x0 + c, y0);
    octx.moveTo(x1 - c, y0); octx.lineTo(x1, y0); octx.lineTo(x1, y0 + c);
    octx.moveTo(x1, y1 - c); octx.lineTo(x1, y1); octx.lineTo(x1 - c, y1);
    octx.moveTo(x0 + c, y1); octx.lineTo(x0, y1); octx.lineTo(x0, y1 - c);
    octx.stroke();
    const label = training ? 'Cible' : p ? (isAlly(b.playerId) ? `Allié · ${p.name}` : p.name) : '?';
    if (p && state.flags?.some((f) => f.carrier === b.playerId)) {
      // Porteur de drapeau : petit fanion au-dessus du cadre.
      const fx = (x0 + x1) / 2 + 4, fy = y0 - 30 / zoom;
      octx.fillStyle = teamCss(1 - p.team); octx.fillRect(fx, fy - 12 / zoom, 14 / zoom, 9 / zoom);
      octx.fillStyle = '#fff'; octx.fillRect(fx - 2 / zoom, fy - 12 / zoom, 2 / zoom, 18 / zoom);
    }
    octx.fillStyle = col; octx.fillText(label, (x0 + x1) / 2, y0 - 8 / zoom);
    octx.shadowBlur = 0;
  }
  if (!training && radarLeft() > 0) {
    octx.translate(ox, oy);
    drawRadarMarkers(octx, { state, myId: myId(), myPos, heading: getHeading(), viewW: vw * sc, viewH: vh * sc, fov: CAMERA_HFOV, zoom, skip: new Set(local.bodies.map((b) => b.playerId).filter(Boolean)) });
  }
}

function renderRadar(now) {
  const scan = training ? 0 : radarLeft();
  const btn = $('btn-radar');
  btn.classList.toggle('active', scan > 0);
  $('radar-label').textContent = scan > 0 ? `${Math.ceil(scan * RULES.radarTime / 1000)} s` : 'Radar';
  drawMinimap($('minimap'), { state, myId: myId(), myPos: training ? null : myPos, heading: getHeading(), scan, now: hostNow(), marks: mapMarks() });
  void now;
}

// Repères fixes affichés sur la minimap (objectifs des modes de jeu) :
// liste de { lat, lon, color, label }.
function mapMarks() {
  const marks = [];
  if (!teamMode()) return marks;
  state.flags?.forEach((f, t) => {
    marks.push({ lat: f.at.lat, lon: f.at.lon, color: teamCss(t), label: 'D' });
    // Drapeau absent de sa base : la base reste indiquée, c'est là qu'on marque.
    if (f.state !== 'base') marks.push({ lat: f.base.lat, lon: f.base.lon, color: teamCss(t), label: 'B' });
  });
  if (state.hill) marks.push({ lat: state.hill.lat, lon: state.hill.lon, color: state.hill.owner >= 0 ? teamCss(state.hill.owner) : '#ffffff', label: 'C' });
  return marks;
}

function loop(now) {
  if (!local.inGame) return;
  requestAnimationFrame(loop);
  if (!state) return;

  if (local.fakeBodies) {
    local.bodies = local.fakeBodies; identify(local.bodies);
  } else if (visionReady() && video.readyState >= 2) {
    const ang = getAngles();
    if (now - local.lastDetect >= 45) {
      local.lastDetect = now;
      local.frame = { w: video.videoWidth, h: video.videoHeight };
      local.bodies = detect(video, { scoped: local.aiming && WEAPONS[local.weapon].scope, ang }); identify(local.bodies);
    } else {
      // Entre deux analyses, les cadres suivent les mouvements de la caméra.
      local.bodies = currentBodies(ang);
    }
  }

  // Cible sous le viseur
  const aim = hitTest(local.bodies, local.frame.w / 2, local.frame.h / 2, local.frame.h * DETECTION.aimAssist);
  const tp = aim?.body.playerId && state.players[aim.body.playerId];
  const ally = !training && tp && isAlly(aim.body.playerId);
  $('crosshair').classList.toggle('on-target', !!aim && (training || !!tp) && !ally);
  $('crosshair').classList.toggle('on-ally', !!ally);
  const label = $('target-label');
  if (aim && (training || tp)) {
    label.textContent = training ? 'Cible' : ally ? `Allié · ${tp.name}` : tp.name;
    label.style.color = training ? '#ffb020' : teamMode() ? teamCss(tp.team) : css(tp.color);
  } else label.textContent = '';

  if (local.firing && WEAPONS[local.weapon].auto) tryFire();
  if (local.reloading && now >= local.reloadUntil) finishReload();
  if (local.healStart && now - local.healStart >= RULES.healTime) { local.healStart = 0; session?.send({ t: 'heal' }); }
  if (local.healStart && !canPlay()) local.healStart = 0;

  renderProgress(now); renderClock(); drawOverlay(); renderRadar(now);
  weaponView?.setVisible(!!myPlayer()?.alive);
  weaponView?.update(now);
}

// ---------- Fin de partie ----------
function showEnd() {
  if (teamMode()) { showTeamEnd(); return; }
  leaveGame();
  const id = myId(), win = state.winner === id;
  const t = $('end-title'); t.textContent = win ? 'Victoire' : 'Défaite'; t.classList.toggle('win', win);
  $('end-sub').textContent = win ? 'Tu es le dernier en vie.' : `${state.players[state.winner]?.name ?? '?'} remporte la partie.`;
  play(win ? 'win' : 'dead');
  const rows = Object.entries(state.players).sort((a, b) => (a[1].place || 99) - (b[1].place || 99));
  $('end-ranking').innerHTML = rows.map(([pid, p]) => `<li class="${pid === id ? 'me' : ''}"><span class="place">${p.place || '-'}</span>${outfitHtml(p)}<b>${esc(p.name)}</b><span class="tag">${p.kills} kill${p.kills > 1 ? 's' : ''} · ${p.dmg} dégâts</span></li>`).join('');
  $('btn-again').disabled = !session?.isHost;
  $('btn-again').textContent = session?.isHost ? 'Retour au salon' : 'En attente de l\'hôte…';
  show('end');
}

function showTeamEnd() {
  leaveGame();
  const id = myId(), mine = myPlayer()?.team ? 1 : 0, wt = state.winTeam, sc = state.score || [0, 0];
  const draw = wt === -1 || wt === null || wt === undefined, win = !draw && wt === mine;
  const t = $('end-title'); t.textContent = draw ? 'Égalité' : win ? 'Victoire' : 'Défaite'; t.classList.toggle('win', win);
  const hi = Math.max(sc[0], sc[1]), lo = Math.min(sc[0], sc[1]);
  $('end-sub').textContent = draw ? `${MODES[state.settings.mode].name} · ${sc[0]} partout.` : `${MODES[state.settings.mode].name} · l'${teamName(wt).toLowerCase()} gagne ${hi} à ${lo}.`;
  play(win ? 'win' : 'dead');
  const ctf = !!state.flags;
  const obj = (p) => (ctf ? p.caps : p.hillTime);
  const rows = Object.entries(state.players).sort((a, b) => (a[1].team === wt ? -1 : 0) - (b[1].team === wt ? -1 : 0) || a[1].team - b[1].team || obj(b[1]) - obj(a[1]) || b[1].kills - a[1].kills);
  $('end-ranking').innerHTML = rows.map(([pid, p]) => {
    const o = ctf ? `${p.caps} capture${p.caps > 1 ? 's' : ''}` : `${p.hillTime} s sur la colline`;
    return `<li class="${pid === id ? 'me' : ''}"><span class="team-dot" style="background:${teamCss(p.team)}"></span>${outfitHtml(p)}<b>${esc(p.name)}</b><span class="tag">${o} · ${p.kills} kill${p.kills > 1 ? 's' : ''} · ${p.dmg} dégâts</span></li>`;
  }).join('');
  $('btn-again').disabled = !session?.isHost;
  $('btn-again').textContent = session?.isHost ? 'Retour au salon' : 'En attente de l\'hôte…';
  show('end');
}

$('btn-again').onclick = () => session?.game?.toLobby();
$('btn-end-quit').onclick = () => { session?.close(); session = null; state = null; local.phase = null; show('home'); };

// ---------- Démarrage ----------
if (params.has('demo')) {
  // Mode démo (captures d'écran, test de l'interface sans caméra) : voir js/demo.js
  import('./demo.js').then((m) => m.runDemo(params.get('demo'), {
    local, me, show, startGame, onState, onEvent, enterLobby, tryFire, applyAim, switchWeapon,
    setSession: (s) => { session = s; training = false; },
    setTraining: () => { training = true; },
    setPos: (p) => { fakePos(p); myPos = getPos(); },
  }));
}

console.info(`Lensfire v${VERSION}`);
