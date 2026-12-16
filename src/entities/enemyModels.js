// Procedural low-poly enemy models + their pose/animation code (CHARACTERS session).
// These are the fallback look; the 2D sprites in enemySprites.js replace them once the PNGs load.
// Every model faces +Z, stands on y = 0 and is built from Three.js primitives only.
// build*(variant) returns a rig: { root, body, pose(v) } where v = visual state from Enemies.js.
import * as THREE from 'three';
import { withSprite } from './enemySprites.js';

const geoCache = new Map(), matCache = new Map();
const geo = (key, make) => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true, emissive: color, emissiveIntensity: 0.06, ...opts });
    matCache.set(key, m);
  }
  return m;
}
function mesh(g, m, x = 0, y = 0, z = 0, parent = null) {
  const o = new THREE.Mesh(g, m); o.position.set(x, y, z);
  if (parent) parent.add(o);
  return o;
}
function pivot(parent, x, y, z) { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; }
const lerp = (a, b, k) => a + (b - a) * k;

// soft blob shadow so they sit on the floor
const SHADOW_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false });
function blob(root, r) {
  const s = mesh(geo('blob', () => new THREE.CircleGeometry(1, 14)), SHADOW_MAT, 0, 0.015, 0, root);
  s.rotation.x = -Math.PI / 2; s.scale.setScalar(r); s.renderOrder = 1;
  return s;
}

// -------------------------------------------------------------------- BLONDE
// Big, slow, heavy. Huge bustle-like bottom, long arms, long blonde hair, no face at all.
const SKIN_PALE = 0xe9d2c0;
const BLONDE_DRESSES = [0xc98a8f, 0x8fa6c9, 0xb5a37a];

