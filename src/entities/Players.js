// Player avatars (remote players) + first-person phone view model (CHARACTERS session).
// See CONTRACT.md for the API.
import * as THREE from 'three';
import { PLAYER_COLORS } from '../core/Constants.js';

const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// ===================================================================== avatars
const G = {}; // shared geometry
function geos() {
  if (G.ready) return G;
  G.leg = new THREE.CylinderGeometry(0.085, 0.075, 0.78, 7).translate(0, -0.39, 0);
  G.shoe = new THREE.BoxGeometry(0.13, 0.08, 0.24).translate(0, -0.78, 0.04);
  G.torso = new THREE.BoxGeometry(0.46, 0.6, 0.26, 1, 1, 1).translate(0, 0.3, 0);
  G.pocket = new THREE.BoxGeometry(0.3, 0.12, 0.02);
  G.hood = new THREE.BoxGeometry(0.34, 0.14, 0.12);
  G.arm = new THREE.CylinderGeometry(0.068, 0.058, 0.58, 7).translate(0, -0.29, 0);
  G.hand = new THREE.SphereGeometry(0.06, 7, 5).translate(0, -0.62, 0);
  G.head = new THREE.SphereGeometry(0.17, 12, 9).translate(0, 0.17, 0);
  G.hair = new THREE.SphereGeometry(0.178, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.45).translate(0, 0.18, -0.01);
  G.eye = new THREE.SphereGeometry(0.022, 6, 4);
  G.phone = new THREE.BoxGeometry(0.075, 0.14, 0.014);
  G.screen = new THREE.PlaneGeometry(0.064, 0.122);
  G.ring = new THREE.RingGeometry(0.55, 0.7, 24).rotateX(-Math.PI / 2);
  G.ready = true;
  return G;
}
const M = {};
function mats() {
  if (M.ready) return M;
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true, ...o });
  M.skin = std(0xf0c8a8, { emissive: 0xf0c8a8, emissiveIntensity: 0.08 });
  M.jeans = std(0x2c3a55);
  M.shoe = std(0x222222);
  M.hair = std(0x3a2a1c);
  M.eye = new THREE.MeshBasicMaterial({ color: 0x111111 });
  M.phone = std(0x111111);
  M.screen = new THREE.MeshBasicMaterial({ color: 0x9fe6ff });
  const hc = document.createElement('canvas'); hc.width = hc.height = 64;
  const hx = hc.getContext('2d'), grd = hx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(190,240,255,1)'); grd.addColorStop(0.35, 'rgba(120,210,255,0.45)'); grd.addColorStop(1, 'rgba(120,210,255,0)');
  hx.fillStyle = grd; hx.fillRect(0, 0, 64, 64);
  M.halo = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(hc), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  M.ring = new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
  M.ready = true;
  return M;
}

function makeTag() {
  const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 64;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(1.1, 0.275, 1); sprite.renderOrder = 10;
  return { sprite, canvas, tex, key: '' };
}
function drawTag(tag, name, color, down) {
  const key = name + color + down;
  if (tag.key === key) return; tag.key = key;
  const c = tag.canvas.getContext('2d');
  c.clearRect(0, 0, 256, 64);
  const label = down ? `✚ ${name} · DOWN` : name;
  c.font = 'bold 30px system-ui, sans-serif';
  const w = Math.min(248, c.measureText(label).width + 28);
  c.fillStyle = down ? 'rgba(150,0,0,0.75)' : 'rgba(0,0,0,0.55)';
  c.beginPath(); c.roundRect((256 - w) / 2, 8, w, 48, 14); c.fill();
  c.fillStyle = down ? '#ffffff' : hex(color);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(label, 128, 33, 236);
  tag.tex.needsUpdate = true;
}

