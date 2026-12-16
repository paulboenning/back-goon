// PHYSICS — owned by the PHYSICS session. See CONTRACT.md for the shape this must keep.
//
// "Janky horror physics": slidey acceleration, stamina that runs out and leaves you
// wheezing, head bob locked to footsteps, landing thuds, wall bonks, random stumbles,
// trauma-based camera shake, and a thrown phone that arcs, clatters, slides and settles.
//
// Collision is only against the map grid (map.isWall). Hot paths allocate nothing.
import * as THREE from 'three';

// Live-tweakable from the console: window.__game.physics.tuning.SPRINT = 8
export const TUNING = {
  // --- movement ---
  WALK: 3.3,              // m/s
  SPRINT: 6.0,            // m/s
  WINDED_MULT: 0.72,      // speed multiplier while out of breath
  BACKWARD_MULT: 0.8,     // walking backwards is slower
  ACCEL: 24,              // m/s² towards the wanted velocity
  DECEL: 11,              // m/s² when you let go (slide ≈ v²/2·DECEL: walk 0.5 m, sprint 1.6 m)
  TURN_ACCEL: 34,         // m/s² when reversing direction (skid)
  AIR_CONTROL: 0.25,      // fraction of ACCEL available mid-air
  FROZEN_DECEL: 22,       // m/s² when input is frozen (downed / paused)
  GRAVITY: 18,
  JUMP_V: 5.2,            // apex ≈ 0.75 m
  COYOTE: 0.1,            // s you can still jump after walking off… nothing, but keeps it forgiving
  JUMP_BUFFER: 0.12,      // s a jump press is remembered before landing
  // --- stamina ---
  STAMINA_DRAIN: 0.2,     // /s while sprinting (≈5 s full sprint)
  STAMINA_JUMP: 0.07,
  STAMINA_REGEN_IDLE: 0.28,
  STAMINA_REGEN_WALK: 0.15,
  STAMINA_REGEN_DELAY: 0.5,
  WINDED_RECOVER: 0.4,    // once empty, can't sprint until stamina is back to this
  // --- noise (0..1, what enemies hear) ---
  NOISE_WALK: 0.3,
  NOISE_SPRINT: 0.8,
  NOISE_GASP: 0.15,       // wheezing while winded, even standing still
  NOISE_PULSE_DECAY: 1.8, // /s, so 20 Hz state sends always catch a landing thud
  // --- jank ---
  STUMBLE_TIME: 0.45,
  STUMBLE_CHANCE: 0.14,   // per sprint footstep when stamina < 0.25
  BONK_SPEED: 4.4,        // m/s into a wall → bonk, bounce back, stumble
  HARD_LANDING: 8.5,      // m/s downward → stumble
  // --- camera ---
  BOB_WALK: 0.05, BOB_SPRINT: 0.085,
  SWAY_WALK: 0.007, SWAY_SPRINT: 0.022,
  STRAFE_LEAN: 0.012,
  SHAKE_MAX: 0.11,        // metres at trauma 1
  TRAUMA_DECAY: 1.1,      // /s
  DANGER_SHAKE: 0.32,     // trauma floor at danger 1
  // --- props (phone) ---
  PROP_UP_KICK: 2.2,      // m/s added upwards on throw
  PROP_RESTITUTION_FLOOR: 0.42,
  PROP_RESTITUTION_WALL: 0.55,
  PROP_RESTITUTION_CEIL: 0.5,
  PROP_BOUNCE_FRICTION: 0.82, // tangential speed kept per bounce
  PROP_SLIDE_FRICTION: 7,     // m/s² while sliding on the floor
  PROP_AIR_DRAG: 0.15,        // /s
  PROP_MIN_BOUNCE: 1.1,       // below this vertical speed a floor hit stops bouncing
  PROP_SLEEP_SPEED: 0.12,     // m/s
  PROP_SLEEP_TIME: 0.15,      // s below sleep speed on the floor → asleep
};

// scratch result of pushOut(); module-level so nothing is allocated per call
const _hit = { x: 0, z: 0, nx: 0, nz: 0, hit: false };