export function buildBlonde(variant = 0) {
  const root = new THREE.Group();
  const body = pivot(root, 0, 0, 0);
  const skin = mat(SKIN_PALE, { roughness: 0.6 });
  const dress = mat(BLONDE_DRESSES[variant % BLONDE_DRESSES.length]);
  const hair = mat(0xf0cf62, { roughness: 0.5, emissiveIntensity: 0.12, side: THREE.DoubleSide });
  const shoe = mat(0x5a1820);

  // legs (pivot at hips)
  const legGeo = geo('bl-leg', () => new THREE.CylinderGeometry(0.13, 0.1, 0.9, 7).translate(0, -0.45, 0));
  const shoeGeo = geo('bl-shoe', () => new THREE.BoxGeometry(0.2, 0.12, 0.34).translate(0, -0.9, 0.05));
  const legs = [-1, 1].map((s) => {
    const p = pivot(body, s * 0.2, 0.95, 0);
    mesh(legGeo, skin, 0, 0, 0, p); mesh(shoeGeo, shoe, 0, 0, 0, p);
    return p;
  });

  // hips: wide lathe skirt + an oversized round bottom sticking out the back
  const hips = pivot(body, 0, 0.95, 0);
  const skirtGeo = geo('bl-skirt', () => new THREE.LatheGeometry([
    [0.36, -0.42], [0.58, -0.3], [0.68, -0.05], [0.62, 0.2], [0.42, 0.38], [0.28, 0.45],
  ].map(([r, y]) => new THREE.Vector2(r, y)), 10));
  mesh(skirtGeo, dress, 0, 0, 0, hips);
  const bottom = mesh(geo('bl-bottom', () => new THREE.SphereGeometry(0.5, 10, 8)), dress, 0, 0.02, -0.3, hips);
  bottom.scale.set(1.35, 0.95, 1.0);

  // torso + arms + head (all ride on the hips so the waddle carries them)
  const torso = pivot(hips, 0, 0.4, 0);
  mesh(geo('bl-torso', () => new THREE.CylinderGeometry(0.26, 0.24, 0.55, 8).translate(0, 0.27, 0)), dress, 0, 0, 0, torso);
  const armGeo = geo('bl-arm', () => new THREE.CylinderGeometry(0.07, 0.06, 1.05, 6).translate(0, -0.52, 0));
  const handGeo = geo('bl-hand', () => new THREE.SphereGeometry(0.09, 6, 5).translate(0, -1.08, 0));
  const arms = [-1, 1].map((s) => {
    const p = pivot(torso, s * 0.33, 0.5, 0);
    p.rotation.z = s * 0.12;
    mesh(armGeo, skin, 0, 0, 0, p); mesh(handGeo, skin, 0, 0, 0, p);
    return p;
  });
  mesh(geo('bl-neck', () => new THREE.CylinderGeometry(0.07, 0.08, 0.2, 6)), skin, 0, 0.62, 0, torso);
  const head = pivot(torso, 0, 0.72, 0);
  const face = mesh(geo('bl-head', () => new THREE.SphereGeometry(0.2, 10, 8)), skin, 0, 0.18, 0, head);
  face.scale.set(1, 1.15, 1);
  // hair: cap, long curtain down the back, two strands framing the (empty) face
  const cap = mesh(geo('bl-cap', () => new THREE.SphereGeometry(0.225, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)), hair, 0, 0.2, -0.015, head);
  cap.scale.set(1.05, 1.15, 1.08);
  const curtain = mesh(geo('bl-curtain', () => new THREE.CylinderGeometry(0.22, 0.32, 1.05, 8, 1, false, Math.PI * 0.5, Math.PI).translate(0, -0.45, 0)), hair, 0, 0.25, -0.04, head);
  curtain.scale.set(1, 1, 0.75);
  const strandGeo = geo('bl-strand', () => new THREE.BoxGeometry(0.07, 0.62, 0.06).translate(0, -0.28, 0));
  const strands = [-1, 1].map((s) => { const m = mesh(strandGeo, hair, s * 0.18, 0.22, 0.06, head); m.rotation.z = s * 0.06; return m; });

  blob(root, 0.75);
  const sc = 1 + (variant % 3) * 0.04; body.scale.setScalar(sc);

  return {
    root, body,
    pose(v) {
      const w = Math.min(1, v.speed / 2.2), ph = v.phase, s = Math.sin(ph);
      body.rotation.z = s * 0.14 * w + Math.sin(v.t * 0.6) * 0.025;          // side-to-side waddle
      body.position.y = -Math.abs(Math.cos(ph)) * 0.07 * w;                     // heavy dip on each step
      hips.rotation.y = s * 0.2 * w;
      hips.rotation.x = 0.05 * w;
      torso.rotation.y = -s * 0.12 * w;
      torso.rotation.x = v.state === 'chase' || v.state === 'charge' ? 0.12 : 0.02;                    // leans in while chasing
      legs[0].rotation.x = s * 0.42 * w; legs[1].rotation.x = -s * 0.42 * w;
      arms[0].rotation.x = -s * 0.2 * w + Math.sin(v.t * 0.9) * 0.03;
      arms[1].rotation.x = s * 0.2 * w + Math.sin(v.t * 0.8 + 1) * 0.03;
      if (v.state === 'chase' || v.state === 'charge' || v.state === 'windup') { arms[0].rotation.x -= 0.6; arms[1].rotation.x -= 0.6; } // arms out, grabbing
      if (v.state === 'gloat') { arms[0].rotation.x = -1.6; arms[1].rotation.x = -1.6; }
      head.rotation.y = v.headYaw;
      head.rotation.z = Math.sin(v.t * 0.35) * 0.18;                            // slow, wrong head tilt
      head.rotation.x = v.headPitch;
      strands[0].rotation.x = strands[1].rotation.x = -0.1 * w;
      curtain.rotation.x = -0.12 * w - (v.state === 'chase' ? 0.1 : 0);
    },
  };
}

// --------------------------------------------------------------------- ANIME
// Original generic look: school-uniform silhouette, oversized head, huge glowing eyes.
const ANIME_HAIR = [0x16121c, 0x3a2430, 0x1d2438];
const ANIME_IRIS = [0xd0203a, 0x7b2bd6, 0x18a6a0];

