// Jump scares (local, cosmetic): the high-res enemy photo slams into your face with a screech.
//  - catch(type): you got caught → big scare (~1.2 s)
//  - random glimpses: every minute or two, in the dark, an enemy flashes in front of you for a split second
//  - lights-out: the screen goes black, then a face is right there
// Sound is synthesised WebAudio; AudioMute's wrapper silences it with everything else (M / ?mute=1).
const IMG = (t) => new URL(`../../assets/entities/enemies/${t}.webp`, import.meta.url).href;
const TYPES = ['pillow', 'anime', 'blonde'];

export function createJumpScares(root) {
  root.insertAdjacentHTML('beforeend', `
    <div class="jumpscare"><div class="js-black"></div><img alt=""><div class="js-flash"></div></div>`);
  const el = root.querySelector('.jumpscare'), img = el.querySelector('img'), black = el.querySelector('.js-black');
  for (const t of TYPES) { const i = new Image(); i.src = IMG(t); } // preload so the first scare isn't late

  let ctx = null, busy = 0, next = 45 + Math.random() * 40, lastHere = 0;
  const arm = () => {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
    if (ctx.state === 'suspended') ctx.resume();
  };
  addEventListener('pointerdown', arm); addEventListener('keydown', arm);

  function screech(vol = 1, len = 1.1) {
    if (!ctx) return;
    const t = ctx.currentTime, out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t); out.gain.exponentialRampToValueAtTime(0.9 * vol, t + 0.015);
    out.gain.exponentialRampToValueAtTime(0.0001, t + len); out.connect(ctx.destination);
    const shaper = ctx.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 6); }
    shaper.curve = curve; shaper.connect(out);
    for (const [f0, f1, d] of [[420, 1500, 0], [433, 1580, 9], [610, 2100, -7]]) {   // detuned rising shriek
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.detune.value = d * 10;
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 0.25);
      o.frequency.exponentialRampToValueAtTime(f1 * 0.7, t + len);
      const g = ctx.createGain(); g.gain.value = 0.18; o.connect(g); g.connect(shaper); o.start(t); o.stop(t + len);
    }
    const n = ctx.createBufferSource(), b = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = b; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(3800, t + 0.3);
    const ng = ctx.createGain(); ng.gain.value = 0.5; n.connect(bp); bp.connect(ng); ng.connect(out); n.start(t);
    const boom = ctx.createOscillator(); boom.frequency.setValueAtTime(90, t); boom.frequency.exponentialRampToValueAtTime(30, t + 0.5);
    const bg = ctx.createGain(); bg.gain.setValueAtTime(0.8 * vol, t); bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    boom.connect(bg); bg.connect(ctx.destination); boom.start(t); boom.stop(t + 0.7);
  }

  function show(type, kind, dur) {
    img.src = IMG(type);
    el.className = `jumpscare on ${kind} ${type}`;
    busy = dur;
    clearTimeout(show.t); show.t = setTimeout(() => { el.className = 'jumpscare'; }, dur * 1000);
  }

  const pick = () => { const r = Math.random(); return r < 0.4 ? 'blonde' : r < 0.8 ? 'anime' : 'pillow'; };

  return {
    // you got caught
    caught(type) { show(type || pick(), 'big', 1.25); screech(1, 1.3); next = Math.max(next, 30); },

    // call every frame; ctx: { playing, alive, hidden, aggression, dark (0..1 how dark it is where you stand) }
    update(dt, { playing, alive, hidden, aggression = 0, dark = 0.5 } = {}) {
      busy = Math.max(0, busy - dt);
      if (!playing || !alive || hidden || busy > 0) return;
      next -= dt * (0.6 + dark) * (1 + aggression);   // darker + angrier = sooner
      if (next > 0) return;
      next = 55 + Math.random() * 70;
      lastHere = performance.now();
      if (Math.random() < 0.45) {   // lights-out: half a second of black, then the face
        black.style.opacity = '1';
        setTimeout(() => { black.style.opacity = ''; show(pick(), 'flash', 0.35); screech(0.75, 0.6); }, 450 + Math.random() * 400);
        busy = 1.5;
      } else { show(pick(), 'flash', 0.28); screech(0.6, 0.5); }
    },

    // debugging: window.__game.scares.test('big' | 'flash')
    test(kind = 'big') { arm(); if (kind === 'big') this.caught(pick()); else { show(pick(), 'flash', 0.3); screech(0.6, 0.5); } },
  };
}
