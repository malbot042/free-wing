"use strict";
// Synthesised sound with the Web Audio API: engines, wind, cannon, missiles, explosions and
// cockpit warnings. Every sound is generated with a little math when the game starts, so there
// are no audio files. Browsers only start audio after a key press; until then the game is silent.

const LOOPS = ["engine", "whine", "wind", "gun", "rain"];
const MAX_VOICES = 20;

function lowpass(samples, alpha) {
  const out = new Float32Array(samples.length);
  let y = 0;
  for (let i = 0; i < samples.length; i++) {
    y += alpha * (samples[i] - y);
    out[i] = y;
  }
  return out;
}

function normalizeAudio(samples, peak = 0.9) {
  let top = 1e-9;
  for (const s of samples) top = Math.max(top, Math.abs(s));
  return samples.map((s) => (s * peak) / top);
}

/** Crossfade the tail into the head so a loop has no click at the seam. */
function loopable(samples, fade) {
  const n = samples.length - fade;
  const body = samples.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    body[i] = body[i] * t + samples[n + i] * (1 - t);
  }
  return body;
}

class Sound {
  constructor() {
    this.enabled = false;
    this.muted = false;
    this.paused = false;
    this.volume = 1.0;
    this.engineVolume = 1.0;
    this.voices = 0;
    this.timers = { stall: 0, fuel: 0, impact: 0, warning: 0 };
    this.levels = {};
    for (const name of LOOPS) this.levels[name] = 0;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    } catch (e) {
      return; // no audio: play silently
    }
    this.rate = this.ctx.sampleRate;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sounds = this.build();
    this.loops = {};
    for (const name of LOOPS) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.sounds[name];
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.master);
      src.start();
      this.loops[name] = gain;
    }
    this.enabled = true;
  }

  /** Browsers keep audio suspended until the player presses something. */
  unlock() {
    if (this.enabled && !this.paused && this.ctx.state === "suspended") this.ctx.resume();
  }

  // --- Synthesis ---

  buffer(samples) {
    const buf = this.ctx.createBuffer(1, samples.length, this.rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < samples.length; i++) data[i] = clamp(samples[i], -1, 1);
    return buf;
  }

  build() {
    const rate = this.rate;
    const s = {};
    const fade = Math.trunc(rate * 0.15);
    const N = (seconds) => Math.trunc(rate * seconds);
    const noiseBuf = (n) => {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = Math.random() * 2 - 1;
      return a;
    };
    const gen = (n, f) => {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = f(i / rate, i);
      return a;
    };
    const sin = (f, x) => Math.sin(TAU * f * x);

    // Engine rumble: deep filtered noise plus a low hum, as a seamless 2 s loop
    let n = N(2.0 + fade / rate);
    const rumble = lowpass(noiseBuf(n), 0.02);
    s.engine = this.buffer(loopable(normalizeAudio(gen(n, (x, i) => rumble[i] * 6 + 0.35 * sin(55, x) + 0.15 * sin(110, x)), 0.8), fade));

    // Turbine whine: two tones with a slow wobble and a hiss
    let hiss = lowpass(noiseBuf(n), 0.35);
    s.whine = this.buffer(loopable(normalizeAudio(gen(n, (x, i) => 0.45 * Math.sin(TAU * 1450 * x + 0.8 * sin(3, x))
      + 0.2 * sin(2310, x) + 0.25 * hiss[i]), 0.6), fade));

    // Wind: noise with the lows taken out
    let raw = noiseBuf(n);
    let low = lowpass(raw, 0.04);
    s.wind = this.buffer(loopable(normalizeAudio(lowpass(gen(n, (x, i) => raw[i] - low[i]), 0.5), 0.7), fade));

    // Rain: soft hiss with scattered drops
    raw = noiseBuf(n);
    low = lowpass(noiseBuf(n), 0.05);
    hiss = lowpass(gen(n, (x, i) => raw[i] - low[i]), 0.6);
    const drops = lowpass(gen(n, () => (Math.random() < 0.004 ? Math.random() * 2 - 1 : 0)), 0.5);
    s.rain = this.buffer(loopable(normalizeAudio(gen(n, (x, i) => hiss[i] + 2.5 * drops[i]), 0.6), fade));

    // GAU-8: 65 rounds a second blur into the famous "brrrt"
    n = N(0.6);
    const gun = gen(n, (x) => {
      const burst = Math.exp(-((x * 65) % 1.0) * 9);
      return burst * ((Math.random() * 2 - 1) * 0.7 + sin(130, x) * 0.6);
    });
    s.gun = this.buffer(normalizeAudio(lowpass(gun, 0.25), 0.9));

    // Explosion: a deep thump and a roar that darkens as it fades
    n = N(2.4);
    let y = 0;
    const roar = gen(n, (x) => {
      const alpha = 0.35 * Math.exp(-x * 2.5) + 0.02;
      y += alpha * (Math.random() * 2 - 1 - y);
      return y * Math.min(1, x / 0.005) * Math.exp(-x * 2.0);
    });
    s.explosion = this.buffer(normalizeAudio(gen(n, (x, i) => roar[i] * 3
      + 0.9 * Math.sin(TAU * (55 - 15 * x) * x) * Math.exp(-x * 4)), 0.95));

    // Shell impact: a short dull crack
    n = N(0.12);
    let band = lowpass(noiseBuf(n), 0.4);
    s.impact = this.buffer(normalizeAudio(gen(n, (x, i) => band[i] * Math.exp(-x * 45)), 0.7));

    // Missile: ignition crack then a rushing roar that fades as it leaves
    n = N(1.8);
    band = lowpass(noiseBuf(n), 0.18);
    s.missile = this.buffer(normalizeAudio(gen(n, (x, i) => band[i] * Math.min(1, x / 0.03) * Math.exp(-x * 1.6)), 0.85));

    // Bomb release: the clunk of the rack letting go
    n = N(0.3);
    band = lowpass(noiseBuf(n), 0.3);
    s.release = this.buffer(normalizeAudio(gen(n, (x, i) => (0.8 * sin(70, x) + band[i]) * Math.exp(-x * 18)), 0.8));

    // Flak burst: a dull, distant pop
    n = N(0.4);
    band = lowpass(noiseBuf(n), 0.12);
    s.flak = this.buffer(normalizeAudio(gen(n, (x, i) => band[i] * Math.min(1, x / 0.004) * Math.exp(-x * 11)), 0.8));

    // Hit on the airframe: a metallic clang
    n = N(0.3);
    s.hit = this.buffer(normalizeAudio(gen(n, (x) => (sin(870, x) + 0.7 * sin(1310, x)
      + 0.6 * (Math.random() * 2 - 1)) * Math.exp(-x * 16)), 0.8));

    // Flare: a pop and a hiss
    n = N(0.45);
    raw = noiseBuf(n);
    low = lowpass(noiseBuf(n), 0.1);
    s.flare = this.buffer(normalizeAudio(gen(n, (x, i) => (raw[i] - low[i]) * Math.exp(-x * 6)), 0.5));

    // Burst: a deep boom as the plane passes the speed threshold
    n = N(1.6);
    band = lowpass(noiseBuf(n), 0.03);
    s.boom = this.buffer(normalizeAudio(gen(n, (x, i) => (Math.sin(TAU * (48 - 10 * x) * x) * 0.8 + band[i] * 5)
      * Math.min(1, x / 0.02) * Math.exp(-x * 2.6)), 0.9));

    // Tyres touching down
    n = N(0.35);
    raw = noiseBuf(n);
    const hi = lowpass(raw, 0.5), lo = lowpass(raw, 0.08);
    s.touchdown = this.buffer(normalizeAudio(gen(n, (x, i) => (hi[i] - lo[i]) * Math.exp(-x * 9)), 0.6));

    // Cockpit tones
    s.stall = this.buffer(this.beep(700, 0.16));
    s.fuel = this.buffer(this.beep(480, 0.25));
    s.warning = this.buffer(this.beep(1900, 0.07));
    const b = this.beep(1500, 0.05);
    const lock = new Float32Array(b.length * 2 + N(0.04));
    lock.set(b, 0);
    lock.set(b, b.length + N(0.04));
    s.lock = this.buffer(lock);
    n = N(0.9);
    s.chime = this.buffer(normalizeAudio(gen(n, (x) => (sin(880, x) + 0.6 * sin(1320, x)) * Math.exp(-x * 4)), 0.5));

    // A-10 engine ignition/start: starter whine then combustion catch and rumble
    n = N(1.8);
    raw = noiseBuf(n);
    low = lowpass(raw, 0.08);
    let y2 = 0;
    s.start = this.buffer(normalizeAudio(gen(n, (x, i) => {
      y2 += 0.06 * (Math.random() * 2 - 1 - y2);
      const spin = Math.min(1, x / 0.7);
      const whine = (0.22 * sin(120 + 260 * spin, x) + 0.12 * sin(240 + 520 * spin, x)) * Math.exp(-x * 1.1);
      const ignite = Math.max(0, Math.min(1, (x - 0.45) / 0.15));
      const combust = (low[i] * 6 + y2 * 3) * ignite * Math.exp(-Math.max(0, x - 1.0) * 1.2);
      const thump = Math.exp(-Math.max(0, x - 0.45) * 18) * sin(70, x) * 0.6;
      return (whine + combust + thump) * Math.min(1, x / 0.02);
    }), 0.85));
    return s;
  }

  beep(freq, seconds) {
    const n = Math.trunc(this.rate * seconds);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / this.rate;
      // A softened square wave, with short fades so it doesn't click
      out[i] = 0.35 * Math.tanh(4 * Math.sin(TAU * freq * x)) * Math.min(1, x / 0.005, (seconds - x) / 0.005);
    }
    return out;
  }

  // --- Playing ---

  /** Master volume, 0..1. */
  setVolume(volume) {
    this.volume = clamp(volume, 0, 1);
  }

  /** Engine/turbine volume, 0..1, on top of master volume. */
  setEngineVolume(volume) {
    this.engineVolume = clamp(volume, 0, 1);
  }

  play(name, volume = 1.0) {
    volume *= this.volume;
    if (!this.enabled || this.muted || volume <= 0.01 || this.voices >= MAX_VOICES) return;
    if (this.ctx.state !== "running") return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.sounds[name];
    const gain = this.ctx.createGain();
    gain.gain.value = Math.min(1, volume);
    src.connect(gain);
    gain.connect(this.master);
    this.voices++;
    src.onended = () => {
      this.voices--;
      src.disconnect();
      gain.disconnect();
    };
    src.start();
  }

  /** Louder when closer and bigger. */
  explosion(distance, size) {
    this.play("explosion", Math.min(1, size / 20) * Math.max(0, 1 - distance / 4000) ** 1.5);
  }

  impact(distance) {
    if (this.timers.impact <= 0) { // many shells land each second; a few sounds are enough
      this.timers.impact = 0.07;
      this.play("impact", 0.5 * Math.max(0, 1 - distance / 1500));
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.enabled && this.muted) for (const gain of Object.values(this.loops)) gain.gain.value = 0;
  }

  pause(paused) {
    if (!this.enabled) return;
    this.paused = paused;
    if (paused) this.ctx.suspend();
    else this.ctx.resume();
  }

  /** Follow the plane: engine and wind volume, the cannon loop and repeating warnings. */
  update(dt, plane, firing, flying, missileWarning = false, burst = 0, rain = false) {
    if (!this.enabled) return;
    for (const key in this.timers) this.timers[key] = Math.max(0, this.timers[key] - dt);
    const running = flying && plane.fuel > 0;
    const targets = {
      engine: running ? 0.25 + 0.45 * plane.throttle : 0,
      whine: running ? 0.05 + 0.3 * plane.throttle : 0,
      wind: flying && !plane.onGround ? Math.min(0.95, (plane.speed / C.MAX_SPEED) * 0.6 + 0.35 * burst) : 0,
      gun: firing ? 0.9 : 0,
      rain: rain && flying ? 0.45 : 0,
    };
    for (const name of LOOPS) {
      // Engines spool up and down; the cannon starts and stops at once
      const rate = name === "gun" ? 30 : 1.5;
      let level = this.levels[name];
      level += (targets[name] - level) * Math.min(1, rate * dt);
      this.levels[name] = level;
      const vol = (name === "engine" || name === "whine" || name === "wind") ? this.volume * this.engineVolume : this.volume;
      this.loops[name].gain.value = this.muted ? 0 : level * vol;
    }
    if (flying && missileWarning && this.timers.warning <= 0) {
      this.timers.warning = 0.16; // fast, urgent beeping while a missile is chasing us
      this.play("warning", 0.55);
    }
    if (flying && plane.stalled && this.timers.stall <= 0) {
      this.timers.stall = 0.35;
      this.play("stall", 0.6);
    }
    if (flying && plane.fuel > 0 && plane.fuel < C.FUEL_LOW && !plane.onGround && this.timers.fuel <= 0) {
      this.timers.fuel = 2.5;
      this.play("fuel", 0.5);
    }
  }
}


