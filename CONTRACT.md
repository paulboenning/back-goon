# BACKROOMS: LOW BATTERY — game design + module contract

Browser game, Three.js (via import map, no build step), up to 5 players online.
Run locally: `python3 -m http.server 8080` in this folder → http://localhost:8080

## The game

You and up to 4 friends are stuck in the Backrooms. The group has **one phone** at 5 %.
Charge it to 100 % at wall outlets, then carry it to the **exit** to escape.

- **Outlets** are spread across the map. Each one gives only a limited amount of charge
  (15–30 %) before it sparks and dies, so the phone has to keep moving.
- **Charging**: the phone holder stands at an outlet and holds **E**. The cable is short:
  walking more than `CABLE_LENGTH` away unplugs it. While charging, the phone makes noise.
- **Passing the phone**: **Q** throws it (physics arc, it bounces). Anyone presses **E**
  near it to pick it up. If the holder gets caught, the phone drops.
- **Enemies**: Blondes (big, slow, heavy, they follow noise), Anime girls (fast, twitchy,
  they teleport-stalk when not looked at) and Pillows (small, many, they drift and swarm).
  The higher the charge, the more aggressive they get (speed, hearing range, more spawns),
  and they get drawn to whoever has the phone.
- **Getting caught** puts you down. A teammate holds **E** next to you for 3 s to revive you.
  Everyone down → game over.
- **Roles** are emergent: a fast "runner" carries the phone, "distractors" shout (**R**)
  and sprint to pull enemies away, a "medic" revives.
- Controls: WASD move, mouse look (click to lock), Shift sprint, Space jump, E interact,
  Q throw phone, R shout, F flashlight.

## Architecture

```
index.html                   import map (three@0.187.0), DOM containers       [core]
src/core/Constants.js        shared tuning numbers                            [core]
src/core/EventBus.js         pub/sub, `domain:action` events                  [core]
src/core/Game.js             boot, loop, wiring, camera, flashlight          [core]
src/gameplay/Input.js        keyboard + pointer lock                          [core]
src/gameplay/Rules.js        HOST-ONLY game rules (phone, outlets, catch…)   [core]
src/ui/Hud.js                in-game HUD                                      [core]
src/level/Map.js             the Backrooms map                                [MAP session]
src/systems/Physics.js       movement, collisions, props, camera effects     [PHYSICS session]
src/entities/Players.js      player avatars + first-person phone view model  [CHARACTERS session]
src/entities/Enemies.js      enemy models + enemy AI                          [CHARACTERS session]
src/net/Net.js               networking transport                             [NET session]
src/ui/Lobby.js              host/join lobby screen                           [NET session]
```

**Ownership rule:** each session only edits the files tagged with its name (it may add new
files under its own folder, e.g. `src/level/textures.js`, `assets/level/...`). Core files
are owned by the main session. If you need a contract change, keep the old signature
working and write what you need in your final report.

Every module ships today as a working **stub** so the game runs end-to-end. Replace the
stub, keep the exported function names and the shapes below.

### Networking model

Host-authoritative, star topology. One player hosts; the host runs `Rules` and the enemy
AI. Each client simulates **its own** movement locally (client-authoritative position — janky
is fine) and sends it to the host. The host broadcasts snapshots. Offline/solo mode is just
"host with zero peers": every code path is the same.

Message protocol (owned by core, transported by Net as JSON-serialisable objects):

| dir            | message |
|----------------|---------|
| client → host  | `{t:'state', p:{x,y,z,yaw,pitch,moving,sprinting,noise,interacting}}` ~20 Hz |
| client → host  | `{t:'act', a:'interact'\|'throw'\|'shout', yaw, pitch}` |
| host → all     | `{t:'snap', s:<Rules snapshot>}` ~15 Hz |
| host → all     | `{t:'restart', seed}` |

### `src/level/Map.js`  (MAP session)