function buildAvatar(color) {
  const g = geos(), m = mats();
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, emissive: color, emissiveIntensity: 0.12 });
  const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.55), roughness: 0.85, flatShading: true });
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const legs = [-1, 1].map((s) => {
    const p = new THREE.Group(); p.position.set(s * 0.11, 0.82, 0); body.add(p);
    p.add(new THREE.Mesh(g.leg, m.jeans), new THREE.Mesh(g.shoe, m.shoe));
    return p;
  });
  const torso = new THREE.Group(); torso.position.y = 0.8; body.add(torso);
  torso.add(new THREE.Mesh(g.torso, cloth));
  const pocket = new THREE.Mesh(g.pocket, dark); pocket.position.set(0, 0.16, 0.135); torso.add(pocket);
  const hood = new THREE.Mesh(g.hood, dark); hood.position.set(0, 0.6, -0.12); torso.add(hood);
  const arms = [-1, 1].map((s) => {
    const p = new THREE.Group(); p.position.set(s * 0.3, 0.55, 0); torso.add(p);
    p.add(new THREE.Mesh(g.arm, cloth), new THREE.Mesh(g.hand, m.skin));
    return p;
  });
  const head = new THREE.Group(); head.position.y = 0.62; torso.add(head);
  head.add(new THREE.Mesh(g.head, m.skin), new THREE.Mesh(g.hair, m.hair));
  [-1, 1].forEach((s) => { const e = new THREE.Mesh(g.eye, m.eye); e.position.set(s * 0.06, 0.19, 0.152); head.add(e); });
  // phone in the right hand (right = -X for a model facing +Z)
  const phone = new THREE.Group(); phone.position.set(0, -0.64, 0.06); phone.rotation.x = 1.25; arms[0].add(phone);
  phone.add(new THREE.Mesh(g.phone, m.phone));
  const screen = new THREE.Mesh(g.screen, m.screen); screen.position.z = -0.008; screen.rotation.y = Math.PI; phone.add(screen);
  // soft additive glow so everyone can see who has the phone
  const halo = new THREE.Sprite(M.halo); halo.scale.setScalar(0.45); halo.position.z = -0.03; phone.add(halo);
  const ring = new THREE.Mesh(g.ring, M.ring.clone()); ring.position.y = 0.03; root.add(ring);
  const tag = makeTag(); root.add(tag.sprite);
  return { root, body, legs, torso, arms, head, phone, ring, tag, cloth, dark };
}

