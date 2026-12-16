// Networking transport (NET session). See CONTRACT.md for the public shape and DEPLOY.md
// for why PeerJS.
//
// Star topology over WebRTC data channels: the host's browser registers the room code on
// the free PeerJS broker, every client opens one reliable data channel to the host. After
// the handshake the broker is no longer involved; game traffic goes browser ↔ browser
// (or through PeerJS's free TURN relay when a home router blocks direct connections).
//
// Public API (CONTRACT.md):  mode, localId, isHost, send, broadcast, on, onPeerLeave.
// Extra API used by the lobby:  host(name), join(code, name), start(), leave(), listen(),
//   roomCode, hostId, players.
//
// Internal messages start with '$' and never reach game handlers:
//   client → host  {t:'$hello', id, name, proto}   {t:'$ping'}   {t:'$bye'}
//   host → client  {t:'$welcome', hostId, code}    {t:'$reject', reason}
//                  {t:'$lobby', players, difficulty}  {t:'$start', players, seed, difficulty}
//                  {t:'$left', id}                 {t:'$ping'}   {t:'$bye'}
import { NET_CONFIG } from './config.js';
import { MAX_PLAYERS } from '../core/Constants.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I / O: easy to read out loud
const CODE_LEN = 4;
const DROPPABLE = new Set(['snap', 'state']);     // skipped when a channel is congested
const CONGESTED_BYTES = 256 * 1024;

const REJECT_TEXT = {
  full: `That room is full (${MAX_PLAYERS} players max).`,
  started: 'That game has already started. Ask the host to start a new room.',
  version: 'You and the host are on different versions of the game. Both of you: refresh the page (Ctrl/Cmd+Shift+R).',
  dup: 'Name clash, please try joining again.',
};

export function makeRoomCode() {
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  for (const b of r) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}

// Accepts "abcd", " ab cd ", or a whole pasted invite link. Returns 'ABCD' or null.
export function normalizeRoomCode(text) {
  if (!text) return null;
  let t = String(text).trim();
  const m = t.match(/[?&#]room=([A-Za-z]+)/);
  if (m) t = m[1];
  t = t.toUpperCase().replace(/[^A-Z]/g, '');
  return t.length === CODE_LEN ? t : null;
}

export function cleanName(name) {
  return String(name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14) || 'Player';
}

const randId = () => 'p' + Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 7);

let peerjsPromise = null;
function loadPeer() {
  peerjsPromise ||= import(NET_CONFIG.peerjsUrl).then((m) => m.Peer || m.default?.Peer || m.default)
    .catch((e) => { peerjsPromise = null; throw new NetError('Could not load the networking library. Are you online?', e); });
  return peerjsPromise;
}

class NetError extends Error {
  constructor(message, cause) { super(message); this.cause = cause; this.type = cause?.type; }
}

function peerOptions() {
  const o = { debug: 1, ...NET_CONFIG.peerOptions };
  if (NET_CONFIG.iceServers?.length) o.config = { iceServers: NET_CONFIG.iceServers };
  return o;
}

// Open a Peer on the broker. Rejects with a NetError (type kept from PeerJS).
function openPeer(Peer, id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
    const timer = setTimeout(() => fail({ type: 'network' }), 15000);
    function fail(e) {
      clearTimeout(timer); peer.off('open', ok); peer.off('error', fail);
      try { peer.destroy(); } catch {}
      reject(new NetError(e.type === 'unavailable-id' ? 'Room code taken.'
        : 'Could not reach the matchmaking server (0.peerjs.com). Check your internet and try again.', e));
    }
    function ok() { clearTimeout(timer); peer.off('error', fail); resolve(peer); }
    peer.on('open', ok);
    peer.on('error', fail);
  });
}

function parse(raw) {
  if (typeof raw !== 'string') return null;
  try { const m = JSON.parse(raw); return m && typeof m.t === 'string' ? m : null; } catch { return null; }
}

function sendStr(conn, str, droppable) {
  if (!conn?.open) return false;
  const dc = conn.dataChannel;
  if (droppable && dc && dc.bufferedAmount > CONGESTED_BYTES) return false;
  try { conn.send(str); return true; } catch { return false; }
}