```js
export function buildMap(scene, { seed }) => map
map.cellSize      // metres per grid cell (stub: 4)
map.width, map.height   // in cells
map.wallHeight    // metres
map.grid          // Uint8Array(width*height); 0 = walkable, 1 = solid wall
map.isWall(cx, cz)          // out of bounds counts as wall
map.worldToCell(x, z) => {cx, cz}
map.cellToWorld(cx, cz) => {x, z}   // centre of cell
map.spawnPoints   // [{x,z}] at least 5, close together
map.enemySpawns   // [{x,z}] at least 4, far from players
map.outlets       // [{id, x, y, z, nx, nz}] at least 8; id === array index; on wall faces, (nx,nz) = wall normal
map.exit          // {x, z, radius}
map.update(dt, { time, charge, aggression, exitOpen })   // lights, flicker, ambience
map.setOutletState(id, 'available'|'charging'|'dead')
map.setExitOpen(open)
```
Collision is **only** the grid (so physics + AI stay simple). Decorations must not need
collision, or must sit in wall cells. Same seed ⇒ same map on every machine (use a seeded RNG).

### `src/systems/Physics.js`  (PHYSICS session)

```js
export function createPhysics(map) => physics
physics.createBody({x, y, z, radius, height}) => body
   // body: {pos: THREE.Vector3, vel: THREE.Vector3, radius, height, onGround, stamina (0..1)}
physics.moveCharacter(body, input, dt) => { moving, sprinting, noise }
   // input: {moveX, moveZ (-1..1, local: +Z = backwards), yaw, sprint, jump, frozen}
   // noise: 0..1 how loud this step was (0 idle, ~0.3 walk, ~0.8 sprint, landing thuds)
physics.createProp({x, y, z, radius}) => prop   // same shape as body, used for the phone
physics.throwProp(prop, fromPos: Vector3, dir: Vector3 (unit), power)
physics.stepProp(prop, dt)     // gravity, bouncing off floor/walls/ceiling, friction
physics.resolveCircle(pos: Vector3, radius)   // push a point out of walls (enemies use this)
physics.cameraEffects(body, dt) => { bobY, roll, shakeX, shakeY }   // added to the camera
physics.hasLineOfSight(ax, az, bx, bz) => bool   // grid ray-cast (AI uses it)
```

### `src/entities/Players.js`  (CHARACTERS session)

```js
export function createPlayerAvatars(scene) => avatars    // remote players only
avatars.upsert(id, { name, colorIndex })
avatars.remove(id)
avatars.setState(id, { x, y, z, yaw, pitch, moving, sprinting, hasPhone, alive })  // y = feet
avatars.animate(dt)
avatars.clear()

export function createViewModel(camera) => vm   // first-person hands / phone
vm.update(dt, { hasPhone, charge (0..1), charging, moving, sprinting, flashlight })
```

### `src/entities/Enemies.js`  (CHARACTERS session)

```js
export const ENEMY_TYPES = ['blonde', 'anime', 'pillow']
export function createEnemyManager(scene, map, physics) => enemies
enemies.spawn(type, x, z) => id                    // host only
enemies.update(dt, ctx) => caughtPlayerIds[]       // HOST ONLY: the AI
   // ctx: { players: [{id, x, z, alive, hasPhone, noise, yaw}], aggression (0..1),
   //        noiseEvents: [{x, z, radius}], time }
enemies.getSnapshot() => [{id, type, x, z, yaw, state}]   // host → network
enemies.applySnapshot(list)                              // clients: interpolate
enemies.animate(dt, camera)                               // everyone: visuals, sounds
enemies.reset()
```

### `src/net/Net.js` + `src/ui/Lobby.js`  (NET session)

```js
export async function createNet() => net
net.mode      // 'offline' | 'host' | 'client'
net.localId   // string
net.isHost    // true for 'offline' and 'host'
net.send(msg)        // to host. On the host itself this loops back into the handlers.
net.broadcast(msg)   // host → all clients (no-op for clients). Not looped back.
net.on(type, (msg, fromId) => {})   // dispatch by msg.t
net.onPeerLeave((id) => {})

export async function runLobby(net, container) => { players: [{id, name, colorIndex}], seed }
   // resolves when the game starts (host pressed Start, or solo play)
```

## Rules snapshot shape (for reference)

```js
{ phase: 'playing'|'won'|'lost', charge, aggression, exitOpen,
  phone: { holder: id|null, x, y, z, plugged: outletId|null },
  outlets: [{ id, remaining, state }],
  players: { [id]: { name, colorIndex, x, y, z, yaw, pitch, moving, sprinting,
                     alive, revive (0..1), hasPhone } },
  enemies: [{ id, type, x, z, yaw, state }],
  msg: 'last event text' }
```