export function createPlayerAvatars(scene) {
  const avatars = new Map();
  // one shared light that follows whoever holds the phone (constant light count = no shader recompiles)
  const phoneLight = new THREE.PointLight(0x9fe6ff, 0, 4, 2);
  scene.add(phoneLight);
  const tmp = new THREE.Vector3();
  let t = 0;

  function setColor(a, colorIndex) {
    const color = PLAYER_COLORS[((colorIndex | 0) % PLAYER_COLORS.length + PLAYER_COLORS.length) % PLAYER_COLORS.length];
    if (a.color === color) return;
    a.color = color;
    a.rig.cloth.color.setHex(color); a.rig.cloth.emissive.setHex(color);
    a.rig.dark.color.setHex(color).multiplyScalar(0.55);
  }

  return {
    upsert(id, { name, colorIndex } = {}) {
      let a = avatars.get(id);
      if (!a) {
        const rig = buildAvatar(PLAYER_COLORS[0]);
        scene.add(rig.root);
        a = { rig, name: name || 'player', color: null, s: null, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, phase: 0, down: 0, placed: false, phoneT: 0 };
        avatars.set(id, a);
        rig.root.visible = false; // until the first setState
      }
      if (name) a.name = name;
      if (colorIndex != null) setColor(a, colorIndex);
      else if (a.color == null) setColor(a, 0);
    },
    remove(id) {
      const a = avatars.get(id); if (!a) return;
      scene.remove(a.rig.root);
      a.rig.cloth.dispose(); a.rig.dark.dispose(); a.rig.ring.material.dispose();
      a.rig.tag.tex.dispose(); a.rig.tag.sprite.material.dispose();
      avatars.delete(id);
    },
    setState(id, s) {
      const a = avatars.get(id); if (!a || !s) return;
      a.s = s;
      if (!a.placed) { a.placed = true; a.x = s.x; a.y = s.y || 0; a.z = s.z; a.yaw = s.yaw || 0; }
      a.rig.root.visible = s.hidden == null; // inside a vent / locker
    },
    animate(dt) {
      t += dt;
      let holder = null;
      for (const a of avatars.values()) {
        const s = a.s; if (!s) continue;
        const r = a.rig;
        // smooth towards the 15 Hz network state
        const k = damp(12, dt);
        const px = a.x, pz = a.z;
        if (Math.hypot(s.x - a.x, s.z - a.z) > 4) { a.x = s.x; a.z = s.z; } // teleport/respawn
        else { a.x += (s.x - a.x) * k; a.z += (s.z - a.z) * k; }
        a.y += ((s.y || 0) - a.y) * k;
        a.yaw += wrapA((s.yaw || 0) - a.yaw) * damp(14, dt);
        a.pitch += ((s.pitch || 0) - a.pitch) * k;
        const inst = dt > 0 ? Math.hypot(a.x - px, a.z - pz) / dt : 0;
        a.speed += (Math.min(inst, 8) - a.speed) * damp(8, dt);
        const alive = s.alive !== false;
        a.down += ((alive ? 0 : 1) - a.down) * damp(alive ? 5 : 7, dt);

        r.root.position.set(a.x, a.y, a.z);
        r.root.rotation.y = a.yaw + Math.PI; // camera looks down -Z, the model faces +Z

        // walk / sprint cycle
        const moving = alive && (s.moving || a.speed > 0.6);
        const sprint = moving && s.sprinting;
        const w = moving ? Math.min(1, a.speed / 3.3) : 0;
        a.phase += dt * (sprint ? 11 : 7.5) * (moving ? 1 : 0);
        const sw = Math.sin(a.phase);
        const legAmp = (sprint ? 0.9 : 0.55) * w, armAmp = (sprint ? 0.9 : 0.45) * w;
        r.legs[0].rotation.x = sw * legAmp; r.legs[1].rotation.x = -sw * legAmp;
        r.arms[1].rotation.x = sw * armAmp;
        r.torso.rotation.x = sprint ? 0.25 : 0.04 * w;
        r.body.position.y = Math.abs(Math.cos(a.phase)) * (sprint ? 0.06 : 0.03) * w;

        // phone: right arm raised in front of the chest, screen glowing
        a.phoneT += ((s.hasPhone && alive ? 1 : 0) - a.phoneT) * damp(8, dt);
        r.phone.visible = !!s.hasPhone;
        r.arms[0].rotation.x = -sw * armAmp * (1 - a.phoneT) - 1.15 * a.phoneT;
        r.arms[0].rotation.z = 0.4 * a.phoneT; // hand in front of the chest
        if (s.hasPhone) holder = a;

        // head follows the player's look pitch
        r.head.rotation.x = -a.pitch * 0.7 * (1 - a.down);

        // collapsed: lying on the back, arms spread, red pulsing ring + DOWN tag
        const d = a.down;
        r.body.rotation.x = -Math.PI / 2 * d;
        r.body.position.y += 0.14 * d;
        r.body.position.z = 0.75 * d; // centre the body over the player's position
        if (d > 0.01) {
          r.arms[0].rotation.z = -1.3 * d; r.arms[1].rotation.z = 1.3 * d;
          r.arms[1].rotation.x *= 1 - d;
          r.legs[0].rotation.z = -0.2 * d; r.legs[1].rotation.z = 0.2 * d;
          r.head.rotation.y = Math.sin(t * 2.2) * 0.35 * d; // "help…"
        } else { r.arms[1].rotation.z = 0; r.legs[0].rotation.z = r.legs[1].rotation.z = 0; r.head.rotation.y = 0; }
        r.ring.visible = !alive;
        if (!alive) { const p = 0.5 + 0.5 * Math.sin(t * 5); r.ring.material.opacity = 0.35 + 0.45 * p; r.ring.scale.setScalar(1 + 0.15 * p); }
        r.tag.sprite.position.y = 2.05 - 1.35 * d;
        drawTag(r.tag, a.name, a.color, !alive);
      }
      if (holder) {
        holder.rig.phone.getWorldPosition(tmp);
        phoneLight.position.copy(tmp);
        phoneLight.intensity = 1.4 + Math.sin(t * 3) * 0.2;
      } else phoneLight.intensity = 0;
    },
    clear() { for (const id of [...avatars.keys()]) this.remove(id); },
  };
}

