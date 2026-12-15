// Logique de partie, exécutée uniquement sur le téléphone de l'hôte.
// L'hôte fait autorité : PV, bouclier, éliminations, zone et classement.

import { RULES, MAX_PLAYERS, WEAPONS } from './config.js';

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
      settings: { duration: 300, zone: 150, hp: 100, hide: 20 },
      players: {}, pos: {}, t0: 0, stormAt: 0, zone: null, winner: null, now: Date.now(),
    };
    this.pos = {};
    this.seen = {};
    this.nextSupply = 0;
    this.timer = setInterval(() => this.tick(), 1000);
  }

  destroy() { clearInterval(this.timer); }

  push() { this.s.now = Date.now(); this.s.pos = this.pos; this.out({ t: 'state', s: this.s }); }
  ev(e) { this.out({ t: 'ev', ...e }); }

  join(id, name, color, isHost = false) {
    if (this.s.players[id]) return true;
    if (this.s.phase !== 'lobby') { this.out({ t: 'reject', reason: 'La partie a déjà commencé.' }, id); return false; }
    if (Object.keys(this.s.players).length >= MAX_PLAYERS) { this.out({ t: 'reject', reason: 'La partie est pleine.' }, id); return false; }
    this.s.players[id] = {
      name: clean(name, 14) || 'Joueur', color: cleanColor(color), bottom: null, host: isHost,
      hp: this.s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0,
      radar: RULES.radarStart, radarUntil: 0,
    };
    this.seen[id] = Date.now();
    this.push();
    return true;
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
    }
    delete this.pos[id]; delete this.seen[id];
    this.push();
  }

  handle(id, m) {
    const p = this.s.players[id];
    if (!p || !m) return;
    this.seen[id] = Date.now();
    switch (m.t) {
      case 'color':
        if (this.s.phase === 'lobby') { p.color = cleanColor(m.color); p.bottom = null; this.push(); }
        break;
      case 'outfit': {
        // Tenue scannée (haut + bas). Un joueur peut scanner la tenue d'un autre.
        const target = this.s.players[m.target] || p;
        if (this.s.phase === 'lobby' && isColor(m.top)) {
          target.color = cleanColor(m.top); target.bottom = isColor(m.bottom) ? cleanColor(m.bottom) : null;
          this.push();
        }
        break;
      }
      case 'name':
        if (this.s.phase === 'lobby') { p.name = clean(m.name, 14) || p.name; this.push(); }
        break;
      case 'pos':
        if (Number.isFinite(m.lat) && Number.isFinite(m.lon)) this.pos[id] = { lat: m.lat, lon: m.lon };
        break;
      case 'hit': this.onHit(id, m); break;
      case 'heal': this.onHeal(id); break;
      case 'radar': this.onRadar(id); break;
      default: break;
    }
  }

  setSettings(st) {
    if (this.s.phase !== 'lobby') return;
    Object.assign(this.s.settings, st);
    this.push();
  }

  // center : { lat, lon } de l'hôte si la zone GPS est activée, sinon null.
  start(center) {
    const s = this.s;
    const ids = Object.keys(s.players);
    if (s.phase !== 'lobby' || ids.length < 2) return false;
    for (const id of ids) {
      Object.assign(s.players[id], { hp: s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0, radar: RULES.radarStart, radarUntil: 0 });
    }
    const now = Date.now();
    s.t0 = now + s.settings.hide * 1000;
    s.zone = center && s.settings.zone > 0 ? { lat: center.lat, lon: center.lon, r0: s.settings.zone } : null;
    s.stormAt = s.t0 + s.settings.duration * 1000 + (s.zone ? RULES.stormDelayWithZone : 0);
    s.winner = null;
    s.phase = 'countdown';
    this.nextSupply = s.t0 + RULES.supplyEvery;
    this.pos = {};
    this.push();
    return true;
  }

  toLobby() {
    const s = this.s;
    s.phase = 'lobby'; s.winner = null; s.zone = null;
    for (const [id, p] of Object.entries(s.players)) {
      if (p.gone) delete s.players[id];
      else Object.assign(p, { hp: s.settings.hp, shield: RULES.shieldMax, alive: true, kills: 0, dmg: 0, heals: RULES.healsStart, place: 0, radar: RULES.radarStart, radarUntil: 0 });
    }
    this.push();
  }

  onHit(from, m) {
    const s = this.s;
    if (s.phase !== 'playing' || from === m.target) return;
    const a = s.players[from], v = s.players[m.target];
    if (!a?.alive || !v?.alive || !WEAPONS[m.weapon]) return;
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
    const alive = Object.values(s.players).filter((q) => q.alive);
    p.place = alive.length + 1;
    const k = from ? s.players[from] : null;
    if (k && k.alive) {
      k.kills++;
      k.shield = Math.min(RULES.shieldMax, k.shield + RULES.killShield);
      k.heals = Math.min(RULES.healsMax, k.heals + 1);
      k.radar = Math.min(RULES.radarMax, (k.radar || 0) + 1);
    }
    this.ev({ e: 'kill', victim: id, killer: k ? from : null, cause, head });
    this.checkEnd(id);
  }

  // Fin de partie dès qu'il reste un seul joueur (lastDead : dernier éliminé,
  // déclaré vainqueur si tout le monde tombe en même temps).
  checkEnd(lastDead) {
    const s = this.s;
    if (s.phase !== 'playing') return;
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
    if (s.phase === 'countdown' && now >= s.t0) { s.phase = 'playing'; this.checkEnd(null); }
    if (s.phase === 'playing') {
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
      if (s.phase === 'playing' && now >= this.nextSupply) {
        this.nextSupply = now + RULES.supplyEvery;
        for (const p of Object.values(s.players)) {
          if (!p.alive) continue;
          p.heals = Math.min(RULES.healsMax, p.heals + 1);
          p.radar = Math.min(RULES.radarMax, (p.radar || 0) + 1);
        }
        this.ev({ e: 'supply' });
      }
    }
    this.push();
  }
}
