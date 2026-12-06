"use strict";
// How the scene looks right now: time of day and weather on top of a scenario's own colours.
// Every surface colour goes through tone(), which tints it for dusk or night before fading it
// into the haze. Fires, explosions, tracers and lights skip tone(), so they stay bright at night.

class Look {
  constructor(sc, timeOfDay = "día", weather = "despejado") {
    this.sc = sc;
    this.timeOfDay = timeOfDay;
    this.weather = weather;
    let sky = sc.skyTop, haze = sc.haze, mountain = sc.mountain;
    let tint = null;
    const night = timeOfDay === "noche";
    if (timeOfDay === "atardecer") {
      sky = mix(sc.skyTop, [70, 62, 125], 0.55);
      haze = mix(sc.haze, [246, 168, 118], 0.6);
      mountain = mix(sc.mountain, [92, 62, 82], 0.55);
      tint = [1.0, 0.8, 0.66];
    } else if (night) {
      // Moonlit night: dark but still playable
      sky = [14, 22, 48];
      haze = [38, 48, 72];
      mountain = [22, 28, 46];
      tint = [0.42, 0.50, 0.72];
    }
    let fogScale = 1.0, farScale = 1.0;
    this.rain = weather === "lluvia";
    if (weather === "niebla") {
      haze = mix(haze, night ? [40, 44, 54] : [182, 186, 192], 0.7);
      sky = mix(sky, haze, 0.65);
      fogScale = 0.3;
      farScale = 0.55;
    } else if (this.rain) {
      haze = mix(haze, night ? [26, 30, 38] : [122, 130, 140], 0.6);
      sky = mix(sky, night ? [30, 34, 44] : [96, 102, 112], 0.7);
      tint = (tint || [1, 1, 1]).map((v) => v * 0.8);
      fogScale = 0.55;
      farScale = 0.75;
    } else if (timeOfDay === "día") {
      // Clear day: vivid blue sky and better visibility, gentle distant haze only
      sky = mix(sky, [45, 125, 235], 0.85);
      haze = mix(haze, [165, 210, 248], 0.55);
      fogScale = 4.0;
      farScale = 1.8;
    } else if (timeOfDay === "atardecer") {
      // Clear dusk: keep warm sunset but a bit clearer
      farScale = 1.2;
      fogScale = 3.0;
    } else if (timeOfDay === "noche") {
      // Clear night: keep dark but visible enough
      farScale = 1.1;
      fogScale = 2.0;
    }
    this.skyTop = sky;
    this.haze = haze;
    this.mountain = mountain;
    this.tint = tint;
    this.night = night;
    this.mountainScale = sc.mountainScale;
    this.fogScale = fogScale;
    this.farScale = farScale;
    const clearNight = night && weather === "despejado";
    const rng = new RNG(11);
    // Stars as [azimuth, elevation slope, brightness]; only on a clear night
    this.stars = [];
    if (clearNight) {
      for (let k = 0; k < 220; k++) {
        this.stars.push([rng.uniform(0, TAU), Math.tan(rng.uniform(0.02, 1.2)), rng.randint(140, 255)]);
      }
    }
  }

  /** Visible ground radius in tiles: shorter in fog or rain. */
  get radius() {
    return Math.max(6, Math.round(this.sc.radius * this.farScale));
  }

  get far() {
    return this.radius * this.sc.tile * 0.92;
  }

  get fogStart() {
    // clear weather: gentle distant haze, ground stays visible from altitude
    if (this.weather === 'despejado') return this.far * 0.72;
    return Math.min(this.sc.fogStart * this.fogScale, this.far * 0.6);
  }

  /** Multiplier for things drawn as sprites, like the plane: 0..255 per channel. */
  get light() {
    const t = this.tint || [1, 1, 1];
    return t.map((v) => Math.trunc(255 * v));
  }
}

/** A surface colour as seen now: tinted for the time of day, then faded into the haze by `f`. */
function tone(color, f, look) {
  const t = look.tint;
  if (t) color = [color[0] * t[0], color[1] * t[1], color[2] * t[2]];
  return mix(color, look.haze, f);
}
