// Grid pathfinding for the enemy AI (CHARACTERS session).
// A* on map.grid (8-neighbour, no corner cutting) + a few BFS helpers.
// Everything works in cell coordinates; use map.worldToCell / cellToWorld to convert.

export function createPathfinder(map) {
  const W = map.width, H = map.height, N = W * H;
  const walk = new Uint8Array(N);
  for (let cz = 0; cz < H; cz++) for (let cx = 0; cx < W; cx++) walk[cz * W + cx] = map.isWall(cx, cz) ? 0 : 1;

  const g = new Float32Array(N), f = new Float32Array(N);
  const came = new Int32Array(N), seen = new Uint32Array(N), closed = new Uint32Array(N);
  const bfsDist = new Int32Array(N), bfsSeen = new Uint32Array(N);
  let gen = 0, bfsGen = 0;
  const heap = new Int32Array(N * 8 + 16); let hn = 0; // binary heap of cell indices, keyed by f
  const queue = new Int32Array(N);

  const ok = (cx, cz) => cx >= 0 && cz >= 0 && cx < W && cz < H && walk[cz * W + cx] === 1;
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

  function push(i) {
    let k = hn++; heap[k] = i;
    while (k > 0) { const p = (k - 1) >> 1; if (f[heap[p]] <= f[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
  }
  function pop() {
    const top = heap[0]; heap[0] = heap[--hn]; let k = 0;
    for (;;) {
      const l = 2 * k + 1, r = l + 1; let m = k;
      if (l < hn && f[heap[l]] < f[heap[m]]) m = l;
      if (r < hn && f[heap[r]] < f[heap[m]]) m = r;
      if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
    }
    return top;
  }

  // nearest walkable cell to (cx,cz) within a few rings (for targets that sit in/near walls)
  function nearestWalkable(cx, cz, maxR = 4) {
    if (ok(cx, cz)) return { cx, cz };
    for (let r = 1; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        if (ok(cx + dx, cz + dz)) return { cx: cx + dx, cz: cz + dz };
      }
    }
    return null;
  }

  // A*: returns [{cx,cz}, ...] from the cell after start up to goal, [] if already there, null if unreachable
  function findPath(sx, sz, tx, tz, maxExpand = 8000) {
    const s = nearestWalkable(sx, sz), t = nearestWalkable(tx, tz);
    if (!s || !t) return null;
    const si = s.cz * W + s.cx, ti = t.cz * W + t.cx;
    if (si === ti) return [];
    gen++; hn = 0;
    const h = (i) => { const dx = Math.abs((i % W) - t.cx), dz = Math.abs(((i / W) | 0) - t.cz); return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz); };
    g[si] = 0; f[si] = h(si); seen[si] = gen; came[si] = -1; push(si);
    let expanded = 0, found = false;
    while (hn > 0) {
      const i = pop();
      if (closed[i] === gen) continue;
      closed[i] = gen;
      if (i === ti) { found = true; break; }
      if (++expanded > maxExpand) break;
      const cx = i % W, cz = (i / W) | 0;
      for (const [dx, dz, cost] of DIRS) {
        const nx = cx + dx, nz = cz + dz;
        if (!ok(nx, nz)) continue;
        if (dx && dz && (!ok(cx + dx, cz) || !ok(cx, cz + dz))) continue; // no corner cutting
        const j = nz * W + nx;
        if (closed[j] === gen) continue;
        const ng = g[i] + cost;
        if (seen[j] === gen && ng >= g[j]) continue;
        seen[j] = gen; g[j] = ng; f[j] = ng + h(j); came[j] = i;
        if (hn < heap.length) push(j);
      }
    }
    if (!found) return null;
    const out = [];
    for (let i = ti; i !== si && i >= 0; i = came[i]) out.push({ cx: i % W, cz: (i / W) | 0 });
    return out.reverse();
  }

  // BFS from (cx,cz) up to maxSteps; calls visit(cx, cz, steps) for every reachable cell
  function flood(cx, cz, maxSteps, visit) {
    const s = nearestWalkable(cx, cz); if (!s) return;
    bfsGen++;
    let qh = 0, qt = 0; const si = s.cz * W + s.cx;
    queue[qt++] = si; bfsSeen[si] = bfsGen; bfsDist[si] = 0;
    while (qh < qt) {
      const i = queue[qh++]; const x = i % W, z = (i / W) | 0, d = bfsDist[i];
      visit(x, z, d);
      if (d >= maxSteps) continue;
      for (let k = 0; k < 4; k++) {
        const nx = x + DIRS[k][0], nz = z + DIRS[k][1];
        if (!ok(nx, nz)) continue;
        const j = nz * W + nx;
        if (bfsSeen[j] === bfsGen) continue;
        bfsSeen[j] = bfsGen; bfsDist[j] = d + 1; queue[qt++] = j;
      }
    }
  }

  // random reachable cell whose BFS distance from (cx,cz) is in [minSteps, maxSteps]
  function randomCellNear(cx, cz, minSteps, maxSteps, rnd = Math.random, filter = null) {
    const cands = [];
    flood(cx, cz, maxSteps, (x, z, d) => { if (d >= minSteps && (!filter || filter(x, z, d))) cands.push(x, z); });
    if (!cands.length) return null;
    const k = (rnd() * (cands.length / 2)) | 0;
    return { cx: cands[2 * k], cz: cands[2 * k + 1] };
  }

  return { W, H, ok, nearestWalkable, findPath, flood, randomCellNear };
}
