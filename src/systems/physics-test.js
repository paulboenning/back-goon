// Headless checks for Physics.js. Open /src/systems/physics-test.html. Results also in window.__physTest.
import * as THREE from 'three';
import { createPhysics } from './Physics.js';

const out = document.getElementById('out');
const results = [];
function log(ok, name, info = '') {
  results.push({ ok, name, info });
  out.insertAdjacentHTML('beforeend', `<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${name} ${info}\n`);
}
function note(s) { out.insertAdjacentHTML('beforeend', `     ${s}\n`); }

// deterministic rng
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function fakeMap({ W = 16, H = 16, cellSize = 4, wallHeight = 3, offX = 0, offZ = 0, seed = 1, density = 0.25 }) {
  const r = rng(seed); const grid = new Uint8Array(W * H);
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++)
    grid[z * W + x] = (x === 0 || z === 0 || x === W - 1 || z === H - 1 || r() < density) ? 1 : 0;
  const isWall = (cx, cz) => cx < 0 || cz < 0 || cx >= W || cz >= H || grid[cz * W + cx] === 1;
  return {
    cellSize, width: W, height: H, wallHeight, grid, isWall,
    cellToWorld: (cx, cz) => ({ x: offX + (cx + 0.5) * cellSize, z: offZ + (cz + 0.5) * cellSize }),
    worldToCell: (x, z) => ({ cx: Math.floor((x - offX) / cellSize), cz: Math.floor((z - offZ) / cellSize) }),
  };
}
const inWall = (map, x, z) => { const c = map.worldToCell(x, z); return map.isWall(c.cx, c.cz); };
function openCells(map) { const l = []; for (let z = 0; z < map.height; z++) for (let x = 0; x < map.width; x++) if (!map.isWall(x, z)) l.push([x, z]); return l; }

// distance from point to nearest wall cell (for "circle overlaps wall" checks)
function penetration(map, x, z, r) {
  const c = map.worldToCell(x, z); let worst = 0; const cs = map.cellSize;
  const o = map.cellToWorld(0, 0); const ox = o.x - cs / 2, oz = o.z - cs / 2;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (!map.isWall(c.cx + dx, c.cz + dz)) continue;
    const minX = ox + (c.cx + dx) * cs, minZ = oz + (c.cz + dz) * cs;
    const nx = Math.max(minX, Math.min(x, minX + cs)), nz = Math.max(minZ, Math.min(z, minZ + cs));
    const d = Math.hypot(x - nx, z - nz); worst = Math.max(worst, r - d);
  }
  return worst;
}

const configs = [
  { name: 'cs4', cellSize: 4, wallHeight: 3, seed: 1 },
  { name: 'cs2', cellSize: 2, wallHeight: 2.6, seed: 7, density: 0.3, W: 24, H: 24 },
  { name: 'cs3-offset', cellSize: 3, wallHeight: 3.2, seed: 3, offX: -20, offZ: 11 },
];

