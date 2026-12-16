// Jump scares (local, cosmetic): the high-res enemy photo slams into your face with a screech.
// caught('blonde') — she got you at the end of her charge; caught('anime') — she got you.
// No random scares, nothing for pillows (Game.js only calls caught() for the blonde and the anime girl).
// Sound is synthesised WebAudio; AudioMute's wrapper silences it with everything else (M / ?mute=1).
import { getRageImageUrl } from '../entities/enemySprites.js';
const IMG = (t) => new URL(`../../assets/entities/enemies/${t}.webp`, import.meta.url).href;
const TYPES = ['pillow', 'anime', 'blonde'];

export function createJumpScares(root) {
  root.insertAdjacentHTML('beforeend', `
    <div class="jumpscare"><div class="js-black"></div><img alt=""><div class="js-flash"></div></div>`);
  const el = root.querySelector('.jumpscare'), img = el.querySelector('img'), black = el.querySelector('.js-black');
  for (const t of TYPES) { const i = new Image(); i.src = IMG(t); } // preload so the first scare isn't late

  let ctx = null;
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

  function show(type, kind, dur, rage = false) {
    img.src = (rage && getRageImageUrl()) || IMG(type); // raging blonde: black and white, red eyes
    el.className = `jumpscare on ${kind} ${type}`;
    clearTimeout(show.t); show.t = setTimeout(() => { el.className = 'jumpscare'; }, dur * 1000);
  }

  return {
    // she got you
    caught(type = 'blonde', { rage = false } = {}) { arm(); show(type, 'big', 1.7, rage); screech(1.1, 1.7); },
    // kept so the game loop doesn't need to change; random scares are gone
    update() {},
    // debugging: window.__game.scares.test()
    test() { this.caught('blonde'); },
  };
}
