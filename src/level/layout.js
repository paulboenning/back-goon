// Pure grid logic for the Backrooms map: no Three.js here, only the seeded RNG.
// Everything that decides gameplay (walls, spawns, outlets, exit, which ceiling panels exist)
// lives in this file so it is trivially deterministic: same rng ⇒ same layout on every client.
//
// Recipe: recursive BSP of a 34×34 grid into rooms. Every split is either a single partition
// wall with doorway-sized gaps (sometimes stopping short = open-plan feel) or a *pair* of walls
// with a 1-cell corridor between them (long corridors). Leaves become pillar halls, solid blocks
// ringed by corridors, rooms with dead-end alcove stubs, or plain liminal empty rooms.
// A carving pass then connects every walkable pocket back to the spawn.

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function generateLayout(rng, W, H) {
  const grid = new Uint8Array(W * H);
  const id = (x, z) => z * W + x;
  const inside = (x, z) => x > 0 && z > 0 && x < W - 1 && z < H - 1;
  const wall = (x, z) => x < 0 || z < 0 || x >= W || z >= H || grid[id(x, z)] === 1;
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) if (!inside(x, z)) grid[id(x, z)] = 1;

  const gapCells = [];          // {x, z, passX, gid, lintel}
  let gapId = 0;
  const leaves = [];

  // ---- partition walls ----
  function wallLine(vertical, line, a0, a1) {
    const cells = [];
    for (let t = a0; t <= a1; t++) cells.push(vertical ? [line, t] : [t, line]);
    let s = 0, e = cells.length - 1;
    if (cells.length > 7 && rng() < 0.22) {          // wall stops short: open-plan gap at one end
      const cut = rng.int(2, 3);
      if (rng() < 0.5) s += cut; else e -= cut;
    }
    for (let i = s; i <= e; i++) grid[id(cells[i][0], cells[i][1])] = 1;
    const len = e - s + 1;
    const nGaps = 1 + Math.floor(len / 9) + (rng() < 0.3 ? 1 : 0);
    for (let g = 0; g < nGaps; g++) {
      const w = rng() < 0.72 ? 1 : (rng() < 0.75 ? 2 : 3);
      if (len < w + 2) continue;
      const p = rng.int(s + 1, e - w);
      const gid = gapId++, lintel = rng() < 0.7;
      for (let k = 0; k < w; k++) {
        const [x, z] = cells[p + k];
        grid[id(x, z)] = 0;
        gapCells.push({ x, z, passX: vertical, gid, lintel });
      }
    }
  }

  function split(x0, z0, x1, z1, depth) {
    const w = x1 - x0 + 1, h = z1 - z0 + 1;
    const canV = w >= 9, canH = h >= 9;
    if ((!canV && !canH) || (depth >= 3 && w * h < 120 && rng() < 0.3)) { leaves.push({ x0, z0, x1, z1 }); return; }
    let vertical;
    if (canV && canH) vertical = w > h ? rng() < 0.8 : w === h ? rng() < 0.5 : rng() < 0.2;
    else vertical = canV;
    const lo = vertical ? x0 : z0, hi = vertical ? x1 : z1;
    const a0 = vertical ? z0 : x0, a1 = vertical ? z1 : x1;
    const sub = (l, r) => (vertical ? split(l, z0, r, z1, depth + 1) : split(x0, l, x1, r, depth + 1));
    if (hi - lo + 1 >= 13 && rng() < 0.4) {
      // long corridor: two parallel walls, 1 cell apart
      const s = rng.int(lo + 4, hi - 4);
      wallLine(vertical, s - 1, a0, a1);
      wallLine(vertical, s + 1, a0, a1);
      sub(lo, s - 2); sub(s + 2, hi);
    } else {
      const s = rng.int(lo + 3, hi - 3);
      wallLine(vertical, s, a0, a1);
      sub(lo, s - 1); sub(s + 1, hi);
    }
  }
  split(1, 1, W - 2, H - 2, 0);

  // ---- room dressing ----
  const dark = new Uint8Array(W * H);   // rooms where most lights are dead
  for (const lf of leaves) {
    const w = lf.x1 - lf.x0 + 1, h = lf.z1 - lf.z0 + 1;
    const r = rng();
    if (w >= 7 && h >= 7 && r < 0.3) {
      // pillar hall
      const step = rng() < 0.5 ? 3 : 4;
      for (let z = lf.z0 + 2; z <= lf.z1 - 2; z += step)
        for (let x = lf.x0 + 2; x <= lf.x1 - 2; x += step) grid[id(x, z)] = 1;
    } else if (w >= 5 && h >= 5 && r < 0.55) {
      // solid block → corridor ring around it, maybe one passage through
      const m = w >= 9 && h >= 9 && rng() < 0.5 ? 2 : 1;
      for (let z = lf.z0 + m; z <= lf.z1 - m; z++) for (let x = lf.x0 + m; x <= lf.x1 - m; x++) grid[id(x, z)] = 1;
      if (rng() < 0.6) {
        if (rng() < 0.5 && h >= 2 * m + 3) {
          const zz = rng.int(lf.z0 + m + 1, lf.z1 - m - 1);
          for (let x = lf.x0 + m; x <= lf.x1 - m; x++) grid[id(x, zz)] = 0;
        } else if (w >= 2 * m + 3) {
          const xx = rng.int(lf.x0 + m + 1, lf.x1 - m - 1);
          for (let z = lf.z0 + m; z <= lf.z1 - m; z++) grid[id(xx, z)] = 0;
        }
      }
    } else if (r < 0.85 && w >= 4 && h >= 4) {
      // short wall stubs → dead-end alcoves
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const side = rng.int(0, 3), len = rng.int(1, 3);
        if (side < 2) {
          const z = rng.int(lf.z0 + 1, lf.z1 - 1);
          for (let k = 0; k < Math.min(len, w - 2); k++) grid[id(side === 0 ? lf.x0 + k : lf.x1 - k, z)] = 1;
        } else {
          const x = rng.int(lf.x0 + 1, lf.x1 - 1);
          for (let k = 0; k < Math.min(len, h - 2); k++) grid[id(x, side === 2 ? lf.z0 + k : lf.z1 - k)] = 1;
        }
      }
    }
    if (rng() < 0.16) for (let z = lf.z0; z <= lf.z1; z++) for (let x = lf.x0; x <= lf.x1; x++) dark[id(x, z)] = 1;
  }

  // ---- spawn: a 3×3 open patch, nearest to a random corner ----
  const corners = [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]];
  const [kx, kz] = corners[rng.int(0, 3)];
  const open3 = (x, z) => { for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (wall(x + dx, z + dz)) return false; return true; };
  let spawn = null, best = Infinity;
  for (let z = 2; z < H - 2; z++) for (let x = 2; x < W - 2; x++) {
    if (!open3(x, z)) continue;
    const d = Math.abs(x - kx) + Math.abs(z - kz);
    if (d < best) { best = d; spawn = { cx: x, cz: z }; }
  }
  if (!spawn || best > 10) {
    spawn = { cx: kx === 2 ? 3 : W - 4, cz: kz === 2 ? 3 : H - 4 };
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) grid[id(spawn.cx + dx, spawn.cz + dz)] = 0;
  }
  const spawnIdx = id(spawn.cx, spawn.cz);

  // ---- connectivity: carve the shortest wall path from the reached set to every pocket ----
  const bfs = () => {
    const dist = new Int32Array(W * H).fill(-1);
    const q = new Int32Array(W * H); let qh = 0, qt = 0;
    dist[spawnIdx] = 0; q[qt++] = spawnIdx;
    while (qh < qt) {
      const i = q[qh++], x = i % W, z = (i / W) | 0;
      for (const [dx, dz] of DIRS) {
        const j = id(x + dx, z + dz);
        if (!wall(x + dx, z + dz) && dist[j] < 0) { dist[j] = dist[i] + 1; q[qt++] = j; }
      }
    }
    return dist;
  };
  let dist;
  for (let guard = 0; guard < 200; guard++) {
    dist = bfs();
    let missing = false;
    for (let i = 0; i < grid.length; i++) if (!grid[i] && dist[i] < 0) { missing = true; break; }
    if (!missing) break;
    const prev = new Int32Array(W * H).fill(-2);
    const q = new Int32Array(W * H); let qh = 0, qt = 0;
    for (let i = 0; i < grid.length; i++) if (dist[i] >= 0) { prev[i] = -1; q[qt++] = i; }
    let found = -1;
    while (qh < qt && found < 0) {
      const i = q[qh++], x = i % W, z = (i / W) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx, nz = z + dz;
        if (!inside(nx, nz)) continue;
        const j = id(nx, nz);
        if (prev[j] !== -2) continue;
        prev[j] = i;
        if (!grid[j]) { found = j; break; }
        q[qt++] = j;
      }
    }
    if (found < 0) break;
    for (let k = prev[found]; k >= 0 && dist[k] < 0; k = prev[k]) grid[k] = 0;
  }
  let maxD = 0;
  for (let i = 0; i < grid.length; i++) if (dist[i] > maxD) maxD = dist[i];

  const openNeighbours = (x, z) => DIRS.reduce((n, [dx, dz]) => n + (wall(x + dx, z + dz) ? 0 : 1), 0);
  // a wall cell whose two tangent neighbours are walls too = flat stretch of wall, good for doors/sockets
  const flatFace = (x, z, dx, dz) => {
    const wx = x + dx, wz = z + dz;
    return wall(wx + dz, wz + dx) && wall(wx - dz, wz - dx);
  };

  // ---- lintel cells (doorway headers), validated against the final grid ----
  const lintel = new Uint8Array(W * H);  // 1 = passage along x, 2 = passage along z
  const gapSet = new Map();
  for (const g of gapCells) if (g.lintel) gapSet.set(id(g.x, g.z), g);
  for (const g of gapSet.values()) {
    const { x, z, passX } = g;
    if (wall(x, z)) continue;
    const [px, pz] = passX ? [1, 0] : [0, 1];
    if (wall(x + px, z + pz) || wall(x - px, z - pz)) continue;
    const tOk = (tx, tz) => wall(tx, tz) || (gapSet.get(id(tx, tz))?.gid === g.gid && !wall(tx, tz));
    if (!tOk(x + pz, z + px) || !tOk(x - pz, z - px)) continue;
    lintel[id(x, z)] = passX ? 1 : 2;
  }
  // a gap whose cells did not all validate gets no lintel at all
  const badGid = new Set();
  for (const g of gapSet.values()) if (!lintel[id(g.x, g.z)]) badGid.add(g.gid);
  for (const g of gapSet.values()) if (badGid.has(g.gid)) lintel[id(g.x, g.z)] = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) lintel[id(spawn.cx + dx, spawn.cz + dz)] = 0;

  // ---- exit: far away, preferably the end of a dead-end corridor on a flat wall ----
  let exit = null, exitScore = -Infinity;
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
    const i = id(x, z);
    if (grid[i] || dist[i] < maxD * 0.7 || lintel[i]) continue;
    const on = openNeighbours(x, z);
    for (const [dx, dz] of DIRS) {
      if (!wall(x + dx, z + dz)) continue;
      let score = dist[i] + rng() * 2;
      if (on === 1 && !wall(x - dx, z - dz)) score += maxD * 0.35;   // looking straight down the corridor at it
      if (flatFace(x, z, dx, dz)) score += maxD * 0.2;
      if (score > exitScore) { exitScore = score; exit = { cx: x, cz: z, dx, dz }; }
    }
  }
  lintel[id(exit.cx, exit.cz)] = 0;

  // ---- enemy spawns: far from players, spread apart (farthest-point sampling) ----
  const far = [];
  for (let i = 0; i < grid.length; i++) if (!grid[i] && dist[i] >= maxD * 0.45) far.push(i);
  const fps = (cands, n, seedPts, key = (i) => i) => {
    const out = [];
    const pts = seedPts.slice();
    const pos = (c) => { const i = key(c); return [i % W, (i / W) | 0]; };
    for (let k = 0; k < n && cands.length; k++) {
      let bi = -1, bd = -1;
      for (let c = 0; c < cands.length; c++) {
        const [x, z] = pos(cands[c]);
        let md = Infinity;
        for (const [px, pz] of pts) md = Math.min(md, (x - px) ** 2 + (z - pz) ** 2);
        if (!pts.length) md = rng();
        md += rng() * 0.5;
        if (md > bd) { bd = md; bi = c; }
      }
      const c = cands.splice(bi, 1)[0];
      out.push(c); pts.push(pos(c));
    }
    return out;
  };
  const enemyCells = fps(far.slice(), 6, [[spawn.cx, spawn.cz]]).map((i) => ({ cx: i % W, cz: (i / W) | 0 }));

  // ---- outlets: one per cell, on wall faces, spread out from spawn ----
  const outletCands = [];
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
    const i = id(x, z);
    if (grid[i] || lintel[i] || dist[i] < 4) continue;
    if (Math.abs(x - exit.cx) <= 1 && Math.abs(z - exit.cz) <= 1) continue;
    const faces = DIRS.filter(([dx, dz]) => wall(x + dx, z + dz));
    if (!faces.length) continue;
    const flat = faces.filter(([dx, dz]) => flatFace(x, z, dx, dz));
    const [dx, dz] = (flat.length ? flat : faces)[rng.int(0, (flat.length ? flat : faces).length - 1)];
    outletCands.push({ i, cx: x, cz: z, dx, dz, along: rng.range(-0.5, 0.5) });
  }
  // first outlet: a short walk from spawn, so the first charge is a gentle intro
  outletCands.sort((a, b) => Math.abs(dist[a.i] - 7) - Math.abs(dist[b.i] - 7));
  const first = outletCands.shift();
  const rest = fps(outletCands, 11, [[spawn.cx, spawn.cz], [first.cx, first.cz]], (c) => c.i);
  const outlets = [first, ...rest];

  // ---- ceiling panels ----
  const panels = [];
  const hasPanel = new Uint8Array(W * H);
  const px0 = rng.int(0, 1), pz0 = rng.int(0, 1);
  const nearSpawn = (x, z) => Math.abs(x - spawn.cx) <= 2 && Math.abs(z - spawn.cz) <= 2;
  const addPanel = (x, z) => {
    const i = id(x, z);
    let state = 'ok';
    const r = rng();
    // mostly dark: only scattered pools of light, a good share of them flickering
    if (dark[i]) state = r < 0.9 ? 'dead' : r < 0.97 ? 'flicker' : 'ok';
    else state = r < 0.62 ? 'dead' : r < 0.82 ? 'flicker' : 'ok';
    if (nearSpawn(x, z)) state = 'ok';
    hasPanel[i] = 1;
    panels.push({ cx: x, cz: z, state });
  };
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++)
    if (!grid[id(x, z)] && !lintel[id(x, z)] && x % 2 === px0 && z % 2 === pz0) addPanel(x, z);
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
    const i = id(x, z);
    if (grid[i] || lintel[i] || hasPanel[i]) continue;
    let near = false;
    for (let dz = -1; dz <= 1 && !near; dz++) for (let dx = -1; dx <= 1; dx++) if (hasPanel[id(x + dx, z + dz)]) { near = true; break; }
    if (!near && rng() < 0.6) addPanel(x, z);
  }

  // ---- missing ceiling tiles (black holes into the plenum) ----
  const missingTiles = [];
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
    const i = id(x, z);
    if (grid[i] || lintel[i] || hasPanel[i] || nearSpawn(x, z)) continue;
    if (rng() < 0.045) missingTiles.push({ cx: x, cz: z, tx: rng.int(0, 3), tz: rng.int(0, 3) });
  }

  // ---- hideouts (wall vents + lockers): against walls, never near outlets, spawn or exit ----
  const hideCands = [];
  for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
    const i = id(x, z);
    if (grid[i] || lintel[i] || dist[i] < 3) continue;
    if (Math.abs(x - exit.cx) <= 2 && Math.abs(z - exit.cz) <= 2) continue;
    if (outlets.some((o) => Math.abs(o.cx - x) <= 3 && Math.abs(o.cz - z) <= 3)) continue;
    const faces = DIRS.filter(([dx, dz]) => wall(x + dx, z + dz) && flatFace(x, z, dx, dz));
    if (!faces.length) continue;
    const [dx, dz] = faces[rng.int(0, faces.length - 1)];
    hideCands.push({ i, cx: x, cz: z, dx, dz });
  }
  const hideouts = fps(hideCands, 12, [[spawn.cx, spawn.cz], ...outlets.map((o) => [o.cx, o.cz])], (c) => c.i)
    .map((h, n) => ({ ...h, kind: n % 2 ? 'locker' : 'vent' }));

  return { W, H, grid, dist, maxD, dark, lintel, spawn, exit, enemyCells, outlets, panels, missingTiles, hideouts };
}
