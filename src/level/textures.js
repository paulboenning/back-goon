// Procedural canvas textures for the Backrooms. No external assets.
// Fixed internal seed: textures look the same for everyone, independent of the map seed.
import * as THREE from 'three';
import { makeRng } from '../core/rng.js';

function canvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function finish(c, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

function grain(ctx, w, h, rng, amount, mono = true) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amount;
    if (mono) { d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    else { d[i] += n; d[i + 1] += n * 0.9 + (rng() - 0.5) * amount * 0.3; d[i + 2] += n * 0.7; }
  }
  ctx.putImageData(img, 0, 0);
}

// soft blotch drawn three times so it tiles horizontally (and optionally vertically)
function blotch(ctx, x, y, r, rgba, W, H, wrapY = false) {
  const xs = [x - W, x, x + W], ys = wrapY ? [y - H, y, y + H] : [y];
  for (const bx of xs) for (const by of ys) {
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, r);
    g.addColorStop(0, rgba); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(bx - r, by - r, r * 2, r * 2);
  }
}

// Wallpaper: covers 8 m of wall horizontally and the full wall height vertically.
export function makeWallpaperTexture(wallHeight) {
  const rng = makeRng(0xba11);
  const W = 2048, H = 1024, sx = W / 8, sy = H / wallHeight; // px per metre
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#c9b76a'; ctx.fillRect(0, 0, W, H);
  // faint vertical stripes every 25 cm with a tiny repeating diamond motif
  for (let x = 0; x < 8; x += 0.25) {
    ctx.fillStyle = 'rgba(120,96,30,0.07)'; ctx.fillRect(x * sx, 0, 0.035 * sx, H);
    ctx.fillStyle = 'rgba(255,245,190,0.07)'; ctx.fillRect((x + 0.125) * sx, 0, 0.012 * sx, H);
  }
  ctx.strokeStyle = 'rgba(110,88,25,0.10)'; ctx.lineWidth = 1.6;
  for (let col = 0; col < 32; col++) for (let row = 0; row * 0.16 < wallHeight; row++) {
    const cx = (col * 0.25 + 0.0625 + (row % 2) * 0.125) * sx, cy = row * 0.16 * sy;
    const hw = 0.022 * sx, hh = 0.032 * sy;
    ctx.beginPath(); ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx - hw, cy); ctx.closePath(); ctx.stroke();
  }
  // grime: darker near the floor and the ceiling
  const base = H - 0.1 * sy;
  let g = ctx.createLinearGradient(0, base - 0.8 * sy, 0, base);
  g.addColorStop(0, 'rgba(90,70,20,0)'); g.addColorStop(1, 'rgba(90,70,20,0.28)');
  ctx.fillStyle = g; ctx.fillRect(0, base - 0.8 * sy, W, 0.8 * sy);
  g = ctx.createLinearGradient(0, 0, 0, 0.3 * sy);
  g.addColorStop(0, 'rgba(60,50,20,0.22)'); g.addColorStop(1, 'rgba(60,50,20,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 0.3 * sy);
  // damp stains + water drips
  for (let i = 0; i < 14; i++) {
    const r = rng.range(0.15, 0.6) * sx;
    blotch(ctx, rng() * W, rng.range(0.3, 1) * H, r, `rgba(115,88,30,${rng.range(0.1, 0.24).toFixed(2)})`, W, H);
  }
  for (let i = 0; i < 9; i++) {
    const x = rng() * W, y0 = rng.range(0.05, 0.4) * H, len = rng.range(0.3, 1.3) * sy, w = rng.range(0.015, 0.06) * sx;
    g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, 'rgba(105,80,25,0.20)'); g.addColorStop(1, 'rgba(105,80,25,0)');
    ctx.fillStyle = g;
    for (const bx of [x - W, x, x + W]) ctx.fillRect(bx - w / 2, y0, w, len);
  }
  grain(ctx, W, H, rng, 12);
  // baseboard
  ctx.fillStyle = '#6f5d33'; ctx.fillRect(0, base, W, H - base);
  ctx.fillStyle = '#9a8650'; ctx.fillRect(0, base, W, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, H - 4, W, 4);
  return finish(c);
}