export function buildAnime(variant = 0) {
  const root = new THREE.Group();
  const body = pivot(root, 0, 0, 0);
  const skin = mat(0xf2ddd2, { roughness: 0.6, emissiveIntensity: 0.05 });
  const navy = mat(0x1d2547);
  const white = mat(0xeeeef2, { emissiveIntensity: 0.1 });
  const red = mat(0xc0182a);
  const black = mat(0x111111);
  const hair = mat(ANIME_HAIR[variant % ANIME_HAIR.length], { roughness: 0.4, side: THREE.DoubleSide });

  // thin legs with knee socks
  const legGeo = geo('an-leg', () => new THREE.CylinderGeometry(0.05, 0.045, 0.36, 6).translate(0, -0.18, 0));
  const sockGeo = geo('an-sock', () => new THREE.CylinderGeometry(0.052, 0.045, 0.34, 6).translate(0, -0.52, 0));
  const shoeGeo = geo('an-shoe', () => new THREE.BoxGeometry(0.1, 0.07, 0.2).translate(0, -0.7, 0.04));
  const legs = [-1, 1].map((s) => {
    const p = pivot(body, s * 0.085, 0.72, 0);
    mesh(legGeo, skin, 0, 0, 0, p); mesh(sockGeo, white, 0, 0, 0, p); mesh(shoeGeo, black, 0, 0, 0, p);
    return p;
  });
  const hips = pivot(body, 0, 0.72, 0);
  // pleated skirt: a cone whose every other rim vertex is pulled in
  const skirtGeo = geo('an-skirt', () => {
    const g = new THREE.CylinderGeometry(0.15, 0.32, 0.3, 16, 1, true);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue;
      const a = Math.atan2(p.getZ(i), p.getX(i)), k = Math.round(a / (Math.PI / 8)) % 2 ? 0.86 : 1;
      p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
    }
    g.computeVertexNormals(); return g;
  });
  mesh(skirtGeo, mat(0x1d2547, { side: THREE.DoubleSide }), 0, 0.02, 0, hips);

  const torso = pivot(hips, 0, 0.15, 0);
  mesh(geo('an-torso', () => new THREE.CylinderGeometry(0.14, 0.13, 0.36, 8).translate(0, 0.18, 0)), white, 0, 0, 0, torso);
  // sailor collar (back flap + front V) and a red bow
  const flap = mesh(geo('an-flap', () => new THREE.BoxGeometry(0.3, 0.2, 0.02)), navy, 0, 0.3, -0.135, torso); flap.rotation.x = 0.15;
  [-1, 1].forEach((s) => { const v = mesh(geo('an-v', () => new THREE.BoxGeometry(0.035, 0.2, 0.02)), navy, s * 0.06, 0.29, 0.13, torso); v.rotation.z = s * 0.5; });
  [-1, 1].forEach((s) => { const b = mesh(geo('an-bow', () => new THREE.ConeGeometry(0.045, 0.08, 4)), red, s * 0.035, 0.22, 0.15, torso); b.rotation.z = s * Math.PI / 2; });

  const armGeo = geo('an-arm', () => new THREE.CylinderGeometry(0.04, 0.032, 0.56, 6).translate(0, -0.28, 0));
  const sleeveGeo = geo('an-sleeve', () => new THREE.CylinderGeometry(0.055, 0.05, 0.18, 6).translate(0, -0.08, 0));
  const arms = [-1, 1].map((s) => {
    const p = pivot(torso, s * 0.17, 0.33, 0);
    mesh(armGeo, skin, 0, 0, 0, p); mesh(sleeveGeo, white, 0, 0, 0, p);
    return p;
  });
  const neck = pivot(torso, 0, 0.36, 0);
  mesh(geo('an-neck', () => new THREE.CylinderGeometry(0.03, 0.035, 0.1, 6).translate(0, 0.05, 0)), skin, 0, 0, 0, neck);
  const head = pivot(neck, 0, 0.08, 0);
  const skull = mesh(geo('an-head', () => new THREE.SphereGeometry(0.2, 12, 10)), skin, 0, 0.19, 0, head);
  skull.scale.set(1, 1.02, 0.92);

  // eyes: white disc, glowing iris, pupil, highlight. Own materials so each girl can glow on her own.
  const irisMat = new THREE.MeshBasicMaterial({ color: ANIME_IRIS[variant % ANIME_IRIS.length] });
  const eyeWhite = new THREE.MeshBasicMaterial({ color: 0xf4f4f4 });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x050505 });
  const shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const disc = geo('an-disc', () => new THREE.CircleGeometry(1, 14));
  const pupils = [];
  [-1, 1].forEach((s) => {
    const e = pivot(head, s * 0.078, 0.17, 0.168);
    e.rotation.y = s * 0.42; e.rotation.x = -0.05;
    const w = mesh(disc, eyeWhite, 0, 0, 0, e); w.scale.set(0.064, 0.085, 1);
    const ir = mesh(disc, irisMat, 0, -0.006, 0.002, e); ir.scale.set(0.05, 0.07, 1);
    const pu = mesh(disc, pupilMat, 0, -0.008, 0.004, e); pu.scale.set(0.022, 0.032, 1); pupils.push(pu);
    const sh = mesh(disc, shineMat, s * -0.018, 0.022, 0.006, e); sh.scale.setScalar(0.013);
  });
  const mouth = mesh(geo('an-mouth', () => new THREE.BoxGeometry(0.03, 0.008, 0.01)), mat(0x6a2030), 0, 0.075, 0.178, head);

  // hair: cap, blunt bangs, long straight curtain, side locks
  const cap = mesh(geo('an-cap', () => new THREE.SphereGeometry(0.215, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.5)), hair, 0, 0.2, -0.01, head);
  cap.scale.set(1.04, 1.06, 1.02);
  const bangGeo = geo('an-bang', () => new THREE.BoxGeometry(0.075, 0.13, 0.03));
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.068, b = mesh(bangGeo, hair, x, 0.29 - Math.abs(i - 2) * 0.012, 0.175 - Math.abs(i - 2) * 0.022, head);
    b.rotation.y = -x * 2.2; b.rotation.x = -0.25;
  }
  const back = mesh(geo('an-back', () => new THREE.BoxGeometry(0.4, 0.85, 0.08).translate(0, -0.33, 0)), hair, 0, 0.2, -0.15, head);
  [-1, 1].forEach((s) => { const l = mesh(geo('an-lock', () => new THREE.BoxGeometry(0.06, 0.42, 0.06).translate(0, -0.15, 0)), hair, s * 0.19, 0.2, 0.06, head); l.rotation.z = s * 0.05; });

  blob(root, 0.38);
  return {
    root, body,
    pose(v) {
      const st = v.state, frozen = st === 'frozen', lunge = st === 'lunge';
      const w = Math.min(1, v.speed / 3), ph = v.phase, s = Math.sin(ph);
      if (!frozen) { // frozen = keep whatever pose she was caught in, like a statue
        const amp = lunge ? 1.0 : 0.7;
        legs[0].rotation.x = s * amp * w; legs[1].rotation.x = -s * amp * w;
        arms[0].rotation.x = lunge ? -1.25 + s * 0.15 : -s * 0.6 * w;      // arms reaching forward when lunging
        arms[1].rotation.x = lunge ? -1.25 - s * 0.15 : s * 0.6 * w;
        arms[0].rotation.z = -0.1; arms[1].rotation.z = 0.1;
        hips.rotation.x = lunge ? 0.35 : 0.08 * w;                          // low, forward lean
        body.position.y = Math.abs(Math.cos(ph)) * 0.04 * w;
      }
      // twitchy head: sudden snaps to odd angles (twitch from Enemies.js), cocked hard when watched
      const cock = frozen ? 0.55 : 0.12 * Math.sin(v.t * 0.7);
      neck.rotation.z = lerp(neck.rotation.z, cock + v.twitch, frozen ? 0.5 : 0.25);
      head.rotation.y = v.headYaw; head.rotation.x = v.headPitch;
      const dil = frozen ? 1.5 : lunge ? 0.45 : 1;                         // pupils: huge when watched, pinpricks when lunging
      pupils.forEach((p) => p.scale.set(0.022 * dil, 0.032 * dil, 1));
      irisMat.color.setHex(ANIME_IRIS[variant % ANIME_IRIS.length]).multiplyScalar(lunge ? 1.6 : 1);
      mouth.scale.set(lunge ? 1.6 : 1, lunge ? 4 : 1, 1);                 // opens when lunging
      back.rotation.x = -0.25 * w;
    },
  };
}