for (const cfg of configs) {
  const map = fakeMap(cfg); const ph = createPhysics(map); const R = rng(99);
  const cells = openCells(map);

  // ---------------- phone throws ----------------
  let throws = 0, tunnels = 0, outOfBounds = 0, unsettled = 0, maxSettle = 0, sumSettle = 0, nan = 0, maxPen = 0;
  for (const dtv of [1 / 60, 1 / 30, 0.1]) for (const power of [9, 18, 30]) for (let k = 0; k < 60; k++) {
    const [cx, cz] = cells[Math.floor(R() * cells.length)]; const c = map.cellToWorld(cx, cz);
    const from = new THREE.Vector3(c.x + (R() - 0.5) * map.cellSize * 0.8, 1.4, c.z + (R() - 0.5) * map.cellSize * 0.8);
    ph.resolveCircle(from, 0.35);
    const yaw = R() * Math.PI * 2, pitch = (R() - 0.3) * 1.6;
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const prop = ph.createProp({ x: 0, y: 0, z: 0, radius: 0.12 });
    ph.throwProp(prop, from, dir, power); throws++;
    let t = 0, settledAt = -1, bad = false;
    while (t < 12) {
      ph.stepProp(prop, dtv); t += dtv;
      const p = prop.pos;
      if (!Number.isFinite(p.x + p.y + p.z)) { nan++; bad = true; break; }
      if (inWall(map, p.x, p.z)) { tunnels++; bad = true; break; }
      if (p.y < prop.radius - 1e-6 || p.y > map.wallHeight - prop.radius + 1e-6) { outOfBounds++; bad = true; break; }
      maxPen = Math.max(maxPen, penetration(map, p.x, p.z, prop.radius));
      if (prop.sleeping) { settledAt = t; break; }
    }
    if (!bad) { if (settledAt < 0) unsettled++; else { maxSettle = Math.max(maxSettle, settledAt); sumSettle += settledAt; } }
  }
  log(tunnels === 0 && nan === 0 && outOfBounds === 0, `[${cfg.name}] phone: no tunnelling / NaN / floor-ceiling escape`,
    `(${throws} throws, tunnels=${tunnels} nan=${nan} oob=${outOfBounds}, max overlap ${maxPen.toFixed(4)} m)`);
  log(unsettled === 0, `[${cfg.name}] phone always settles`, `(unsettled=${unsettled}, avg ${(sumSettle / (throws - unsettled)).toFixed(2)} s, max ${maxSettle.toFixed(2)} s)`);

  // ---------------- characters ramming walls ----------------
  let charBad = 0, charPen = 0, bonks = 0;
  for (const dtv of [1 / 60, 0.1]) for (let k = 0; k < 40; k++) {
    const [cx, cz] = cells[Math.floor(R() * cells.length)]; const c = map.cellToWorld(cx, cz);
    const body = ph.createBody({ x: c.x, y: 0, z: c.z, radius: 0.35, height: 1.75 });
    const yaw = R() * Math.PI * 2;
    for (let t = 0; t < 6; t += dtv) {
      const st = ph.moveCharacter(body, { moveX: Math.sin(t * 1.3) * 0.4, moveZ: -1, yaw: yaw + t * 0.4, sprint: true, jump: R() < 0.02, frozen: false }, dtv);
      if (st.bonked) bonks++;
      ph.cameraEffects(body, dtv);
      if (!Number.isFinite(body.pos.x + body.pos.z + body.pos.y) || inWall(map, body.pos.x, body.pos.z)) { charBad++; break; }
      charPen = Math.max(charPen, penetration(map, body.pos.x, body.pos.z, body.radius));
    }
  }
  log(charBad === 0 && charPen < 0.01, `[${cfg.name}] characters never enter walls`, `(bad=${charBad}, max overlap ${charPen.toFixed(4)} m, bonks=${bonks})`);

  // ---------------- resolveCircle from inside a wall ----------------
  let stuck = 0, tried = 0;
  for (let z = 1; z < map.height - 1; z++) for (let x = 1; x < map.width - 1; x++) {
    if (!map.isWall(x, z)) continue;
    const openN = !map.isWall(x - 1, z) || !map.isWall(x + 1, z) || !map.isWall(x, z - 1) || !map.isWall(x, z + 1);
    if (!openN) continue;
    const c = map.cellToWorld(x, z); const p = new THREE.Vector3(c.x + 0.3, 0, c.z - 0.2); tried++;
    ph.resolveCircle(p, 0.4); if (inWall(map, p.x, p.z)) stuck++;
  }
  log(stuck === 0, `[${cfg.name}] resolveCircle pops points out of walls`, `(${tried} tried, stuck=${stuck})`);

  // ---------------- LOS vs dense sampling ----------------
  let agree = 0, total = 0;
  for (let k = 0; k < 3000; k++) {
    const a = cells[Math.floor(R() * cells.length)], b = cells[Math.floor(R() * cells.length)];
    const A = map.cellToWorld(a[0], a[1]), B = map.cellToWorld(b[0], b[1]);
    const ax = A.x + (R() - 0.5) * map.cellSize * 0.9, az = A.z + (R() - 0.5) * map.cellSize * 0.9;
    const bx = B.x + (R() - 0.5) * map.cellSize * 0.9, bz = B.z + (R() - 0.5) * map.cellSize * 0.9;
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.01); let ref = true;
    for (let i = 1; i < steps; i++) { const t = i / steps; if (inWall(map, ax + (bx - ax) * t, az + (bz - az) * t)) { ref = false; break; } }
    total++; if (ph.hasLineOfSight(ax, az, bx, bz) === ref) agree++;
  }
  log(agree / total > 0.995, `[${cfg.name}] hasLineOfSight matches a dense ray march`, `(${(100 * agree / total).toFixed(2)} % of ${total})`);
}

