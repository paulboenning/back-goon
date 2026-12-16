// Ambient audio for the Backrooms, synthesised with WebAudio (no files).
// Mains hum + fluorescent buzz + room tone, occasional distant noises, outlet sparks, exit open.
// The AudioContext is only created after the first user gesture (browser autoplay rules).
// Math.random is fine here: audio is cosmetic and per-client.

export function createAmbience() {
  let ctx = null, master = null, noiseBuf = null;
  let humGain, humOsc, buzzGain, crackleGain, roomGain;
  let nextEvent = 9, crackleT = 0;
  let disposed = false;

  const onGesture = () => {
    if (disposed) return;
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
      build();
    }
    if (ctx.state === 'suspended') ctx.resume();
  };
  addEventListener('pointerdown', onGesture);
  addEventListener('keydown', onGesture);

  function noise(seconds = 2) {
    const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function noiseSrc() { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s; }
  function gain(v, to) { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
  function filter(type, freq, Q = 1, to) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q; if (to) f.connect(to); return f; }

  function build() {
    noiseBuf = noise(3);
    master = gain(0, ctx.destination);
    master.gain.setTargetAtTime(0.55, ctx.currentTime, 1.5);   // fade in
    // NOTE: hum + buzz are SILENT by default; they only sound while the phone is charging
    // (the user hated the constant hum). Room tone is off too.

    // mains hum: 100 Hz sawtooth through a lowpass + a little 50/200 Hz
    humGain = gain(0, master);
    const lp = filter('lowpass', 340, 1.2, gain(0.05, humGain));
    humOsc = ctx.createOscillator(); humOsc.type = 'sawtooth'; humOsc.frequency.value = 100; humOsc.connect(lp); humOsc.start();
    for (const [f, v] of [[50, 0.025], [200, 0.008]]) {
      const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain(v, humGain)); o.start();
    }
    // fluorescent buzz: harmonics of the hum, high-passed so it sizzles
    buzzGain = gain(0, master);
    const hp = filter('highpass', 1800, 0.7, buzzGain);
    const bo = ctx.createOscillator(); bo.type = 'square'; bo.frequency.value = 100; bo.connect(hp); bo.start();
    // crackle when a tube near you is flickering
    crackleGain = gain(0, master);
    const bp = filter('bandpass', 4200, 3, crackleGain);
    const cn = noiseSrc(); cn.connect(bp); cn.start();
    // room tone: dark rumble
    roomGain = gain(0, master);
    const rl = filter('lowpass', 160, 0.7, roomGain);
    const rn = noiseSrc(); rn.connect(rl); rn.start();
  }

  function env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function panner(to) {
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (!p) return to;
    p.pan.value = Math.random() * 1.8 - 0.9; p.connect(to); return p;
  }

  // ---- distant one-shots ----
  function thud(t, vol = 0.25) {
    const out = panner(master);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.4);
    const g = gain(0, out); env(g, t, 0.01, vol, 0.6); o.connect(g); o.start(t); o.stop(t + 0.8);
    const n = noiseSrc(); const f = filter('lowpass', 300, 0.8); const ng = gain(0, out); env(ng, t, 0.005, vol * 0.5, 0.3);
    n.connect(f); f.connect(ng); n.start(t); n.stop(t + 0.5);
  }
  function creak(t) {
    const out = panner(master);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const f0 = 140 + Math.random() * 120;
    o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * 0.7, t + 1.6);
    const bp = filter('bandpass', 900, 6); const g = gain(0, out); env(g, t, 0.3, 0.05, 1.4);
    o.connect(bp); bp.connect(g); o.start(t); o.stop(t + 2);
  }
  function knocks(t) { const n = 2 + (Math.random() * 3 | 0); for (let i = 0; i < n; i++) thud(t + i * (0.22 + Math.random() * 0.1), 0.12); }
  function steps(t) {
    const n = 4 + (Math.random() * 5 | 0), dt = 0.35 + Math.random() * 0.25;
    const out = panner(master);
    for (let i = 0; i < n; i++) {
      const s = noiseSrc(); const f = filter('bandpass', 500 + Math.random() * 200, 1.5); const g = gain(0, out);
      env(g, t + i * dt, 0.005, 0.06 * (1 - i / (n * 1.5)), 0.12); s.connect(f); f.connect(g); s.start(t + i * dt); s.stop(t + i * dt + 0.2);
    }
  }
  function whine(t) {
    const out = panner(master);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(3000 + Math.random() * 3000, t);
    const g = gain(0, out); env(g, t, 1.2, 0.012, 2.5); o.connect(g); o.start(t); o.stop(t + 4);
  }

  return {
    // charge: 0..1 loudness of the charging phone's hum where you stand; heat: 0..1 how long it's been charging
    update(dt, { aggression = 0, flicker = 0, light = 1, exitOpen = false, charge = 0, heat = 0 } = {}) {
      if (!ctx || !master) return;
      const t = ctx.currentTime;
      humGain.gain.setTargetAtTime(charge * 1.6, t, 0.15);
      humOsc.detune.setTargetAtTime(heat * 500 + (light < 0.6 ? -250 * (1 - light) : 0), t, 0.3);
      buzzGain.gain.setTargetAtTime(charge * (0.01 + 0.03 * heat), t, 0.15);
      crackleT -= dt;
      if (flicker > 0.05 && crackleT <= 0) {
        crackleT = 0.03 + Math.random() * 0.08;
        crackleGain.gain.setValueAtTime(Math.random() * 0.05 * flicker, t);
        crackleGain.gain.setTargetAtTime(0, t + 0.01, 0.02);
      }
      nextEvent -= dt;
      if (nextEvent <= 0) {
        nextEvent = (10 + Math.random() * 22) * (1 - 0.6 * aggression) * (exitOpen ? 0.6 : 1);
        const r = Math.random();
        const tt = t + 0.05;
        if (r < 0.28) thud(tt, 0.1 + 0.2 * Math.random());
        else if (r < 0.46) creak(tt);
        else if (r < 0.64) knocks(tt);
        else if (r < 0.86) steps(tt);
        else whine(tt);
      }
    },
    spark(volume = 1) {
      if (!ctx || !master || volume <= 0.01) return;
      const t = ctx.currentTime;
      for (let i = 0; i < 7; i++) {
        const s = noiseSrc(); const f = filter('highpass', 2500 + Math.random() * 3000, 0.8); const g = gain(0, master);
        const tt = t + i * (0.02 + Math.random() * 0.05);
        env(g, tt, 0.002, 0.35 * volume * (1 - i / 9), 0.05 + Math.random() * 0.06);
        s.connect(f); f.connect(g); s.start(tt); s.stop(tt + 0.2);
      }
      thud(t, 0.08 * volume);
    },
    exitOpened() {
      if (!ctx || !master) return;
      const t = ctx.currentTime;
      thud(t, 0.4);
      const n = noiseSrc(); const f = filter('bandpass', 300, 0.8); const g = gain(0, master);
      f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(2400, t + 2.5);
      env(g, t, 0.8, 0.12, 2.5); n.connect(f); f.connect(g); n.start(t); n.stop(t + 3.5);
      for (const fr of [220, 277, 330, 440]) {
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = fr;
        const og = gain(0, master); env(og, t + 0.3, 1.2, 0.025, 3.5); o.connect(og); o.start(t + 0.3); o.stop(t + 5.2);
      }
    },
    dispose() {
      disposed = true;
      removeEventListener('pointerdown', onGesture); removeEventListener('keydown', onGesture);
      if (ctx) ctx.close();
    },
  };
}
