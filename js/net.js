// Réseau pair-à-pair (WebRTC via PeerJS). Aucun serveur de jeu : le téléphone
// de l'hôte fait tourner la partie et les autres s'y connectent directement.

import { PEER_PREFIX, ICE_SERVERS } from './config.js';
import { HostGame } from './host.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const randomCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

const peerOpts = () => ({ config: { iceServers: ICE_SERVERS }, debug: 1 });

function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOpts()) : new Peer(peerOpts());
    const to = setTimeout(() => { peer.destroy(); reject(new Error('timeout')); }, 15000);
    peer.once('open', () => { clearTimeout(to); resolve(peer); });
    peer.once('error', (err) => { clearTimeout(to); peer.destroy(); reject(err); });
  });
}

// Une session expose : id, code, isHost, send(msg), close(), et les callbacks
// onState(state), onEvent(ev), onClose(raison).

export async function hostSession(name, color) {
  let peer, code;
  for (let i = 0; i < 4 && !peer; i++) {
    code = randomCode();
    try { peer = await openPeer(PEER_PREFIX + code); }
    catch (err) { if (err?.type !== 'unavailable-id') throw err; }
  }
  if (!peer) throw new Error('code');

  const conns = new Map();
  const session = { id: 'host', code, isHost: true, onState: null, onEvent: null, onClose: null, closed: false };

  const game = new HostGame((msg, toId) => {
    if (!toId || toId === 'host') {
      if (msg.t === 'state') session.onState?.(msg.s);
      else if (msg.t === 'ev') session.onEvent?.(msg);
    }
    if (toId === 'host') return;
    for (const [id, c] of conns) {
      if (toId && toId !== id) continue;
      if (c.open) { try { c.send(msg); } catch { /* ignore */ } }
    }
  });
  session.game = game;
  game.join('host', name, color, true);

  peer.on('connection', (conn) => {
    conn.on('open', () => conns.set(conn.peer, conn));
    conn.on('data', (m) => {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        conns.set(conn.peer, conn);
        if (!game.join(conn.peer, m.name, m.color)) setTimeout(() => conn.close(), 500);
      } else game.handle(conn.peer, m);
    });
    const bye = () => { conns.delete(conn.peer); game.leave(conn.peer); };
    conn.on('close', bye);
    conn.on('error', bye);
  });
  // Si le serveur de signalisation décroche, on se reconnecte pour que
  // de nouveaux joueurs puissent encore rejoindre.
  peer.on('disconnected', () => { if (!session.closed) { try { peer.reconnect(); } catch { /* ignore */ } } });

  session.send = (m) => game.handle('host', m);
  session.close = () => {
    session.closed = true; game.destroy();
    for (const c of conns.values()) { try { c.close(); } catch { /* ignore */ } }
    peer.destroy();
  };
  return session;
}

export async function joinSession(code, name, color) {
  const peer = await openPeer(null);
  const session = { id: peer.id, code, isHost: false, onState: null, onEvent: null, onClose: null, closed: false };

  return new Promise((resolve, reject) => {
    let settled = false, lastMsg = Date.now(), ping = null, watch = null;
    const fail = (err) => {
      if (settled) return;
      settled = true; peer.destroy(); reject(err);
    };
    const end = (reason) => {
      if (session.closed) return;
      session.closed = true;
      clearInterval(ping); clearInterval(watch);
      peer.destroy();
      if (settled) session.onClose?.(reason); else fail(new Error(reason));
    };
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    const to = setTimeout(() => fail(new Error('timeout')), 15000);
    peer.on('error', (err) => {
      if (!settled) { clearTimeout(to); fail(err); }
    });
    conn.on('open', () => {
      conn.send({ t: 'hello', name, color });
      ping = setInterval(() => { if (conn.open) conn.send({ t: 'ping' }); }, 4000);
      watch = setInterval(() => { if (Date.now() - lastMsg > 12000) end('Connexion avec l\'hôte perdue.'); }, 2000);
    });
    conn.on('data', (m) => {
      if (!m || typeof m !== 'object') return;
      lastMsg = Date.now();
      if (m.t === 'reject') { clearTimeout(to); end(m.reason || 'Refusé'); return; }
      if (m.t === 'state') {
        session.lastState = m.s; // lu par l'appelant juste après la connexion
        if (!settled) { settled = true; clearTimeout(to); resolve(session); }
        session.onState?.(m.s);
      } else if (m.t === 'ev') session.onEvent?.(m);
    });
    conn.on('close', () => end('L\'hôte a fermé la partie.'));
    conn.on('error', () => end('Erreur de connexion.'));
    session.send = (m) => { if (conn.open) { try { conn.send(m); } catch { /* ignore */ } } };
    session.close = () => { session.closed = true; clearInterval(ping); clearInterval(watch); try { conn.close(); } catch { /* ignore */ } peer.destroy(); };
  });
}