// ---------------- feel numbers on an open floor ----------------
{
  const map = fakeMap({ W: 40, H: 40, cellSize: 4, density: 0, seed: 5 }); const ph = createPhysics(map);
  const dt = 1 / 60; const c = map.cellToWorld(20, 20);
  const body = ph.createBody({ x: c.x, y: 0, z: c.z });
  const inp = { moveX: 0, moveZ: -1, yaw: 0, sprint: true, jump: false, frozen: false };
  let t = 0, emptyAt = -1, topSpeed = 0, steps = 0, noiseSprint = 0;
  while (t < 10) { const s = ph.moveCharacter(body, inp, dt); ph.cameraEffects(body, dt); t += dt;
    topSpeed = Math.max(topSpeed, Math.hypot(body.vel.x, body.vel.z)); if (s.footstep) steps++; if (s.sprinting) noiseSprint = s.noise;
    if (body.winded && emptyAt < 0) { emptyAt = t; break; } }
  note(`sprint: top speed ${topSpeed.toFixed(2)} m/s, empties after ${emptyAt.toFixed(2)} s, ${(steps / emptyAt).toFixed(2)} steps/s, noise ${noiseSprint}`);
  log(emptyAt > 3 && emptyAt < 8, 'stamina empties in 3..8 s of sprinting');
  // winded speed
  for (let i = 0; i < 60; i++) ph.moveCharacter(body, inp, dt);
  const s1 = ph.moveCharacter(body, inp, dt);
  note(`winded: speed ${Math.hypot(body.vel.x, body.vel.z).toFixed(2)} m/s, sprinting=${s1.sprinting}, noise ${s1.noise.toFixed(2)}`);
  log(!s1.sprinting && body.winded, 'cannot sprint while winded');
  // recover while idle
  inp.moveZ = 0; inp.sprint = false; t = 0; let rec = -1;
  const p0 = body.pos.clone();
  while (t < 10) { ph.moveCharacter(body, inp, dt); t += dt; if (!body.winded) { rec = t; break; } }
  note(`slide after letting go (winded walk speed): ${Math.hypot(body.pos.x - p0.x, body.pos.z - p0.z).toFixed(2)} m; recovers breath after ${rec.toFixed(2)} s idle`);
  // sprint slide distance
  body.stamina = 1; body.winded = false; inp.moveZ = -1; inp.sprint = true;
  for (let i = 0; i < 90; i++) ph.moveCharacter(body, inp, dt);
  inp.moveZ = 0; const p1 = body.pos.clone(); let stopT = 0;
  for (let i = 0; i < 120; i++) { ph.moveCharacter(body, inp, dt); stopT += dt; if (Math.hypot(body.vel.x, body.vel.z) < 0.01) break; }
  const slide = Math.hypot(body.pos.x - p1.x, body.pos.z - p1.z);
  note(`sprint stop: slides ${slide.toFixed(2)} m in ${stopT.toFixed(2)} s`);
  log(slide > 0.6 && slide < 2.5, 'sprint stop has a janky slide (0.6..2.5 m)');
  // jump
  inp.jump = true; let apex = 0, landed = 0, landNoise = 0; t = 0;
  for (let i = 0; i < 120; i++) { const s = ph.moveCharacter(body, inp, dt); inp.jump = false; apex = Math.max(apex, body.pos.y);
    if (s.landed) { landed = s.landed; landNoise = s.noise; } }
  note(`jump apex ${apex.toFixed(2)} m, landing impact ${landed.toFixed(2)} m/s, landing noise ${landNoise.toFixed(2)}`);
  log(apex > 0.5 && apex < 1.1 && landNoise > 0.5, 'jump + landing thud noise');
  // held jump must not bunny hop
  inp.jump = true; let jumps = 0, wasGround = true;
  for (let i = 0; i < 240; i++) { ph.moveCharacter(body, inp, dt); if (wasGround && !body.onGround) jumps++; wasGround = body.onGround; }
  inp.jump = false;
  log(jumps <= 1, 'holding Space jumps once', `(${jumps})`);
  // camera fx range
  let maxBob = 0, maxRoll = 0; inp.moveZ = -1; inp.sprint = true; body.stamina = 1; body.winded = false;
  ph.addShake(1);
  for (let i = 0; i < 300; i++) { ph.moveCharacter(body, inp, dt); const fx = ph.cameraEffects(body, dt); maxBob = Math.max(maxBob, Math.abs(fx.bobY)); maxRoll = Math.max(maxRoll, Math.abs(fx.roll)); }
  note(`camera: max |bobY| ${maxBob.toFixed(3)} m, max |roll| ${maxRoll.toFixed(3)} rad`);
  log(maxBob < 0.25 && maxRoll < 0.2, 'camera effects stay sane');
  // wall slide: run at 45° into a long wall
  const map2 = fakeMap({ W: 20, H: 20, cellSize: 4, density: 0, seed: 2 }); const ph2 = createPhysics(map2);
  const b2 = ph2.createBody({ x: 40, y: 0, z: 6 });
  let tang = 0; const i2 = { moveX: 0, moveZ: -1, yaw: Math.PI / 4, sprint: false, jump: false, frozen: false };
  for (let i = 0; i < 120; i++) { ph2.moveCharacter(b2, i2, dt); }
  tang = Math.abs(b2.vel.x);
  note(`wall slide at 45°: z=${b2.pos.z.toFixed(2)} (wall face at 4 + r), sliding speed ${tang.toFixed(2)} m/s`);
  log(tang > 1.5 && b2.pos.z >= 4.35 - 1e-3, 'slides along walls instead of sticking');
}

