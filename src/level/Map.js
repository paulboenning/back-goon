// MAP — owned by the MAP session. See CONTRACT.md for the shape this must keep.
//
// The Backrooms: endless mono-yellow wallpaper, damp carpet, a drop ceiling full of buzzing
// fluorescent troffers (some flicker, some dead; it gets worse with `aggression`), liminal rooms,
// long corridors, pillar halls, dead-end alcoves, and fog so you never see far.
//
// Rendering strategy (cheap):
//  - walls / floor / ceiling are three merged BufferGeometries with world-space UVs;
//  - lighting is BAKED per vertex from the panel layout (with grid line-of-sight) and injected
//    as emissive into a Lambert material, so the flashlight still lights things on top;
//  - only POOL_SIZE real PointLights exist; they hop to the nearest live panels around the
//    camera and mirror each panel's flicker;
//  - panels are one InstancedMesh (unlit, per-instance colour = brightness).
import * as THREE from 'three';
import { makeRng } from '../core/rng.js';
import { generateLayout } from './layout.js';
import * as TEX from './textures.js';
import { createAmbience } from './ambience.js';

const CELL = 2;          // metres per grid cell
const GRID = 34;         // cells per side → 68 m × 68 m
const WALL_H = 2.8;      // floor to drop ceiling
const LINTEL_Y = 2.25;   // underside of doorway headers (visual only)
const POOL_SIZE = 6;     // real point lights following the camera
const POOL_INTENSITY = 4.5;
const FOG_COLOR = 0x17130a;   // dark, but still that dirty Backrooms yellow
const FOG_DENSITY = 0.072;
const PANEL_ON = new THREE.Color(1.0, 0.97, 0.84);
const PANEL_OFF = new THREE.Color(0.16, 0.155, 0.13);

