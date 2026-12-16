// Tiny procedural WebAudio sound kit for the enemies (CHARACTERS session).
// No assets: every sound is synthesised. The AudioContext is created on the first
// user gesture (browsers block audio before that); until then every call is a no-op.

let ctx = null, master = null, noiseBuf = null, armed = false;
// muted: ?mute=1 in the page URL, or setEnemyAudioMuted(true)
let muted = typeof location !== 'undefined' && /[?&]mute=1\b/.test(location.search);
export function setEnemyAudioMuted(m) { muted = !!m; if (master) master.gain.value = muted ? 0 : 0.6; }

function init() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.6; master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

export function armAudio() {
  if (armed) return; armed = true;
  addEventListener('pointerdown', init); addEventListener('keydown', init);
}

const live = () => !muted && ctx && ctx.state === 'running';

// output chain: gain → (lowpass when muffled behind walls) → stereo pan → master
function out(vol, pan = 0, muffled = false) {
  const gain = ctx.createGain(); gain.gain.value = 0;
  let node = gain;
  if (muffled) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; node.connect(lp); node = lp; vol *= 0.7; }
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); node.connect(p); node = p; }
  node.connect(master);
  return { gain, vol };
}
function env(g, t0, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}
function noise(t0, dur, dest, filterType, freq, q = 1) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
  src.connect(f); f.connect(dest); src.start(t0, Math.random() * 0.5); src.stop(t0 + dur);
  return f;
}
function osc(type, t0, dur, dest, f0, f1) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  o.connect(dest); o.start(t0); o.stop(t0 + dur + 0.05);
  return o;
}

export const sfx = {
  // heavy floor thud (blonde footstep)
  thud(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled);
    env(o.gain, t, o.vol, 0.006, 0.38);
    osc('sine', t, 0.35, o.gain, 72 + Math.random() * 10, 34);
    noise(t, 0.12, o.gain, 'lowpass', 260);
  },
  // quick light tap (anime footsteps)
  tap(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol * 0.6, pan, muffled);
    env(o.gain, t, o.vol, 0.002, 0.06);
    noise(t, 0.06, o.gain, 'bandpass', 1800 + Math.random() * 600, 2);
  },
  // soft fabric whump (pillow hop)
  fwump(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol * 0.7, pan, muffled);
    env(o.gain, t, o.vol, 0.03, 0.22);
    noise(t, 0.3, o.gain, 'bandpass', 380 + Math.random() * 120, 0.7);
  },
  // digital static burst (anime teleport)
  glitch(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled);
    env(o.gain, t, o.vol, 0.01, 0.45);
    noise(t, 0.45, o.gain, 'highpass', 2500);
    const sq = osc('square', t, 0.4, o.gain, 300);
    for (let i = 1; i < 8; i++) sq.frequency.setValueAtTime(150 + Math.random() * 1800, t + i * 0.05);
  },
  // high, breathy "hee-hee-hee" that drifts flat at the end (anime idle)
  giggle(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t0 = ctx.currentTime, o = out(vol * 0.5, pan, muffled);
    o.gain.gain.value = o.vol;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 3; bp.connect(o.gain);
    const notes = [980, 1060, 940, 1010, 760];
    notes.forEach((fq, i) => {
      const t = t0 + i * 0.13, g = ctx.createGain(); g.connect(bp);
      env(g, t, 1, 0.015, 0.1);
      const v = osc('triangle', t, 0.12, g, fq, i === notes.length - 1 ? fq * 0.7 : fq * 0.93);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 28; const lg = ctx.createGain(); lg.gain.value = 40;
      lfo.connect(lg); lg.connect(v.frequency); lfo.start(t); lfo.stop(t + 0.15);
      noise(t, 0.1, g, 'highpass', 3000).Q.value = 0.5;
    });
  },
  // pillow muffled "pff" when close
  puff(vol, pan, muffled) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol * 0.5, pan, muffled);
    env(o.gain, t, o.vol, 0.08, 0.5);
    noise(t, 0.6, o.gain, 'lowpass', 700);
  },
  // dissonant chase stinger (non-positional)
  stinger(vol = 0.35) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol, 0, false);
    env(o.gain, t, o.vol, 0.02, 1.6);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(3000, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 1.5); lp.connect(o.gain);
    osc('sawtooth', t, 1.6, lp, 98); osc('sawtooth', t, 1.6, lp, 104);
    osc('sine', t, 1.2, o.gain, 1661, 1480);
  },
};
