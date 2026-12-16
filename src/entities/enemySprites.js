// 2D "photo cutout" enemies (CHARACTERS session): each enemy is one high-res, alpha-tested,
// unlit plane that turns around Y to face the camera (cylindrical billboard), rendered on
// RENDER.ENEMY_LAYER so core draws it at full resolution over the low-res world.
// Until its image has loaded (or if it is missing) the procedural model is shown instead.
import * as THREE from 'three';
import * as C from '../core/Constants.js';

export const ENEMY_LAYER = C.RENDER?.ENEMY_LAYER ?? 1;
export function setEnemyLayer(obj) { obj.traverse((o) => o.layers.set(ENEMY_LAYER)); return obj; }

// Where the images live, their extension, and whether to look for optional "<type>-back.<ext>" files.
// (Probing a missing file logs a 404 in the console, so backs are opt-in.)
export const SPRITE_OPTIONS = {
  base: new URL('../../assets/entities/enemies/', import.meta.url).href,
  ext: 'webp',
  backs: false,
};
// Box each figure is fitted into (keeps the procedural models' proportions), metres.
// lift = gap between the floor and the bottom of the image.
const BOX = {
  blonde: { w: 1.7, h: 2.3, lift: 0, shadow: 0.75 },
  anime: { w: 0.95, h: 1.72, lift: 0, shadow: 0.38 },
  pillow: { w: 0.78, h: 0.62, lift: 0.2, shadow: 0.26 },
};

let maxAniso = 8;
const sprites = {}; // type -> { front: {tex, aspect} | null, back: same | null }
const allTex = [];

export function setMaxAnisotropy(n) {
  maxAniso = Math.max(1, n | 0);
  for (const t of allTex) { t.anisotropy = maxAniso; t.needsUpdate = true; }
}
export function setSpriteBase(url) { SPRITE_OPTIONS.base = url.endsWith('/') ? url : url + '/'; }

async function loadImage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const blobUrl = URL.createObjectURL(await res.blob());
  const img = new Image(); img.src = blobUrl;
  await img.decode();
  return img;
}
// Raging blonde (battery over 90 %): the same photo in black and white with glowing red eyes.
// Eye centres + iris radius as fractions of the blonde.webp image (measured on the 2109×3817 original).
const RAGE_EYES = { eyes: [[0.4656, 0.0812], [0.5344, 0.0804]], iris: 0.0081 };
let rageUrl = null; // object URL of the rage picture (the jump scare uses it too)
export const getRageImageUrl = () => rageUrl;
function rageCanvas(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const id = cx.getImageData(0, 0, W, H), d = id.data;
  for (let i = 0; i < d.length; i += 4) { // grayscale, a little harsher and colder
    const l = Math.max(0, Math.min(255, (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - 128) * 1.25 + 118));
    d[i] = l * 0.97; d[i + 1] = l * 0.98; d[i + 2] = l;
  }
  cx.putImageData(id, 0, 0);
  cx.globalCompositeOperation = 'source-atop'; // paint only where she is (keeps the cut-out alpha)
  const r = RAGE_EYES.iris * W;
  const blob = (x, y, rad, stops) => {
    const g = cx.createRadialGradient(x, y, 0, x, y, rad);
    for (const [o, c] of stops) g.addColorStop(o, c);
    cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, rad, 0, Math.PI * 2); cx.fill();
  };
  for (const [fx, fy] of RAGE_EYES.eyes) {
    const x = fx * W, y = fy * H;
    blob(x, y, r * 3.2, [[0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]);                     // sunken sockets
    blob(x, y, r * 2.6, [[0, 'rgba(255,0,0,0.55)'], [0.5, 'rgba(200,0,0,0.25)'], [1, 'rgba(160,0,0,0)']]); // glow
    blob(x, y, r * 1.15, [[0, 'rgba(255,120,90,1)'], [0.3, 'rgba(255,20,10,1)'], [0.8, 'rgba(170,0,0,0.95)'], [1, 'rgba(120,0,0,0)']]); // iris
    blob(x, y, r * 0.28, [[0, 'rgba(20,0,0,1)'], [1, 'rgba(60,0,0,0)']]);                     // pin-prick pupil
  }
  cv.toBlob((b) => { if (b) rageUrl = URL.createObjectURL(b); }, 'image/webp', 0.9);
  return cv;
}

