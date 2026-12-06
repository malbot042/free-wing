"use strict";
// Game-wide constants: window, camera, flight model and world.
// WIDTH and HEIGHT follow the browser window.

const C = {
  WIDTH: 960,
  HEIGHT: 600,
  TITLE: "A-10 Thunderbolt II",

  // Camera
  FOV: 47, // field of view across the window's shorter side, degrees
  CAM_DISTANCE: 52, // m behind the plane
  CAM_HEIGHT: 12, // m above the plane, along its own up axis
  CAM_TILT: -10, // degrees the camera looks down, to frame the plane above the HUD

  // Flight model of an A-10 (metres, seconds, radians per second)
  MIN_SPEED: 45,
  MAX_SPEED: 200, // about 720 km/h
  ENGINE_IDLE_SPEED: 55,
  ENGINE_FULL_SPEED: 190, // about 680 km/h level flight at full power
  ENGINE_RESPONSE: 0.2,
  GROUND_ENGINE_RESPONSE: 0.06,
  ENGINE_MAX_ACCEL: 4.5,
  ENGINE_MAX_DECEL: 4.0,
  STALL_SPEED: 58, // about 210 km/h
  TAKEOFF_SPEED: 64, // about 230 km/h
  THROTTLE_RATE: 0.4,
  ROLL_RATE: 1.5,
  MAX_ROLL: 75,
  AXIAL_ROLL_RATE: 2.2, // rad/s: A/D continuous roll about the longitudinal axis
  PITCH_RATE: 0.65, // a held key flies a full loop through the vertical
  TURN_GAIN: 2.0,
  BARREL_ROLL_RATE: 9.0, // rad/s: a full 360° axial roll in 0.7 s
  BARREL_DODGE_TIME: 1.1, // s: the gentler Q/E barrel roll
  BARREL_DODGE_SPEED: 42, // m/s peak sideways drift during Q/E
  START_SPEED: 136,
  START_THROTTLE: 0.6,
  WINGSPAN: 17.5,

  // Touching the ground: gentler than this is a landing, rougher is a crash
  GROUND_CLEARANCE: 1.6,
  LANDING_MAX_SINK: 7,
  LANDING_MAX_ROLL: 15,

  // World
  SEED: 2026,
  TARGETS: 10,
  MISSION_BONUS: 1000,
  MISSION_PAR: 300,
  NEXT_MISSION_DELAY: 6.0,
  TARGET_DISTANCE: [1500, 4500],
  RUNWAY_LENGTH: 1400,
  GLIDE_SLOPE: 3.0,
  APPROACH_SPEED: 95,
  RUNWAY_WIDTH: 45,

  // Weapons
  GUN_ROUNDS: 1150,
  GUN_SHOTS_PER_SEC: 13,
  GUN_ROUNDS_PER_SHOT: 5,
  GUN_SPEED: 1000,
  GUN_SPREAD: 0.004,
  GUN_LIFE: 2.0,
  MISSILES: 6,
  MISSILE_COOLDOWN: 0.6,
  MISSILE_TOP_SPEED: 320,
  MISSILE_ACCEL: 80,
  MISSILE_TURN: 2.4,
  MISSILE_LIFE: 10.0,
  MISSILE_DAMAGE: 100,
  MISSILE_SPLASH: 25,
  BOMBS: 6,
  BOMB_DAMAGE: 150,
  BOMB_SPLASH: 30,
  BOMB_DRAG: 0.03,
  ROCKETS: 38,
  ROCKET_SALVO: 4,
  ROCKET_SPEED: 600,
  ROCKET_SPREAD: 0.006,
  ROCKET_DAMAGE: 40,
  ROCKET_SPLASH: 8,
  ROCKET_LIFE: 5.0,

  // Enemy air defences
  AAA_RANGE: 2200,
  AAA_SPEED: 850,
  AAA_SPREAD: 0.012,
  AAA_BURST: 8,
  AAA_RELOAD: [1.8, 3.2],
  FLAK_RADIUS: 16,
  AAA_DAMAGE: 7,
  SAM_RANGE: 4500,
  SAM_RELOAD: 9.0,
  SAM_TOP_SPEED: 420,
  SAM_ACCEL: 120,
  SAM_TURN: 1.5,
  SAM_LIFE: 14.0,
  SAM_DAMAGE: 65,
  SAM_FUSE: 18,
  FLARES: 30,
  FLARE_RANGE: 1500,
  PLANE_DAMAGED: 50,
  DEFENSE_MIN_RUNWAY: 3000,
  RUNWAY_SAFE_RADIUS: 2500,

  // Burst: the full-speed effect
  BURST_START: 182,
  BURST_FULL: 195,
  BURST_FOV: 0.08,
  LOCK_RANGE: 2500,
  LOCK_CONE: 15,
  REARM_SPEED: 3,

  // Fuel
  FUEL_MINUTES: 6,
  FUEL_LOW: 0.2,

  // Radar and minimap
  RADAR_RANGE: 6000,
  MINIMAP_TILES: 48,

  // HUD colors
  WHITE: [245, 248, 255],
  YELLOW: [255, 225, 90],
  RED: [235, 70, 60],
  GREEN: [110, 230, 120],
  DARK: [20, 24, 35],

  // AH-64 Apache (arcade helicopter model)
  APACHE: {
    MAX_SPEED: 280 / 3.6, // m/s = 280 km/h (arcade)
    CRUISE_SPEED: 70,
    CLIMB_RATE: 12,       // m/s collective climb
    DESCENT_RATE: 10,
    YAW_RATE: 1.8,        // rad/s pedals
    CYCLIC_PITCH: 1.1,    // rad/s nose pitch
    CYCLIC_ROLL: 1.2,     // rad/s bank
    MAX_BANK: 55,
    ACCEL: 55,            // strong forward accel when tilting nose
    DRAG: 0.22,
    HOVER_DAMP: 2.2,
    START_ALT: 120,
    CAM_DISTANCE: 38,
    CAM_HEIGHT: 10,
  },
};

