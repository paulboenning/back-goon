// HOST-ONLY game rules. Owns the authoritative state; clients only ever see snapshots.
import * as THREE from 'three';
import { PLAYER, PHONE, AGGRESSION, HIDE, HEALTH, getDifficulty } from '../core/Constants.js';
import { bus } from '../core/EventBus.js';
import { makeRng } from '../core/rng.js';
import { TUNING as ENEMY_TUNING } from '../entities/Enemies.js';

const _dir = new THREE.Vector3();
const lerp = (r, t) => r[0] + (r[1] - r[0]) * t;

export function createRules({ map, physics, enemies, lobbyPlayers, seed, difficulty }) {
  const D = getDifficulty(difficulty);
  let s, phoneProp, noiseEvents, spawnedThresholds, time, lastMsgTime, noiseAcc, loudSaid, rageSaid;

  function reset() {
    const rng = makeRng(seed ^ 0x5eed);
    time = 0; lastMsgTime = 0; noiseAcc = 0; loudSaid = false; rageSaid = false;
    s = {
      phase: 'playing', charge: PHONE.START_CHARGE, aggression: AGGRESSION.BASE, exitOpen: false, heat: 0,
      difficulty: D.key, regenDelay: D.regenDelay,
      phone: { holder: lobbyPlayers[0].id, x: 0, y: 0, z: 0, plugged: null },
      outlets: map.outlets.map((o) => ({ id: o.id, remaining: rng.range(PHONE.OUTLET_MIN, PHONE.OUTLET_MAX), state: 'available' })),
      players: {},
      enemies: [],
      msg: `${lobbyPlayers[0].name} has the phone. Find an outlet.`,
    };
    lobbyPlayers.forEach((p, i) => {
      const sp = map.spawnPoints[i % map.spawnPoints.length];
      s.players[p.id] = {
        name: p.name, colorIndex: p.colorIndex, x: sp.x, y: 0, z: sp.z, yaw: 0, pitch: 0,
        moving: false, sprinting: false, noise: 0, interacting: false,
        alive: true, revive: 0, hasPhone: false, invuln: 0, shoutCd: 0, hidden: null, hiddenFor: 0,
        hp: 1, hitCd: 0, sinceHit: 99, hits: 0, caughtBy: null,
      };
    });
    phoneProp = physics.createProp({ x: 0, y: 0, z: 0, radius: PHONE.PROP_RADIUS });
    noiseEvents = [];
    spawnedThresholds = new Set();
    enemies.reset();
    D.start.forEach((type, i) => {
      const sp = map.enemySpawns[i % map.enemySpawns.length];
      enemies.spawn(type, sp.x, sp.z);
    });
  }

  const say = (msg) => { s.msg = msg; lastMsgTime = time; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const holder = () => (s.phone.holder ? s.players[s.phone.holder] : null);

  function dropPhone(p, vel) {
    s.phone.holder = null; unplug();
    phoneProp.pos.set(p.x, 1.0, p.z);
    phoneProp.vel.set(vel?.x || 0, 1.5, vel?.z || 0);
  }
  function unplug() {
    if (s.phone.plugged == null) return;
    const o = s.outlets[s.phone.plugged];
    if (o.state === 'charging') o.state = 'available';
    bus.emit('phone:unplug', { outletId: o.id });
    s.phone.plugged = null;
  }

  function hideoutTaken(hid) { return Object.values(s.players).some((q) => q.hidden === hid); }
  function unhide(pl) {
    const h = map.hideouts[pl.hidden]; pl.hidden = null; pl.hiddenFor = 0;
    if (h) { pl.x = h.x; pl.z = h.z; }
  }

  function onState(id, p) {
    const pl = s.players[id]; if (!pl) return;
    if (!pl.alive || pl.hidden != null) { // downed / hidden players can't move
      pl.interacting = !!p.interacting; pl.yaw = p.yaw; pl.pitch = p.pitch; return;
    }
    Object.assign(pl, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, moving: !!p.moving,
      sprinting: !!p.sprinting, noise: p.noise || 0, interacting: !!p.interacting });
  }

  function onAct(id, act) {
    const pl = s.players[id];
    if (!pl || !pl.alive || s.phase !== 'playing') return;

    if (act.a === 'interact') {
      if (pl.hidden != null) { unhide(pl); say(`${pl.name} crawled out.`); return; }
      const nearHide = map.hideouts.find((h) => Math.hypot(h.x - pl.x, h.z - pl.z) < HIDE.REACH && !hideoutTaken(h.id));
      const nearOutlet = s.phone.holder === id && map.outlets.some((o) => dist(o, pl) < PLAYER.REACH);
      const nearPhone = !s.phone.holder && Math.hypot(phoneProp.pos.x - pl.x, phoneProp.pos.z - pl.z) < PLAYER.REACH;
      if (nearHide && !nearOutlet && !nearPhone && s.phone.plugged == null) {
        pl.hidden = nearHide.id; pl.hiddenFor = 0; pl.x = nearHide.x; pl.z = nearHide.z; pl.noise = 0;
        bus.emit('player:hide', { playerId: id, hideoutId: nearHide.id });
        return;
      }
      if (s.phone.holder === id) {
        if (s.phone.plugged != null) { unplug(); say(`${pl.name} unplugged the phone.`); return; }
        let best = null, bestD = PLAYER.REACH;
        for (const o of map.outlets) {
          const d = dist(o, pl);
          if (d < bestD && s.outlets[o.id].state === 'available') { best = o; bestD = d; }
        }
        if (best) {
          s.phone.plugged = best.id; s.outlets[best.id].state = 'charging';
          bus.emit('phone:plug', { outletId: best.id });
          say(`${pl.name} is charging. Protect them!`);
        }
      } else if (!s.phone.holder && Math.hypot(phoneProp.pos.x - pl.x, phoneProp.pos.z - pl.z) < PLAYER.REACH) {
        s.phone.holder = id; bus.emit('phone:pickup', { playerId: id }); say(`${pl.name} grabbed the phone.`);
      }
    } else if (act.a === 'throw' && s.phone.holder === id) {
      unplug(); s.phone.holder = null;
      _dir.set(-Math.sin(act.yaw) * Math.cos(act.pitch), Math.sin(act.pitch), -Math.cos(act.yaw) * Math.cos(act.pitch));
      physics.throwProp(phoneProp, new THREE.Vector3(pl.x, pl.y + PLAYER.EYE_HEIGHT - 0.2, pl.z), _dir, PHONE.THROW_POWER);
      bus.emit('phone:throw', { playerId: id }); say(`${pl.name} threw the phone!`);
    } else if (act.a === 'shout' && pl.shoutCd <= 0) {
      pl.shoutCd = PLAYER.SHOUT_COOLDOWN;
      noiseEvents.push({ x: pl.x, z: pl.z, radius: PLAYER.SHOUT_RADIUS, ttl: 0.5 });
      bus.emit('player:shout', { playerId: id, x: pl.x, z: pl.z }); say(`${pl.name}: "HEY! OVER HERE!"`);
    }
  }

  function removePlayer(id) {
    const pl = s.players[id]; if (!pl) return;
    if (s.phone.holder === id) dropPhone(pl);
    delete s.players[id]; say(`${pl.name} disconnected.`);
  }

  function update(dt) {
    if (s.phase !== 'playing') { enemies.update(dt, { players: [], aggression: s.aggression, noiseEvents: [], time, speedMul: D.enemySpeed, charge: s.charge }); return; }
    time += dt;
    const h = holder();

    // ---- charging ----
    if (s.phone.plugged != null) {
      const o = map.outlets[s.phone.plugged]; const os = s.outlets[o.id];
      if (!h || dist(o, h) > PHONE.CABLE_LENGTH) { unplug(); say('The cable got ripped out!'); }
      else {
        const gain = Math.min(PHONE.CHARGE_RATE * D.chargeRate * dt, os.remaining, 1 - s.charge);
        s.charge += gain; os.remaining -= gain;
        // the charger gets louder the longer it runs; every ping tells the enemies where it is
        s.heat = Math.min(1, s.heat + dt / (PHONE.HEAT_UP * D.heatUp));
        noiseAcc += dt * lerp(PHONE.CHARGING_NOISE_RATE, s.heat);
        if (noiseAcc >= 1) { noiseAcc -= 1; noiseEvents.push({ x: o.x, z: o.z, radius: lerp(PHONE.CHARGING_NOISE_RADIUS, s.heat), ttl: 0.3 }); }
        if (s.heat > 0.55 && !loudSaid) { loudSaid = true; say('The charger is SCREAMING. They can hear it…'); }
        if (os.remaining <= 1e-4) {
          os.state = 'dead'; s.phone.plugged = null;
          bus.emit('outlet:dead', { outletId: o.id }); say('*bzzt* The outlet died. Find another one.');
        }
      }
    }
    if (s.phone.plugged == null) { s.heat = Math.max(0, s.heat - dt / PHONE.HEAT_DOWN); if (s.heat < 0.3) loudSaid = false; }
    if (s.charge >= 0.999 && !s.exitOpen) {
      s.charge = 1; s.exitOpen = true; unplug(); bus.emit('game:exitOpen', {});
      say('100 %! The exit is open. GET THE PHONE OUT!');
    }

    // ---- aggression + escalation ----
    s.aggression = AGGRESSION.BASE + Math.pow(s.charge, AGGRESSION.CURVE) * (1 - AGGRESSION.BASE)
      + (s.phone.plugged != null ? AGGRESSION.CHARGING_BONUS : 0) + D.aggroAdd;
    s.aggression = Math.max(0, Math.min(1, s.aggression));
    D.spawnAt.forEach((t, i) => {
      if (s.charge >= t.charge && !spawnedThresholds.has(i)) {
        spawnedThresholds.add(i);
        const sp = map.enemySpawns[i % map.enemySpawns.length];
        enemies.spawn(t.type, sp.x, sp.z); say('You hear something new in the walls…');
      }
    });

    // the blonde loses it above 90 % (Enemies.js BLONDE_RAGE): warn everyone once she's there
    if (!rageSaid && s.charge >= ENEMY_TUNING.BLONDE_RAGE.from && [...enemies._list.values()].some((e) => e.type === 'blonde')) {
      rageSaid = true; say('Something is SCREAMING. She is coming faster now. RUN.');
    }

    // ---- phone prop ----
    if (!h) physics.stepProp(phoneProp, dt);
    // a flying phone kills pillows (only pillows): host-side, clients see them vanish via the snapshot
    if (!h && Math.hypot(phoneProp.vel.x, phoneProp.vel.z) > PHONE.KILL_SPEED) {
      const killed = enemies.hitPillows(phoneProp.pos.x, phoneProp.pos.y, phoneProp.pos.z, PHONE.PROP_RADIUS + PHONE.HIT_MARGIN);
      if (killed.length) {
        phoneProp.vel.x *= 0.35; phoneProp.vel.z *= 0.35; // thud: the phone loses most of its speed
        bus.emit('enemy:killed', { ids: killed, type: 'pillow' });
        say(killed.length > 1 ? `SPLAT! ${killed.length} pillows down!` : 'SPLAT! Pillow down.');
      }
    }

    // ---- players: timers, revive ----
    const list = Object.entries(s.players);
    for (const [id, pl] of list) {
      pl.shoutCd = Math.max(0, pl.shoutCd - dt);
      pl.invuln = Math.max(0, pl.invuln - dt);
      pl.hitCd = Math.max(0, pl.hitCd - dt);
      pl.sinceHit += dt;
      if (pl.alive && pl.hp < 1 && D.regenDelay != null && pl.sinceHit >= D.regenDelay) pl.hp = Math.min(1, pl.hp + dt / HEALTH.REGEN_TIME);
      pl.hasPhone = s.phone.holder === id;
      if (pl.hidden != null) { pl.hiddenFor += dt; pl.noise = 0; }
      if (!pl.alive) {
        const medic = list.find(([oid, o]) => oid !== id && o.alive && o.interacting && dist(o, pl) < PLAYER.REACH);
        pl.revive = medic ? pl.revive + dt / D.reviveTime : Math.max(0, pl.revive - dt);
        if (pl.revive >= 1) {
          pl.alive = true; pl.revive = 0; pl.invuln = 2.5; pl.hp = HEALTH.REVIVE_HP; pl.sinceHit = 0; pl.caughtBy = null;
          bus.emit('player:revived', { playerId: id }); say(`${medic[1].name} revived ${pl.name}!`);
        }
      }
    }

    // ---- enemies ----
    for (const n of noiseEvents) n.ttl -= dt;
    noiseEvents = noiseEvents.filter((n) => n.ttl > 0);
    const ctxPlayers = list.map(([id, p]) => ({ id, x: p.x, z: p.z, yaw: p.yaw, alive: p.alive && p.invuln <= 0, hasPhone: p.hasPhone, noise: p.noise,
      hidden: p.hidden != null, hiddenFor: p.hiddenFor }));
    const caught = enemies.update(dt, { players: ctxPlayers, aggression: s.aggression, noiseEvents, time, speedMul: D.enemySpeed, charge: s.charge });
    for (const id of new Set(caught)) {
      const pl = s.players[id]; if (!pl || !pl.alive || pl.invuln > 0) continue;
      const dragged = pl.hidden != null; if (dragged) unhide(pl);
      pl.alive = false; pl.revive = 0; pl.interacting = false; pl.caughtBy = enemies.caughtBy(id);
      if (s.phone.holder === id) dropPhone(pl);
      bus.emit('player:caught', { playerId: id }); say(dragged ? `${pl.name} got dragged out of the hiding spot!` : `${pl.name} got caught!`);
    }
    // pillows: every touch is a hit; enough hits and you go down (no jump scare for that)
    for (const { playerId } of enemies.takeHits()) {
      const pl = s.players[playerId];
      if (!pl || !pl.alive || pl.invuln > 0 || pl.hitCd > 0 || pl.hidden != null) continue;
      pl.hp = Math.max(0, pl.hp - D.pillowDamage); pl.hitCd = HEALTH.HIT_IFRAMES; pl.sinceHit = 0; pl.hits++;
      if (pl.hp <= 0.01) {
        pl.hp = 0; pl.alive = false; pl.revive = 0; pl.interacting = false; pl.caughtBy = 'pillow';
        if (s.phone.holder === playerId) dropPhone(pl);
        bus.emit('player:caught', { playerId }); say(`The pillows smothered ${pl.name}!`);
      }
    }

    // ---- win / lose ----
    const h2 = holder();
    if (s.exitOpen && h2 && h2.alive && dist(h2, map.exit) < map.exit.radius + 0.5) {
      s.phase = 'won'; bus.emit('game:won', {}); say(`${h2.name} carried the phone out. YOU ESCAPED!`);
    } else if (list.length && list.every(([, p]) => !p.alive)) {
      s.phase = 'lost'; bus.emit('game:lost', {}); say('Everyone is down. The Backrooms keep you.');
    }
    if (time - lastMsgTime > 6) s.msg = '';
  }

  function snapshot() {
    const h = holder();
    if (h) { s.phone.x = h.x; s.phone.y = h.y + 1; s.phone.z = h.z; }
    else { s.phone.x = phoneProp.pos.x; s.phone.y = phoneProp.pos.y; s.phone.z = phoneProp.pos.z; }
    s.enemies = enemies.getSnapshot();
    return s;
  }

  reset();
  return { onState, onAct, update, snapshot, removePlayer, reset };
}