// Carpet: one 2 m floor cell. Damp, matted, brownish-mustard.
export function makeCarpetTexture() {
  const rng = makeRng(0xca29);
  const S = 512;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = '#86703e'; ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    const dark = rng() < 0.65;
    blotch(ctx, rng() * S, rng() * S, rng.range(20, 110),
      dark ? `rgba(60,45,15,${rng.range(0.08, 0.2).toFixed(2)})` : `rgba(170,150,90,${rng.range(0.05, 0.12).toFixed(2)})`, S, S, true);
  }
  // looped pile: tiny dots on a grid with jitter
  for (let y = 0; y < S; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < S; x += 4) {
    ctx.fillStyle = `rgba(40,30,10,${rng.range(0.05, 0.18).toFixed(2)})`;
    ctx.fillRect(x + rng() * 1.5, y + rng() * 1.5, 2, 2);
  }
  grain(ctx, S, S, rng, 34, false);
  return finish(c);
}

// Drop ceiling: one 2 m cell = 4×4 acoustic tiles of 50 cm, metal T-bar grid.
export function makeCeilingTexture() {
  const rng = makeRng(0xce11);
  const S = 512, T = S / 4;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = '#d8d1b2'; ctx.fillRect(0, 0, S, S);
  for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 4; tx++) {
    const v = rng();
    ctx.fillStyle = v < 0.5 ? `rgba(150,130,70,${(v * 0.12).toFixed(3)})` : `rgba(255,250,225,${((v - 0.5) * 0.1).toFixed(3)})`;
    ctx.fillRect(tx * T, ty * T, T, T);
  }
  for (let i = 0; i < 4500; i++) {
    ctx.fillStyle = `rgba(80,70,40,${rng.range(0.1, 0.35).toFixed(2)})`;
    ctx.fillRect(rng() * S, rng() * S, rng() < 0.8 ? 1 : 2, rng() < 0.7 ? 1 : 2);
  }
  grain(ctx, S, S, rng, 10);
  // T-bar grid
  for (let k = 0; k <= 4; k++) {
    const p = k * T;
    ctx.fillStyle = '#bdb69a'; ctx.fillRect(p - 3, 0, 6, S); ctx.fillRect(0, p - 3, S, 6);
    ctx.fillStyle = 'rgba(60,50,25,0.35)'; ctx.fillRect(p + 3, 0, 1, S); ctx.fillRect(0, p + 3, S, 1);
  }
  return finish(c);
}

// Fluorescent troffer: frame + prismatic diffuser with two tube bands.
export function makePanelTexture() {
  const [c, ctx] = canvas(256, 128);
  ctx.fillStyle = '#9e9880'; ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#f4f0e2'; ctx.fillRect(8, 8, 240, 112);
  for (const y of [38, 90]) {
    const g = ctx.createLinearGradient(0, y - 22, 0, y + 22);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(8, y - 22, 240, 44);
  }
  ctx.strokeStyle = 'rgba(120,110,80,0.12)'; ctx.lineWidth = 1;
  for (let x = 8; x < 248; x += 6) { ctx.beginPath(); ctx.moveTo(x, 8); ctx.lineTo(x, 120); ctx.stroke(); }
  for (let y = 8; y < 120; y += 6) { ctx.beginPath(); ctx.moveTo(8, y); ctx.lineTo(248, y); ctx.stroke(); }
  return finish(c, { repeat: false });
}

export function makeGlowTexture() {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return finish(c, { repeat: false, srgb: false, aniso: 1 });
}

export function makeScorchTexture() {
  const rng = makeRng(0x5c0);
  const [c, ctx] = canvas(128, 128);
  for (let i = 0; i < 12; i++) {
    const r = rng.range(14, 50), x = 64 + rng.range(-14, 14), y = 64 + rng.range(-26, 8);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(10,6,2,0.55)'); g.addColorStop(1, 'rgba(10,6,2,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  }
  return finish(c, { repeat: false, aniso: 1 });
}

export function makeExitSignTexture() {
  const [c, ctx] = canvas(256, 96);
  ctx.fillStyle = '#0e6a2a'; ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#d8ffe0'; ctx.lineWidth = 4; ctx.strokeRect(6, 6, 244, 84);
  ctx.fillStyle = '#f2fff4'; ctx.font = 'bold 60px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('EXIT', 128, 51);
  return finish(c, { repeat: false });
}

// Brown water-damage ring for sparse ceiling decals.
export function makeStainTexture() {
  const rng = makeRng(0x57a1);
  const S = 256, [c, ctx] = canvas(S, S), m = S / 2;
  for (let i = 0; i < 5; i++) {
    const x = m + rng.range(-20, 20), y = m + rng.range(-20, 20), r = rng.range(60, 110);
    const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
    g.addColorStop(0, 'rgba(150,110,45,0.10)'); g.addColorStop(0.78, 'rgba(140,100,38,0.22)');
    g.addColorStop(0.9, 'rgba(105,70,22,0.45)'); g.addColorStop(1, 'rgba(140,100,38,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  }
  return finish(c, { repeat: false });
}
