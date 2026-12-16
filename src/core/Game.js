// Orchestrator: boots modules, runs the loop, moves data between network, rules and visuals.
import * as THREE from 'three';
import { CAMERA, PLAYER, NET, HIDE } from './Constants.js';
import { bus } from './EventBus.js';
import { createInput } from '../gameplay/Input.js';
import { createRules } from '../gameplay/Rules.js';
import { createHud } from '../ui/Hud.js';
import { createJumpScares } from '../ui/JumpScare.js';
import { createTwoResRenderer } from './TwoResRenderer.js';
import { buildMap } from '../level/Map.js';
import { createPhysics } from '../systems/Physics.js';
import { createPlayerAvatars, createViewModel } from '../entities/Players.js';
import { createEnemyManager } from '../entities/Enemies.js';
import { sfx } from '../entities/enemyAudio.js';
import { createNet } from '../net/Net.js';
import { runLobby } from '../ui/Lobby.js';

export async function startGame() {
  const net = await createNet();
  const lobby = await runLobby(net, document.getElementById('lobby'));
  const localId = net.localId;
  const myIndex = Math.max(0, lobby.players.findIndex((p) => p.id === localId));

  // ---- renderer / scene / camera ----
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  document.getElementById('game-container').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA.FOV, innerWidth / innerHeight, CAMERA.NEAR, CAMERA.FAR);
  camera.rotation.order = 'YXZ';
  scene.add(camera);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  });

  // flashlight (local only)
  const flashlight = new THREE.SpotLight(0xfff6dd, 14, 22, 0.5, 0.5, 1.4);
  flashlight.position.set(0.15, -0.1, 0); flashlight.target.position.set(0, 0, -1);
  camera.add(flashlight, flashlight.target);
  let flashlightOn = true;

  // ---- modules ----
  let map = buildMap(scene, { seed: lobby.seed });
  let physics = createPhysics(map);
  const avatars = createPlayerAvatars(scene);
  const viewModel = createViewModel(camera);
  let enemies = createEnemyManager(scene, map, physics);
  const hud = createHud(document.getElementById('hud'), { onTrack: (id) => setTrack(id) });
  const scares = createJumpScares(document.getElementById('hud'));
  const view = createTwoResRenderer(renderer, scene, camera);
  const input = createInput(renderer.domElement);
  for (const p of lobby.players) if (p.id !== localId) avatars.upsert(p.id, p);

  // world phone (when on the floor) + charging cable
  const phoneMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.15), new THREE.MeshBasicMaterial({ color: 0x66ccff }));
  const phoneGlow = new THREE.PointLight(0x66ccff, 2, 4); phoneMesh.add(phoneGlow); scene.add(phoneMesh);
  const cable = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: 0x111111 }));
  scene.add(cable);

  const spawn = map.spawnPoints[myIndex % map.spawnPoints.length];
  let body = physics.createBody({ x: spawn.x, y: 0, z: spawn.z, radius: PLAYER.RADIUS, height: PLAYER.HEIGHT });

  // ---- host: authoritative rules ----
  let rules = null;
  if (net.isHost) {
    rules = createRules({ map, physics, enemies, lobbyPlayers: lobby.players, seed: lobby.seed, difficulty: lobby.difficulty });
    net.on('state', (m, from) => rules.onState(from, m.p));
    net.on('act', (m, from) => rules.onAct(from, m));
    net.onPeerLeave((id) => { rules.removePlayer(id); avatars.remove(id); });
  }
  let snap = rules ? rules.snapshot() : null;
  net.on('snap', (m) => { if (!net.isHost) snap = m.s; });
  net.on('restart', (m) => rebuild(m.seed));
  net.onPeerLeave((id) => avatars.remove(id));

  const outletStates = new Map();

  // every round gets a brand-new map: tear the old world down and build one from the new seed
  let curSeed = lobby.seed;
  function rebuild(seed) {
    if (seed == null || seed === curSeed) return;
    curSeed = seed; lobby.seed = seed;
    const still = lobby.players.filter((p) => !snap || snap.players[p.id]);
    enemies.reset(); map.dispose();
    map = buildMap(scene, { seed });
    physics = createPhysics(map);
    enemies = createEnemyManager(scene, map, physics);
    const sp = map.spawnPoints[myIndex % map.spawnPoints.length];
    body = physics.createBody({ x: sp.x, y: 0, z: sp.z, radius: PLAYER.RADIUS, height: PLAYER.HEIGHT });
    outletStates.clear(); wasAlive = true;
    if (net.isHost) rules = createRules({ map, physics, enemies, lobbyPlayers: still, seed, difficulty: lobby.difficulty });
    snap = rules ? rules.snapshot() : null;
    bus.emit('game:restart', { seed });
  }
  let wasAlive = true;
  // ---- teammate tracker (local only): pick a teammate from the sidebar, the device points at them ----
  let trackId = null, beepT = 0;
  function setTrack(id) {
    trackId = trackId === id ? null : id; // picking the same one again switches it off
    sfx.click(0.25); if (trackId) sfx.beep(1.2, 0.1);
  }
  const teammates = () => (snap ? Object.keys(snap.players).filter((id) => id !== localId) : []);
  // ---- blonde / anime kill: your view is yanked round to her, then the scare ----
  let killCam = null;
  // ---- sound bookkeeping (snapshots mutate in place on the host, so copy what we compare) ----
  let prevS = null, heartT = 0, lastHp = 1;
  function soundsFromSnap(snap, step) {
    const cur = { holder: snap.phone.holder, plugged: snap.phone.plugged, phase: snap.phase, exitOpen: snap.exitOpen, players: {} };
    for (const [id, p] of Object.entries(snap.players)) cur.players[id] = { alive: p.alive, hits: p.hits || 0, shoutCd: p.shoutCd || 0, hp: p.hp ?? 1 };
    const pv = prevS; prevS = cur;
    // footsteps / landing / bonks: local, every frame
    if (step.footstep) sfx.step(0.6, step.sprinting);
    if (step.landed > 2) sfx.land(Math.min(1, step.landed / 8));
    if (step.bonked) sfx.bonk();
    if (!pv || pv.phase !== cur.phase) {
      if (pv && cur.phase === 'won') sfx.win(); else if (pv && cur.phase === 'lost') sfx.lose();
      return;
    }
    if (cur.holder && cur.holder !== pv.holder) sfx.pickup();
    if (!cur.holder && pv.holder) sfx.whoosh(pv.holder === localId ? 0.6 : 0.3);
    if (cur.plugged != null && pv.plugged == null) sfx.plug(true);
    if (cur.plugged == null && pv.plugged != null) sfx.plug(false);
    for (const [id, p] of Object.entries(cur.players)) {
      const o = pv.players[id]; if (!o) continue;
      const q = snap.players[id], dx = q.x - body.pos.x, dz = q.z - body.pos.z, d = Math.hypot(dx, dz);
      const pan = d > 0.1 ? (dx * Math.cos(input.yaw) - dz * Math.sin(input.yaw)) / d : 0; // +1 = to your right
      if (id === localId) {
        if (p.hits > o.hits && p.alive) { sfx.hit(1); hud.hit(); }
        if (p.alive && p.hp >= 0.999 && o.hp < 0.999 && o.alive) sfx.healed();
      } else {
        if (!p.alive && o.alive) sfx.teammateDown(Math.max(0.15, 0.7 - d / 60), pan, d > 12);
        if (p.hits > o.hits && p.alive && d < 15) sfx.hit(0.35 * (1 - d / 15));
      }
      if (p.alive && !o.alive) sfx.revive();
      if (p.shoutCd > o.shoutCd + 1) sfx.shout(id === localId ? 0.5 : Math.max(0.1, 0.6 - d / 50), id === localId ? 0 : pan, id !== localId && d > 10);
    }
  }
  let stateAcc = 0, snapAcc = 0, time = 0, lastStep = null;
  const clock = new THREE.Clock();

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    time += dt;
    input.update();
    if (!snap) { view.render(dt); return; } // client waiting for first snapshot

    const me = snap.players[localId];
    const alive = !me || me.alive;
    const hide = me && me.hidden != null ? map.hideouts[me.hidden] : null;
    if (hide) { body.pos.set(hide.x, 0, hide.z); body.vel.set(0, 0, 0); }
    const playing = snap.phase === 'playing';

    // ---- local movement ----
    const step = physics.moveCharacter(body, {
      moveX: input.moveX, moveZ: input.moveZ, yaw: input.yaw,
      sprint: input.sprint, jump: input.jump, frozen: !alive || !playing || !input.active || !!hide,
    }, dt);
    lastStep = step;

    // ---- one-shot actions ----
    if (input.active && alive && playing) {
      if (input.wasPressed('KeyE')) net.send({ t: 'act', a: 'interact' });
      if (input.wasPressed('KeyQ')) net.send({ t: 'act', a: 'throw', yaw: input.yaw, pitch: input.pitch });
      if (input.wasPressed('KeyR')) net.send({ t: 'act', a: 'shout' });
    }
    if (input.wasPressed('KeyF')) { flashlightOn = !flashlightOn; sfx.click(0.3); }
    { // tracker: [1]–[4] pick a teammate from the sidebar, [T] switches the device on/off
      const tm = teammates();
      for (let i = 0; i < 4; i++) if (input.wasPressed(`Digit${i + 1}`) && tm[i]) setTrack(tm[i]);
      if (input.wasPressed('KeyT')) setTrack(trackId || tm.find((id) => snap.players[id]) || '__none__');
      if (trackId && trackId !== '__none__' && !snap.players[trackId]) trackId = null; // they left
    }
    if (input.wasPressed('Enter') && net.isHost && !playing) {
      const seed = (crypto.getRandomValues(new Uint32Array(1))[0] % 1e9) | 0;
      net.broadcast({ t: 'restart', seed }); rebuild(seed);
    }

    // ---- network: send own state ----
    stateAcc += dt;
    if (stateAcc >= 1 / NET.STATE_HZ) {
      stateAcc = 0;
      net.send({ t: 'state', p: {
        x: +body.pos.x.toFixed(3), y: +body.pos.y.toFixed(3), z: +body.pos.z.toFixed(3),
        yaw: +input.yaw.toFixed(3), pitch: +input.pitch.toFixed(3),
        moving: step.moving, sprinting: step.sprinting, noise: step.noise, interacting: input.interact && input.active,
      } });
    }

    // ---- host: simulate + broadcast ----
    if (rules) {
      rules.update(dt);
      snap = rules.snapshot();
      snapAcc += dt;
      if (snapAcc >= 1 / NET.SNAP_HZ) { snapAcc = 0; net.broadcast({ t: 'snap', s: snap }); }
    } else {
      enemies.applySnapshot(snap.enemies);
    }

    // ---- visuals from snapshot ----
    for (const [id, p] of Object.entries(snap.players)) {
      if (id === localId) continue;
      avatars.upsert(id, p); avatars.setState(id, p);
    }
    avatars.animate(dt);
    enemies.animate(dt, camera);

    const holderId = snap.phone.holder;
    phoneMesh.visible = !holderId;
    phoneMesh.position.set(snap.phone.x, snap.phone.y, snap.phone.z);
    phoneMesh.rotation.y += dt * 2;
    cable.visible = snap.phone.plugged != null;
    if (cable.visible) {
      const o = map.outlets[snap.phone.plugged];
      const hp = holderId === localId ? body.pos : snap.players[holderId] || o;
      const pos = cable.geometry.attributes.position;
      pos.setXYZ(0, o.x, o.y, o.z); pos.setXYZ(1, hp.x, (hp.y || 0) + 1.0, hp.z); pos.needsUpdate = true;
    }
    for (const o of snap.outlets) {
      if (outletStates.get(o.id) !== o.state) { outletStates.set(o.id, o.state); map.setOutletState(o.id, o.state); }
    }
    map.setExitOpen(snap.exitOpen);
    map.update(dt, { time, charge: snap.charge, aggression: snap.aggression, exitOpen: snap.exitOpen, heat: snap.heat || 0 });

    // ---- camera ----
    const fx = physics.cameraEffects(body, dt);
    const eye = alive ? PLAYER.EYE_HEIGHT : 0.35;
    camera.position.set(body.pos.x + fx.shakeX, body.pos.y + eye + fx.bobY + fx.shakeY, body.pos.z);
    if (hide) camera.position.set(hide.eye.x, hide.eye.y, hide.eye.z); // peeking out through the slats
    camera.rotation.set(input.pitch, input.yaw, fx.roll + (alive ? 0 : 0.5));
    flashlight.visible = flashlightOn && !hide; // a lit vent would give you away
    viewModel.update(dt, {
      hasPhone: holderId === localId && !hide, charge: snap.charge, charging: holderId === localId && snap.phone.plugged != null,
      moving: step.moving && !hide, sprinting: step.sprinting && !hide, flashlight: flashlightOn && !hide,
    });

    // ---- getting caught: the blonde and the anime girl get a jump scare (your view is yanked round to her first) ----
    if (me && wasAlive && !me.alive && playing) {
      const who = me.caughtBy;
      if (who === 'blonde' || who === 'anime') {
        let her = null, bd = Infinity;
        for (const e of snap.enemies) if (e.type === who) { const d = Math.hypot(e.x - body.pos.x, e.z - body.pos.z); if (d < bd) { bd = d; her = e; } }
        // the blonde charged at you, so you get a beat to see her; the anime girl is already in your face
        killCam = { t: 0, type: who, delay: who === 'blonde' ? 0.45 : 0.12, rage: !!(her && her.rage), x: her ? her.x : body.pos.x, z: her ? her.z : body.pos.z - 1 };
        if (who === 'blonde') { sfx.roar(1.1); if (killCam.rage) sfx.scream(1.2); }
      } else sfx.downed(); // pillows: just down, no scare
    }
    if (killCam) {
      killCam.t += dt;
      const want = Math.atan2(-(killCam.x - body.pos.x), -(killCam.z - body.pos.z));
      input.yaw += wrap(want - input.yaw) * Math.min(1, dt * 14);
      input.pitch += (0.05 - input.pitch) * Math.min(1, dt * 10);
      if (killCam.t >= killCam.delay && !killCam.done) {
        killCam.done = true; scares.caught(killCam.type, { rage: killCam.rage }); sfx.laugh(1.4, 0, false, killCam.type === 'blonde' ? 1 : 0);
      }
      if (killCam.t > killCam.delay + 0.15) killCam = null;
    }
    wasAlive = !me || me.alive;
    soundsFromSnap(snap, step);

    // heartbeat: low health, or the blonde winding up / charging close by
    let danger = null, dangerD = Infinity;
    for (const e of snap.enemies) {
      if (e.type !== 'blonde' || (e.state !== 'windup' && e.state !== 'charge')) continue;
      const d = Math.hypot(e.x - body.pos.x, e.z - body.pos.z);
      if (d < 16 && d < dangerD) { dangerD = d; danger = wrap(input.yaw - Math.atan2(-(e.x - body.pos.x), -(e.z - body.pos.z))); }
    }
    const hp = me ? me.hp ?? 1 : 1;
    heartT -= dt;
    if (alive && playing && (hp < 0.5 || danger != null) && heartT <= 0) {
      heartT = danger != null ? 0.42 : hp < 0.35 ? 0.6 : 0.85;
      sfx.heartbeat(danger != null ? 0.7 : 0.45);
    }
    lastHp = hp;

    // tracker beeps faster the closer they are
    let track = null;
    if (trackId) {
      const t = snap.players[trackId];
      if (t) {
        const dx = t.x - body.pos.x, dz = t.z - body.pos.z, d = Math.hypot(dx, dz);
        track = { name: t.name, dist: d, angle: wrap(input.yaw - Math.atan2(-dx, -dz)), alive: t.alive, hidden: t.hidden != null, colorIndex: t.colorIndex };
        beepT -= dt;
        if (beepT <= 0 && playing) { beepT = Math.min(2, Math.max(0.25, d / 18)); sfx.beep(d < 6 ? 1.5 : 1, 0.06); }
      } else track = { none: true };
    }

    // ---- HUD ----
    const exitYaw = Math.atan2(-(map.exit.x - body.pos.x), -(map.exit.z - body.pos.z));
    hud.update({
      snap, localId, prompt: playing && alive ? promptFor(snap, localId, body, map) : '',
      stamina: body.stamina, locked: input.active, isHost: net.isHost, exitAngle: wrap(input.yaw - exitYaw),
      hiding: hide ? hide.kind : null, heat: snap.phone.plugged != null ? snap.heat || 0 : 0,
      hp, danger, regenDelay: snap.regenDelay === undefined ? 30 : snap.regenDelay,
      hpRegen: me && me.alive && hp < 1 && snap.regenDelay !== null ? Math.min(1, (me.sinceHit || 0) / (snap.regenDelay ?? 30)) : 0,
      trackId, track, teammates: teammates(),
    });

    input.endFrame();
    view.render(dt);
  });

  // The host keeps the game running while its tab is hidden (alt-tab to Discord etc.):
  // the animation loop stops in hidden tabs, but a worker's timer keeps ticking.
  if (net.isHost) {
    const ticker = new Worker(URL.createObjectURL(new Blob(
      [`setInterval(() => postMessage(0), ${Math.round(1000 / NET.SNAP_HZ)});`], { type: 'text/javascript' })));
    let last = performance.now();
    ticker.onmessage = () => {
      const now = performance.now(); const dt = Math.min((now - last) / 1000, 0.25); last = now;
      if (!document.hidden || !rules) return;
      rules.update(dt); snap = rules.snapshot(); net.broadcast({ t: 'snap', s: snap });
    };
  }

  // exposed on window.__game for debugging / sessions' smoke tests
  return { net, scene, camera, input, scares, rebuild,
    get map() { return map; }, get physics() { return physics; }, get body() { return body; }, get rules() { return rules; },
    get enemies() { return enemies; }, get snap() { return snap; }, get lastStep() { return lastStep; } };
}

