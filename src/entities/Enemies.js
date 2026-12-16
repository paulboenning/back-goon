// Enemies: models, host-side AI and client-side interpolation (CHARACTERS session).
// See CONTRACT.md for the API. Models live in enemyModels.js, sounds in enemyAudio.js,
// A*/BFS in pathfinding.js.
//
// AI per enemy (host only): wander → investigate noise → chase on sight/hearing → lose track → search.
//   blonde: slow, heavy, hears far, remembers long and keeps tracking you around corners for a bit;
//           a shout ("R") pulls her off almost anyone. She ONLY gets you with a charge: when she sees you up
//           close she stops, cackles (windup), then dashes in a straight line through where you stood (dodgeable).
//           Between charges she stops and stares when she's right next to you.
//   anime:  fast; freezes while any player looks at her (yaw cone + line of sight), lunges when
//           unwatched, and blinks (teleports) closer to her prey when nobody has seen her for a while.
//   pillow: spawns in flocks (TUNING.PILLOW_FLOCK), dies when a thrown phone hits it (hitPillows), swarms in a ring around its target (prefers the phone holder),
//           doesn't down you outright: each touch is a hit (takeHits()), rules turn hits into health damage.
// Hiding (vent / locker): every enemy drops you, stops counting you as a watcher (anime too) and walks away.
import * as THREE from 'three';
import { createPathfinder } from './pathfinding.js';
import { BUILDERS, setMaxAnisotropy } from './enemyModels.js';
export { setMaxAnisotropy } from './enemyModels.js';
import { sfx, armAudio } from './enemyAudio.js';

export const ENEMY_TYPES = ['blonde', 'anime', 'pillow'];

// [min, max] pairs are lerped by aggression (0..1). Player reference: walk 3.3 m/s, sprint 6.0 m/s (≈5 s).
export const TUNING = {
  blonde: { radius: 0.5, catchDist: 1.05, wander: 1.0, chase: [2.5, 4.0], accel: 5, turn: 3.5,
            sight: [16, 26], fovCos: -0.2, hear: [17, 30], memory: [7, 15], track: [2.5, 6],
            phoneBias: 1.0, stride: 0.75, investigateMul: 1.0 },
  anime:  { radius: 0.3, catchDist: 0.85, wander: 1.4, chase: [3.2, 4.5], accel: 24, turn: 14,
            sight: [20, 28], fovCos: 0.0, hear: [10, 20], memory: [4, 8], track: [0, 1],
            phoneBias: 1.0, stride: 0.55, investigateMul: 0.8, lunge: 1.35 },
  pillow: { radius: 0.28, catchDist: 0.85, wander: 0.9, chase: [2.2, 3.3], accel: 5, turn: 6,
            sight: [9, 15], fovCos: -1, hear: [7, 14], memory: [3, 7], track: [0, 1.5],
            phoneBias: 1.7, stride: 0.5, investigateMul: 0.9 },
  PILLOW_FLOCK: 2,            // pillows created per spawn('pillow')
  PILLOW_HIT_CD: 1.4,         // s between hits from the same pillow (it bounces off you after each one)
  LEAVE_DIST: [14, 26],       // when you hide, enemies near you walk off to somewhere this far away
  ANIME_WATCH_COS: 0.55,      // cos of the half-angle a player must look within to "watch" her (~57°)
  ANIME_WATCH_RANGE: 30,
  ANIME_CREEP_FROM: 0.6,     // above this aggression she creeps even while watched…
  ANIME_CREEP: 0.3,           // …up to this fraction of her chase speed at aggression 1
  TELEPORT_CD: [26, 14], TELEPORT_UNSEEN: 3, TELEPORT_MIN_DIST: 13, TELEPORT_RING: [7, 11],
  PHONE_SENSE_FROM: 0.6,     // above this aggression enemies sense the phone holder through walls…
  PHONE_SENSE_RANGE: 36,      // …within this radius at aggression 1
  DISTRACT: { blonde: 3.5, anime: 2, pillow: 2 }, // seconds a noise beats a prey they can see (>3 m away)
  GLOAT: 2.5,                 // seconds an enemy stands over someone it just caught
  // blonde charge: prey seen within dist (but further than minDist) → stand still + cackle for windup s,
  // then charge at mul × her chase speed for time s; then cd s before the next one
  // the dash is locked on a straight line through where you stood + overshoot m, so you can see it and dodge it.
  // Between charges, closer than stalkDist she stops and stares (she can't grab you without a charge).
  BLONDE_CHARGE: { dist: 7.5, windup: 1.0, time: 1.9, mul: [1.6, 1.85], cd: [5, 3], overshoot: 4, stalkDist: 3.2 },
  // battery at/over `from`: every blonde goes into a rage — screams and cackles non-stop, moves `speed` × faster,
  // charges again sooner (cooldown × cdMul) and turns black-and-white with glowing red eyes (enemySprites.js)
  BLONDE_RAGE: { from: 0.9, speed: 1.35, cdMul: 0.6 },
};
const R = (r, a) => r[0] + (r[1] - r[0]) * a;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const INTERP_DELAY = 0.1; // s, client render delay behind the newest snapshot

