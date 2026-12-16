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
  // blonde: a deep, wet "ha… ha… ha…" that slows down and sags in pitch like a dying tape.
  // wild = 1: her cackle before she charges: higher, longer, doubled an octave down.
  laugh(vol, pan, muffled, wild = 0) {
    if (!live() || vol < 0.01) return;
    const t0 = ctx.currentTime, o = out(vol * 0.8, pan, muffled);
    o.gain.gain.value = o.vol;
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 700; f1.Q.value = 4;   // vowel "a"
    const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1150; f2.Q.value = 6;
    f1.connect(o.gain); f2.connect(o.gain);
    const n = 5 + Math.floor(Math.random() * 3) + wild * 4;
    let t = t0, f = (wild ? 230 : 140) * (0.9 + Math.random() * 0.2), gap = wild ? 0.12 : 0.17;
    for (let i = 0; i < n; i++) {
      const len = gap * 0.75, g = ctx.createGain(); g.connect(f1); g.connect(f2);
      env(g, t, 1.4, 0.015, len);
      const v = osc('sawtooth', t, len, g, f * 1.15, f * 0.8);           // every "ha" falls
      if (wild) osc('sawtooth', t, len, g, f * 0.57, f * 0.4);           // a second, lower throat
      const lfo = ctx.createOscillator(); lfo.frequency.value = 6 + Math.random() * 7;
      const lg = ctx.createGain(); lg.gain.value = f * 0.08; lfo.connect(lg); lg.connect(v.frequency);
      lfo.start(t); lfo.stop(t + len + 0.05);
      noise(t, len * 0.45, g, 'bandpass', 1900, 1.5);                    // breathy "h"
      t += gap; gap *= 1.08 + Math.random() * 0.06;
      f *= wild && i < 3 ? 1.06 : 0.92 - Math.random() * 0.03;          // the cackle climbs, then sags
    }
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

  // ================= player / game sounds (non-positional unless a pan is given) =================
  // your own footstep on damp carpet
  step(vol = 0.5, sprint = false) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol * (sprint ? 0.5 : 0.32), (Math.random() - 0.5) * 0.2);
    env(o.gain, t, o.vol, 0.004, sprint ? 0.14 : 0.1);
    noise(t, 0.14, o.gain, 'lowpass', sprint ? 900 : 650 + Math.random() * 150, 0.8);
    osc('sine', t, 0.08, o.gain, 95, 55);
  },
  land(vol = 0.6) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol * 0.6);
    env(o.gain, t, o.vol, 0.004, 0.25);
    osc('sine', t, 0.25, o.gain, 80, 38); noise(t, 0.12, o.gain, 'lowpass', 500);
  },
  bonk() {
    if (!live()) return;
    const t = ctx.currentTime, o = out(0.35);
    env(o.gain, t, o.vol, 0.002, 0.18);
    osc('triangle', t, 0.18, o.gain, 210, 120); noise(t, 0.05, o.gain, 'bandpass', 1200, 2);
  },
  // a pillow slams into you: fat fabric whump + a winded "uhh"
  hit(vol = 1) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol);
    env(o.gain, t, o.vol, 0.006, 0.45);
    noise(t, 0.4, o.gain, 'lowpass', 520, 1.2);
    osc('sine', t, 0.3, o.gain, 110, 45);
    const v = out(vol * 0.5), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 5; f.connect(v.gain);
    env(v.gain, t + 0.05, v.vol, 0.03, 0.32);
    osc('sawtooth', t + 0.05, 0.32, f, 165, 110);
    noise(t + 0.05, 0.3, v.gain, 'bandpass', 1600, 1.5);
  },
  // lub-dub
  heartbeat(vol = 0.5) {
    if (!live()) return;
    const t = ctx.currentTime;
    for (const [dt, k] of [[0, 1], [0.16, 0.7]]) {
      const o = out(vol * k); env(o.gain, t + dt, o.vol, 0.01, 0.16);
      osc('sine', t + dt, 0.18, o.gain, 62, 40);
    }
  },
  // long slow breath in, then a soft chime: you're healed
  healed() {
    if (!live()) return;
    const t = ctx.currentTime, b = out(0.25);
    b.gain.gain.setValueAtTime(0.0001, t); b.gain.gain.linearRampToValueAtTime(b.vol, t + 0.7); b.gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    const f = noise(t, 1.1, b.gain, 'bandpass', 900, 1.2); f.frequency.setValueAtTime(600, t); f.frequency.linearRampToValueAtTime(1500, t + 0.9);
    [523, 659, 784].forEach((fq, i) => { const o = out(0.12); env(o.gain, t + 0.8 + i * 0.09, o.vol, 0.01, 0.8); osc('triangle', t + 0.8 + i * 0.09, 0.85, o.gain, fq); });
  },
  // phone sounds
  pickup() {
    if (!live()) return;
    const t = ctx.currentTime, o = out(0.25); env(o.gain, t, o.vol, 0.003, 0.12);
    osc('square', t, 0.06, o.gain, 880); osc('square', t + 0.06, 0.06, o.gain, 1320);
  },
  whoosh(vol = 0.5) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol); env(o.gain, t, o.vol, 0.06, 0.35);
    const f = noise(t, 0.45, o.gain, 'bandpass', 600, 1.5); f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
  },
  plug(on = true) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(0.35); env(o.gain, t, o.vol, 0.002, 0.07);
    noise(t, 0.05, o.gain, 'highpass', 2000); osc('square', t, 0.03, o.gain, 180);
    const c = out(0.12); env(c.gain, t + 0.08, c.vol, 0.005, 0.25);
    osc('sine', t + 0.08, 0.25, c.gain, on ? 660 : 990, on ? 990 : 520);
  },
  // someone got revived: rising arpeggio
  revive() {
    if (!live()) return;
    const t = ctx.currentTime;
    [392, 494, 587, 784].forEach((fq, i) => { const o = out(0.14); env(o.gain, t + i * 0.08, o.vol, 0.01, 0.5); osc('triangle', t + i * 0.08, 0.5, o.gain, fq); });
  },
  // you went down (anime / pillows: no jump scare, just this): body thud + ear ringing
  downed() {
    if (!live()) return;
    const t = ctx.currentTime, o = out(0.8); env(o.gain, t, o.vol, 0.005, 0.6);
    osc('sine', t, 0.6, o.gain, 70, 30); noise(t, 0.25, o.gain, 'lowpass', 400);
    const r = out(0.07); r.gain.gain.setValueAtTime(0.0001, t); r.gain.gain.linearRampToValueAtTime(r.vol, t + 0.2); r.gain.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    osc('sine', t, 4, r.gain, 3900, 3700);
  },
  // a teammate went down somewhere: a muffled cry from their direction
  teammateDown(vol = 0.5, pan = 0, muffled = true) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 800; f.Q.value = 4; f.connect(o.gain);
    o.gain.gain.setValueAtTime(0.0001, t); o.gain.gain.linearRampToValueAtTime(o.vol, t + 0.08); o.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    const v = osc('sawtooth', t, 0.9, f, 340, 190);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 7; const lg = ctx.createGain(); lg.gain.value = 18; lfo.connect(lg); lg.connect(v.frequency); lfo.start(t); lfo.stop(t + 1);
  },
  // raging blonde (battery over 90 %): a piercing, cracking human shriek that wavers and breaks
  scream(vol = 1, pan = 0, muffled = false) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, len = 1.1 + Math.random() * 0.5, o = out(vol * 0.8, pan, muffled);
    o.gain.gain.setValueAtTime(0.0001, t); o.gain.gain.linearRampToValueAtTime(o.vol, t + 0.04);
    o.gain.gain.setValueAtTime(o.vol, t + len * 0.6); o.gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const sh = ctx.createWaveShaper(), cv = new Float32Array(512);
    for (let i = 0; i < 512; i++) { const x = i / 256 - 1; cv[i] = Math.tanh(x * 5); }
    sh.curve = cv;
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1300; f1.Q.value = 3;   // vowel "ee/aa"
    const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2900; f2.Q.value = 5;
    sh.connect(f1); sh.connect(f2); f1.connect(o.gain); f2.connect(o.gain);
    const g = ctx.createGain(); g.gain.value = 0.45; g.connect(sh);
    const base = 520 + Math.random() * 160;
    for (const [mul, det] of [[1, 0], [1.012, 9], [0.5, -6]]) {
      const v = ctx.createOscillator(); v.type = 'sawtooth'; v.detune.value = det * 10;
      v.frequency.setValueAtTime(base * mul * 0.8, t);
      v.frequency.exponentialRampToValueAtTime(base * mul * 1.35, t + 0.18);                  // shoots up…
      v.frequency.setValueAtTime(base * mul * 1.35, t + len * 0.55);
      v.frequency.exponentialRampToValueAtTime(base * mul * 0.7, t + len);                    // …then cracks and falls
      const lfo = ctx.createOscillator(); lfo.frequency.value = 9 + Math.random() * 5;        // shaky, ragged throat
      const lg = ctx.createGain(); lg.gain.value = base * mul * 0.06; lfo.connect(lg); lg.connect(v.frequency);
      v.connect(g); v.start(t); v.stop(t + len + 0.05); lfo.start(t); lfo.stop(t + len + 0.05);
    }
    noise(t, len, o.gain, 'bandpass', 2400, 1.2);                                              // breath tearing through
  },
  // the blonde launches her charge: a ragged, distorted bellow + rush of air
  roar(vol = 1, pan = 0, muffled = false) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled);
    o.gain.gain.setValueAtTime(0.0001, t); o.gain.gain.linearRampToValueAtTime(o.vol, t + 0.06); o.gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    const sh = ctx.createWaveShaper(), cv = new Float32Array(512);
    for (let i = 0; i < 512; i++) { const x = i / 256 - 1; cv[i] = Math.tanh(x * 4); }
    sh.curve = cv; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.5;
    sh.connect(f); f.connect(o.gain);
    const g = ctx.createGain(); g.gain.value = 0.5; g.connect(sh);
    osc('sawtooth', t, 1.2, g, 150, 95); osc('sawtooth', t, 1.2, g, 76, 50);
    const w = noise(t, 1.2, o.gain, 'bandpass', 500, 0.8); w.frequency.setValueAtTime(300, t); w.frequency.exponentialRampToValueAtTime(1800, t + 0.8);
  },
  // tracker device
  beep(pitch = 1, vol = 0.12) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol); env(o.gain, t, o.vol, 0.002, 0.07);
    osc('square', t, 0.07, o.gain, 1400 * pitch);
  },
  click(vol = 0.2) {
    if (!live()) return;
    const t = ctx.currentTime, o = out(vol); env(o.gain, t, o.vol, 0.001, 0.03);
    noise(t, 0.03, o.gain, 'highpass', 3000);
  },
  // a player shouts "HEY!" (two formant bursts)
  shout(vol = 0.6, pan = 0, muffled = false) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled);
    o.gain.gain.setValueAtTime(0.0001, t); o.gain.gain.linearRampToValueAtTime(o.vol, t + 0.03); o.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    for (const [fq, q] of [[650, 6], [1800, 8]]) {
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = fq; f.Q.value = q; f.connect(o.gain);
      osc('sawtooth', t, 0.45, f, 230, 200);
    }
    noise(t, 0.08, o.gain, 'highpass', 2500);
  },
  // pillow killed by the phone
  splat(vol = 0.7, pan = 0, muffled = false) {
    if (!live() || vol < 0.01) return;
    const t = ctx.currentTime, o = out(vol, pan, muffled); env(o.gain, t, o.vol, 0.003, 0.3);
    noise(t, 0.3, o.gain, 'lowpass', 1400, 2); osc('sine', t, 0.2, o.gain, 140, 50);
  },
  // end of round
  win() {
    if (!live()) return;
    const t = ctx.currentTime;
    [523, 659, 784, 1047].forEach((fq, i) => { const o = out(0.16); env(o.gain, t + i * 0.12, o.vol, 0.01, 1.2); osc('triangle', t + i * 0.12, 1.2, o.gain, fq); });
  },
  lose() {
    if (!live()) return;
    const t = ctx.currentTime;
    [220, 208, 196, 147].forEach((fq, i) => { const o = out(0.18); env(o.gain, t + i * 0.35, o.vol, 0.02, 1.1); osc('sawtooth', t + i * 0.35, 1.1, o.gain, fq, fq * 0.97); });
  },
};