// -------------------------------------------------------------------- PILLOW
// Puffy floating pillow with button eyes and a stitched grin. Small, many, swarming.
const PILLOW_COLORS = [0xeeeae0, 0xbccbe2, 0xebc4cc, 0xe8dcae, 0xd4d4d4];
// front-surface depth of the puffed pillow at (x, y), so the face sits on it
const pillowZ = (x, y) => {
  const nx = x / 0.31, ny = y / 0.21;
  return 0.1 * (0.12 + Math.sqrt(Math.max(0, 1 - nx * nx)) * Math.sqrt(Math.max(0, 1 - ny * ny)) * 1.25);
};
const pillowGeo = () => {
  const g = new THREE.BoxGeometry(0.62, 0.42, 0.2, 10, 8, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const nx = x / 0.31, ny = y / 0.21;
    const puff = Math.sqrt(Math.max(0, 1 - nx * nx)) * Math.sqrt(Math.max(0, 1 - ny * ny));
    p.setZ(i, z * (0.12 + puff * 1.25));
    // pinched corners stick out a bit (classic pillow ears)
    p.setX(i, x * (1 + 0.06 * Math.abs(ny))); p.setY(i, y * (1 + 0.06 * Math.abs(nx)));
  }
  g.computeVertexNormals(); return g;
};

