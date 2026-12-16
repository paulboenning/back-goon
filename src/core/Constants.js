// Shared tuning numbers. Module-specific tuning lives in each module's own file.

export const MAX_PLAYERS = 5;

export const PLAYER = {
  RADIUS: 0.35,
  HEIGHT: 1.75,
  EYE_HEIGHT: 1.6,
  REACH: 1.8,            // metres: pick up phone / revive / plug in
  REVIVE_TIME: 2.5,      // seconds holding E
  SHOUT_COOLDOWN: 6,
  SHOUT_RADIUS: 22,
};

export const PHONE = {
  START_CHARGE: 0.05,
  CHARGE_RATE: 0.012,      // per second while plugged in (≈80 s of charging total)
  CABLE_LENGTH: 2.2,       // metres from outlet before it unplugs
  OUTLET_MIN: 0.15,        // each outlet gives this much…
  OUTLET_MAX: 0.30,        // …up to this much before it dies
  THROW_POWER: 9,
  PROP_RADIUS: 0.12,
  // a thrown phone kills any pillow it hits while still flying/sliding faster than KILL_SPEED (m/s)
  KILL_SPEED: 2.5,
  HIT_MARGIN: 0.25,      // metres added to pillow + phone radius for the hit check (forgiving aim)
  // charging makes noise that builds up the longer the phone is plugged in:
  // heat 0→1 over HEAT_UP seconds, cools in HEAT_DOWN after unplugging
  CHARGING_NOISE_RADIUS: [10, 45],   // metres at heat 0 → heat 1
  CHARGING_NOISE_RATE: [0.6, 3],     // noise pings per second
  HEAT_UP: 38,
  HEAT_DOWN: 8,
};

export const HIDE = {
  REACH: 1.6,          // how close you must be to a vent / locker
  // once you're inside, enemies can't see, hear, smell or grab you; whoever was hunting you gives up and wanders off
};

export const AGGRESSION = {
  // aggression = BASE + charge^CURVE * (1 - BASE), plus a bump while charging
  BASE: 0.12,
  CURVE: 1.4,
  CHARGING_BONUS: 0.1,
  // extra enemies spawn when charge crosses these thresholds (a pillow spawn = a pair; pillows die to a thrown phone)
  // start: 2 pillows + 1 anime · full battery: 4 pillows, 2 anime, 1 blonde (7 total, minus any pillows you killed)
  START: ['pillow', 'anime'],
  SPAWN_AT: [
    { charge: 0.35, type: 'blonde' },
    { charge: 0.6, type: 'pillow' },
    { charge: 0.8, type: 'anime' },
  ],
};

// health: only pillows do damage (anime + blonde still down you in one go)
export const HEALTH = {
  PILLOW_DAMAGE: 0.34,   // 3 hits = down, so you can take a couple
  HIT_IFRAMES: 0.7,      // seconds after a hit where more hits don't count
  REGEN_DELAY: 30,       // seconds without a hit before you heal
  REGEN_TIME: 3,         // seconds to refill from empty once healing starts
  REVIVE_HP: 0.5,
};

// Difficulty presets (host picks one in the lobby; only the host's rules + enemy AI read them).
// standard = the numbers above, unchanged. Multipliers are relative to standard.
//   enemySpeed:  every enemy speed (walk, chase, lunge, dash)
//   aggroAdd:    added to aggression (senses, speeds, creeping…), clamped to 0..1
//   chargeRate:  battery charging speed
//   heatUp:      how long the charger takes to get loud (smaller = louder sooner)
//   pillowDamage / regenDelay (null = never heal) / reviveTime
//   start / spawnAt: which enemies are there at the start and which arrive at which charge
export const DIFFICULTY_ORDER = ['easy', 'standard', 'hard', 'vergoont'];
export const DEFAULT_DIFFICULTY = 'standard';
export const DIFFICULTY = {
  easy: {
    label: 'Easy', blurb: 'Fewer, slower enemies, faster charging, quick healing. The blonde shows up late.',
    enemySpeed: 0.85, aggroAdd: -0.05, chargeRate: 1.3, heatUp: 1.4,
    pillowDamage: 0.25, regenDelay: 15, reviveTime: 1.8,
    start: ['pillow'],
    spawnAt: [{ charge: 0.6, type: 'anime' }, { charge: 0.92, type: 'blonde' }],
  },
  standard: {
    label: 'Standard', blurb: 'The game as it is meant to be played.',
    enemySpeed: 1, aggroAdd: 0, chargeRate: 1, heatUp: 1,
    pillowDamage: HEALTH.PILLOW_DAMAGE, regenDelay: HEALTH.REGEN_DELAY, reviveTime: PLAYER.REVIVE_TIME,
    start: AGGRESSION.START, spawnAt: AGGRESSION.SPAWN_AT,
  },
  hard: {
    label: 'Hard', blurb: 'More, faster, angrier enemies that arrive early. Two blondes. Pillows hit harder.',
    enemySpeed: 1.1, aggroAdd: 0.08, chargeRate: 0.9, heatUp: 0.75,
    pillowDamage: 0.5, regenDelay: 45, reviveTime: 3,
    start: ['pillow', 'anime'],
    spawnAt: [{ charge: 0.2, type: 'blonde' }, { charge: 0.4, type: 'pillow' }, { charge: 0.55, type: 'anime' },
      { charge: 0.7, type: 'pillow' }, { charge: 0.85, type: 'blonde' }],
  },
  vergoont: {
    label: 'VERGOONT', blurb: 'Everything from the very start, fast and furious. Three blondes. No healing. Good luck.',
    enemySpeed: 1.25, aggroAdd: 0.2, chargeRate: 0.8, heatUp: 0.5,
    pillowDamage: 0.5, regenDelay: null, reviveTime: 4,
    start: ['pillow', 'anime', 'blonde'],
    spawnAt: [{ charge: 0.2, type: 'pillow' }, { charge: 0.35, type: 'anime' }, { charge: 0.5, type: 'blonde' },
      { charge: 0.6, type: 'pillow' }, { charge: 0.75, type: 'anime' }, { charge: 0.9, type: 'blonde' }],
  },
};
for (const k of DIFFICULTY_ORDER) DIFFICULTY[k].key = k;
export const getDifficulty = (key) => DIFFICULTY[key] || DIFFICULTY[DEFAULT_DIFFICULTY];

export const NET = {
  STATE_HZ: 20,
  SNAP_HZ: 15,
};

export const CAMERA = { FOV: 75, NEAR: 0.05, FAR: 120 };

// Two-resolution look: the world renders low-res and is upscaled with hard pixels,
// everything on ENEMY_LAYER renders on top at full resolution (uncanny contrast).
export const RENDER = {
  PIXEL_SCALE: 0.33,   // world resolution relative to the window (1 = full)
  ENEMY_LAYER: 1,      // enemies (and only enemies) go on this layer
};

export const PLAYER_COLORS = [0xe85d5d, 0x5da8e8, 0x7ce85d, 0xe8c85d, 0xc05de8];