export function buildMap(scene, { seed }) {
  const lay = generateLayout(makeRng(seed), GRID, GRID);
  const vis = makeRng((seed ^ 0x9e3779b9) >>> 0);   // cosmetic-only randomness, still deterministic
  const { W, H, grid } = lay;
  const idx = (cx, cz) => cz * W + cx;
  const isWall = (cx, cz) => cx < 0 || cz < 0 || cx >= W || cz >= H || grid[idx(cx, cz)] === 1;
  const cellToWorld = (cx, cz) => ({ x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL });
  const worldToCell = (x, z) => ({ cx: Math.floor(x / CELL), cz: Math.floor(z / CELL) });

  const group = new THREE.Group(); group.name = 'backrooms'; scene.add(group);
  const disposables = [];
  const keep = (o) => { disposables.push(o); return o; };

  // ---- atmosphere ----
  scene.background = new THREE.Color(FOG_COLOR);
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  group.add(new THREE.AmbientLight(0xffdc8a, 0.04));

  // ---- baked light per walkable cell ----
  const Lc = bakeCells(lay, isWall);
  const bakeAt = (hx, hz) => {   // hx, hz in half-cell units; averages the open cells touching that point
    const xs = hx & 1 ? [(hx - 1) >> 1] : [(hx >> 1) - 1, hx >> 1];
    const zs = hz & 1 ? [(hz - 1) >> 1] : [(hz >> 1) - 1, hz >> 1];
    let s = 0, n = 0;
    for (const x of xs) for (const z of zs) if (!isWall(x, z)) { s += Lc[idx(x, z)]; n++; }
    return n ? s / n : 0.04;
  };

  // ---- materials ----
  const bake = { uBake: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) } };
  const wallTex = keep(TEX.makeWallpaperTexture(WALL_H));
  const carpetTex = keep(TEX.makeCarpetTexture());
  const ceilTex = keep(TEX.makeCeilingTexture());
  const wallMat = keep(bakedMaterial({ map: wallTex }, bake));
  const floorMat = keep(bakedMaterial({ map: carpetTex, bumpMap: carpetTex, bumpScale: 1.2 }, bake));
  const ceilMat = keep(bakedMaterial({ map: ceilTex }, bake));

  // ---- floor + ceiling: per open cell, 2×2 sub-quads so light pools read ----
  const floorG = new GeoBuilder(), ceilG = new GeoBuilder(), holeG = new GeoBuilder(), stainG = new GeoBuilder();
  for (let cz = 0; cz < H; cz++) for (let cx = 0; cx < W; cx++) {
    if (isWall(cx, cz)) continue;
    const rotF = vis.int(0, 3), rotC = vis.int(0, 3);
    const damp = vis() < 0.16 ? vis.range(0.5, 0.8) : 1;
    const fb = floorG.count(), cb = ceilG.count();
    const lintel = lay.lintel[idx(cx, cz)];
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) {
      const x = cx * CELL + i * CELL / 2, z = cz * CELL + j * CELL / 2;
      const b = bakeAt(2 * cx + i, 2 * cz + j);
      const [fu, fv] = rotUV(i / 2, j / 2, rotF), [cu, cv] = rotUV(i / 2, j / 2, rotC);
      floorG.vert(x, 0, z, 0, 1, 0, fu, fv, i === 1 && j === 1 ? b * damp : b);
      if (!lintel) ceilG.vert(x, WALL_H, z, 0, -1, 0, cu, cv, b * 0.82);
    }
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const a = j * 3 + i;
      floorG.quad(fb + a, fb + a + 1, fb + a + 4, fb + a + 3);
      if (!lintel) ceilG.quad(cb + a, cb + a + 1, cb + a + 4, cb + a + 3);
    }
  }
  for (const t of lay.missingTiles) {   // black holes where a ceiling tile has fallen out
    const x0 = t.cx * CELL + t.tx * 0.5, z0 = t.cz * CELL + t.tz * 0.5, y = WALL_H - 0.004;
    const b = holeG.count();
    holeG.vert(x0, y, z0, 0, -1, 0, 0, 0, 0); holeG.vert(x0 + 0.5, y, z0, 0, -1, 0, 1, 0, 0);
    holeG.vert(x0 + 0.5, y, z0 + 0.5, 0, -1, 0, 1, 1, 0); holeG.vert(x0, y, z0 + 0.5, 0, -1, 0, 0, 1, 0);
    holeG.quad(b, b + 1, b + 2, b + 3);
  }

  for (let cz = 0; cz < H; cz++) for (let cx = 0; cx < W; cx++) {   // water stains on the ceiling
    if (isWall(cx, cz) || lay.lintel[idx(cx, cz)] || vis() > 0.09) continue;
    const r = vis.range(0.35, 0.8), x = (cx + vis.range(0.25, 0.75)) * CELL, z = (cz + vis.range(0.25, 0.75)) * CELL, y = WALL_H - 0.003;
    const b = bakeAt(2 * cx + 1, 2 * cz + 1) * 0.82, k = stainG.count(), rot = vis.int(0, 3);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz], n) => {
      const [u, v] = rotUV([0, 1, 1, 0][n], [0, 0, 1, 1][n], rot);
      stainG.vert(x + sx * r, y, z + sz * r, 0, -1, 0, u, v, b);
    });
    stainG.quad(k, k + 1, k + 2, k + 3);
  }

  // ---- walls: only faces that touch a walkable cell ----
  const wallG = new GeoBuilder();
  const ROWS = [[0, 0.45], [0.7, 0.82], [WALL_H, 1.0]];   // [y, light factor]: darker near the floor
  const wallUV = (nx, x, z) => (nx !== 0 ? (z + 3.7 * x) : (x + 3.7 * z)) / 8;
  for (let cz = 0; cz < H; cz++) for (let cx = 0; cx < W; cx++) {
    if (!isWall(cx, cz)) continue;
    for (const [dx, dz] of DIRS) {
      const ox = cx + dx, oz = cz + dz;
      if (ox < 0 || oz < 0 || ox >= W || oz >= H || isWall(ox, oz)) continue;
      const tx = dz !== 0 ? 1 : 0, tz = dx !== 0 ? 1 : 0;              // tangent along the face
      const fx = (cx + 0.5 + dx * 0.5) * CELL, fz = (cz + 0.5 + dz * 0.5) * CELL;
      const hx = 2 * cx + 1 + dx, hz = 2 * cz + 1 + dz;
      const base = wallG.count();
      for (const [y, f] of ROWS) for (let s = -1; s <= 1; s++) {
        const x = fx + tx * s * CELL / 2, z = fz + tz * s * CELL / 2;
        wallG.vert(x, y, z, dx, 0, dz, wallUV(dx, x, z), y / WALL_H, bakeAt(hx + tx * s, hz + tz * s) * f);
      }
      for (let r = 0; r < 2; r++) for (let s = 0; s < 2; s++) {
        const a = base + r * 3 + s;
        wallG.quad(a, a + 1, a + 4, a + 3);
      }
    }
  }
  // doorway headers
  for (let cz = 0; cz < H; cz++) for (let cx = 0; cx < W; cx++) {
    const l = lay.lintel[idx(cx, cz)];
    if (!l) continue;
    const b0 = Lc[idx(cx, cz)];
    const x0 = cx * CELL, z0 = cz * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
    let b = wallG.count();
    wallG.vert(x0, LINTEL_Y, z0, 0, -1, 0, x0 / 8, 0.02, b0 * 0.55); wallG.vert(x1, LINTEL_Y, z0, 0, -1, 0, x1 / 8, 0.02, b0 * 0.55);
    wallG.vert(x1, LINTEL_Y, z1, 0, -1, 0, x1 / 8, 0.1, b0 * 0.55); wallG.vert(x0, LINTEL_Y, z1, 0, -1, 0, x0 / 8, 0.1, b0 * 0.55);
    wallG.quad(b, b + 1, b + 2, b + 3);
    const faces = l === 1 ? [[x0, -1], [x1, 1]] : [[z0, -1], [z1, 1]];
    for (const [p, n] of faces) {
      b = wallG.count();
      const lb = Lc[idx(cx + (l === 1 ? n : 0), cz + (l === 2 ? n : 0))] ?? b0;
      for (const y of [LINTEL_Y, WALL_H]) for (const s of [0, 1]) {
        const x = l === 1 ? p : x0 + s * CELL, z = l === 1 ? z0 + s * CELL : p;
        wallG.vert(x, y, z, l === 1 ? n : 0, 0, l === 2 ? n : 0, wallUV(l === 1 ? n : 0, x, z), y / WALL_H, lb * (y === WALL_H ? 1 : 0.9));
      }
      wallG.quad(b, b + 1, b + 3, b + 2);
    }
  }

  const walls = new THREE.Mesh(keep(wallG.build()), wallMat);
  const floor = new THREE.Mesh(keep(floorG.build()), floorMat);
  const ceiling = new THREE.Mesh(keep(ceilG.build()), ceilMat);
  const holes = new THREE.Mesh(keep(holeG.build()), keep(new THREE.MeshBasicMaterial({ color: 0x030302 })));
  const stainMat = keep(bakedMaterial({ map: keep(TEX.makeStainTexture()), transparent: true, depthWrite: false }, bake));
  const stains = new THREE.Mesh(keep(stainG.build()), stainMat);
  for (const m of [walls, floor, ceiling, holes, stains]) { m.matrixAutoUpdate = false; m.updateMatrix(); group.add(m); }

  // ---- fluorescent panels ----
  const panelTex = keep(TEX.makePanelTexture());
  const panelGeo = keep(new THREE.PlaneGeometry(1.0, 0.5)); panelGeo.rotateX(Math.PI / 2);
  const panelMat = keep(new THREE.MeshBasicMaterial({ map: panelTex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const panelMesh = new THREE.InstancedMesh(panelGeo, panelMat, Math.max(1, lay.panels.length));
  const panels = lay.panels.map((p, i) => {
    const x = p.cx * CELL + 1.0, z = p.cz * CELL + 0.75;
    panelMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, WALL_H - 0.01, z));
    panelMesh.setColorAt(i, p.state === 'dead' ? PANEL_OFF : PANEL_ON);
    return { ...p, x, z, b: p.state === 'dead' ? 0 : 1, on: true, t: vis.range(0, 2), glitch: 0 };
  });
  panelMesh.count = lay.panels.length;
  panelMesh.instanceMatrix.needsUpdate = true;
  if (panelMesh.instanceColor) panelMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  panelMesh.frustumCulled = false;
  group.add(panelMesh);
  const panelByCell = new Map(panels.map((p) => [idx(p.cx, p.cz), p]));

  // real lights that hop between the panels nearest to the camera
  const pool = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const l = new THREE.PointLight(0xffefc6, 0, 9, 1.7);
    l.position.set(-100, -100, -100);
    group.add(l);
    pool.push({ light: l, panel: null, fade: 0 });
  }

  // ---- gameplay points ----
  const sp = cellToWorld(lay.spawn.cx, lay.spawn.cz);
  const spawnPoints = [[0, 0], [-1.1, -0.8], [1.1, -0.8], [-1.1, 0.9], [1.1, 0.9]].map(([ox, oz]) => ({ x: sp.x + ox, z: sp.z + oz }));
  const enemySpawns = lay.enemyCells.map((c) => cellToWorld(c.cx, c.cz));

  const ex = lay.exit, ec = cellToWorld(ex.cx, ex.cz);
  const exit = { x: ec.x + ex.dx * 0.35, z: ec.z + ex.dz * 0.35, radius: 1.6, nx: -ex.dx, nz: -ex.dz };

  const OUTLET_Y = 0.4;
  const outlets = lay.outlets.map((o, id) => {
    const c = cellToWorld(o.cx, o.cz);
    const tx = o.dz !== 0 ? 1 : 0, tz = o.dx !== 0 ? 1 : 0;
    return {
      id,
      x: c.x + o.dx * (CELL / 2 - 0.02) + tx * o.along,
      y: OUTLET_Y,
      z: c.z + o.dz * (CELL / 2 - 0.02) + tz * o.along,
      nx: -o.dx, nz: -o.dz,
    };
  });

  // ---- outlet visuals ----
  const glowTex = keep(TEX.makeGlowTexture());
  const scorchTex = keep(TEX.makeScorchTexture());
  const plateGeo = keep(new THREE.BoxGeometry(0.13, 0.13, 0.014));
  const cupGeo = keep(new THREE.CylinderGeometry(0.042, 0.042, 0.006, 20)); cupGeo.rotateX(Math.PI / 2);
  const pinGeo = keep(new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 8)); pinGeo.rotateX(Math.PI / 2);
  const ledGeo = keep(new THREE.BoxGeometry(0.014, 0.014, 0.006));
  const quadGeo = keep(new THREE.PlaneGeometry(1, 1));
  const plateMat = keep(new THREE.MeshLambertMaterial({ color: 0xe9e3cc, emissive: 0x262216 }));
  const plateDeadMat = keep(new THREE.MeshLambertMaterial({ color: 0x3a342a, emissive: 0x050403 }));
  const cupMat = keep(new THREE.MeshLambertMaterial({ color: 0xcfc8ae, emissive: 0x18150d }));
  const pinMat = keep(new THREE.MeshBasicMaterial({ color: 0x0a0907 }));
  const ledMats = {
    available: keep(new THREE.MeshBasicMaterial({ color: 0x46ff7a })),
    charging: keep(new THREE.MeshBasicMaterial({ color: 0x5fd8ff })),
    dead: keep(new THREE.MeshBasicMaterial({ color: 0x1a0c08 })),
  };
  const scorchMat = keep(new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  const outletViews = outlets.map((o) => {
    const g = new THREE.Group();
    g.position.set(o.x, o.y, o.z);
    g.lookAt(o.x + o.nx, o.y, o.z + o.nz);
    const plate = new THREE.Mesh(plateGeo, plateMat); plate.position.z = 0.007; g.add(plate);
    const cup = new THREE.Mesh(cupGeo, cupMat); cup.position.z = 0.015; g.add(cup);
    for (const s of [-1, 1]) { const pin = new THREE.Mesh(pinGeo, pinMat); pin.position.set(s * 0.0095, 0, 0.0185); g.add(pin); }
    const led = new THREE.Mesh(ledGeo, ledMats.available); led.position.set(0, 0.052, 0.016); g.add(led);
    const glowMat = keep(new THREE.MeshBasicMaterial({ map: glowTex, color: 0x46ff7a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.6 }));
    const glow = new THREE.Mesh(quadGeo, glowMat); glow.scale.setScalar(0.42); glow.position.set(0, 0.052, 0.02); g.add(glow);
    const scorch = new THREE.Mesh(quadGeo, scorchMat); scorch.scale.set(0.5, 0.6, 1); scorch.position.set(0, 0.1, 0.002); scorch.visible = false; g.add(scorch);
    group.add(g);
    return { g, plate, cup, led, glow, glowMat, scorch, state: null, phase: vis() * 6 };
  });
  const outletLight = new THREE.PointLight(0x5fd8ff, 0, 3.5, 2);
  outletLight.position.set(-100, -100, -100); group.add(outletLight);
  let outletFlash = 0, chargingId = -1;
  const sparks = [];
  const sparkMat = keep(new THREE.PointsMaterial({ color: 0xffd27a, size: 0.07, map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));

  // ---- hideouts: low wall vents and metal lockers ----
  const metalMat = keep(new THREE.MeshLambertMaterial({ color: 0x8a8a7e, emissive: 0x0d0d0a }));
  const lockerMat = keep(new THREE.MeshLambertMaterial({ color: 0x5f6b5a, emissive: 0x0a0c08 }));
  const voidBlack = keep(new THREE.MeshBasicMaterial({ color: 0x020201 }));
  const hideouts = (lay.hideouts || []).map((h, id) => {
    const c = cellToWorld(h.cx, h.cz), nx = -h.dx, nz = -h.dz;
    const fx = c.x + h.dx * CELL / 2, fz = c.z + h.dz * CELL / 2;
    const g = new THREE.Group(); g.position.set(fx, 0, fz); g.lookAt(fx + nx, 0, fz + nz);   // local +Z = into the room
    const box = (w, hh, d, mat, x, y, z, rx = 0) => { const m = new THREE.Mesh(keep(new THREE.BoxGeometry(w, hh, d)), mat); m.position.set(x, y, z); m.rotation.x = rx; g.add(m); return m; };
    let stand, eye;
    if (h.kind === 'vent') {
      const back = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.92, 0.56)), voidBlack); back.position.set(0, 0.32, 0.004); g.add(back);
      box(1.0, 0.04, 0.05, metalMat, 0, 0.62, 0.02); box(1.0, 0.04, 0.05, metalMat, 0, 0.02, 0.02);
      box(0.04, 0.6, 0.05, metalMat, -0.48, 0.32, 0.02); box(0.04, 0.6, 0.05, metalMat, 0.48, 0.32, 0.02);
      for (let k = 0; k < 6; k++) box(0.92, 0.028, 0.012, metalMat, 0, 0.09 + k * 0.09, 0.03, -0.6);
      stand = { x: fx + nx * 0.6, z: fz + nz * 0.6 }; eye = { x: fx - nx * 0.3, y: 0.3, z: fz - nz * 0.3 };
    } else {
      box(0.64, 1.95, 0.5, lockerMat, 0, 0.975, 0.25);
      for (let k = 0; k < 5; k++) box(0.42, 0.022, 0.012, voidBlack, 0, 1.45 + k * 0.06, 0.506);
      box(0.03, 0.14, 0.03, metalMat, 0.24, 1.0, 0.515);
      stand = { x: fx + nx * 0.95, z: fz + nz * 0.95 }; eye = { x: fx + nx * 0.53, y: 1.55, z: fz + nz * 0.53 }; // right behind the door slits
    }
    group.add(g);
    return { id, kind: h.kind, x: stand.x, z: stand.z, nx, nz, eye };
  });

  // ---- exit door ----
  const door = buildExitDoor(keep, glowTex);
  {
    const fx = ec.x + ex.dx * CELL / 2, fz = ec.z + ex.dz * CELL / 2;
    door.root.position.set(fx, 0, fz);
    door.root.lookAt(fx - ex.dx, 0, fz - ex.dz);
    group.add(door.root);
  }
  let exitIsOpen = false, doorAngle = 0;

  // ---- audio ----
  const ambience = createAmbience();

  // ---- runtime state ----
  let camera = null, poolTimer = 0, brown = 0, brownLevel = 1, global = 1;
  const tmpColor = new THREE.Color();
  const camCell = { cx: lay.spawn.cx, cz: lay.spawn.cz };
  const camPos = new THREE.Vector3(sp.x, 1.6, sp.z);

  function findCamera() {
    if (camera) return camera;
    camera = scene.children.find((o) => o.isCamera) || null;
    return camera;
  }

  function stepPanels(dt, aggression) {
    const glitchRate = 0.003 + aggression * aggression * 0.03;
    for (const p of panels) {
      if (p.state === 'flicker') {
        p.t -= dt;
        if (p.t <= 0) {
          p.on = !p.on;
          p.t = p.on ? 0.04 + Math.random() * (0.15 + 3.2 * (1 - aggression)) : 0.02 + Math.random() * (0.07 + 0.3 * aggression);
        }
        p.b = p.on ? 1 : 0.06;
      } else if (p.state === 'ok') {
        if (p.glitch > 0) { p.glitch -= dt; p.b = Math.random() < 0.5 ? 0.1 : 1; if (p.glitch <= 0) p.b = 1; }
        else if (Math.random() < glitchRate * dt) p.glitch = 0.15 + Math.random() * 0.5;
      } else {   // dead: every so often a dying tube blips on
        if (p.glitch > 0) { p.glitch -= dt; p.b = Math.random() < 0.6 ? 0.55 : 0; if (p.glitch <= 0) p.b = 0; }
        else if (Math.random() < 0.0025 * dt * (1 + 4 * aggression)) p.glitch = 0.08 + Math.random() * 0.2;
      }
    }
  }

  function writePanelColors(tint) {
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i], b = p.b * global;
      tmpColor.copy(PANEL_OFF).lerp(PANEL_ON, b).multiply(tint);
      panelMesh.setColorAt(i, tmpColor);
    }
    if (panelMesh.instanceColor) panelMesh.instanceColor.needsUpdate = true;
  }

  function assignPool() {
    // nearest non-dead panels with grid line-of-sight from the camera cell
    const cands = [];
    const R = 6;
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      const p = panelByCell.get(idx(camCell.cx + dx, camCell.cz + dz));
      if (!p || p.state === 'dead') continue;
      const d2 = (p.x - camPos.x) ** 2 + (p.z - camPos.z) ** 2;
      if (d2 > 11 * 11) continue;
      if (!gridLOS(isWall, camCell.cx, camCell.cz, p.cx, p.cz)) continue;
      cands.push([d2, p]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    const want = new Set(cands.slice(0, POOL_SIZE).map((c) => c[1]));
    for (const s of pool) if (s.panel && !want.has(s.panel)) s.panel = null;
    for (const s of pool) if (s.panel) want.delete(s.panel);
    for (const s of pool) {
      if (s.panel || !want.size) continue;
      const p = want.values().next().value; want.delete(p);
      s.panel = p; s.fade = 0;
      s.light.position.set(p.x, WALL_H - 0.3, p.z);
    }
  }

  function spawnSparks(o) {
    const n = 26, pos = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) {
      pos.set([o.x + o.nx * 0.03, o.y, o.z + o.nz * 0.03], i * 3);
      vel.push(new THREE.Vector3(o.nx * (1 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2, Math.random() * 2.8, o.nz * (1 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2));
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, sparkMat); pts.frustumCulled = false; group.add(pts);
    sparks.push({ pts, vel, life: 0.9 });
  }

  function stepSparks(dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life -= dt;
      const a = s.pts.geometry.attributes.position;
      for (let k = 0; k < s.vel.length; k++) {
        const v = s.vel[k]; v.y -= 9.8 * dt;
        let y = a.getY(k) + v.y * dt;
        if (y < 0.01) { y = 0.01; v.y *= -0.3; v.x *= 0.6; v.z *= 0.6; }
        a.setXYZ(k, a.getX(k) + v.x * dt, y, a.getZ(k) + v.z * dt);
      }
      a.needsUpdate = true;
      sparkMat.opacity = Math.max(0, Math.min(1, s.life * 1.6));
      if (s.life <= 0) { group.remove(s.pts); s.pts.geometry.dispose(); sparks.splice(i, 1); }
    }
  }

  const map = {
    cellSize: CELL, width: W, height: H, wallHeight: WALL_H, grid,
    isWall, worldToCell, cellToWorld, spawnPoints, enemySpawns, outlets, exit, hideouts,
    // extras (not in the contract, handy for debugging / other modules)
    group, panels, lintelHeight: LINTEL_Y,

    update(dt, { time = 0, charge = 0, aggression = 0, exitOpen = false, heat = 0 } = {}) {
      const cam = findCamera();
      if (cam) {
        cam.getWorldPosition(camPos);
        const c = worldToCell(camPos.x, camPos.z);
        if (!isWall(c.cx, c.cz)) { camCell.cx = c.cx; camCell.cz = c.cz; }
      }

      // brownouts: at high aggression the whole level sags and stutters for a moment
      if (brown > 0) {
        brown -= dt;
        global += ((Math.random() < 0.25 ? brownLevel * 0.4 : brownLevel) - global) * Math.min(1, dt * 25);
      } else {
        global += (1 - global) * Math.min(1, dt * 6);
        if (aggression > 0.5 && Math.random() < (aggression - 0.5) * 0.12 * dt) {
          brown = 0.4 + Math.random() * 1.4; brownLevel = 0.15 + Math.random() * 0.25;
        }
      }
      bake.uBake.value = 0.4 + 0.6 * global;
      const tint = bake.uTint.value;
      tint.setRGB(1, exitOpen ? 0.9 : 1, exitOpen ? 0.82 : 1);

      stepPanels(dt, aggression);
      writePanelColors(tint);

      poolTimer -= dt;
      if (poolTimer <= 0) { poolTimer = 0.2; assignPool(); }
      let flickerNear = 0, nearD = Infinity;
      for (const s of pool) {
        if (!s.panel) { s.fade = Math.max(0, s.fade - dt * 4); s.light.intensity = 0; continue; }
        s.fade = Math.min(1, s.fade + dt * 3);
        s.light.intensity = POOL_INTENSITY * s.panel.b * global * s.fade;
        s.light.color.setRGB(1, 0.94 * tint.g, 0.78 * tint.b);
        const d = (s.panel.x - camPos.x) ** 2 + (s.panel.z - camPos.z) ** 2;
        if (d < nearD) { nearD = d; flickerNear = s.panel.state === 'flicker' || s.panel.glitch > 0 ? 1 - s.panel.b : 0; }
      }

      // outlets
      outletFlash = Math.max(0, outletFlash - dt * 3);
      for (let i = 0; i < outletViews.length; i++) {
        const v = outletViews[i];
        if (v.state === 'available') v.glowMat.opacity = 0.45 + 0.15 * Math.sin(time * 2 + v.phase);
        else if (v.state === 'charging') {
          const p = 0.5 + 0.5 * Math.sin(time * 6);
          v.glowMat.opacity = 0.5 + 0.5 * p;
          v.glow.scale.setScalar(0.4 + 0.25 * p);
        }
      }
      if (outletFlash > 0) {
        outletLight.color.setHex(0xffa040); outletLight.intensity = 10 * outletFlash;
      } else if (chargingId >= 0) {
        outletLight.color.setHex(0x5fd8ff); outletLight.intensity = 1.2 + 0.8 * Math.sin(time * 6);
      } else outletLight.intensity = 0;
      stepSparks(dt);

      // exit door
      const target = exitIsOpen ? -1.75 : 0;
      doorAngle += (target - doorAngle) * Math.min(1, dt * 1.6);
      door.pivot.rotation.y = doorAngle;
      const openness = Math.min(1, Math.abs(doorAngle) / 1.2);
      door.light.intensity = exitIsOpen ? 3 + 9 * openness + Math.sin(time * 3) * 0.6 : 0;
      door.spill.material.opacity = 0.55 * openness;
      door.voidMat.color.setScalar(0.03 + 0.97 * openness);

      // the charging hum: only while a phone is plugged in, louder the longer it charges, fades with distance
      let chargeVol = 0;
      if (chargingId >= 0) {
        const o = outlets[chargingId], d = Math.hypot(o.x - camPos.x, o.z - camPos.z), reach = 10 + 35 * heat;
        chargeVol = (0.2 + 0.8 * heat) * Math.max(0, 1 - d / reach) / (1 + d / 8);
      }
      ambience.update(dt, { aggression, flicker: nearD < 40 ? flickerNear : 0, light: global, exitOpen, charge: chargeVol, heat });
    },

    setOutletState(id, state) {
      const v = outletViews[id]; const o = outlets[id];
      if (!v || v.state === state) return;
      const prev = v.state; v.state = state;
      const dead = state === 'dead';
      v.plate.material = dead ? plateDeadMat : plateMat;
      v.cup.material = dead ? plateDeadMat : cupMat;
      v.led.material = ledMats[state] || ledMats.available;
      v.glow.visible = !dead;
      v.glowMat.color.setHex(state === 'charging' ? 0x5fd8ff : 0x46ff7a);
      v.glow.scale.setScalar(0.42);
      v.scorch.visible = dead;
      if (state === 'charging') { chargingId = id; outletLight.position.set(o.x + o.nx * 0.35, o.y + 0.25, o.z + o.nz * 0.35); }
      else if (chargingId === id) chargingId = -1;
      if (dead && prev && prev !== 'dead') {
        spawnSparks(o);
        outletFlash = 1;
        outletLight.position.set(o.x + o.nx * 0.35, o.y + 0.25, o.z + o.nz * 0.35);
        const d = Math.hypot(o.x - camPos.x, o.z - camPos.z);
        ambience.spark(Math.max(0, 1 - d / 28));
      }
    },

    setExitOpen(open) {
      open = !!open;
      if (open === exitIsOpen) return;
      exitIsOpen = open;
      door.signMat.color.setScalar(open ? 1 : 0.12);
      if (open) ambience.exitOpened();
    },

    dispose() {
      ambience.dispose();
      scene.remove(group);
      for (const s of sparks) s.pts.geometry.dispose();
      for (const d of disposables) d.dispose?.();
      panelMesh.dispose();
    },
  };
  return map;
}