export function createEnemyManager(scene, map, physics) {
  armAudio();
  const pf = createPathfinder(map);
  const list = new Map();
  let hits = []; // pillow hits since the last takeHits(): {playerId, enemyId}
  const caughtBy = new Map(); // playerId -> type of the enemy that last caught them (host)
  let nextId = 1, clock = 0, lastSnapRef = null, stingerCd = 0;
  const camPos = new THREE.Vector3(), camRight = new THREE.Vector3();

  const cellOf = (x, z) => map.worldToCell(x, z);
  const centre = (cx, cz) => map.cellToWorld(cx, cz);
  const los = (ax, az, bx, bz) => physics.hasLineOfSight(ax, az, bx, bz);

  // ------------------------------------------------------------------ lifecycle
  function add(id, type, x, z) {
    const rig = BUILDERS[type](id);
    scene.add(rig.root);
    const yaw = Math.random() * Math.PI * 2;
    const e = {
      id, type, cfg: TUNING[type], pos: new THREE.Vector3(x, 0, z), vel: new THREE.Vector3(), yaw, state: 'wander',
      goal: null, path: [], repathT: Math.random() * 0.5, wanderT: 0,
      targetId: null, lastKnown: { x, z }, lastSeen: -99, searchT: 0, investigate: null, investigateT: 0, distractT: 0,
      gloatT: 0, windT: 0, chargeT: 0, chargeCd: 3, chargeTo: null, hitCd: 0, unseenT: 0, teleportCd: 8 + Math.random() * 4, progT: 0, progX: x, progZ: z,
      orbit: id * 2.39996, net: [], rig,
      vis: { x, z, yaw, speed: 0, phase: Math.random() * 6, t: Math.random() * 10, headYaw: 0, headPitch: 0,
             twitch: 0, twitchT: 1, lastSin: 0, prevState: 'wander', fx: 0, sndT: 4 + Math.random() * 8 },
    };
    rig.root.position.set(x, 0, z); rig.root.rotation.y = yaw;
    list.set(id, e);
    return e;
  }
  function removeEnemy(e) { scene.remove(e.rig.root); list.delete(e.id); }
  function walkablePos(x, z) {
    const c = cellOf(x, z), n = pf.nearestWalkable(c.cx, c.cz, 6);
    if (!n || (n.cx === c.cx && n.cz === c.cz)) return { x, z };
    return centre(n.cx, n.cz);
  }

  // ------------------------------------------------------------------ perception
  function canSee(e, p, d, sight) {
    if (d > sight) return false;
    if (d > 2.5 && e.cfg.fovCos > -1) {
      const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
      if (((p.x - e.pos.x) * fx + (p.z - e.pos.z) * fz) / d < e.cfg.fovCos) return false;
    }
    return los(e.pos.x, e.pos.z, p.x, p.z);
  }
  // is world point (x,z) in some player's view? (yaw cone + line of sight)
  function seenBy(players, x, z, cos, range) {
    for (const p of players) {
      if ((!p.alive && !p.watching) || p.hidden) continue; // from inside a vent you can't pin anyone down
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
      if (d > range) continue;
      if (d > 0.4 && (dx * -Math.sin(p.yaw || 0) + dz * -Math.cos(p.yaw || 0)) / d < cos) continue;
      if (los(p.x, p.z, x, z)) return true;
    }
    return false;
  }
  // a fat line: clear for a circle of radius r, not just a ray
  function clearLine(ax, az, bx, bz, r) {
    if (!los(ax, az, bx, bz)) return false;
    const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz);
    if (d < 1e-3) return true;
    const px = (-dz / d) * r, pz = (dx / d) * r;
    return los(ax + px, az + pz, bx + px, bz + pz) && los(ax - px, az - pz, bx - px, bz - pz);
  }

  // ------------------------------------------------------------------ navigation
  function setGoal(e, x, z) {
    const c = cellOf(x, z);
    const changed = !e.goal || e.goal.cx !== c.cx || e.goal.cz !== c.cz;
    if (!e.goal) e.goal = {};
    e.goal.x = x; e.goal.z = z; e.goal.cx = c.cx; e.goal.cz = c.cz;
    if (changed || e.repathT <= 0 || !e.path.length) computePath(e);
  }
  function computePath(e) {
    e.repathT = 0.45 + Math.random() * 0.3;
    const s = cellOf(e.pos.x, e.pos.z), g = e.goal;
    const cells = pf.findPath(s.cx, s.cz, g.cx, g.cz);
    if (!cells) { e.path = []; e.unreachable = true; return; }
    e.unreachable = false;
    e.path = cells.map((c) => centre(c.cx, c.cz));
    const exact = pf.ok(g.cx, g.cz) ? { x: g.x, z: g.z } : null;
    if (e.path.length && exact) e.path[e.path.length - 1] = exact;
    else if (!e.path.length) e.path = [exact || centre(g.cx, g.cz)];
  }
  function steer(e, dt, speed) {
    const r = e.cfg.radius * 0.9, g = e.goal;
    if (g && clearLine(e.pos.x, e.pos.z, g.x, g.z, r)) { e.path.length = 0; e.path.push({ x: g.x, z: g.z }); }
    else while (e.path.length > 1 && clearLine(e.pos.x, e.pos.z, e.path[1].x, e.path[1].z, r)) e.path.shift();
    let wp = e.path[0];
    if (wp && e.path.length > 1 && Math.hypot(wp.x - e.pos.x, wp.z - e.pos.z) < 0.35) { e.path.shift(); wp = e.path[0]; }

    let dvx = 0, dvz = 0;
    if (wp && speed > 0) {
      const dx = wp.x - e.pos.x, dz = wp.z - e.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.05) {
        const s = speed * (e.path.length === 1 ? Math.min(1, d / 0.6) : 1); // arrive gently at the end
        dvx = (dx / d) * s; dvz = (dz / d) * s;
      }
    }
    // accelerate towards the wanted velocity
    let ax = dvx - e.vel.x, az = dvz - e.vel.z;
    const al = Math.hypot(ax, az), maxA = e.cfg.accel * (e.state === 'charge' ? 4 : 1) * dt; // a charge bursts off the mark
    if (al > maxA) { ax *= maxA / al; az *= maxA / al; }
    e.vel.x += ax; e.vel.z += az;
    e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
    physics.resolveCircle(e.pos, e.cfg.radius);

    const sp = Math.hypot(e.vel.x, e.vel.z);
    if (sp > 0.15) {
      const want = Math.atan2(e.vel.x, e.vel.z), d = wrapA(want - e.yaw), m = e.cfg.turn * dt;
      e.yaw = wrapA(e.yaw + clamp(d, -m, m));
    }
    // stuck detection: wanted to move but barely did → repath / new wander goal
    e.progT += dt;
    if (e.progT > 1.2) {
      const moved = Math.hypot(e.pos.x - e.progX, e.pos.z - e.progZ);
      if (speed > 0.5 && moved < 0.3) { e.repathT = 0; e.wanderT = 0; if (e.goal) computePath(e); }
      e.progT = 0; e.progX = e.pos.x; e.progZ = e.pos.z;
    }
  }

  // ------------------------------------------------------------------ brain
  function think(e, dt, ctx, players, holder) {
    const c = e.cfg, a = ctx.aggression, t = clock;
    e.repathT -= dt; e.distractT -= dt; e.searchT -= dt; e.teleportCd -= dt; e.wanderT -= dt; e.investigateT -= dt; e.hitCd -= dt;

    if (e.gloatT > 0) { // stands over its victim, then wanders off
      e.gloatT -= dt; e.state = 'gloat';
      if (e.gloatT <= 0) { e.searchT = 0; e.wanderT = 0; e.lastKnown = { x: e.pos.x, z: e.pos.z }; }
      return 0;
    }

    // 0) your prey vanished into a hideout (or you're loitering next to someone hidden): forget them and walk away
    const hid = players.find((p) => p.hidden && (p.id === e.targetId || Math.hypot(p.x - e.pos.x, p.z - e.pos.z) < 6));
    if (hid && !(e.leaving && e.leaving.id === hid.id)) {
      e.targetId = null; e.lastSeen = -99; e.searchT = 0; e.investigate = null; e.investigateT = 0;
      e.distractT = 0; e.windT = 0; e.chargeT = 0; e.goal = null; e.path.length = 0;
      e.leaving = { id: hid.id, x: hid.x, z: hid.z };
      leaveFrom(e, hid.x, hid.z, a);
    }
    if (e.leaving) {
      const lp = players.find((p) => p.id === e.leaving.id);
      if (!lp || !lp.hidden || Math.hypot(e.leaving.x - e.pos.x, e.leaving.z - e.pos.z) > TUNING.LEAVE_DIST[0]) e.leaving = null;
      else { // keep walking away; nobody (not even anime) gets frozen by a hidden watcher
        e.state = 'wander';
        if (!e.goal || e.unreachable || Math.hypot(e.goal.x - e.pos.x, e.goal.z - e.pos.z) < 0.8) leaveFrom(e, e.leaving.x, e.leaving.z, a);
        return c.wander * (1.3 + a * 0.5);
      }
    }

    // 1) perceive players
    const sight = R(c.sight, a), hear = R(c.hear, a);
    const sense = a > TUNING.PHONE_SENSE_FROM
      ? ((a - TUNING.PHONE_SENSE_FROM) / (1 - TUNING.PHONE_SENSE_FROM)) * TUNING.PHONE_SENSE_RANGE * (e.type === 'pillow' ? 1.2 : 1) : 0;
    let best = null, bestScore = Infinity, bestD = Infinity;
    for (const p of players) {
      if (!p.alive) continue;
      if (p.hidden) continue; // in a vent/locker: invisible
      const d = Math.hypot(p.x - e.pos.x, p.z - e.pos.z);
      const ok = d < hear * (p.noise || 0) || (p.hasPhone && d < sense) || canSee(e, p, d, sight);
      if (!ok) continue;
      const score = d - (p.hasPhone ? c.phoneBias * (3 + a * 14) : 0) - (p.id === e.targetId ? 3 : 0);
      if (score < bestScore) { bestScore = score; best = p; bestD = d; }
    }

    // 2) noises (shouts, charging phone): pull them off unless the prey is right there
    let noise = null, nd = Infinity;
    for (const n of ctx.noiseEvents || []) {
      const d = Math.hypot(n.x - e.pos.x, n.z - e.pos.z);
      if (d < n.radius * (0.8 + a * 0.6) && d < nd) { noise = n; nd = d; }
    }
    if (noise && (!best || bestD > (e.type === 'blonde' ? 3 : 8))) {
      e.investigate = { x: noise.x, z: noise.z }; e.investigateT = 15; e.distractT = TUNING.DISTRACT[e.type]; e.searchT = 0;
    }

    // 3) decide
    let speed = 0, gx = e.pos.x, gz = e.pos.z, prey = null, mode = null;
    if (best && !(e.distractT > 0 && bestD > 3)) {
      e.targetId = best.id; e.lastKnown = { x: best.x, z: best.z }; e.lastSeen = t;
      if (e.distractT <= 0) e.investigate = null;
      mode = 'chase'; prey = best; gx = best.x; gz = best.z; speed = R(c.chase, a);
    } else if (e.investigate && e.investigateT > 0) {
      mode = 'investigate'; gx = e.investigate.x; gz = e.investigate.z; speed = R(c.chase, a) * c.investigateMul;
      if (Math.hypot(gx - e.pos.x, gz - e.pos.z) < 1.2) {
        e.distractT = 0; e.investigateT = 0; e.lastKnown = e.investigate; e.investigate = null; e.searchT = 3 + a * 3; e.targetId = null;
      }
    } else if (e.targetId != null && t - e.lastSeen < R(c.memory, a)) {
      const p = players.find((q) => q.id === e.targetId && q.alive);
      if (p) {
        mode = 'chase'; speed = R(c.chase, a) * 0.9; prey = p;
        if (t - e.lastSeen < R(c.track, a)) e.lastKnown = { x: p.x, z: p.z }; // follows the scent for a bit
        gx = e.lastKnown.x; gz = e.lastKnown.z;
        if (Math.hypot(gx - e.pos.x, gz - e.pos.z) < 1.0) { e.targetId = null; e.searchT = 4 + a * 4; }
      }
    }
    if (!mode) {
      if (e.targetId != null) { e.targetId = null; e.searchT = Math.max(e.searchT, 4 + a * 3); }
      const searching = e.searchT > 0;
      mode = searching ? 'search' : 'wander';
      speed = c.wander * (searching ? 1.4 : 1 + a * 0.5);
      const reached = !e.goal || Math.hypot(e.goal.x - e.pos.x, e.goal.z - e.pos.z) < 0.8;
      if (reached || e.wanderT <= 0 || e.unreachable) {
        let cell = null;
        const cs = map.cellSize;
        if (searching) {
          const lc = cellOf(e.lastKnown.x, e.lastKnown.z);
          cell = pf.randomCellNear(lc.cx, lc.cz, 0, Math.max(1, Math.round(8 / cs)));
        } else if (Math.random() < 0.15 + a * 0.45) { // prowl past the players (the phone more and more as it charges)
          const alive = players.filter((p) => p.alive && !p.hidden);
          const tgt = holder && Math.random() < 0.4 + a * 0.6 ? holder : alive[Math.floor(Math.random() * alive.length)];
          const hc = tgt ? cellOf(tgt.x, tgt.z) : cellOf(e.pos.x, e.pos.z);
          cell = pf.randomCellNear(hc.cx, hc.cz, Math.round(6 / cs), Math.round(14 / cs));
        }
        if (!cell) { const ec = cellOf(e.pos.x, e.pos.z); cell = pf.randomCellNear(ec.cx, ec.cz, Math.max(1, Math.round(10 / cs)), Math.round(28 / cs)); }
        if (cell) {
          const w = centre(cell.cx, cell.cz), j = cs * 0.3;
          setGoal(e, w.x + (Math.random() - 0.5) * j, w.z + (Math.random() - 0.5) * j);
        }
        e.wanderT = searching ? 3 : 8 + Math.random() * 6;
      }
      gx = e.goal ? e.goal.x : e.pos.x; gz = e.goal ? e.goal.z : e.pos.z;
    }
    e.state = mode;

    // pillows swarm: approach from their own angle, close the ring when near
    if (e.type === 'pillow' && prey) {
      const d = Math.hypot(prey.x - e.pos.x, prey.z - e.pos.z);
      if (d > 2.2) { const ang = e.orbit + t * 0.5, rr = Math.min(1.8, d * 0.4); gx += Math.cos(ang) * rr; gz += Math.sin(ang) * rr; }
    }

    // anime: statue while watched, lunge when not, blink closer when nobody has seen her for a while
    if (e.type === 'anime') {
      const watched = seenBy(players, e.pos.x, e.pos.z, TUNING.ANIME_WATCH_COS, TUNING.ANIME_WATCH_RANGE);
      if (watched) {
        e.unseenT = 0; e.state = 'frozen';
        speed *= a > TUNING.ANIME_CREEP_FROM ? ((a - TUNING.ANIME_CREEP_FROM) / (1 - TUNING.ANIME_CREEP_FROM)) * TUNING.ANIME_CREEP : 0;
        e.still = speed === 0; // fully frozen = harmless; creeping (high charge) still catches
        if (e.still) { e.vel.set(0, 0, 0); return 0; }
      } else {
        e.unseenT += dt;
        if (e.state === 'chase' && prey && Math.hypot(prey.x - e.pos.x, prey.z - e.pos.z) < 12) { e.state = 'lunge'; speed *= c.lunge; }
        const hunt = prey || (a > 0.5 && holder && !holder.hidden ? holder : null);
        if (hunt && e.unseenT > TUNING.TELEPORT_UNSEEN && e.teleportCd <= 0 && Math.hypot(hunt.x - e.pos.x, hunt.z - e.pos.z) > TUNING.TELEPORT_MIN_DIST) {
          e.teleportCd = 2; // retry soon if no spot was found
          const hc = cellOf(hunt.x, hunt.z), cs = map.cellSize;
          const cell = pf.randomCellNear(hc.cx, hc.cz, Math.round(TUNING.TELEPORT_RING[0] / cs), Math.ceil(TUNING.TELEPORT_RING[1] / cs), Math.random, (x, z) => {
            const w = centre(x, z);
            for (const p of players) if (Math.hypot(p.x - w.x, p.z - w.z) < 5) return false;
            return !seenBy(players, w.x, w.z, 0.2, 40);
          });
          if (cell) {
            const w = centre(cell.cx, cell.cz);
            e.pos.set(w.x, 0, w.z); e.vel.set(0, 0, 0); e.path.length = 0; e.goal = null;
            e.teleportCd = R(TUNING.TELEPORT_CD, a); e.unseenT = 0;
            e.targetId = hunt.id; e.lastSeen = t; e.lastKnown = { x: hunt.x, z: hunt.z };
            e.yaw = Math.atan2(hunt.x - w.x, hunt.z - w.z);
            return 0;
          }
        }
      }
    }

    // blonde: spots you up close → freezes and cackles → dashes in a straight line (the only way she gets you)
    if (e.type === 'blonde') {
      const B = TUNING.BLONDE_CHARGE, dash = R(c.chase, a) * R(B.mul, a);
      e.chargeCd -= dt;
      if (e.chargeT > 0) { // mid-dash: no steering after you, she just goes
        e.chargeT -= dt; e.state = 'charge';
        const L = e.chargeTo;
        if (L && e.chargeT > 0 && Math.hypot(L.x - e.pos.x, L.z - e.pos.z) > 0.7) { dashTo(e, L); return dash; }
        e.chargeT = 0; e.chargeTo = null; e.vel.multiplyScalar(0.25); e.state = mode; // skids to a halt
      }
      if (!prey || mode !== 'chase') e.windT = 0;
      else {
        const d = Math.hypot(prey.x - e.pos.x, prey.z - e.pos.z);
        const face = () => { e.yaw = Math.atan2(prey.x - e.pos.x, prey.z - e.pos.z); };
        if (e.windT > 0) {
          e.windT -= dt; e.state = 'windup'; face();
          if (e.windT > 0) return 0;
          // lock the line through where you are now, plus a bit past you (but not into a wall)
          const ux = (prey.x - e.pos.x) / Math.max(d, 0.01), uz = (prey.z - e.pos.z) / Math.max(d, 0.01);
          let over = B.overshoot;
          while (over > 0 && !los(e.pos.x, e.pos.z, prey.x + ux * over, prey.z + uz * over)) over -= 0.5;
          e.chargeTo = { x: prey.x + ux * Math.max(0, over), z: prey.z + uz * Math.max(0, over) };
          e.chargeT = B.time; e.state = 'charge';
          dashTo(e, e.chargeTo);
          return dash;
        }
        const see = los(e.pos.x, e.pos.z, prey.x, prey.z);
        if (e.chargeCd <= 0 && d < B.dist && see) {
          e.windT = B.windup; e.chargeCd = R(B.cd, a) * (e.rage ? TUNING.BLONDE_RAGE.cdMul : 1) + B.windup + B.time;
          e.state = 'windup'; e.vel.multiplyScalar(0.3); face();
          return 0;
        }
        if (d < B.stalkDist && see) { e.state = 'stalk'; face(); return 0; } // right next to you, waiting for her next charge
      }
    }

    if (mode === 'chase' || mode === 'investigate') setGoal(e, gx, gz);
    return speed;
  }

  function catchPlayer(e, p, caught) {
    caught.push(p.id); caughtBy.set(p.id, e.type);
    e.windT = 0; e.chargeT = 0; e.chargeTo = null;
    e.gloatT = TUNING.GLOAT;
    for (const o of list.values()) if (o.targetId === p.id) { o.targetId = null; o.searchT = 2; }
  }
  // straight line, no pathfinding: walls just stop her
  function dashTo(e, L) {
    const c = cellOf(L.x, L.z);
    e.goal = { x: L.x, z: L.z, cx: c.cx, cz: c.cz }; e.path.length = 0; e.path.push({ x: L.x, z: L.z }); e.unreachable = false;
  }
  // walk somewhere well away from (x, z): pick a far cell on the side away from it
  function leaveFrom(e, x, z, a) {
    const cs = map.cellSize, ec = cellOf(e.pos.x, e.pos.z);
    const awayX = e.pos.x - x, awayZ = e.pos.z - z;
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 6; i++) {
      const cell = pf.randomCellNear(ec.cx, ec.cz, Math.round(TUNING.LEAVE_DIST[0] / cs), Math.round(TUNING.LEAVE_DIST[1] / cs));
      if (!cell) continue;
      const w = centre(cell.cx, cell.cz), dx = w.x - x, dz = w.z - z;
      const score = Math.hypot(dx, dz) + (dx * awayX + dz * awayZ) / (Math.hypot(awayX, awayZ) || 1);
      if (score > bestScore) { bestScore = score; best = w; }
    }
    if (best) setGoal(e, best.x, best.z);
    e.wanderT = 10 + Math.random() * 4;
  }

  // ------------------------------------------------------------------ API
  return {
    spawn(type, x, z) {
      if (!BUILDERS[type]) type = 'pillow';
      const p = walkablePos(x, z);
      const id = nextId++;
      const e = add(id, type, p.x, p.z);
      if (type === 'pillow') { // a flock: the extra pillows get their own ids
        for (let i = 1; i < TUNING.PILLOW_FLOCK; i++) {
          const f = add(nextId++, 'pillow', p.x + Math.cos(i * 2.1) * 0.7, p.z + Math.sin(i * 2.1) * 0.7);
          physics.resolveCircle(f.pos, f.cfg.radius);
        }
      }
      return e.id;
    },

    update(dt, ctx) {
      clock += dt;
      const players = ctx.players || [], a = clamp(ctx.aggression || 0, 0, 1), speedMul = ctx.speedMul || 1; // speedMul: difficulty
      const rage = (ctx.charge || 0) >= TUNING.BLONDE_RAGE.from;
      ctx = { ...ctx, aggression: a };
      const holder = players.find((p) => p.hasPhone && p.alive && !p.hidden) || null;
      const caught = [];
      const all = [...list.values()];

      for (const e of all) {
        if (e.type === 'blonde') e.rage = rage;
        const speed = think(e, dt, ctx, players, holder);
        if (e.state === 'gloat' || e.state === 'stalk' || e.state === 'windup' || (e.state === 'frozen' && speed === 0)) {
          e.vel.multiplyScalar(Math.max(0, 1 - dt * 8));
          if (e.state !== 'frozen') { e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt; physics.resolveCircle(e.pos, e.cfg.radius); }
          continue;
        }
        steer(e, dt, speed * speedMul * (e.rage ? TUNING.BLONDE_RAGE.speed : 1));
      }

      // separation so they don't merge into one blob
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const A = all[i], B = all[j], dx = B.pos.x - A.pos.x, dz = B.pos.z - A.pos.z;
        const min = (A.cfg.radius + B.cfg.radius) * 1.05, d2 = dx * dx + dz * dz;
        if (d2 >= min * min || d2 < 1e-8) continue;
        const d = Math.sqrt(d2), push = (min - d) / 2;
        A.pos.x -= (dx / d) * push; A.pos.z -= (dz / d) * push;
        B.pos.x += (dx / d) * push; B.pos.z += (dz / d) * push;
        physics.resolveCircle(A.pos, A.cfg.radius); physics.resolveCircle(B.pos, B.cfg.radius);
      }

      // catching: anime on contact, blonde only mid-charge, pillows just hit (rules turn hits into damage)
      for (const p of players) {
        if (!p.alive || p.hidden) continue;
        for (const e of all) {
          if (e.state === 'gloat' || (e.state === 'frozen' && e.still)) continue;
          const d = Math.hypot(p.x - e.pos.x, p.z - e.pos.z);
          if (d > e.cfg.catchDist) continue;
          if (e.type === 'pillow') {
            if (e.hitCd > 0) continue;
            hits.push({ playerId: p.id, enemyId: e.id }); e.hitCd = TUNING.PILLOW_HIT_CD;
            const k = Math.atan2(e.pos.x - p.x, e.pos.z - p.z); // bounces off you
            e.vel.set(Math.sin(k) * 4, 0, Math.cos(k) * 4); e.gloatT = 0.6;
            continue;
          }
          if (e.type === 'blonde' && e.state !== 'charge') continue;
          catchPlayer(e, p, caught); break;
        }
      }
      return caught;
    },

    // HOST: a thrown phone at (x, y, z) with hit radius r kills every pillow it touches.
    // Returns the killed ids; clients drop them when the next snapshot no longer lists them.
    hitPillows(x, y, z, r) {
      const killed = [];
      if (y > 1.1) return killed; // flying over their heads
      for (const e of [...list.values()]) {
        if (e.type !== 'pillow') continue;
        if (Math.hypot(x - e.pos.x, z - e.pos.z) > e.cfg.radius + r) continue;
        killed.push(e.id); poof(e); removeEnemy(e);
      }
      return killed;
    },

    // HOST: which enemy type caught this player last (for the jump scare on their screen)
    caughtBy(playerId) { return caughtBy.get(playerId) || null; },

    // HOST: pillow hits since the last call ([{playerId, enemyId}]); rules apply the damage
    takeHits() { const h = hits; hits = []; return h; },

    getSnapshot() {
      const out = [];
      for (const e of list.values()) {
        const o = { id: e.id, type: e.type, x: +e.pos.x.toFixed(2), z: +e.pos.z.toFixed(2), yaw: +e.yaw.toFixed(2), state: e.state };
        if (e.rage) o.rage = 1;
        out.push(o);
      }
      return out;
    },

    applySnapshot(snap) {
      if (!snap || snap === lastSnapRef) return; // same snapshot as last frame
      lastSnapRef = snap;
      const now = performance.now() / 1000, seen = new Set();
      for (const s of snap) {
        seen.add(s.id);
        let e = list.get(s.id);
        if (e && e.type !== s.type) { removeEnemy(e); e = null; }
        if (!e) { e = add(s.id, s.type, s.x, s.z); e.vis.yaw = s.yaw; }
        const last = e.net[e.net.length - 1];
        e.rage = !!s.rage;
        if (last && last.x === s.x && last.z === s.z && last.yaw === s.yaw && now - last.t < 0.25) { e.state = s.state; continue; }
        e.net.push({ t: now, x: s.x, z: s.z, yaw: s.yaw });
        if (e.net.length > 5) e.net.shift();
        e.state = s.state;
      }
      for (const e of [...list.values()]) if (!seen.has(e.id)) { if (e.type === 'pillow') poof(e); removeEnemy(e); }
    },

    animate(dt, camera) {
      const now = performance.now() / 1000;
      stingerCd -= dt;
      if (camera) {
        camera.updateMatrixWorld();
        camPos.setFromMatrixPosition(camera.matrixWorld);
        camRight.setFromMatrixColumn(camera.matrixWorld, 0); camRight.y = 0; camRight.normalize();
      }
      for (const e of list.values()) {
        const v = e.vis;
        let x = e.pos.x, z = e.pos.z, yaw = e.yaw;
        if (e.net.length) { // client: render slightly in the past, between two snapshots
          const n = e.net, rt = now - INTERP_DELAY;
          let a = n[0], b = n[0], k = 0;
          if (rt >= n[n.length - 1].t) {
            b = n[n.length - 1]; a = n[n.length - 2] || b;
            const span = b.t - a.t;
            k = span > 0 ? 1 + Math.min(rt - b.t, 0.15) / span : 1;
          } else {
            for (let i = 1; i < n.length; i++) if (n[i].t > rt) { a = n[i - 1]; b = n[i]; k = rt <= a.t ? 0 : (rt - a.t) / (b.t - a.t); break; }
          }
          if (Math.hypot(b.x - a.x, b.z - a.z) > 3) { a = k < 1 ? a : b; b = a; k = 0; } // teleport: no smear
          x = a.x + (b.x - a.x) * k; z = a.z + (b.z - a.z) * k;
          yaw = a.yaw + wrapA(b.yaw - a.yaw) * Math.min(1, k);
          e.pos.x = x; e.pos.z = z; e.yaw = yaw;
        }

        const jump = Math.hypot(x - v.x, z - v.z);
        const inst = jump > 3 || dt <= 0 ? 0 : jump / dt;
        v.speed += (inst - v.speed) * (1 - Math.exp(-dt * 8));
        v.x = x; v.z = z;
        v.yaw = wrapA(v.yaw + wrapA(yaw - v.yaw) * (1 - Math.exp(-dt * 14)));
        if (e.state !== 'frozen') v.phase += v.speed * dt * Math.PI / e.cfg.stride;
        v.t += dt; v.dt = dt; v.state = e.state; v.rage = !!e.rage;

        // head turns to look at you when you're near. Anime turns it further than a neck should.
        let dcam = 99, pan = 0;
        if (camera) {
          const dx = camPos.x - x, dz = camPos.z - z; dcam = Math.hypot(dx, dz);
          const lim = e.type === 'anime' ? 1.9 : 1.1;
          const local = wrapA(Math.atan2(dx, dz) - v.yaw);
          const wantYaw = dcam < 14 ? clamp(local, -lim, lim) : 0;
          v.headYaw += (wantYaw - v.headYaw) * (1 - Math.exp(-dt * (e.type === 'anime' ? 12 : 3)));
          const headH = e.type === 'blonde' ? 2.2 : e.type === 'anime' ? 1.55 : 0.5;
          v.headPitch = clamp(-Math.atan2(camPos.y - headH, Math.max(dcam, 0.5)), -0.5, 0.5) * (dcam < 14 ? 1 : 0);
          pan = dcam > 0.01 ? (-(dx / dcam) * camRight.x - (dz / dcam) * camRight.z) : 0;
          v.camAng = Math.atan2(dx, dz); v.dcam = dcam;
        }
        if (e.type === 'anime') {
          v.twitchT -= dt;
          if (v.twitchT <= 0) { v.twitch = (Math.random() - 0.5) * (e.state === 'frozen' ? 1.0 : 0.6); v.twitchT = 0.12 + Math.random() * (e.state === 'frozen' ? 0.6 : 1.6); }
          else v.twitch *= Math.exp(-dt * 2);
        }

        // teleport flicker
        if (jump > 3) { v.fx = 0.5; playAt(e, 'glitch', 0.9, dcam, pan, 30); }
        const root = e.rig.root;
        root.position.set(x, 0, z); root.rotation.y = v.yaw;
        if (v.fx > 0) {
          v.fx -= dt; root.visible = Math.random() > 0.45;
          root.scale.set(1 + (Math.random() - 0.5) * 0.3, 1, 1 + (Math.random() - 0.5) * 0.3);
          if (v.fx <= 0) { root.visible = true; root.scale.set(1, 1, 1); }
        }
        e.rig.pose(v);

        // ---- sounds ----
        const s = Math.sin(v.phase);
        if (v.speed > 0.4 && (s >= 0) !== (v.lastSin >= 0)) {
          if (e.type === 'blonde') playAt(e, 'thud', 0.9, dcam, pan, 32);
          else if (e.type === 'anime') playAt(e, 'tap', 0.7, dcam, pan, 16);
          else playAt(e, 'fwump', 0.5, dcam, pan, 10);
        }
        v.lastSin = s;
        // she launches the charge: a bellow you can't miss
        if (e.type === 'blonde' && e.state === 'charge' && v.prevState !== 'charge' && dcam < 40) playAt(e, 'roar', 1.2, dcam * 0.5, pan, 40);
        // blonde cackles as she winds up to charge (loud, carries far)
        if (e.type === 'blonde' && e.state === 'windup' && v.prevState !== 'windup' && dcam < 35) {
          playAt(e, 'laugh', 1.3, dcam * 0.6, pan, 35, 1); v.sndT = Math.max(v.sndT, 4);
        }
        if ((e.state === 'chase' || e.state === 'lunge') && v.prevState !== 'chase' && v.prevState !== 'lunge' && dcam < 16 && stingerCd <= 0) {
          stingerCd = 6; sfx.stinger(0.3);
        }
        v.prevState = e.state;
        // raging blonde: a shriek when it starts, then screaming and cackling over and over, heard from far away
        if (e.type === 'blonde' && e.rage) {
          if (!v.wasRage) { v.rageT = 0; if (dcam < 70) playAt(e, 'scream', 1.5, dcam * 0.4, pan, 70); }
          v.rageT -= dt;
          if (v.rageT <= 0) {
            v.rageT = 1.3 + Math.random() * 1.8;
            if (Math.random() < 0.5) playAt(e, 'scream', 1.2, dcam * 0.6, pan, 50);
            else playAt(e, 'laugh', 1.3, dcam * 0.6, pan, 50, 1);
          }
        }
        v.wasRage = e.type === 'blonde' && e.rage;
        v.sndT -= dt;
        if (v.sndT <= 0) {
          v.sndT = 7 + Math.random() * 10;
          if (e.type === 'anime' && dcam < 20) playAt(e, 'giggle', 0.8, dcam, pan, 20);
          else if (e.type === 'blonde' && dcam < 22) { // weird laughing, more often the closer she is
            playAt(e, 'laugh', 1.0, dcam, pan, 22);
            v.sndT = 2 + dcam * 0.35 + Math.random() * 3;
          }
          else if (e.type === 'pillow' && dcam < 6) playAt(e, 'puff', 0.8, dcam, pan, 6);
        }
      }
    },

    reset() {
      for (const e of [...list.values()]) removeEnemy(e);
      hits = []; caughtBy.clear(); nextId = 1; lastSnapRef = null;
    },

    // optional: core can pass renderer.capabilities.getMaxAnisotropy() (default 8)
    setMaxAnisotropy,

    // debugging / tests
    _list: list, tuning: TUNING,
  };

  // death puff where the pillow was, heard from the camera's last known position
  function poof(e) {
    const dx = camPos.x - e.pos.x, dz = camPos.z - e.pos.z, d = Math.hypot(dx, dz);
    const pan = d > 0.01 ? (-(dx / d) * camRight.x - (dz / d) * camRight.z) : 0;
    playAt(e, 'puff', 1.2, d, pan, 18);
    playAt(e, 'splat', 0.9, d, pan, 22);
  }

  function playAt(e, name, base, d, pan, maxD, extra) {
    if (d > maxD) return;
    const att = (1 - d / maxD) ** 2;
    const muffled = d > 2 && !los(camPos.x, camPos.z, e.pos.x, e.pos.z);
    sfx[name](base * att, pan, muffled, extra);
  }
}