// crop to the visible (alpha) area so the figure stands exactly on the floor and fills its box
function makeTex(img) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, k = Math.min(1, 512 / Math.max(W, H));
  const cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, cw, ch);
  const a = cx.getImageData(0, 0, cw, ch).data;
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    if (a[(y * cw + x) * 4 + 3] < 128) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = cw - 1; y1 = ch - 1; } // fully transparent?! use everything
  const u0 = x0 / cw, u1 = (x1 + 1) / cw, v0 = 1 - (y1 + 1) / ch, v1 = 1 - y0 / ch;
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.offset.set(u0, v0); tex.repeat.set(u1 - u0, v1 - v0);
  tex.needsUpdate = true;
  allTex.push(tex);
  return { tex, aspect: ((u1 - u0) * W) / ((v1 - v0) * H) };
}
function loadSprite(type) {
  let s = sprites[type];
  if (s) return s;
  s = sprites[type] = { front: null, back: null, rage: null };
  loadImage(`${SPRITE_OPTIONS.base}${type}.${SPRITE_OPTIONS.ext}`).then((img) => {
    s.front = makeTex(img);
    if (type === 'blonde') s.rage = makeTex(rageCanvas(img));
    if (SPRITE_OPTIONS.backs) loadImage(`${SPRITE_OPTIONS.base}${type}-back.${SPRITE_OPTIONS.ext}`).then((b) => { s.back = makeTex(b); }, () => {});
  }, () => { /* no image yet: keep the procedural model */ });
  return s;
}

const PLANE = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); // pivot at the feet
const BLOB = new THREE.CircleGeometry(1, 20);
const SHADOW_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false });
const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function fit(type, variant, aspect) {
  const b = BOX[type], sc = type === 'blonde' ? 1 + (variant % 3) * 0.04 : 1;
  let h = b.h * sc, w = h * aspect;
  if (w > b.w * sc) { w = b.w * sc; h = w / aspect; }
  return { w, h };
}