// ------------------------------------------------------------------------------------------

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function rotUV(u, v, k) {
  for (let i = 0; i < k; i++) [u, v] = [1 - v, u];
  return [u, v];
}

// coarse grid ray between cell centres (in cell units), true if no wall in between
function gridLOS(isWall, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) * 3);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isWall(Math.floor(ax + 0.5 + dx * t), Math.floor(az + 0.5 + dz * t))) return false;
  }
  return true;
}

// Light per walkable cell from all panels: soft falloff, blocked by walls, tone-mapped to 0..1.
function bakeCells(lay, isWall) {
  const { W, H, panels } = lay;
  const sum = new Float32Array(W * H);
  const R = 5, K2 = 3.0 * 3.0;
  for (const p of panels) {
    const s = p.state === 'ok' ? 1 : p.state === 'flicker' ? 0.5 : 0;
    if (!s) continue;
    const px = p.cx * CELL + 1.0, pz = p.cz * CELL + 0.75;
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      const cx = p.cx + dx, cz = p.cz + dz;
      if (isWall(cx, cz) || dx * dx + dz * dz > R * R) continue;
      if (!gridLOS(isWall, p.cx, p.cz, cx, cz)) continue;
      const d2 = ((cx + 0.5) * CELL - px) ** 2 + ((cz + 0.5) * CELL - pz) ** 2;
      const f = 1 / (1 + d2 / K2);
      sum[cz * W + cx] += s * f * f;
    }
  }
  const L = new Float32Array(W * H);
  for (let i = 0; i < L.length; i++) L[i] = 0.035 + 0.965 * (1 - Math.exp(-1.0 * sum[i]));
  return L;
}