export function buildPillow(variant = 0) {
  const root = new THREE.Group();
  const body = pivot(root, 0, 0.45, 0);
  const cloth = mat(PILLOW_COLORS[variant % PILLOW_COLORS.length], { flatShading: false, roughness: 1, emissiveIntensity: 0.1 });
  const thread = mat(0x1a1010);
  const cushion = mesh(geo('pi-body', pillowGeo), cloth, 0, 0, 0, body);
  // button eyes + stitched grin on the front (+Z) face
  const button = geo('pi-eye', () => new THREE.CylinderGeometry(0.034, 0.034, 0.02, 8).rotateX(Math.PI / 2));
  const eyes = [-1, 1].map((s) => mesh(button, thread, s * 0.09, 0.055, pillowZ(0.09, 0.055) + 0.002, body));
  const grin = pivot(body, 0, -0.045, pillowZ(0.09, -0.045) + 0.004);
  mesh(geo('pi-mouth', () => new THREE.BoxGeometry(0.2, 0.012, 0.01)), thread, 0, 0, 0, grin);
  const stitch = geo('pi-stitch', () => new THREE.BoxGeometry(0.01, 0.045, 0.01));
  for (let i = 0; i < 5; i++) mesh(stitch, thread, (i - 2) * 0.045, 0, 0, grin);
  if (variant % 2) { eyes[1].scale.set(1.5, 1.5, 1); } // mismatched button eye on some
  const shadow = blob(root, 0.24);
  body.scale.setScalar(1.15);

  return {
    root, body,
    pose(v) {
      const w = Math.min(1, v.speed / 2.5);
      const hop = Math.abs(Math.sin(v.phase)) * 0.28 * w;
      const hover = Math.sin(v.t * 2.1 + variant) * 0.06;
      body.position.y = 0.45 + hover + hop + (v.state === 'chase' ? 0.15 : 0);
      const squash = 1 - (0.28 - hop) * 0.5 * w;                         // squash at the bottom of each hop
      cushion.scale.set(1 + (1 - squash) * 0.6, squash, 1);
      body.rotation.x = -0.25 * w + Math.sin(v.t * 1.3 + variant) * 0.06; // tips forward into the hop
      body.rotation.z = Math.sin(v.t * 1.7 + variant * 2) * 0.12;
      body.rotation.y = v.headYaw * 0.6;
      grin.scale.y = v.state === 'chase' ? 2.2 : 1;
      shadow.scale.setScalar(0.26 * (1 - hop));
    },
  };
}

// What the game uses: the 2D high-res sprite when its PNG is there, the procedural model until then.
// Everything ends up on RENDER.ENEMY_LAYER (see enemySprites.js).
export const BUILDERS = {
  blonde: (variant) => withSprite('blonde', variant, buildBlonde(variant)),
  anime: (variant) => withSprite('anime', variant, buildAnime(variant)),
  pillow: (variant) => withSprite('pillow', variant, buildPillow(variant)),
};
export { setMaxAnisotropy, setSpriteBase, SPRITE_OPTIONS, ENEMY_LAYER } from './enemySprites.js';