// ---------------- drop wake-up (Rules.dropPhone sets pos/vel directly) ----------------
{
  const map = fakeMap({ W: 10, H: 10, density: 0, seed: 1 }); const ph = createPhysics(map);
  const prop = ph.createProp({ x: 20, y: 1, z: 20 });
  for (let i = 0; i < 300 && !prop.sleeping; i++) ph.stepProp(prop, 1 / 60);
  const slept = prop.sleeping;
  prop.pos.set(12, 1.0, 12); prop.vel.set(2, 1.5, -1);
  ph.stepProp(prop, 1 / 60); const woke = !prop.sleeping && prop.pos.x > 12;
  let t = 0; while (!prop.sleeping && t < 5) { ph.stepProp(prop, 1 / 60); t += 1 / 60; }
  log(slept && woke && prop.sleeping, 'sleeping phone wakes when dropped and settles again', `(${t.toFixed(2)} s, y=${prop.pos.y.toFixed(3)})`);
}

// ---------------- perf ----------------
{
  const map = fakeMap({ seed: 11 }); const ph = createPhysics(map); const cells = openCells(map);
  const c = map.cellToWorld(...cells[0]); const body = ph.createBody({ x: c.x, y: 0, z: c.z });
  const inp = { moveX: 0.3, moveZ: -1, yaw: 0, sprint: true, jump: false, frozen: false };
  const t0 = performance.now();
  for (let i = 0; i < 100000; i++) { inp.yaw = i * 0.001; ph.moveCharacter(body, inp, 1 / 60); ph.cameraEffects(body, 1 / 60); }
  const t1 = performance.now();
  const prop = ph.createProp({ x: c.x, y: 1, z: c.z });
  for (let i = 0; i < 2000; i++) { if (prop.sleeping) ph.throwProp(prop, body.pos.clone().setY(1.4), new THREE.Vector3(Math.sin(i), 0.2, Math.cos(i)).normalize(), 12); ph.stepProp(prop, 1 / 60); }
  const t2 = performance.now();
  note(`perf: moveCharacter+cameraEffects ${((t1 - t0) * 10).toFixed(1)} ns/call, stepProp ${((t2 - t1) * 500).toFixed(1)} ns/call`);
}

// ---------------- top-down trace ----------------
{
  const map = fakeMap({ seed: 1 }); const ph = createPhysics(map);
  const cv = document.getElementById('cv'); const g = cv.getContext('2d'); const S = cv.width / (map.width * map.cellSize);
  g.fillStyle = '#c9b458';
  for (let z = 0; z < map.height; z++) for (let x = 0; x < map.width; x++) if (map.isWall(x, z)) g.fillRect(x * map.cellSize * S, z * map.cellSize * S, map.cellSize * S, map.cellSize * S);
  const cells = openCells(map); const R = rng(4);
  for (let k = 0; k < 14; k++) {
    const c = map.cellToWorld(...cells[Math.floor(R() * cells.length)]);
    const prop = ph.createProp({ x: 0, y: 0, z: 0 }); const yaw = R() * 6.28;
    ph.throwProp(prop, new THREE.Vector3(c.x, 1.4, c.z), new THREE.Vector3(-Math.sin(yaw), 0.15, -Math.cos(yaw)).normalize(), 9 + R() * 12);
    g.strokeStyle = `hsl(${k * 50},80%,60%)`; g.beginPath(); g.moveTo(prop.pos.x * S, prop.pos.z * S);
    for (let i = 0; i < 600 && !prop.sleeping; i++) { ph.stepProp(prop, 1 / 60); g.lineTo(prop.pos.x * S, prop.pos.z * S); }
    g.stroke(); g.fillStyle = '#fff'; g.fillRect(prop.pos.x * S - 2, prop.pos.z * S - 2, 4, 4);
  }
}

const failed = results.filter((r) => !r.ok);
out.insertAdjacentHTML('beforeend', `\n${failed.length ? `<span class="fail">${failed.length} FAILED</span>` : '<span class="pass">ALL PASS</span>'}\n`);
window.__physTest = { results, failed: failed.length, text: out.textContent };