// Difficulty levels, chosen in Options. Multipliers on the enemy values above, plus how many
// air defences a mission has and how many aircraft a game gives you.
const DIFFICULTIES = {
  "fácil": { damage: 0.4, reload: 1.8, spread: 1.8, sam_turn: 0.75, decoy: 0.8, defenses: 0, max_defenses: 3, aircraft: 5 },
  "normal": { damage: 0.7, reload: 1.3, spread: 1.3, sam_turn: 0.9, decoy: 0.65, defenses: 1, max_defenses: 4, aircraft: 4 },
  "difícil": { damage: 1.0, reload: 1.0, spread: 1.0, sam_turn: 1.0, decoy: 0.55, defenses: 2, max_defenses: 6, aircraft: 3 },
};

const GRAVITY = 9.81;


const VEHICLE_SPECS = {
  // A-10: ataque a tierra lento y resistente. GAU-8 + AGM-65 + Mk-82 + Hydra.
  a10:    { name: 'A-10 Thunderbolt II', type: 'attack',  maxSpeed: 200, minSpeed: 45, stallSpeed: 58, takeoffSpeed: 64, engineFull: 190, engineIdle: 55, startSpeed: 136, startThrottle: 0.6,  throttleRate: 0.4,  rollRate: 1.5, pitchRate: 0.65, turnGain: 2.0, wingspan: 17.5, gunRounds: 1170, missiles: 6, bombs: 6, rockets: 38, flares: 30 },
  // AH-64: helicóptero de ataque. M230 + Hellfire + Hydra.
  apache: { name: 'AH-64 Apache',       type: 'heli',    maxSpeed: 78,  minSpeed: 0,  stallSpeed: 0,  takeoffSpeed: 0,  engineFull: 78,  engineIdle: 0,  startSpeed: 0,   startThrottle: 0.55, throttleRate: 0.4,  rollRate: 1.2, pitchRate: 0.7,  turnGain: 1.0, wingspan: 14.6, gunRounds: 1200, missiles: 8, bombs: 0, rockets: 38, flares: 60 },
  // F-14: interceptor naval (dogfight). M61 Vulcan + AIM-54/7/9, sin carga aire-tierra.
  f14:    { name: 'F-14 Tomcat',         type: 'fighter', maxSpeed: 420, minSpeed: 75, stallSpeed: 90, takeoffSpeed: 95, engineFull: 395, engineIdle: 90, startSpeed: 200, startThrottle: 0.65, throttleRate: 0.55, rollRate: 2.4, pitchRate: 0.9,  turnGain: 2.8, wingspan: 19.5, gunRounds: 675,  missiles: 6, bombs: 0, rockets: 0, flares: 120 },
  // F/A-18: caza polivalente (dogfight). M61 Vulcan + AIM-9/120, carga ligera.
  f18:    { name: 'F/A-18 Hornet',       type: 'fighter', maxSpeed: 360, minSpeed: 68, stallSpeed: 82, takeoffSpeed: 88, engineFull: 340, engineIdle: 85, startSpeed: 185, startThrottle: 0.65, throttleRate: 0.58, rollRate: 2.6, pitchRate: 0.95, turnGain: 3.0, wingspan: 12.3, gunRounds: 578,  missiles: 8, bombs: 0, rockets: 0, flares: 90 },
};