function promptFor(snap, localId, body, map) {
  const near = (o) => Math.hypot(o.x - body.pos.x, o.z - body.pos.z) < PLAYER.REACH;
  const hasPhone = snap.phone.holder === localId;
  const me = snap.players[localId];
  if (me && me.hidden != null) return `hiding in the ${map.hideouts[me.hidden].kind} · [E] get out`;
  for (const [id, p] of Object.entries(snap.players)) {
    if (id !== localId && !p.alive && near(p)) return `hold [E] to revive ${p.name}`;
  }
  if (hasPhone) {
    if (snap.phone.plugged != null) return 'charging… stay close · [E] unplug · [Q] throw';
    const o = map.outlets.find((o) => near(o) && snap.outlets[o.id].state === 'available');
    if (o && !snap.exitOpen) return `[E] plug in (${Math.round(snap.outlets[o.id].remaining * 100)} % left in this outlet)`;
    const dead = map.outlets.find((o) => near(o) && snap.outlets[o.id].state === 'dead');
    if (dead) return 'this outlet is dead';
    const hh = map.hideouts.find((h) => Math.hypot(h.x - body.pos.x, h.z - body.pos.z) < HIDE.REACH);
    if (hh && !Object.values(snap.players).some((p) => p.hidden === hh.id)) return `[E] hide in the ${hh.kind} · [Q] throw`;
    return snap.exitOpen ? 'RUN TO THE EXIT · [Q] throw' : '[Q] throw phone';
  }
  if (!snap.phone.holder && near(snap.phone)) return '[E] pick up phone';
  const taken = new Set(Object.values(snap.players).map((p) => p.hidden).filter((h) => h != null));
  const h = map.hideouts.find((h) => Math.hypot(h.x - body.pos.x, h.z - body.pos.z) < HIDE.REACH);
  if (h && snap.phone.plugged == null) return taken.has(h.id) ? `someone is in this ${h.kind}` : `[E] hide in the ${h.kind}`;
  return '';
}

function wrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
