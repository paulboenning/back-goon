// Shared tuning numbers. Module-specific tuning lives in each module's own file.

export const MAX_PLAYERS = 5;

export const PLAYER = {
  RADIUS: 0.35,
  HEIGHT: 1.75,
  EYE_HEIGHT: 1.6,
  REACH: 1.8,            // metres: pick up phone / revive / plug in
  REVIVE_TIME: 3,        // seconds holding E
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
  // charging makes noise that builds up the longer the phone is plugged in:
  // heat 0→1 over HEAT_UP seconds, cools in HEAT_DOWN after unplugging
  CHARGING_NOISE_RADIUS: [10, 45],   // metres at heat 0 → heat 1
  CHARGING_NOISE_RATE: [0.6, 3],     // noise pings per second
  HEAT_UP: 28,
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
  CHARGING_BONUS: 0.15,
  // extra enemies spawn when charge crosses these thresholds
  // enemy mix by headcount ≈ 50 % pillows, 35 % anime girls, 15 % blondes (a pillow spawn = a flock of 3)
  // start: 3 pillows, 2 anime, 1 blonde · full battery: 6 pillows, 4 anime, 2 blondes (12 total)
  START: ['blonde', 'anime', 'pillow', 'anime'],
  SPAWN_AT: [
    { charge: 0.40, type: 'anime' },
    { charge: 0.60, type: 'pillow' },
    { charge: 0.75, type: 'anime' },
    { charge: 0.90, type: 'blonde' },
  ],
};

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