function buildSpriteLayer(type, variant, s) {
  const group = new THREE.Group();          // stays with the enemy (shadow)
  const bb = new THREE.Group(); group.add(bb); // turns to face the camera
  const tilt = new THREE.Group(); bb.add(tilt); // lean, bob, jitter
  const mat = new THREE.MeshBasicMaterial({ map: s.front.tex, alphaTest: 0.5, side: THREE.DoubleSide, fog: true });
  const plane = new THREE.Mesh(PLANE, mat); tilt.add(plane);
  plane.position.y = BOX[type].lift;
  const shadow = new THREE.Mesh(BLOB, SHADOW_MAT); shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.015;
  shadow.scale.setScalar(BOX[type].shadow); shadow.renderOrder = 1; group.add(shadow);
  let showing = null, size = null;
  const j = { t: 0, x: 0, r: 0, y: 0 }; // chase jitter
  const seed = variant * 1.7;

  return {
    group, tilt,
    pose(v) {
      // front or (optional) back image, sized to its own aspect
      const rel = v.camAng == null ? 0 : wrapA(v.camAng - v.yaw);
      const want = Math.abs(rel) > Math.PI / 2 && s.back ? s.back : v.rage && s.rage ? s.rage : s.front;
      if (want !== showing) { showing = want; mat.map = want.tex; mat.needsUpdate = true; size = fit(type, variant, want.aspect); }
      bb.rotation.y = rel;

      const frozen = v.state === 'frozen';
      const chase = v.state === 'chase' || v.state === 'lunge' || v.state === 'charge' || v.state === 'windup' || !!v.rage; // rage: never stops shaking
      const w = frozen ? 0 : Math.min(1, v.speed / (type === 'blonde' ? 2.2 : type === 'anime' ? 3 : 2.5));
      // movement direction in the billboard's frame: x = across the screen, z = towards the camera
      const a = v.yaw - (v.camAng ?? v.yaw), lat = Math.sin(a), tow = Math.cos(a);
      let bob = 0, sx = 1, sy = 1, rz = -lat * 0.12 * w, rx = tow * 0.1 * w, px = 0;
      const step = Math.sin(v.phase), up = Math.abs(step), down = Math.abs(Math.cos(v.phase));
      if (type === 'blonde') { bob = up * 0.05 * w; sy = 1 - down * 0.05 * w; sx = 1 + down * 0.035 * w; rz += step * 0.07 * w; }
      else if (type === 'anime') { bob = up * 0.03 * w; sy = 1 - down * 0.03 * w; rx += v.state === 'lunge' ? 0.12 : 0; }
      else { // pillow: hover, hop, breathe
        const breathe = 1 + Math.sin(v.t * 1.7 + seed) * 0.045;
        bob = Math.sin(v.t * 2.1 + seed) * 0.06 + up * 0.22 * w + (chase ? 0.12 : 0);
        sx = breathe + (1 - down) * 0.06 * w; sy = breathe * (1 - down * 0.12 * w);
        rz += Math.sin(v.t * 1.7 + seed * 2) * 0.08;
      }
      if (!frozen) { // idle sway, and the odd tiny twitch even when calm
        rz += Math.sin(v.t * 0.6 + seed) * 0.012;
        if (Math.random() < 0.004) { j.x = (Math.random() - 0.5) * 0.03; j.r = (Math.random() - 0.5) * 0.05; j.t = 0.06; }
      }
      // sharp, stuttering jitter while chasing (new random offset every few frames)
      j.t -= v.dt || 0.016;
      if (chase && j.t <= 0) {
        const k = (v.state === 'windup' ? 3 : v.state === 'lunge' || v.state === 'charge' ? 1.8 : 1) * (v.rage ? 1.6 : 1); // windup / rage: violent shaking
        j.x = (Math.random() - 0.5) * 0.05 * k; j.y = (Math.random() - 0.5) * 0.03 * k; j.r = (Math.random() - 0.5) * 0.07 * k;
        j.t = 0.03 + Math.random() * 0.06;
      } else if (!chase && j.t <= -0.1) { j.x = j.y = j.r = 0; }
      if (frozen) { bob = 0; sx = sy = 1; rz = 0; rx = 0; j.x = j.y = j.r = 0; } // a perfect statue
      px = j.x;

      tilt.position.set(px, bob + j.y, 0);
      tilt.rotation.set(rx, 0, rz + j.r);
      plane.scale.set(size.w * sx, size.h * sy, 1);
      shadow.scale.setScalar(BOX[type].shadow * (type === 'pillow' ? 1 - clamp(bob, 0, 0.5) : 1));
      // unlit, so darken with distance (fog on the material does the rest)
      mat.color.setScalar(1 - clamp(((v.dcam ?? 0) - 3) / 18, 0, 1) * 0.5);
    },
  };
}

// Wrap a procedural rig: shows it until the sprite is ready, then swaps to the billboard.
export function withSprite(type, variant, proc) {
  const root = new THREE.Group();
  root.add(proc.root);
  const s = loadSprite(type);
  let spr = null;
  const rig = {
    root, body: proc.body, mode: 'model',
    pose(v) {
      if (!spr && s.front) {
        spr = buildSpriteLayer(type, variant, s);
        root.add(setEnemyLayer(spr.group));
        proc.root.visible = false; rig.body = spr.tilt; rig.mode = 'sprite';
      }
      if (spr) spr.pose(v); else proc.pose(v);
    },
  };
  setEnemyLayer(root);
  return rig;
}
