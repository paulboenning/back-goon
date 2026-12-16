// Networking settings (NET session). Edit here, not in Net.js.
// See DEPLOY.md for when you would change any of this.

export const NET_CONFIG = {
  // PeerJS is loaded from a CDN only when someone hosts or joins (solo works offline).
  peerjsUrl: 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/+esm',

  // Prefix for room ids on the PeerJS broker, so our 4-letter codes don't collide
  // with other apps using the same free public broker.
  roomPrefix: 'backrooms-lowbat-v1-',

  // Bump when the message protocol changes: players on an old cached build get a
  // clear "refresh the page" error instead of a broken game.
  protocol: 1,

  // Options passed to `new Peer(id, options)`. Empty = PeerJS's free public broker
  // (0.peerjs.com) and its default STUN + free TURN servers.
  // To use your own PeerServer:  { host: 'my-peer.example.com', port: 443, path: '/', secure: true }
  peerOptions: {},

  // Extra ICE servers (TURN) for friends behind strict NATs / mobile hotspots.
  // When non-empty they REPLACE PeerJS's defaults, so keep a STUN entry too, e.g.
  // [{ urls: 'stun:stun.l.google.com:19302' },
  //  { urls: 'turn:global.relay.metered.ca:80', username: '…', credential: '…' }]
  iceServers: [],

  // Seconds without any message from the other side before we treat it as gone.
  // Generous on purpose: a backgrounded tab only runs timers about once a second.
  timeoutSec: 12,

  // Seconds to wait for a join to connect before giving up.
  joinTimeoutSec: 20,
};