// Lambert material whose per-vertex `bake` attribute is added as emissive light.
function bakedMaterial(params, bake) {
  const m = new THREE.MeshLambertMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBake = bake.uBake;
    sh.uniforms.uTint = bake.uTint;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float bake;\nvarying float vBake;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake = bake;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBake;\nuniform float uBake;\nuniform vec3 uTint;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vBake * uBake * uTint;');
  };
  m.customProgramCacheKey = () => 'backrooms-baked';
  return m;
}

class GeoBuilder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.b = []; this.i = []; }
  count() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, b) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v); this.b.push(b); }
  quad(a, b, c, d) {
    // make the winding face the stored normal of `a`
    const P = this.p, ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
    const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const N = this.n;
    if (cx * N[a * 3] + cy * N[a * 3 + 1] + cz * N[a * 3 + 2] >= 0) this.i.push(a, b, c, a, c, d);
    else this.i.push(a, c, b, a, d, c);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('bake', new THREE.Float32BufferAttribute(this.b, 1));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

// Grey-green fire door in a frame, an EXIT sign above it, and a bright void behind it.
// Local frame: +Z points into the room, origin = centre of the wall face at floor level.
function buildExitDoor(keep, glowTex) {
  const root = new THREE.Group();
  const frameMat = keep(new THREE.MeshLambertMaterial({ color: 0x3b3a30, emissive: 0x0b0a07 }));
  const doorMat = keep(new THREE.MeshLambertMaterial({ color: 0x6c7160, emissive: 0x101208 }));
  const barMat = keep(new THREE.MeshLambertMaterial({ color: 0xa9a896, emissive: 0x15140f }));
  const DW = 1.0, DH = 2.12;
  const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), mat); m.position.set(x, y, z); root.add(m); return m; };
  box(0.08, DH + 0.08, 0.09, frameMat, -DW / 2 - 0.04, (DH + 0.08) / 2, 0.045);
  box(0.08, DH + 0.08, 0.09, frameMat, DW / 2 + 0.04, (DH + 0.08) / 2, 0.045);
  box(DW + 0.16, 0.08, 0.09, frameMat, 0, DH + 0.04, 0.045);
  // what's behind the door: pure light once it opens
  const voidMat = keep(new THREE.MeshBasicMaterial({ color: 0x080808, fog: false }));
  const voidQuad = new THREE.Mesh(keep(new THREE.PlaneGeometry(DW, DH)), voidMat);
  voidQuad.position.set(0, DH / 2, 0.006); root.add(voidQuad);
  // the door leaf swings into the room around its left hinge
  const pivot = new THREE.Group(); pivot.position.set(-DW / 2, 0, 0.05); root.add(pivot);
  const leaf = new THREE.Mesh(keep(new THREE.BoxGeometry(DW - 0.02, DH - 0.02, 0.045)), doorMat);
  leaf.position.set(DW / 2, DH / 2, 0); pivot.add(leaf);
  const bar = new THREE.Mesh(keep(new THREE.BoxGeometry(0.7, 0.05, 0.05)), barMat);
  bar.position.set(DW / 2 + 0.05, 1.0, 0.05); pivot.add(bar);
  const plate = new THREE.Mesh(keep(new THREE.BoxGeometry(0.25, 0.32, 0.01)), barMat);
  plate.position.set(DW / 2, 1.55, 0.028); pivot.add(plate);
  // sign
  const signMat = keep(new THREE.MeshBasicMaterial({ map: keep(TEX.makeExitSignTexture()), fog: false }));
  signMat.color.setScalar(0.12);
  const sign = new THREE.Mesh(keep(new THREE.BoxGeometry(0.5, 0.19, 0.06)), [frameMat, frameMat, frameMat, frameMat, signMat, frameMat]);
  sign.position.set(0, DH + 0.3, 0.05); root.add(sign);
  // light spilling onto the carpet
  const spillMat = keep(new THREE.MeshBasicMaterial({ map: glowTex, color: 0xd8ffe0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const spill = new THREE.Mesh(keep(new THREE.PlaneGeometry(2.2, 3.2)), spillMat);
  spill.rotation.x = -Math.PI / 2; spill.position.set(0, 0.01, 1.1); root.add(spill);
  const light = new THREE.PointLight(0xdfffe6, 0, 14, 1.4);
  light.position.set(0, 1.5, 0.9); root.add(light);
  return { root, pivot, light, spill, signMat, voidMat };
}