export async function createNet() {
  const handlers = new Map();
  const leaveCbs = [];
  const listeners = new Map();   // lobby-facing events: lobby, start, hostLeft, peerLeft, error
  let peer = null;
  let heartbeat = null;
  let myName = 'Player';
  let started = false;
  let hostGone = false;
  // host side
  const peers = new Map();       // playerId -> { conn, name, colorIndex, lastSeen }
  // client side
  let hostConn = null;
  let hostLastSeen = 0;

  const dispatch = (msg, from) => {
    const list = handlers.get(msg.t);
    if (list) for (const h of list) { try { h(msg, from); } catch (e) { console.error('[net] handler', msg.t, e); } }
  };
  const emit = (type, data) => {
    for (const cb of listeners.get(type) || []) { try { cb(data); } catch (e) { console.error('[net] listener', type, e); } }
  };
  const fireLeave = (id) => {
    for (const cb of leaveCbs) { try { cb(id); } catch (e) { console.error('[net] onPeerLeave', e); } }
    emit('peerLeft', id);
  };

  const net = {
    mode: 'offline',
    localId: randId(),
    isHost: true,
    hostId: null,
    roomCode: null,
    players: [],          // lobby list [{id, name, colorIndex}], host first
    difficulty: null,     // host's pick ('easy' | 'standard' | 'hard' | 'vergoont'), shown to clients in the lobby
    stats: { in: 0, out: 0 },

    // ---------- CONTRACT ----------
    send(msg) {
      if (net.mode === 'client') {
        if (sendStr(hostConn, JSON.stringify(msg), DROPPABLE.has(msg.t))) net.stats.out++;
      } else {
        queueMicrotask(() => dispatch(msg, net.localId));
      }
    },
    broadcast(msg) {
      if (net.mode !== 'host' || peers.size === 0) return;
      const str = JSON.stringify(msg);
      const droppable = DROPPABLE.has(msg.t);
      for (const p of peers.values()) if (sendStr(p.conn, str, droppable)) net.stats.out++;
    },
    on(type, h) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(h);
    },
    onPeerLeave(cb) { leaveCbs.push(cb); },

    // ---------- lobby API ----------
    listen(type, cb) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
      return () => listeners.get(type).delete(cb);
    },

    async host(name) {
      await net.leave();
      myName = cleanName(name);
      const Peer = await loadPeer();
      let code, lastErr;
      for (let i = 0; i < 5 && !peer; i++) {
        code = makeRoomCode();
        try { peer = await openPeer(Peer, NET_CONFIG.roomPrefix + code); }
        catch (e) { lastErr = e; if (e.type !== 'unavailable-id') throw e; }
      }
      if (!peer) throw lastErr;
      Object.assign(net, { mode: 'host', isHost: true, hostId: net.localId, roomCode: code });
      started = false;
      net.players = [{ id: net.localId, name: myName, colorIndex: 0 }];
      peer.on('connection', acceptConnection);
      peer.on('disconnected', () => { // lost the broker: games in progress keep working
        if (peer && !peer.destroyed && !started) setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 1000);
      });
      peer.on('error', (e) => console.warn('[net] peer error', e.type, e));
      startHeartbeat();
      emit('lobby', net.players);
      return code;
    },

    async join(codeText, name) {
      const code = normalizeRoomCode(codeText);
      if (!code) throw new NetError('Room codes are 4 letters, like ABCD.');
      await net.leave();
      myName = cleanName(name);
      const Peer = await loadPeer();
      peer = await openPeer(Peer, null);
      const conn = peer.connect(NET_CONFIG.roomPrefix + code, { reliable: true, serialization: 'raw', label: 'game' });
      try {
        const welcome = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new NetError(
            'Could not connect to the host. Their or your network may be blocking peer-to-peer; see DEPLOY.md → "Can\'t connect".')),
            NET_CONFIG.joinTimeoutSec * 1000);
          const done = (fn, v) => { clearTimeout(timer); fn(v); };
          peer.on('error', (e) => {
            if (e.type === 'peer-unavailable') done(reject, new NetError(`No game found with code ${code}. Check the code, or ask the host if the lobby is still open.`, e));
            else done(reject, new NetError('Connection error: ' + (e.message || e.type), e));
          });
          conn.on('open', () => sendStr(conn, JSON.stringify({ t: '$hello', id: net.localId, name: myName, proto: NET_CONFIG.protocol })));
          conn.on('data', function first(raw) {
            const m = parse(raw);
            if (m?.t === '$welcome') { conn.off('data', first); done(resolve, m); }
            else if (m?.t === '$reject') done(reject, new NetError(REJECT_TEXT[m.reason] || 'The host refused the connection.'));
          });
          conn.on('close', () => done(reject, new NetError('The host closed the connection.')));
        });
        hostConn = conn;
        hostLastSeen = performance.now();
        hostGone = false;
        started = false;
        Object.assign(net, { mode: 'client', isHost: false, hostId: welcome.hostId, roomCode: code });
        conn.on('data', onHostData);
        conn.on('close', () => onHostGone('closed'));
        conn.on('error', () => onHostGone('error'));
        peer.on('error', (e) => console.warn('[net] peer error', e.type, e));
        startHeartbeat();
        return code;
      } catch (e) {
        await net.leave();
        throw e;
      }
    },

    // Host only: lock the room and tell everyone to start. Returns the lobby result.
    start() {
      if (net.mode === 'offline') {
        net.players = [{ id: net.localId, name: myName, colorIndex: 0 }];
      }
      started = true;
      const seed = (crypto.getRandomValues(new Uint32Array(1))[0] % 1e9) | 0;
      const result = { players: net.players.map((p) => ({ ...p })), seed, difficulty: net.difficulty };
      net.broadcast({ t: '$start', ...result });
      return result;
    },

    setName(name) { myName = cleanName(name); },

    // Host only: change the difficulty; clients in the lobby see it change.
    setDifficulty(d) { net.difficulty = d; if (net.mode === 'host') lobbyChanged(); },

    // Disconnect and return to offline mode. Safe to call any time.
    async leave() {
      stopHeartbeat();
      const bye = JSON.stringify({ t: '$bye' });
      if (hostConn) sendStr(hostConn, bye);
      for (const p of peers.values()) sendStr(p.conn, bye);
      const old = peer;
      peer = null; hostConn = null; peers.clear();
      Object.assign(net, { mode: 'offline', isHost: true, hostId: null, roomCode: null, players: [] });
      if (old) { await new Promise((r) => setTimeout(r, 50)); try { old.destroy(); } catch {} }
    },
  };

  // ---------- host side ----------
  function acceptConnection(conn) {
    let pid = null;
    const reject = (reason) => {
      sendStr(conn, JSON.stringify({ t: '$reject', reason }));
      setTimeout(() => { try { conn.close(); } catch {} }, 500);
    };
    conn.on('data', (raw) => {
      const msg = parse(raw);
      if (!msg) return;
      net.stats.in++;
      if (!pid) {
        if (msg.t !== '$hello') return;
        if (msg.proto !== NET_CONFIG.protocol) return reject('version');
        if (started) return reject('started');
        if (net.players.length >= MAX_PLAYERS) return reject('full');
        const id = String(msg.id || '').slice(0, 16);
        if (!id || net.players.some((p) => p.id === id)) return reject('dup');
        pid = id;
        const used = new Set(net.players.map((p) => p.colorIndex));
        let colorIndex = 0; while (used.has(colorIndex)) colorIndex++;
        const name = cleanName(msg.name);
        peers.set(pid, { conn, name, colorIndex, lastSeen: performance.now() });
        net.players.push({ id: pid, name, colorIndex });
        sendStr(conn, JSON.stringify({ t: '$welcome', hostId: net.localId, code: net.roomCode }));
        lobbyChanged();
        return;
      }
      const p = peers.get(pid);
      if (!p || p.conn !== conn) return;
      p.lastSeen = performance.now();
      if (msg.t[0] === '$') { if (msg.t === '$bye') dropPeer(pid); return; }
      dispatch(msg, pid);
    });
    conn.on('close', () => pid && peers.get(pid)?.conn === conn && dropPeer(pid));
    conn.on('error', () => pid && peers.get(pid)?.conn === conn && dropPeer(pid));
  }

  function lobbyChanged() {
    if (!started) net.broadcast({ t: '$lobby', players: net.players, difficulty: net.difficulty });
    emit('lobby', net.players);
  }

  function dropPeer(pid) {
    const p = peers.get(pid);
    if (!p) return;
    peers.delete(pid);
    try { p.conn.close(); } catch {}
    net.players = net.players.filter((x) => x.id !== pid);
    if (started) net.broadcast({ t: '$left', id: pid });
    lobbyChanged();
    fireLeave(pid);
  }

  // ---------- client side ----------
  function onHostData(raw) {
    const msg = parse(raw);
    if (!msg) return;
    net.stats.in++;
    hostLastSeen = performance.now();
    switch (msg.t) {
      case '$ping': return;
      case '$lobby': net.players = msg.players; net.difficulty = msg.difficulty || null; emit('lobby', net.players); return;
      case '$start': started = true; net.players = msg.players;
        emit('start', { players: msg.players, seed: msg.seed, difficulty: msg.difficulty }); return;
      case '$left': fireLeave(msg.id); return;
      case '$bye': onHostGone('left'); return;
      default: if (msg.t[0] !== '$') dispatch(msg, net.hostId);
    }
  }

  function onHostGone(why) {
    if (hostGone || net.mode !== 'client') return;
    hostGone = true;
    const hostId = net.hostId;
    const wasStarted = started;
    console.warn('[net] host gone:', why);
    stopHeartbeat();
    try { peer?.destroy(); } catch {}
    peer = null; hostConn = null;
    // keep mode 'client' so the running game does not suddenly think it is the host
    fireLeave(hostId);
    emit('hostLeft', { why, started: wasStarted });
  }

  // ---------- heartbeat / timeouts ----------
  function startHeartbeat() {
    stopHeartbeat();
    const ping = JSON.stringify({ t: '$ping' });
    heartbeat = setInterval(() => {
      const now = performance.now(), limit = NET_CONFIG.timeoutSec * 1000;
      if (net.mode === 'host') {
        for (const [pid, p] of peers) {
          sendStr(p.conn, ping);
          if (now - p.lastSeen > limit) { console.warn('[net] peer timed out', pid); dropPeer(pid); }
        }
      } else if (net.mode === 'client') {
        sendStr(hostConn, ping);
        if (now - hostLastSeen > limit) onHostGone('timeout');
      }
    }, 1000);
  }
  function stopHeartbeat() { if (heartbeat) clearInterval(heartbeat); heartbeat = null; }

  // Tell the others right away when this tab closes, instead of waiting for the timeout.
  addEventListener('pagehide', () => {
    const bye = JSON.stringify({ t: '$bye' });
    if (hostConn) sendStr(hostConn, bye);
    for (const p of peers.values()) sendStr(p.conn, bye);
  });

  return net;
}