class Voice {
  constructor() {
    this.enabled = true;
    this.volume = 0.8;
    this.gender = 'female';
    this._last = {};
    this._voices = [];
    this._ready = typeof window !== 'undefined' && 'speechSynthesis' in window;
    if (this._ready) {
      const load = () => { try { this._voices = window.speechSynthesis.getVoices() || []; } catch(e) { this._voices = []; } };
      load();
      try { window.speechSynthesis.onvoiceschanged = load; } catch(e) {}
    }
  }
  configure(settings) {
    this.enabled = !!settings.voice;
    this.volume = clamp((settings.voiceVolume ?? 80) / 100, 0, 1);
    this.gender = settings.voiceGender === 'male' ? 'male' : 'female';
  }
  _pick() {
    const vs = (this._voices && this._voices.length) ? this._voices : (this._ready ? (window.speechSynthesis.getVoices() || []) : []);
    if (!vs || !vs.length) return null;
    const es = vs.filter(v => /^es([\-_]|$)/i.test(v.lang));
    const pool = es.length ? es : vs;
    const femaleHints = /female|mujer|femen|helena|laura|paulina|monica|mónica|sabina|lucia|lucía|elena|carmen|conchita|marisol|paloma|dalia|google español/i;
    const maleHints = /male|hombre|mascul|juan|jorge|diego|carlos|pablo|miguel|andres|andrés|enrique|raul|raúl|alfonso/i;
    const wantFemale = this.gender !== 'male';
    const hint = wantFemale ? femaleHints : maleHints;
    const anti = wantFemale ? maleHints : femaleHints;
    let pick = pool.find(v => hint.test(v.name) && !anti.test(v.name));
    if (!pick) pick = pool.find(v => hint.test(v.name));
    if (!pick) pick = pool.find(v => !anti.test(v.name));
    return pick || pool[0];
  }
  speak(text, key=null, cooldownMs=1500, priority=0) {
    if (!this._ready || !this.enabled || !text) return;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const k = key || text;
    const last = this._last[k] || 0;
    if (now - last < cooldownMs) return;
    this._last[k] = now;
    try {
      if (priority > 0) window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = this._pick();
      if (v) { u.voice = v; u.lang = v.lang; }
      else u.lang = 'es-ES';
      u.volume = this.volume;
      u.rate = 1.02;
      u.pitch = this.gender === 'male' ? 0.85 : 1.05;
      window.speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }
  cancel() { if (this._ready) try { window.speechSynthesis.cancel(); } catch(e){} }
}
