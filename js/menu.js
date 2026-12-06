"use strict";
// Options screen: change and save settings without leaving the game.

function cycle(values, value, step) {
  return values[mod(values.indexOf(value) + step, values.length)];
}

/**
 * A list of settings. Up/Down moves, Left/Right/Enter/Space changes, Esc closes.
 * `onChange(name)` is called after a setting changes so the game can apply it.
 */
class OptionsMenu {
  constructor(settings, onChange) {
    this.settings = settings;
    this.onChange = onChange;
    this.index = 0;
  }

  items() {
    const s = this.settings;
    const yesNo = (v) => (v ? "sí" : "no");
    return [
      ["difficulty", "Dificultad", s.difficulty],
      ["volume", "Volumen", `${s.volume}%`],
      ["engine", "Volumen del motor", `${s.engine}%`],
      ["voice", "Voz avisos", yesNo(s.voice)],
      ["voiceVolume", "Volumen voz", `${s.voiceVolume}%`],
      ["voiceGender", "Voz tipo", s.voiceGender === 'male' ? 'masculino' : 'femenino'],
      ["invertPitch", "Morro arriba con", s.climbKey],
      ["view", "Distancia de visión", s.view],
      ["timeOfDay", "Momento del día", s.timeOfDay],
      ["weather", "Clima", s.weather],
      ["fullscreen", "Pantalla completa", yesNo(s.fullscreen)],
      ["instruments", "Instrumentos y radar", yesNo(s.instruments)],
      ["crt", "Efecto monitor CRT", yesNo(s.crt)],
    ];
  }

  change(name, step) {
    const s = this.settings;
    if (name === "volume") s.volume = clamp(s.volume + 10 * step, 0, 100);
    else if (name === "engine") s.engine = clamp(s.engine + 10 * step, 0, 100);
    else if (name === "voiceVolume") s.voiceVolume = clamp(s.voiceVolume + 10 * step, 0, 100);
    else if (name === "voiceGender") s.voiceGender = s.voiceGender === 'male' ? 'female' : 'male';
    else if (name === "difficulty") s.difficulty = cycle(Object.keys(DIFFICULTIES), s.difficulty, step);
    else if (name === "view") s.view = cycle(Object.keys(VIEW_DISTANCES), s.view, step);
    else if (name === "timeOfDay") s.timeOfDay = cycle(TIMES_OF_DAY, s.timeOfDay, step);
    else if (name === "weather") s.weather = cycle(WEATHERS, s.weather, step);
    else s[name] = !s[name];
    s.save();
    this.onChange(name);
  }

  /** Returns false when the menu should close. */
  handleKey(code) {
    const items = this.items();
    if (code === "Escape" || code === "KeyO") return false;
    if (code === "ArrowUp") this.index = mod(this.index - 1, items.length);
    else if (code === "ArrowDown") this.index = mod(this.index + 1, items.length);
    else if (["ArrowLeft", "ArrowRight", "Enter", "Space"].includes(code)) {
      this.change(items[this.index][0], code === "ArrowLeft" ? -1 : 1);
    }
    return true;
  }

  draw(hud) {
    const ctx = hud.ctx;
    const items = this.items();
    const width = Math.min(560, C.WIDTH - 20);
    const height = 90 + items.length * 36 + 40;
    const x = Math.floor((C.WIDTH - width) / 2), y = Math.max(10, Math.floor((C.HEIGHT - height) / 2));
    hud.panel(x, y, width, height, 215);
    roundRectPath(ctx, x + 0.5, y + 0.5, width - 1, height - 1, 8);
    ctx.strokeStyle = "rgb(90,96,110)";
    ctx.lineWidth = 1;
    ctx.stroke();
    hud.text(FONT, "OPCIONES", C.WHITE, [x + width / 2, y + 30]);
    items.forEach(([, label, value], k) => {
      const rowY = y + 80 + k * 36;
      const selected = k === this.index;
      if (selected) hud.panel(x + 12, rowY - 15, width - 24, 30, 200);
      const color = selected ? C.YELLOW : C.WHITE;
      hud.blitText(FONT_SMALL, label, color, [x + 30, rowY], "midleft");
      hud.blitText(FONT_SMALL, selected ? `< ${value} >` : value, color, [x + width - 30, rowY], "midright");
    });
    hud.text(FONT_SMALL, "Flechas: elegir y cambiar  ·  Esc: volver", MUTED, [x + width / 2, y + height - 22], false, width - 20);
  }
}
