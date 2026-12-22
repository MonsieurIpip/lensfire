// Logique de partie, exécutée uniquement sur le téléphone de l'hôte.
// L'hôte fait autorité : PV, bouclier, éliminations, zone et classement.

import { RULES, MAX_PLAYERS, WEAPONS, MODES, OBJ } from './config.js';
import { NO_COLOR, SIG_BINS } from './color.js';

// Signature de tenue reçue du réseau : SIG_BINS entiers entre 0 et 255.
const cleanSig = (a) => (Array.isArray(a) && a.length === SIG_BINS && a.every((x) => Number.isFinite(x) && x >= 0 && x <= 255) && a.some((x) => x > 0) ? a.map((x) => Math.round(x)) : null);

export function distanceM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// Direction de a vers b, en degrés depuis le nord (sens horaire).
export function bearingDeg(a, b) {
  const rad = Math.PI / 180;
  const dLon = (b.lon - a.lon) * rad;
  const y = Math.sin(dLon) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

// Point situé à dNorth mètres au nord et dEast mètres à l'est de p.
export function offsetPos(p, dNorth, dEast) {
  const R = 6371000, rad = Math.PI / 180;
  return { lat: p.lat + (dNorth / R) / rad, lon: p.lon + (dEast / (R * Math.cos(p.lat * rad))) / rad };
}

export const isTeamMode = (s) => !!MODES[s?.settings?.mode]?.teams;

export function zoneRadius(s, now) {
  if (!s.zone) return Infinity;
  const k = Math.max(0, Math.min(1, (now - s.t0) / (s.settings.duration * 1000)));
  return s.zone.r0 - (s.zone.r0 - RULES.zoneMin) * k;
}

const clean = (v, max) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const isColor = (c) => Array.isArray(c) && c.length === 3;
const cleanColor = (c) => (isColor(c) ? c.map((n) => Math.max(0, Math.min(255, Math.round(+n) || 0))) : [200, 200, 200]);

export class HostGame {
  // out(msg, toId) : envoie à un joueur, ou à tous si toId est absent.
  constructor(out) {
    this.out = out;
    this.s = {
      phase: 'lobby',
      settings: { mode: 'br', duration: 300, zone: 150, hp: 100, hide: 20 },
      players: {}, pos: {}, t0: 0, stormAt: 0, endAt: 0, zone: null, winner: null, winTeam: null, now: Date.now(),
      // Points GPS posés dans le salon (drapeaux de chaque équipe, colline).
      points: { flags: [null, null], hill: null },
      score: [0, 0], flags: null, hill: null,
    };
    this.pos = {};
    this.seen = {};
    this.nextSupply = 0;
    this.timer = setInterval(() => this.tick(), 1000);
  }

  destroy() { clearInterval(this.timer); }

  push() { this.s.now = Date.now(); this.s.pos = this.pos; this.out({ t: 'state', s: this.s }); }
  ev(e) { this.out({ t: 'ev', ...e }); }

  join(id, name, isHost = false) {
    if (this.s.players[id]) return true;
    if (this.s.phase !== 'lobby') { this.out({ t: 'reject', reason: 'La partie a déjà commencé.' }, id); return false; }
    if (Object.keys(this.s.players).length >= MAX_PLAYERS) { this.out({ t: 'reject', reason: 'La partie est pleine.' }, id); return false; }
    this.s.players[id] = {
      name: clean(name, 14) || 'Joueur', color: [...NO_COLOR], bottom: null, sig: null, gps: false, host: isHost, team: this.smallerTeam(),
      caps: 0, hillTime: 0, respawnAt: 0,
      hp: this.s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0,
      radar: RULES.radarStart, radarUntil: 0,
    };
    this.seen[id] = Date.now();
    this.push();
    return true;
  }

  smallerTeam() {
    const n = [0, 0];
    for (const p of Object.values(this.s.players)) n[p.team ? 1 : 0]++;
    return n[1] < n[0] ? 1 : 0;
  }

  leave(id) {
    const p = this.s.players[id];
    if (!p) return;
    if (this.s.phase === 'lobby') {
      delete this.s.players[id];
    } else if (p.alive) {
      p.gone = true;
      this.eliminate(id, null, 'left');
    } else {
      p.gone = true;
      p.respawnAt = 0;
    }
    delete this.pos[id]; delete this.seen[id];
    this.push();
  }

  handle(id, m) {
    const p = this.s.players[id];
    if (!p || !m) return;
    this.seen[id] = Date.now();
    switch (m.t) {
      case 'outfit': {
        // Tenue scannée : couleurs dominantes (affichage) et signature (reconnaissance).
        // Un joueur peut scanner la tenue d'un autre.
        const target = this.s.players[m.target] || p;
        const top = cleanSig(m.sig?.top);
        if (this.s.phase === 'lobby' && isColor(m.top) && top) {
          target.color = cleanColor(m.top); target.bottom = isColor(m.bottom) ? cleanColor(m.bottom) : null;
          target.sig = { top, bottom: cleanSig(m.sig?.bottom) };
          this.push();
        }
        break;
      }
      case 'name':
        if (this.s.phase === 'lobby') { p.name = clean(m.name, 14) || p.name; this.push(); }
        break;
      case 'pos':
        if (Number.isFinite(m.lat) && Number.isFinite(m.lon)) {
          const acc = Number.isFinite(m.acc) ? Math.max(1, Math.min(500, m.acc)) : 30;
          this.pos[id] = { lat: m.lat, lon: m.lon, acc, t: Date.now() };
          // Dans le salon, on prévient tout le monde dès qu'un joueur a son GPS.
          if (!p.gps) { p.gps = true; if (this.s.phase === 'lobby') this.push(); }
        }
        break;
      case 'team':
        if (this.s.phase === 'lobby') { p.team = m.team === 1 ? 1 : 0; this.push(); }
        break;
      case 'point':
        // Pose d'un point GPS : drapeau de sa propre équipe, ou colline.
        if (this.s.phase === 'lobby' && Number.isFinite(m.lat) && Number.isFinite(m.lon)) {
          const pt = { lat: m.lat, lon: m.lon };
          if (m.kind === 'flag') this.s.points.flags[p.team ? 1 : 0] = pt;
          else if (m.kind === 'hill') this.s.points.hill = pt;
          this.push();
        }
        break;
      case 'hit': this.onHit(id, m); break;
      case 'heal': this.onHeal(id); break;
      case 'radar': this.onRadar(id); break;
      default: break;
    }
  }

  setSettings(st) {
    if (this.s.phase !== 'lobby') return;
    if (st.mode !== undefined && !MODES[st.mode]) delete st.mode;
    Object.assign(this.s.settings, st);
    this.push();
  }

  // Ce qui manque pour lancer la partie, ou null.
  startProblem(center) {
    const s = this.s, ids = Object.keys(s.players);
    if (ids.length < 2) return 'Il faut au moins 2 joueurs.';
    if (!isTeamMode(s)) return null;
    const mode = s.settings.mode;
    const pts = s.points;
    if (!center && ((mode === 'ctf' && (!pts.flags[0] || !pts.flags[1])) || (mode === 'koth' && !pts.hill))) {
      return 'GPS indisponible : pose les points de l\'objectif ou active la localisation.';
    }
    return null;
  }

  // center : { lat, lon } de l'hôte si la zone GPS est activée, sinon null.
  start(center) {
    const s = this.s;
    const ids = Object.keys(s.players);
    if (s.phase !== 'lobby' || this.startProblem(center)) return false;
    for (const id of ids) {
      Object.assign(s.players[id], { hp: s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0, caps: 0, hillTime: 0, respawnAt: 0, radar: RULES.radarStart, radarUntil: 0 });
    }
    const now = Date.now();
    const team = isTeamMode(s);
    s.t0 = now + s.settings.hide * 1000;
    s.endAt = s.t0 + s.settings.duration * 1000;
    s.zone = !team && center && s.settings.zone > 0 ? { lat: center.lat, lon: center.lon, r0: s.settings.zone } : null;
    s.stormAt = s.endAt + (s.zone ? RULES.stormDelayWithZone : 0);
    s.score = [0, 0]; s.flags = null; s.hill = null;
    if (team) {
      // Équipe vide : on rééquilibre.
      const byTeam = [ids.filter((id) => !s.players[id].team), ids.filter((id) => s.players[id].team)];
      if (!byTeam[0].length) s.players[byTeam[1][0]].team = 0;
      else if (!byTeam[1].length) s.players[byTeam[0][0]].team = 1;
      const pts = s.points;
      if (s.settings.mode === 'ctf') {
        s.flags = [0, 1].map((t) => {
          const base = pts.flags[t] || offsetPos(center, t ? -OBJ.flagSpacing : OBJ.flagSpacing, 0);
          return { base, at: base, state: 'base', carrier: null, droppedAt: 0 };
        });
      } else {
        const c = pts.hill || center;
        s.hill = { lat: c.lat, lon: c.lon, r: OBJ.hillRadius, owner: -1, contested: false };
      }
    }
    s.winner = null; s.winTeam = null;
    s.phase = 'countdown';
    this.nextSupply = s.t0 + RULES.supplyEvery;
    this.push();
    return true;
  }

  toLobby() {
    const s = this.s;
    s.phase = 'lobby'; s.winner = null; s.winTeam = null; s.zone = null;
    s.score = [0, 0]; s.flags = null; s.hill = null;
    for (const [id, p] of Object.entries(s.players)) {
      if (p.gone) delete s.players[id];
      else Object.assign(p, { hp: s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0, caps: 0, hillTime: 0, respawnAt: 0, radar: RULES.radarStart, radarUntil: 0 });
    }
    this.push();
  }

  onHit(from, m) {
    const s = this.s;
    if (s.phase !== 'playing' || from === m.target) return;
    const a = s.players[from], v = s.players[m.target];
    if (!a?.alive || !v?.alive || !WEAPONS[m.weapon]) return;
    if (isTeamMode(s) && a.team === v.team) return; // pas de tir allié
    const amount = Math.max(1, Math.min(RULES.maxDmgPerHit, Math.round(+m.dmg) || 0));
    const dealt = this.damage(m.target, amount, from, m.weapon, !!m.head);
    a.dmg += dealt;
    this.push();
  }

  onHeal(id) {
    const p = this.s.players[id];
    if (this.s.phase !== 'playing' || !p.alive || p.heals <= 0 || p.hp >= this.s.settings.hp) return;
    p.heals--;
    p.hp = Math.min(this.s.settings.hp, p.hp + RULES.healAmount);
    this.ev({ e: 'heal', id });
    this.push();
  }

  // Scan radar : pendant RULES.radarTime, le joueur voit les ennemis.
  // Les joueurs repérés sont prévenus (événement radar).
  onRadar(id) {
    const p = this.s.players[id], now = Date.now();
    if (this.s.phase !== 'playing' || !p.alive || !(p.radar > 0) || p.radarUntil > now) return;
    p.radar--;
    p.radarUntil = now + RULES.radarTime;
    this.ev({ e: 'radar', id, until: p.radarUntil });
    this.push();
  }

  damage(id, amount, from, cause, head) {
    const p = this.s.players[id];
    if (!p?.alive) return 0;
    let left = amount;
    const abs = Math.min(p.shield, left); p.shield -= abs; left -= abs;
    const lost = Math.min(p.hp, left); p.hp -= lost;
    const killed = p.hp <= 0;
    this.ev({ e: 'hurt', victim: id, from, amount: abs + lost, cause, head, killed });
    if (killed) this.eliminate(id, from, cause, head);
    return abs + lost;
  }

  eliminate(id, from, cause, head = false) {
    const s = this.s, p = s.players[id];
    if (!p.alive) return;
    p.alive = false; p.hp = 0; p.shield = 0;
    const team = isTeamMode(s);
    if (team) {
      p.respawnAt = p.gone ? 0 : Date.now() + OBJ.respawn;
      this.dropFlag(id);
    } else {
      p.place = Object.values(s.players).filter((q) => q.alive).length + 1;
    }
    const k = from ? s.players[from] : null;
    if (k && k.alive) {
      k.kills++;
      k.shield = Math.min(RULES.shieldMax, k.shield + RULES.killShield);
      k.heals = Math.min(RULES.healsMax, k.heals + 1);
      k.radar = Math.min(RULES.radarMax, (k.radar || 0) + 1);
    }
    this.ev({ e: 'kill', victim: id, killer: k ? from : null, cause, head });
    if (!team) this.checkEnd(id);
  }

  // Fin de partie dès qu'il reste un seul joueur (lastDead : dernier éliminé,
  // déclaré vainqueur si tout le monde tombe en même temps).
  checkEnd(lastDead) {
    const s = this.s;
    if (s.phase !== 'playing' || isTeamMode(s)) return;
    const alive = Object.keys(s.players).filter((pid) => s.players[pid].alive);
    if (alive.length > 1) return;
    s.winner = alive[0] || lastDead || null;
    if (s.winner) s.players[s.winner].place = 1;
    s.phase = 'ended';
  }

  tick() {
    const s = this.s, now = Date.now();
    // Joueurs qui ne répondent plus (téléphone verrouillé, réseau coupé…).
    for (const [id, p] of Object.entries(s.players)) {
      if (!p.host && !p.gone && now - (this.seen[id] || 0) > 20000) this.leave(id);
    }
    // GPS perdu depuis un moment : on le signale (la dernière position reste connue).
    for (const [id, p] of Object.entries(s.players)) {
      if (p.gps && now - (this.pos[id]?.t || 0) > 20000) p.gps = false;
    }
    if (s.phase === 'countdown' && now >= s.t0) { s.phase = 'playing'; this.checkEnd(null); }
    if (s.phase === 'playing' && isTeamMode(s)) {
      this.tickObjective(now);
    } else if (s.phase === 'playing') {
      const ids = Object.keys(s.players);
      if (s.zone) {
        const r = zoneRadius(s, now);
        for (const id of ids) {
          if (s.phase !== 'playing') break;
          const pos = this.pos[id];
          if (pos && s.players[id].alive && distanceM(pos, s.zone) > r) this.damage(id, RULES.zoneDps, null, 'zone', false);
        }
      }
      if (now >= s.stormAt) {
        for (const id of ids) {
          if (s.phase !== 'playing') break;
          this.damage(id, RULES.stormDps, null, 'storm', false);
        }
      }
      if (s.phase === 'playing') this.supply(now);
    }
    this.push();
  }

  // Ravitaillement périodique des joueurs en vie.
  supply(now) {
    const s = this.s;
    if (now < this.nextSupply) return;
    this.nextSupply = now + RULES.supplyEvery;
    for (const p of Object.values(s.players)) {
      if (!p.alive) continue;
      p.heals = Math.min(RULES.healsMax, p.heals + 1);
      p.radar = Math.min(RULES.radarMax, (p.radar || 0) + 1);
    }
    this.ev({ e: 'supply' });
  }

  // ---------- Modes à objectif ----------
  near(id, pt, r) {
    const pos = this.pos[id];
    return !!(pos && pt && distanceM(pos, pt) <= r);
  }

  endTeams(winTeam) {
    const s = this.s;
    s.winTeam = winTeam;
    s.phase = 'ended';
  }

  dropFlag(id) {
    const s = this.s;
    if (!s.flags) return;
    for (let t = 0; t < 2; t++) {
      const f = s.flags[t];
      if (f.carrier !== id) continue;
      f.carrier = null; f.state = 'dropped'; f.droppedAt = Date.now();
      f.at = this.pos[id] || f.at;
      this.ev({ e: 'flag', act: 'drop', team: t, by: id });
    }
  }

  tickObjective(now) {
    const s = this.s;
    // Réapparition
    for (const [id, p] of Object.entries(s.players)) {
      if (!p.alive && !p.gone && p.respawnAt && now >= p.respawnAt) {
        Object.assign(p, { alive: true, hp: s.settings.hp, shield: RULES.shieldMax, heals: Math.max(p.heals, RULES.healsStart), respawnAt: 0 });
        this.ev({ e: 'respawn', id });
      }
    }
    this.supply(now);
    const alive = Object.keys(s.players).filter((id) => s.players[id].alive);
    if (s.flags) this.tickFlags(now, alive);
    if (s.hill) this.tickHill(alive);
    if (s.phase === 'playing' && now >= s.endAt) {
      this.endTeams(s.score[0] === s.score[1] ? -1 : s.score[0] > s.score[1] ? 0 : 1);
    }
  }

  tickFlags(now, alive) {
    const s = this.s, R = OBJ.flagRadius;
    for (let t = 0; t < 2; t++) {
      const f = s.flags[t];
      if (f.state === 'carried') {
        const c = s.players[f.carrier];
        if (!c?.alive) { this.dropFlag(f.carrier); continue; }
        if (this.pos[f.carrier]) f.at = this.pos[f.carrier];
        // Capture : le porteur atteint sa base alors que son propre drapeau y est.
        const own = s.flags[c.team];
        if (own.state === 'base' && this.near(f.carrier, own.base, R)) {
          s.score[c.team]++; c.caps++;
          this.ev({ e: 'flag', act: 'capture', team: t, by: f.carrier });
          Object.assign(f, { at: f.base, state: 'base', carrier: null, droppedAt: 0 });
          if (s.score[c.team] >= OBJ.flagCaptures) { this.endTeams(c.team); return; }
        }
        continue;
      }
      if (f.state === 'dropped' && now - f.droppedAt > OBJ.flagReturn) {
        Object.assign(f, { at: f.base, state: 'base', droppedAt: 0 });
        this.ev({ e: 'flag', act: 'return', team: t, by: null });
        continue;
      }
      const here = alive.filter((id) => this.near(id, f.at, R));
      if (f.state === 'dropped') {
        const mate = here.find((id) => s.players[id].team === t);
        if (mate) {
          Object.assign(f, { at: f.base, state: 'base', droppedAt: 0 });
          this.ev({ e: 'flag', act: 'return', team: t, by: mate });
          continue;
        }
      }
      const thief = here.find((id) => s.players[id].team !== t);
      if (thief) {
        Object.assign(f, { state: 'carried', carrier: thief, droppedAt: 0 });
        this.ev({ e: 'flag', act: 'take', team: t, by: thief });
      }
    }
  }

  tickHill(alive) {
    const s = this.s, h = s.hill;
    const on = alive.filter((id) => this.near(id, h, h.r));
    const teams = new Set(on.map((id) => s.players[id].team));
    const owner = teams.size === 1 ? [...teams][0] : -1;
    const contested = teams.size > 1;
    if (owner !== h.owner || contested !== h.contested) {
      this.ev({ e: 'hill', team: owner, contested });
      h.owner = owner; h.contested = contested;
    }
    if (owner >= 0) {
      s.score[owner]++;
      for (const id of on) s.players[id].hillTime++;
      if (s.score[owner] >= OBJ.hillTarget) this.endTeams(owner);
    }
  }
}
