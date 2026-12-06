"use strict";
// Player settings and best results, kept between sessions in the browser's localStorage.

const VIEW_DISTANCES = { corta: 0.75, media: 1.0, larga: 1.25 }; // multiplier on each scenario's view radius
const TIMES_OF_DAY = ["día", "atardecer", "noche"];
const WEATHERS = ["despejado", "niebla", "lluvia"];
const VEHICLES = ["a10", "apache", "f14", "f18"];
const VEHICLE_NAMES = { a10: "A-10 Thunderbolt II", apache: "AH-64 Apache", f14: "F-14 Tomcat", f18: "F/A-18 Hornet" };

function readJSON(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    return data && typeof data === "object" ? data : {};
  } catch (e) {
    return {};
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // not being able to save shouldn't stop the game
  }
}

class Settings {
  constructor() {
    this.volume = 80; // 0..100
    this.engine = 70; // 0..100: engine/turbine loudness, on top of master volume
    this.keySens = 50; // 10..100: how fast the turn and pitch build up (50 = normal)
    this.autoLevel = true; // releasing the keys levels the plane automatically
    this.invertPitch = true; // Up arrow dives and Down climbs, like a joystick
    this.view = "media";
    this.fullscreen = false;
    this.timeOfDay = "día";
    this.weather = "despejado";
    this.instruments = true;
    this.helmetHud = "off"; // H: helmet visor HUD color: off, green, red, yellow, white
    this.crt = true; // old-monitor effect
    this.difficulty = "normal";
    this.vehicle = "a10"; // a10 | apache | f14 | f18
    this.heliAssist = true; // hover/attitude assist for helicopter
    this.voice = true; // spoken notifications
    this.voiceVolume = 80; // 0..100
    this.voiceGender = "female"; // female | male
  }

  /** Saved settings, or defaults for anything missing or unreadable. */
  static load() {
    const s = new Settings();
    const data = readJSON(Settings.KEY);
    for (const name of Object.keys(s)) {
      if (typeof data[name] === typeof s[name]) s[name] = data[name];
    }
    if (typeof data.helmetHud === "boolean") s.helmetHud = data.helmetHud ? "green" : "off";
    const HUD_COLORS = ["off", "green", "red", "yellow", "white"];
    if (!HUD_COLORS.includes(s.helmetHud)) s.helmetHud = "off";
    s.volume = clamp(s.volume, 0, 100);
    s.engine = clamp(s.engine, 0, 100);
    s.voiceVolume = clamp(s.voiceVolume, 0, 100);
    if (!['female','male'].includes(s.voiceGender)) s.voiceGender = 'female';
    if (typeof s.voice !== 'boolean') s.voice = true;
    s.keySens = clamp(Math.round(s.keySens / 10) * 10, 10, 100);
    if (!(s.view in VIEW_DISTANCES)) s.view = "media";
    if (!TIMES_OF_DAY.includes(s.timeOfDay)) s.timeOfDay = "día";
    if (!WEATHERS.includes(s.weather)) s.weather = "despejado";
    if (!(s.difficulty in DIFFICULTIES)) s.difficulty = "normal";
    if (!VEHICLES.includes(s.vehicle)) s.vehicle = "a10";
    s.fullscreen = false; // a page can only go fullscreen after a key press
    return s;
  }

  save() {
    writeJSON(Settings.KEY, { ...this });
  }

  /** The current difficulty's values: see DIFFICULTIES. */
  get level() {
    return DIFFICULTIES[this.difficulty];
  }

  get climbKey() {
    return this.invertPitch ? "flecha abajo" : "flecha arriba";
  }

  get diveKey() {
    return this.invertPitch ? "flecha arriba" : "flecha abajo";
  }
}
Settings.KEY = "alas-libres/settings";

const SETTINGS = Settings.load();

/** Best results per scenario and difficulty. */
const Records = {
  KEY: "alas-libres/records",

  key(scenarioKey, difficulty) {
    return `${scenarioKey}/${difficulty}`;
  },

  /** {score, mission, bestTime} for a scenario; zeros/null when never played. */
  get(key) {
    const entry = readJSON(this.KEY)[key] || {};
    return {
      score: Number(entry.score) || 0,
      mission: Number(entry.mission) || 0,
      bestTime: typeof entry.bestTime === "number" ? entry.bestTime : null,
    };
  },

  /** Keep the better of the stored and new results. Returns true if the score is a new record. */
  update(key, score = 0, mission = 0, missionTime = null) {
    const data = readJSON(this.KEY);
    const old = this.get(key);
    const newRecord = score > old.score;
    let bestTime = old.bestTime;
    if (missionTime !== null && (bestTime === null || missionTime < bestTime)) {
      bestTime = Math.round(missionTime * 10) / 10;
    }
    data[key] = { score: Math.max(score, old.score), mission: Math.max(mission, old.mission), bestTime };
    writeJSON(this.KEY, data);
    return newRecord;
  },
};