// ================================================================== view model
// First-person hand holding the phone. The battery % is drawn on the screen (CanvasTexture).
// Drawn on top of the world (depthTest off + renderOrder) so it never clips into walls.
export function createViewModel(camera) {
  const root = new THREE.Group();
  const rig = new THREE.Group(); root.add(rig);
  camera.add(root);
  const BASE = new THREE.Vector3(0.17, -0.17, -0.36);
  root.position.copy(BASE);

  let order = 900;
  const top = (mat) => { mat.depthTest = false; mat.depthWrite = false; return mat; };
  const part = (geo, mat, x, y, z, parent = rig) => {
    const m = new THREE.Mesh(geo, top(mat)); m.position.set(x, y, z); m.renderOrder = order++; m.frustumCulled = false; parent.add(m); return m;
  };
  // unlit materials with baked per-face shading: the flashlight sits right next to the hand
  // and would blow lit materials out to white
  const LIGHT_DIR = new THREE.Vector3(0.3, 0.8, 0.6).normalize();
  const shade = (geo) => {
    const n = geo.attributes.normal, cols = new Float32Array(n.count * 3), v = new THREE.Vector3();
    for (let i = 0; i < n.count; i++) {
      const k = 0.45 + 0.55 * Math.max(0, v.fromBufferAttribute(n, i).dot(LIGHT_DIR));
      cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = k;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  };
  const flat = (color) => new THREE.MeshBasicMaterial({ color, vertexColors: true });
  const SKIN = 0xd9a582;
  // sleeve + hand behind the phone
  const sleeve = part(shade(new THREE.CylinderGeometry(0.038, 0.048, 0.32, 8)), flat(0x3d424e), 0.035, -0.17, 0.09);
  sleeve.rotation.set(-0.9, 0, 0.35);
  const palm = part(shade(new THREE.BoxGeometry(0.072, 0.085, 0.03)), flat(SKIN), 0.012, -0.045, -0.018);
  palm.rotation.z = 0.15;
  // the phone
  const phone = new THREE.Group(); rig.add(phone);
  const gc = document.createElement('canvas'); gc.width = gc.height = 64;
  const gx = gc.getContext('2d'), gg = gx.createRadialGradient(32, 32, 4, 32, 32, 32);
  gg.addColorStop(0, 'rgba(255,255,255,1)'); gg.addColorStop(0.5, 'rgba(255,255,255,0.5)'); gg.addColorStop(1, 'rgba(255,255,255,0)');
  gx.fillStyle = gg; gx.fillRect(0, 0, 64, 64);
  const glow = part(new THREE.PlaneGeometry(0.2, 0.3), new THREE.MeshBasicMaterial({ color: 0x40ff70, map: new THREE.CanvasTexture(gc), transparent: true, opacity: 0, blending: THREE.AdditiveBlending }), 0, 0, -0.008, phone);
  part(shade(new THREE.BoxGeometry(0.074, 0.148, 0.011)), flat(0x2a2a30), 0, 0, 0, phone);
  const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const screenMat = new THREE.MeshBasicMaterial({ map: tex });
  part(new THREE.PlaneGeometry(0.066, 0.134), screenMat, 0, 0, 0.0058, phone);
  // fingers curling round the left edge + thumb on the right edge (in front of the phone)
  const fingerGeo = shade(new THREE.BoxGeometry(0.016, 0.017, 0.018));
  for (let i = 0; i < 3; i++) part(fingerGeo, flat(SKIN), -0.041, -0.014 - i * 0.021, 0.001);
  const thumb = part(shade(new THREE.BoxGeometry(0.02, 0.045, 0.018)), flat(SKIN), 0.04, -0.035, 0.004);
  thumb.rotation.z = -0.25;
  rig.rotation.set(0.12, -0.32, 0.05);

  // ---- screen drawing ----
  const ctx = canvas.getContext('2d');
  let lastKey = '';
  function draw(pct, charging, flashlight, blink) {
    const key = `${pct}|${charging}|${flashlight}|${blink}`;
    if (key === lastKey) return; lastKey = key;
    const c = ctx;
    const grad = c.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#101a2c'); grad.addColorStop(1, '#05070c');
    c.fillStyle = grad; c.fillRect(0, 0, 128, 256);
    // status bar
    c.fillStyle = '#8a94a8'; c.font = '11px system-ui, sans-serif'; c.textBaseline = 'top';
    c.textAlign = 'left'; c.fillText('No Service', 8, 6);
    c.textAlign = 'right'; c.fillText('3:33', 120, 6);
    if (flashlight) { c.fillStyle = '#ffe9a8'; c.beginPath(); c.moveTo(70, 8); c.lineTo(80, 8); c.lineTo(77, 18); c.lineTo(73, 18); c.fill(); }
    // battery
    const col = pct >= 100 ? '#40ff70' : pct < 20 ? '#ff3b3b' : pct < 50 ? '#ffb020' : '#58e060';
    const bx = 34, by = 52, bw = 60, bh = 112;
    c.strokeStyle = '#d0d6e0'; c.lineWidth = 4; c.strokeRect(bx, by, bw, bh);
    c.fillStyle = '#d0d6e0'; c.fillRect(bx + 18, by - 10, 24, 8);
    const fh = Math.max(0, Math.min(1, pct / 100)) * (bh - 10);
    c.fillStyle = col; c.fillRect(bx + 5, by + bh - 5 - fh, bw - 10, fh);
    if (charging) { // lightning bolt
      c.fillStyle = '#ffffff'; c.strokeStyle = '#05070c'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(70, 66); c.lineTo(50, 112); c.lineTo(64, 112); c.lineTo(56, 150); c.lineTo(80, 100); c.lineTo(66, 100); c.lineTo(74, 66); c.closePath(); c.fill(); c.stroke();
    }
    // percentage
    c.fillStyle = col; c.font = 'bold 40px system-ui, sans-serif'; c.textAlign = 'center';
    c.fillText(`${pct}%`, 64, 176);
    c.font = 'bold 12px system-ui, sans-serif';
    let msg = '', mcol = '#8a94a8';
    if (pct >= 100) { msg = 'GO TO THE EXIT'; mcol = '#40ff70'; }
    else if (charging) { msg = 'CHARGING…'; mcol = '#40ff70'; }
    else if (pct < 15) { msg = blink ? 'LOW BATTERY' : ''; mcol = '#ff3b3b'; }
    else msg = 'find an outlet';
    c.fillStyle = mcol; c.fillText(msg, 64, 226);
    tex.needsUpdate = true;
  }

  let raise = 0, bob = 0, swayX = 0, swayY = 0, prevYaw = camera.rotation.y, prevPitch = camera.rotation.x, time = 0;
  return {
    update(dt, { hasPhone, charge = 0, charging, moving, sprinting, flashlight } = {}) {
      time += dt;
      raise += ((hasPhone ? 1 : 0) - raise) * damp(9, dt);
      root.visible = raise > 0.01;
      if (!root.visible) { prevYaw = camera.rotation.y; prevPitch = camera.rotation.x; return; }
      const pct = Math.max(0, Math.min(100, Math.round(charge * 100)));
      draw(pct, !!charging, !!flashlight, Math.floor(time * 2.5) % 2 === 0);

      // green pulse while charging
      const pulse = charging ? 0.5 + 0.5 * Math.sin(time * 6) : 0;
      glow.material.opacity += ((charging ? 0.15 + 0.35 * pulse : 0) - glow.material.opacity) * damp(10, dt);
      screenMat.color.setRGB(1 - 0.25 * pulse, 1, 1 - 0.25 * pulse);

      // sway: lags behind mouse look, bobs with steps, dips while sprinting
      const dYaw = wrapA(camera.rotation.y - prevYaw), dPitch = camera.rotation.x - prevPitch;
      prevYaw = camera.rotation.y; prevPitch = camera.rotation.x;
      const inv = dt > 0 ? 1 / dt : 0;
      swayX += (Math.max(-0.04, Math.min(0.04, dYaw * inv * 0.012)) - swayX) * damp(10, dt);
      swayY += (Math.max(-0.03, Math.min(0.03, -dPitch * inv * 0.01)) - swayY) * damp(10, dt);
      if (moving) bob += dt * (sprinting ? 13 : 8.5);
      const amp = moving ? (sprinting ? 0.016 : 0.008) : 0;
      const breathe = Math.sin(time * 1.6) * 0.002;
      root.position.set(
        BASE.x + swayX + Math.sin(bob) * amp,
        BASE.y + swayY - Math.abs(Math.cos(bob)) * amp + breathe - (1 - raise) * 0.3 - (sprinting ? 0.04 : 0),
        BASE.z,
      );
      root.rotation.set(sprinting ? -0.35 : 0, swayX * 2, (sprinting ? 0.25 : 0) + Math.sin(bob) * amp * 2);
    },
  };
}