export function createPhysics(map) {
  const T = TUNING;
  const cs = map.cellSize;
  // grid origin, derived from the map so an offset map still works
  const c00 = map.cellToWorld(0, 0);
  const ox = c00.x - cs / 2, oz = c00.z - cs / 2;
  const ceiling = () => map.wallHeight ?? 3;
  const cellX = (x) => Math.floor((x - ox) / cs);
  const cellZ = (z) => Math.floor((z - oz) / cs);

  let trauma = 0, danger = 0, time = 0;

  // ------------------------------------------------------------------ collision
  // Push a circle at (x,z) out of wall cells. Writes _hit {x,z,nx,nz,hit}; n = total push dir.
  function pushOut(x0, z0, r) {
    let x = x0, z = z0;
    for (let iter = 0; iter < 3; iter++) {
      const cx = cellX(x), cz = cellZ(z);
      if (map.isWall(cx, cz)) {
        // centre is inside a wall (teleported / spawned badly): leave through the nearest open face
        const minX = ox + cx * cs, minZ = oz + cz * cs;
        let best = Infinity, bx = x, bz = z;
        if (!map.isWall(cx - 1, cz) && x - minX < best) { best = x - minX; bx = minX - r; bz = z; }
        if (!map.isWall(cx + 1, cz) && minX + cs - x < best) { best = minX + cs - x; bx = minX + cs + r; bz = z; }
        if (!map.isWall(cx, cz - 1) && z - minZ < best) { best = z - minZ; bx = x; bz = minZ - r; }
        if (!map.isWall(cx, cz + 1) && minZ + cs - z < best) { best = minZ + cs - z; bx = x; bz = minZ + cs + r; }
        if (best === Infinity) break; // sealed in solid rock: nothing sensible to do
        x = bx; z = bz;
        continue;
      }
      let moved = false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dz === 0) || !map.isWall(cx + dx, cz + dz)) continue;
        const minX = ox + (cx + dx) * cs, minZ = oz + (cz + dz) * cs;
        const nx = x < minX ? minX : x > minX + cs ? minX + cs : x;
        const nz = z < minZ ? minZ : z > minZ + cs ? minZ + cs : z;
        const ddx = x - nx, ddz = z - nz, d2 = ddx * ddx + ddz * ddz;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2);
        if (d > 1e-6) { x = nx + (ddx / d) * r; z = nz + (ddz / d) * r; }
        else if (dx !== 0) x = dx < 0 ? minX + cs + r : minX - r; // exactly on the face
        else z = dz < 0 ? minZ + cs + r : minZ - r;
        moved = true;
      }
      if (!moved) break;
    }
    const px = x - x0, pz = z - z0, pl = Math.hypot(px, pz);
    _hit.x = x; _hit.z = z; _hit.hit = pl > 1e-7;
    _hit.nx = _hit.hit ? px / pl : 0; _hit.nz = _hit.hit ? pz / pl : 0;
    return _hit;
  }

  function resolveCircle(pos, radius) {
    const h = pushOut(pos.x, pos.z, radius);
    pos.x = h.x; pos.z = h.z;
    return pos;
  }

  // Exact grid traversal (Amanatides & Woo). True if no wall cell lies between a and b.
  function hasLineOfSight(ax, az, bx, bz) {
    let cx = cellX(ax), cz = cellZ(az);
    const ex = cellX(bx), ez = cellZ(bz);
    const dx = bx - ax, dz = bz - az;
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(cs / dx) : Infinity;
    const tdz = dz !== 0 ? Math.abs(cs / dz) : Infinity;
    let tmx = dx !== 0 ? ((dx > 0 ? ox + (cx + 1) * cs - ax : ax - (ox + cx * cs)) / Math.abs(dx)) : Infinity;
    let tmz = dz !== 0 ? ((dz > 0 ? oz + (cz + 1) * cs - az : az - (oz + cz * cs)) / Math.abs(dz)) : Infinity;
    for (let guard = 0; guard < 4096; guard++) {
      if (cx === ex && cz === ez) return true;
      if (tmx < tmz) { if (tmx > 1) return true; cx += sx; tmx += tdx; }
      else { if (tmz > 1) return true; cz += sz; tmz += tdz; }
      if (cx === ex && cz === ez) return true; // the endpoint's own cell never blocks
      if (map.isWall(cx, cz)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ characters
  function createBody({ x, y = 0, z, radius = 0.35, height = 1.75 }) {
    return {
      pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), radius, height, onGround: true, stamina: 1,
      // internal state (safe to ignore)
      winded: false, sinceSprint: 9, airTime: 0, jumpHeld: false, jumpBuffer: 0,
      stumble: 0, stumbleDir: 0, noisePulse: 0, stepPhase: 0, bobWeight: 0, speedFrac: 0,
      sprinting: false, localX: 0, landY: 0, landV: 0, lurch: 0, lurchV: 0,
      bob: 0, // legacy name from the stub; mirrors stepPhase
    };
  }

  const _step = { moving: false, sprinting: false, noise: 0, footstep: false, landed: 0, bonked: false, stumbled: false };

  function moveCharacter(body, input, dt) {
    dt = Math.min(dt, 0.1);
    const frozen = !!input.frozen;
    let mx = frozen ? 0 : input.moveX || 0, mz = frozen ? 0 : input.moveZ || 0;
    const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
    const wantsMove = ml > 0.01;
    _step.footstep = false; _step.landed = 0; _step.bonked = false; _step.stumbled = false;

    // ---- stamina ----
    // sprint needs ground under you to start, but carries through a jump
    const sprinting = wantsMove && !!input.sprint && !body.winded && mz < 0.5 && (body.onGround || body.sprinting);
    if (sprinting) {
      body.stamina -= T.STAMINA_DRAIN * dt; body.sinceSprint = 0;
      if (body.stamina <= 0) { body.stamina = 0; body.winded = true; addShake(0.15); }
    } else {
      body.sinceSprint += dt;
      if (body.sinceSprint > T.STAMINA_REGEN_DELAY) {
        body.stamina += (wantsMove ? T.STAMINA_REGEN_WALK : T.STAMINA_REGEN_IDLE) * dt;
      }
    }
    if (body.stamina > 1) body.stamina = 1;
    if (body.winded && body.stamina >= T.WINDED_RECOVER) body.winded = false;
    body.sprinting = sprinting;

    // ---- wanted velocity (world space). Local +Z is backwards; forward is -Z rotated by yaw ----
    const yaw = input.yaw || 0, s = Math.sin(yaw), c = Math.cos(yaw);
    let speed = sprinting ? T.SPRINT : T.WALK;
    if (body.winded) speed *= T.WINDED_MULT;
    if (mz > 0) speed *= 1 - (1 - T.BACKWARD_MULT) * mz;
    const stumbling = body.stumble > 0;
    if (stumbling) { speed *= 0.6; body.stumble -= dt; }
    let wx = (mx * c + mz * s) * speed, wz = (-mx * s + mz * c) * speed;
    if (stumbling) { // drunken drift sideways
      const k = body.stumbleDir * speed * 0.5 * (body.stumble / T.STUMBLE_TIME);
      wx += c * k; wz += -s * k;
    }

    // ---- accelerate towards it (slidey) ----
    const vx = body.vel.x, vz = body.vel.z;
    let rate;
    if (frozen) rate = T.FROZEN_DECEL;
    else if (!wantsMove) rate = T.DECEL;
    else rate = (vx * wx + vz * wz < 0) ? T.TURN_ACCEL : T.ACCEL;
    if (!body.onGround) rate *= frozen ? 0.3 : T.AIR_CONTROL;
    if (stumbling) rate *= 0.5;
    const ddx = wx - vx, ddz = wz - vz, dl = Math.hypot(ddx, ddz), maxDv = rate * dt;
    if (dl <= maxDv) { body.vel.x = wx; body.vel.z = wz; }
    else { body.vel.x += (ddx / dl) * maxDv; body.vel.z += (ddz / dl) * maxDv; }

    // ---- jump (press edge, buffered, coyote) ----
    const jumpDown = !frozen && !!input.jump;
    if (jumpDown && !body.jumpHeld) body.jumpBuffer = T.JUMP_BUFFER;
    body.jumpHeld = jumpDown;
    if (body.jumpBuffer > 0) body.jumpBuffer -= dt;
    if (body.onGround) body.airTime = 0; else body.airTime += dt;
    if (body.jumpBuffer > 0 && body.airTime <= T.COYOTE && body.vel.y <= 0.01) {
      body.jumpBuffer = 0;
      body.vel.y = T.JUMP_V * (body.winded ? 0.7 : 1) * (stumbling ? 0.6 : 1);
      body.onGround = false; body.airTime = T.COYOTE + 1;
      body.stamina = Math.max(0, body.stamina - T.STAMINA_JUMP); body.sinceSprint = Math.min(body.sinceSprint, 0.2);
    }

    // ---- vertical ----
    const prevVy = body.vel.y;
    body.vel.y -= T.GRAVITY * dt;
    body.pos.y += body.vel.y * dt;
    const top = ceiling() - body.height;
    if (body.pos.y > top && body.vel.y > 0) { // head bonk on the ceiling tiles
      body.pos.y = Math.max(0, top); body.vel.y = -1; addShake(0.25); body.noisePulse = Math.max(body.noisePulse, 0.5);
    }
    if (body.pos.y <= 0) {
      const impact = -Math.min(prevVy, body.vel.y);
      body.pos.y = 0; body.vel.y = 0;
      if (!body.onGround && impact > 2.5) landed(body, impact);
      body.onGround = true;
    } else if (body.pos.y > 0.001) body.onGround = false;

    // ---- horizontal move, substepped so fast bodies never skip through a wall ----
    const mvx = body.vel.x * dt, mvz = body.vel.z * dt;
    const dist = Math.hypot(mvx, mvz);
    const n = Math.min(12, Math.max(1, Math.ceil(dist / (body.radius * 0.5))));
    for (let i = 0; i < n; i++) {
      const h = pushOut(body.pos.x + body.vel.x * dt / n, body.pos.z + body.vel.z * dt / n, body.radius);
      body.pos.x = h.x; body.pos.z = h.z;
      if (!h.hit) continue;
      const vn = body.vel.x * h.nx + body.vel.z * h.nz; // < 0 = into the wall
      if (vn >= 0) continue;
      if (-vn > T.BONK_SPEED && !frozen) {             // face-planted the wallpaper
        body.vel.x -= h.nx * vn * 1.35; body.vel.z -= h.nz * vn * 1.35; // bounce back a little
        addShake(0.3 + Math.min(0.3, (-vn - T.BONK_SPEED) * 0.1));
        body.noisePulse = Math.max(body.noisePulse, 0.65);
        startStumble(body); _step.bonked = true;
      } else { // slide along the wall instead of sticking (with a bit of scrape friction)
        body.vel.x -= h.nx * vn; body.vel.z -= h.nz * vn;
        body.vel.x *= 0.97; body.vel.z *= 0.97;
      }
    }

    // ---- footsteps + head bob phase (distance based, so bob matches the feet) ----
    const hs = Math.hypot(body.vel.x, body.vel.z);
    body.speedFrac = Math.min(1.4, hs / T.WALK);
    body.localX = body.vel.x * c - body.vel.z * s; // + = moving right
    const moving = hs > 0.4 && wantsMove;
    const targetW = body.onGround && hs > 0.3 ? 1 : 0;
    body.bobWeight += (targetW - body.bobWeight) * Math.min(1, dt * 8);
    if (body.onGround && hs > 0.3) {
      const stepLen = 1.1 + hs * 0.15;
      const before = Math.floor(body.stepPhase / Math.PI);
      body.stepPhase += (hs / stepLen) * Math.PI * dt;
      if (Math.floor(body.stepPhase / Math.PI) !== before) { // a foot hit the carpet
        _step.footstep = true;
        if (sprinting && body.stamina < 0.25 && !stumbling && Math.random() < T.STUMBLE_CHANCE) startStumble(body);
      }
    } else if (hs <= 0.3) {
      // settle the phase back to a "foot down" point so the next step starts cleanly
      const target = Math.round(body.stepPhase / Math.PI) * Math.PI;
      body.stepPhase += (target - body.stepPhase) * Math.min(1, dt * 6);
    }
    body.bob = body.stepPhase;

    // ---- noise ----
    body.noisePulse = Math.max(0, body.noisePulse - T.NOISE_PULSE_DECAY * dt);
    let noise = 0;
    if (moving && body.onGround) noise = sprinting ? T.NOISE_SPRINT : T.NOISE_WALK * Math.min(1, body.speedFrac);
    if (body.winded && !frozen) noise = Math.max(noise, T.NOISE_GASP);
    noise = Math.max(noise, body.noisePulse);

    _step.moving = moving; _step.sprinting = sprinting && moving; _step.noise = Math.min(1, noise);
    _step.stumbled = _step.stumbled || body.stumble > 0;
    return _step;
  }

  function landed(body, impact) {
    _step.landed = impact;
    body.landV -= Math.min(impact, 14) * 0.15;          // camera dip spring kick
    body.noisePulse = Math.max(body.noisePulse, Math.min(1, 0.3 + impact * 0.08));
    addShake(Math.min(0.5, (impact - 2.5) * 0.06));
    if (impact > T.HARD_LANDING) startStumble(body);
  }

  function startStumble(body) {
    if (body.stumble > 0) return;
    body.stumble = T.STUMBLE_TIME;
    body.stumbleDir = Math.random() < 0.5 ? -1 : 1;
    body.lurchV += body.stumbleDir * (1.6 + Math.random());
    _step.stumbled = true;
  }

  // Optional: shove a body (enemy swipe, explosion of fear…). dir need not be normalised.
  function knockback(body, dx, dz, strength = 5) {
    const l = Math.hypot(dx, dz) || 1;
    body.vel.x += (dx / l) * strength; body.vel.z += (dz / l) * strength;
    if (body.onGround) { body.vel.y = Math.max(body.vel.y, strength * 0.35); body.onGround = false; }
    addShake(Math.min(0.6, strength * 0.08));
    startStumble(body);
  }

  // ------------------------------------------------------------------ camera
  const _fx = { bobY: 0, roll: 0, shakeX: 0, shakeY: 0 };

  function addShake(amount) { trauma = Math.min(1, trauma + Math.max(0, amount)); }
  function setDanger(level) { danger = Math.max(0, Math.min(1, level || 0)); }

  function cameraEffects(body, dt) {
    dt = Math.min(dt || 0.016, 0.1);
    time += dt;
    const run = body.sprinting ? 1 : 0;
    const w = body.bobWeight;
    const ph = body.stepPhase;
    // vertical bob: head lowest on each foot strike
    const amp = (T.BOB_WALK + (T.BOB_SPRINT - T.BOB_WALK) * run) * Math.min(1.2, body.speedFrac) * w;
    let bobY = amp * (Math.abs(Math.sin(ph)) - 0.5);
    // side-to-side sway once per stride + lean into strafes
    let roll = Math.sin(ph) * (T.SWAY_WALK + (T.SWAY_SPRINT - T.SWAY_WALK) * run) * w;
    roll -= body.localX * T.STRAFE_LEAN;

    // landing dip + stumble lurch: damped springs, substepped so low frame rates stay stable
    const ns = Math.ceil(dt / 0.008), hs = dt / ns;
    for (let i = 0; i < ns; i++) {
      body.landV += (-body.landY * 140 - body.landV * 13) * hs;
      body.landY += body.landV * hs;
      body.lurchV += (-body.lurch * 60 - body.lurchV * 7) * hs;
      body.lurch += body.lurchV * hs;
    }
    bobY += body.landY;
    roll += body.lurch * 0.08;

    // breathing: tiny when fine, heavy and slow when the stamina bar is empty
    const tired = Math.max(0, 1 - body.stamina / 0.5) * (body.winded ? 1 : 0.5);
    const br = 1.6 + tired * 1.4;
    bobY += Math.sin(time * br * Math.PI) * (0.004 + tired * 0.03);
    roll += Math.sin(time * br * 0.5 * Math.PI + 1.3) * tired * 0.012;

    // trauma shake (shake = trauma²), floor raised by danger
    trauma = Math.max(0, trauma - T.TRAUMA_DECAY * dt);
    const t = Math.min(1, Math.max(trauma, danger * T.DANGER_SHAKE));
    const k = t * t * T.SHAKE_MAX;
    // cheap smooth noise: sum of incommensurate sines
    const sx = Math.sin(time * 37.1) * 0.6 + Math.sin(time * 23.7 + 1.7) * 0.4;
    const sy = Math.sin(time * 41.3 + 0.5) * 0.6 + Math.sin(time * 19.9 + 2.9) * 0.4;
    const sr = Math.sin(time * 29.3 + 4.1);
    _fx.bobY = bobY; _fx.roll = roll + sr * t * t * 0.03; _fx.shakeX = sx * k; _fx.shakeY = sy * k;
    if (!Number.isFinite(_fx.bobY + _fx.roll)) { _fx.bobY = 0; _fx.roll = 0; body.landY = body.landV = body.lurch = body.lurchV = 0; }
    return _fx;
  }

  // ------------------------------------------------------------------ props (the phone)
  function createProp({ x, y, z, radius = 0.12 }) {
    return {
      pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), radius, height: radius * 2, onGround: false,
      stamina: 1, sleeping: false, rest: 0,
      spin: new THREE.Vector3(), // angular velocity (rad/s), for visuals
      impact: 0,                 // strongest hit during the last stepProp (m/s), 0 if none: hook noise to it
    };
  }

  function throwProp(prop, from, dir, power) {
    prop.pos.copy(from);
    resolveCircle(prop.pos, prop.radius);
    prop.vel.copy(dir).multiplyScalar(power);
    prop.vel.y += T.PROP_UP_KICK;
    prop.onGround = false; prop.sleeping = false; prop.rest = 0; prop.impact = 0;
    prop.spin.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 18);
  }

  function stepProp(prop, dt) {
    prop.impact = 0;
    dt = Math.min(dt, 0.1);
    const v = prop.vel, p = prop.pos, r = prop.radius;
    if (!Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z)) { v.set(0, 0, 0); p.y = r; }
    // someone may have set vel directly (Rules.dropPhone): that wakes it up
    if (prop.sleeping) {
      if (v.lengthSq() < 1e-6) { v.set(0, 0, 0); return; }
      prop.sleeping = false; prop.rest = 0; prop.onGround = p.y <= r + 1e-3;
    }
    const top = ceiling() - r;
    const speed = Math.hypot(v.x, v.y, v.z);
    const n = Math.min(24, Math.max(1, Math.ceil((speed * dt) / (r * 0.5))));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      // forces (resting on the floor = the floor pushes back, no gravity build-up → no micro-bounce)
      if (prop.onGround && v.y <= 0) v.y = 0; else v.y -= T.GRAVITY * h;
      const drag = Math.max(0, 1 - T.PROP_AIR_DRAG * h);
      v.x *= drag; v.z *= drag;
      p.x += v.x * h; p.y += v.y * h; p.z += v.z * h;

      // floor
      if (p.y <= r) {
        p.y = r;
        if (v.y < -(T.PROP_MIN_BOUNCE + T.GRAVITY * h)) { // clatter
          prop.impact = Math.max(prop.impact, -v.y);
          v.y = -v.y * T.PROP_RESTITUTION_FLOOR;
          v.x *= T.PROP_BOUNCE_FRICTION; v.z *= T.PROP_BOUNCE_FRICTION;
          prop.spin.multiplyScalar(0.7).addScalar((Math.random() - 0.5) * 4);
          prop.onGround = false;
        } else { v.y = 0; prop.onGround = true; }
      } else if (p.y > r + 0.005) prop.onGround = false;
      // sliding friction on the floor
      if (prop.onGround) {
        const hs = Math.hypot(v.x, v.z), dec = T.PROP_SLIDE_FRICTION * h;
        if (hs <= dec) { v.x = 0; v.z = 0; } else { v.x -= (v.x / hs) * dec; v.z -= (v.z / hs) * dec; }
      }
      // ceiling tiles
      if (p.y >= top && v.y > 0) {
        p.y = top; prop.impact = Math.max(prop.impact, v.y);
        v.y = -v.y * T.PROP_RESTITUTION_CEIL; v.x *= T.PROP_BOUNCE_FRICTION; v.z *= T.PROP_BOUNCE_FRICTION;
      }
      // walls: reflect normal component, damp tangential
      const hit = pushOut(p.x, p.z, r);
      p.x = hit.x; p.z = hit.z;
      if (hit.hit) {
        const vn = v.x * hit.nx + v.z * hit.nz;
        if (vn < 0) {
          prop.impact = Math.max(prop.impact, -vn);
          const tx = v.x - hit.nx * vn, tz = v.z - hit.nz * vn;
          const e = -vn > 0.6 ? T.PROP_RESTITUTION_WALL : 0; // gentle slide along walls instead of jitter
          v.x = tx * T.PROP_BOUNCE_FRICTION - hit.nx * vn * e;
          v.z = tz * T.PROP_BOUNCE_FRICTION - hit.nz * vn * e;
          prop.spin.y += (Math.random() - 0.5) * 10;
        }
      }
    }
    // spin dies down, faster on the floor
    prop.spin.multiplyScalar(Math.max(0, 1 - (prop.onGround ? 4 : 0.4) * dt));

    // reliable settle: slow enough on the floor for a moment → asleep, exactly on the floor
    if (prop.onGround && Math.hypot(v.x, v.z) < T.PROP_SLEEP_SPEED && Math.abs(v.y) < 0.05) {
      prop.rest += dt;
      if (prop.rest >= T.PROP_SLEEP_TIME) {
        v.set(0, 0, 0); p.y = r; prop.sleeping = true; prop.spin.set(0, 0, 0);
      }
    } else prop.rest = 0;
  }

  return {
    // contract
    createBody, moveCharacter, createProp, throwProp, stepProp, resolveCircle, cameraEffects, hasLineOfSight,
    // optional extras
    addShake, setDanger, knockback, tuning: T,
    get trauma() { return trauma; },
  };
}
