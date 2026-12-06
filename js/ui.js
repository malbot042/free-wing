// Menus drawn in the same style as FREE-XWING: a virtual 480×270 screen, monospace
// uppercase type, boxed rows and a dark shade over the live 3D backdrop.
// keyboard only, like the original.

const UW = 480, UH = 270;
const LINE = '#1d2c48', SEL = 'rgba(60,40,10,0.85)';
const DIFF_NAMES = Object.keys(DIFFICULTIES);
const VIEW_NAMES = Object.keys(VIEW_DISTANCES);

export class Menus {
  constructor(game, keys) {
    this.game = game;
    this.keys = keys;
    this.mode = 'menu';
    this.menuSel = 0;
    this.selectSel = 0;
    this.scenario = 0;
    this.optSel = 0;
    this.optFrom = 'menu';
    this.pauseSel = 0;
    this.ctx = null;
  }

  // --- Drawing primitives, laid out on the virtual screen ---

  begin(ctx) {
    this.ctx = ctx;
    const s = Math.min(C.WIDTH / UW, C.HEIGHT / UH);
    this.scale = s;
    this.ox = (C.WIDTH - UW * s) / 2;
    this.oy = (C.HEIGHT - UH * s) / 2;
    ctx.save();
    ctx.translate(this.ox, this.oy);
    ctx.scale(s, s);
  }

  end() {
    this.ctx.restore();
    this.ctx = null;
  }

  text(str, x, y, col = '#fff', sc = 1, al = 'left', sh = '#000', maxW) {
    const ctx = this.ctx;
    str = String(str).toUpperCase();
    ctx.font = `bold ${Math.round(6.6 * sc)}px "DejaVu Sans Mono", "Courier New", monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = al;
    if (sh) {
      ctx.fillStyle = sh;
      ctx.fillText(str, x + sc * 0.6, y + sc * 0.6, maxW);
    }
    ctx.fillStyle = col;
    ctx.fillText(str, x, y, maxW);
  }

  box(x, y, w, h, bg = 'rgba(2,6,18,0.8)', line = LINE) {
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  bar(x, y, w, h, f, col, bg = '#0c1428') {
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = col;
    ctx.fillRect(x, y, Math.round(w * Math.max(0, Math.min(1, f))), h);
  }

  shade(a, hole) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.rect(-2000, -2000, UW + 4000, UH + 4000);
    if (hole) ctx.rect(...hole);
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.fill('evenodd');
  }

  /** Word-wrapped text; returns the next free line. */
  wrap(str, x, y, width, lh, col = '#c8d0e0', sc = 1) {
    const ctx = this.ctx;
    ctx.font = `bold ${Math.round(6.6 * sc)}px "DejaVu Sans Mono", "Courier New", monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const words = String(str).toUpperCase().split(' ');
    let line = '';
    let yy = y;
    for (const word of words) {
      const trial = line ? line + ' ' + word : word;
      if (line && ctx.measureText(trial).width > width) {
        this.text(line, x, yy, col, sc, 'left', '#000');
        yy += lh;
        line = word;
      } else {
        line = trial;
      }
    }
    if (line) {
      this.text(line, x, yy, col, sc, 'left', '#000');
      yy += lh;
    }
    return yy;
  }

  // --- USAF roundel, the A-10's badge ---

  roundel(x, y, r) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#1b3f7a';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2f4f8';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const rr = i % 2 ? r * 0.38 : r * 0.82;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1b3f7a';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --- Shared controls panel ---

  controlsBox(y) {
    const climb = SETTINGS.invertPitch ? '↓ / ↑' : '↑ / ↓';
    const apache = SETTINGS.vehicle === 'apache';
    const rows = apache ? [
      [climb, 'CÍCLICO PITCH'], ['← →', 'ROLL / VIRA LIGERO'],
      ['W / S', 'COLECTIVO SUBIR / BAJAR'], ['ESPACIO', 'DISPARAR ARMA'],
      ['X / MAYÚS+X', 'ARMA SIG./ANT.'], ['TAB / MAYÚS+TAB', 'BLANCO SIG./ANT.'],
      ['A / D', 'PEDALES YAW'], ['Q / E', 'ACELERAR / FRENAR'],
      ['V', 'CAMBIAR VISTA'], ['F', 'BENGALAS'],
      ['H · I · N · T · Z', 'HUD · INSTR. · SONIDO · VISOR NV · ZOOM'], ['P / ESC', 'PARKING / PAUSA'],
    ] : [
      [climb, 'MORRO ARRIBA / ABAJO'], ['← →', 'GIRAR'],
      ['W / S', 'ACELERAR / FRENAR'], ['ESPACIO', 'DISPARAR ARMA'],
      ['X / MAYÚS+X', 'ARMA SIG./ANT.'], ['TAB / MAYÚS+TAB', 'BLANCO SIG./ANT.'],
      ['A / D', 'GIRA SOBRE EL EJE, SIN VIRAR'], ['Q / E', 'TONEL DE ESQUIVA'],
      ['V / G', 'VISTA / TREN ATERRIZAJE'], ['F', 'BENGALAS'],
      ['H · I · N · T · Z', 'HUD · INSTR. · SONIDO · VISOR NV · ZOOM'], ['P / ESC', 'PARKING / PAUSA'],
    ];
    this.box(30, y, UW - 60, 84);
    rows.forEach(([k, d], i) => {
      const x = 36 + (i % 2) * 212, yy = y + 5 + (i >> 1) * 12;
      if (!k) return;
      this.text(k, x, yy, '#ffd23a');
      this.text(d, x + 46, yy, '#a8b4c8', 1, 'left', '#000', 160);
    });
  }

  // --- State transitions ---

  get settings() { return SETTINGS; }

  get level() { return DIFFICULTIES[SETTINGS.difficulty]; }

  record() {
    const sc = SCENARIOS[this.scenario];
    return Records.get(Records.key(sc.key, SETTINGS.difficulty));
  }

  /** Put the simulation in its menu backdrop: the plane flying itself over the runway. */
  backdrop() {
    const g = this.game;
    g.state = TITLE;
    g.loadScenario(this.scenario);
  }

  openMenu() {
    const g = this.game;
    g.saveRecords();
    this.mode = 'menu';
    this.menuSel = 0;
    this.keys.clear();
    this.backdrop();
    g.sound.play('lock', 0.35);
  }

  openSelect() {
    this.mode = 'select';
    this.selectSel = 0;
    this.scenario = this.game.scenarioIndex || 0;
    this.keys.clear();
    this.backdrop();
    this.game.sound.play('lock', 0.35);
  }

  openOptions(from) {
    this.optFrom = from;
    this.optSel = 0;
    this.mode = 'options';
    this.game.menuReturn = from === 'pause' ? PAUSED : TITLE;
    this.game.sound.play('lock', 0.35);
  }

  openPause() {
    this.mode = 'pause';
    this.pauseSel = 0;
    this.keys.clear();
    this.game.state = PAUSED;
    this.game.sound.pause(true);
    this.game.sound.play('lock', 0.35);
  }

  start() {
    const g = this.game;
    const s = SETTINGS;
    s.save();
    g.applySetting('view');
    g.loadScenario(this.scenario);
    g.state = FLYING;
    this.keys.clear();
    this.mode = 'play';
    g.sound.pause(false);
    if (SETTINGS.vehicle !== 'apache') g.sound.play('start', 0.8);
    else g.sound.play('chime', 0.6);
    if (g.voice) g.voice.speak(SETTINGS.vehicle === 'apache' ? 'Sistemas listos' : 'Motor encendido', 'start', 3000, 1);
  }

  resume() {
    this.mode = 'play';
    this.game.state = FLYING;
    this.game.sound.pause(false);
    this.keys.clear();
  }

  /** Called by the loop once the plane has crashed. */
  showResult() {
    this.mode = 'result';
    this.resultSel = 0;
    this.keys.clear();
  }

  // --- Input ---

  handleKey(code) {
    switch (this.mode) {
      case 'menu': return this.keyMenu(code);
      case 'controls': return this.keyControls(code);
      case 'select': return this.keySelect(code);
      case 'options': return this.keyOptions(code);
      case 'pause': return this.keyPause(code);
      case 'result': return this.keyResult(code);
      default: return undefined;
    }
  }

  keyMenu(k) {
    const n = 4;
    if (k === 'ArrowUp' || k === 'KeyW') { this.menuSel = (this.menuSel + n - 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowDown' || k === 'KeyS') { this.menuSel = (this.menuSel + 1) % n; this.game.sound.play('lock', 0.3); }
    else if ((k === 'ArrowLeft' || k === 'KeyA' || k === 'ArrowRight' || k === 'KeyD') && this.menuSel === 0) {
      const dir = (k === 'ArrowRight' || k === 'KeyD') ? 1 : -1;
      const i = VEHICLES.indexOf(SETTINGS.vehicle);
      SETTINGS.vehicle = VEHICLES[mod(i + dir, VEHICLES.length)];
      SETTINGS.save();
      this.backdrop();
      this.game.sound.play('lock', 0.3);
    } else if (k === 'Enter' || k === 'Space') {
      if (this.menuSel === 0) {
        const i = VEHICLES.indexOf(SETTINGS.vehicle);
        SETTINGS.vehicle = VEHICLES[mod(i + 1, VEHICLES.length)];
        SETTINGS.save();
        this.backdrop();
        this.game.sound.play('lock', 0.3);
      }
      else if (this.menuSel === 1) this.openSelect();
      else if (this.menuSel === 2) this.openOptions('menu');
      else { this.mode = 'controls'; this.controlsSel = 0; this.controlsFrom = 'menu'; this.game.sound.play('lock', 0.35); }
    }
  }

  controlsRows() {
    const s = SETTINGS;
    const yes = (v) => (v ? 'SÍ' : 'NO');
    return [
      ['keySens', 'SENSIBILIDAD TECLADO', s.keySens],
      ['invertPitch', 'MORRO ARRIBA CON', s.climbKey.toUpperCase()],
      ['autoLevel', 'ESTABILIZAR AL SOLTAR', yes(s.autoLevel)],
      ['heliAssist', 'ASISTENCIA HELICÓPTERO', yes(s.heliAssist)],
      ['back', '', '» VOLVER «'],
    ];
  }

  controlsChange(name, d) {
    const s = SETTINGS, g = this.game;
    if (name === 'keySens') s.keySens = clamp(s.keySens + 10 * d, 10, 100);
    else if (name === 'invertPitch') s.invertPitch = !s.invertPitch;
    else if (name === 'autoLevel') s.autoLevel = !s.autoLevel;
    else if (name === 'heliAssist') s.heliAssist = !s.heliAssist;
    else if (name === 'back') return;
    s.save();
    g.applySetting(name);
    g.sound.play('lock', 0.3);
  }

  keyControls(k) {
    const rows = this.controlsRows(), n = rows.length, name = rows[this.controlsSel || 0][0];
    const back = () => { this.mode = this.controlsFrom === 'pause' ? 'pause' : 'menu'; this.game.sound.play('lock', 0.3); };
    if (k === 'Escape') { back(); return; }
    if (k === 'ArrowUp' || k === 'KeyW') { this.controlsSel = ((this.controlsSel || 0) + n - 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowDown' || k === 'KeyS') { this.controlsSel = ((this.controlsSel || 0) + 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowLeft' || k === 'KeyA') this.controlsChange(name, -1);
    else if (k === 'ArrowRight' || k === 'KeyD') this.controlsChange(name, 1);
    else if (k === 'Enter' || k === 'Space') {
      if (name === 'back') back();
      else this.controlsChange(name, 1);
    }
  }

  keySelect(k) {
    const rows = 7;
    if (k === 'Escape') { this.openMenu(); return; }
    if (k === 'ArrowUp' || k === 'KeyW') { this.selectSel = (this.selectSel + rows - 1) % rows; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowDown' || k === 'KeyS') { this.selectSel = (this.selectSel + 1) % rows; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowLeft' || k === 'KeyA') this.changeSelect(-1);
    else if (k === 'ArrowRight' || k === 'KeyD') this.changeSelect(1);
    else if (k === 'Enter' || k === ' ') this.start();
  }

  changeSelect(d) {
    const s = SETTINGS;
    const g = this.game;
    if (this.selectSel === 0) {
      this.scenario = mod(this.scenario + d, SCENARIOS.length);
      this.backdrop();
    } else if (this.selectSel === 1) {
      const i = VEHICLES.indexOf(s.vehicle);
      s.vehicle = VEHICLES[mod(i + d, VEHICLES.length)];
      s.save();
      g.sound.play('lock', 0.3);
    } else if (this.selectSel === 2) {
      const i = DIFF_NAMES.indexOf(s.difficulty);
      s.difficulty = DIFF_NAMES[mod(i + d, DIFF_NAMES.length)];
      s.save();
      g.sound.play('lock', 0.3);
    } else if (this.selectSel === 3) {
      const i = TIMES_OF_DAY.indexOf(s.timeOfDay);
      s.timeOfDay = TIMES_OF_DAY[mod(i + d, TIMES_OF_DAY.length)];
      s.save();
      g.applySetting('timeOfDay');
      g.sound.play('lock', 0.3);
    } else if (this.selectSel === 4) {
      const i = WEATHERS.indexOf(s.weather);
      s.weather = WEATHERS[mod(i + d, WEATHERS.length)];
      s.save();
      g.applySetting('weather');
      g.sound.play('lock', 0.3);
    } else if (this.selectSel === 5) {
      const i = VIEW_NAMES.indexOf(s.view);
      s.view = VIEW_NAMES[mod(i + d, VIEW_NAMES.length)];
      s.save();
      g.applySetting('view');
      g.sound.play('lock', 0.3);
    }
  }

  optRows() {
    const s = SETTINGS;
    const yes = (v) => (v ? 'SÍ' : 'NO');
    return [
      ['volume', 'VOLUMEN', s.volume],
      ['engine', 'VOLUMEN DEL MOTOR', s.engine],
      ['voice', 'VOZ AVISOS', yes(s.voice)],
      ['voiceVolume', 'VOLUMEN VOZ', s.voiceVolume],
      ['voiceGender', 'VOZ TIPO', s.voiceGender === 'male' ? 'MASCULINO' : 'FEMENINO'],
      ['sound', 'SONIDO', this.game.sound.muted ? 'NO (N)' : 'SÍ'],
      ['difficulty', 'DIFICULTAD', s.difficulty.toUpperCase()],
      ['view', 'DISTANCIA DE VISIÓN', s.view.toUpperCase()],
      ['timeOfDay', 'HORA', s.timeOfDay.toUpperCase()],
      ['weather', 'TIEMPO', s.weather.toUpperCase()],
      ['crt', 'EFECTO CRT', yes(s.crt)],
      ['instruments', 'INSTRUMENTOS', yes(s.instruments)],
      ['fullscreen', 'PANTALLA COMPLETA', yes(s.fullscreen)],
      ['back', '', '» VOLVER «'],
    ];
  }

  optChange(name, d) {
    const s = SETTINGS, g = this.game;
    if (name === 'volume') s.volume = clamp(s.volume + 10 * d, 0, 100);
    else if (name === 'engine') s.engine = clamp(s.engine + 10 * d, 0, 100);
    else if (name === 'voiceVolume') s.voiceVolume = clamp(s.voiceVolume + 10 * d, 0, 100);
    else if (name === 'voiceGender') s.voiceGender = s.voiceGender === 'male' ? 'female' : 'male';
    else if (name === 'keySens') s.keySens = clamp(s.keySens + 10 * d, 10, 100);
    else if (name === 'sound') g.sound.toggleMute();
    else if (name === 'difficulty') {
      const i = DIFF_NAMES.indexOf(s.difficulty);
      s.difficulty = DIFF_NAMES[clamp(i + d, 0, DIFF_NAMES.length - 1)];
    } else if (name === 'view') {
      const i = VIEW_NAMES.indexOf(s.view);
      s.view = VIEW_NAMES[clamp(i + d, 0, VIEW_NAMES.length - 1)];
    } else if (name === 'timeOfDay') {
      const i = TIMES_OF_DAY.indexOf(s.timeOfDay);
      s.timeOfDay = TIMES_OF_DAY[mod(i + d, TIMES_OF_DAY.length)];
    } else if (name === 'weather') {
      const i = WEATHERS.indexOf(s.weather);
      s.weather = WEATHERS[mod(i + d, WEATHERS.length)];
    } else if (name === 'back') return;
    else s[name] = !s[name];
    s.save();
    g.applySetting(name);
    if (name === 'voice' || name === 'voiceVolume' || name === 'voiceGender') {
      if (g.voice) { g.voice.configure(s); if (s.voice) g.voice.speak('Voz activada', 'voice-test', 300, 1); }
    }
    g.sound.play('lock', 0.3);
  }

  keyOptions(k) {
    const rows = this.optRows(), n = rows.length, name = rows[this.optSel][0];
    if (k === 'Escape') {
      SETTINGS.save();
      this.mode = this.optFrom === 'pause' ? 'pause' : 'menu';
      this.game.sound.play('lock', 0.3);
      return;
    }
    if (k === 'ArrowUp' || k === 'KeyW') { this.optSel = (this.optSel + n - 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowDown' || k === 'KeyS') { this.optSel = (this.optSel + 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowLeft' || k === 'KeyA') this.optChange(name, -1);
    else if (k === 'ArrowRight' || k === 'KeyD') this.optChange(name, 1);
    else if (k === 'Enter' || k === 'Space') {
      if (name === 'back') { this.mode = this.optFrom === 'pause' ? 'pause' : 'menu'; this.game.sound.play('lock', 0.3); }
      else this.optChange(name, 1);
    }
  }

  keyPause(k) {
    const n = Menus.PAUSE.length;
    if (k === 'Escape') { this.resume(); return; }
    if (k === 'ArrowUp' || k === 'KeyW') { this.pauseSel = (this.pauseSel + n - 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'ArrowDown' || k === 'KeyS') { this.pauseSel = (this.pauseSel + 1) % n; this.game.sound.play('lock', 0.3); }
    else if (k === 'Enter' || k === 'Space') {
      const i = this.pauseSel;
      if (i === 0) this.resume();
      else if (i === 1) this.start();
      else if (i === 2) this.openOptions('pause');
      else if (i === 3) { this.mode = 'controls'; this.controlsSel = 0; this.controlsFrom = 'pause'; this.game.sound.play('lock', 0.35); }
      else if (i === 4) this.openSelect();
      else this.openMenu();
    }
  }

  keyResult(k) {
    const g = this.game;
    if (k === 'KeyR' && g.aircraft > 0) {
      g.restart(true);
      g.state = FLYING;
      this.mode = 'play';
      this.keys.clear();
      g.sound.pause(false);
      if (SETTINGS.vehicle !== 'apache') g.sound.play('start', 0.8);
      else g.sound.play('chime', 0.5);
      if (g.voice) g.voice.speak('Motor encendido', 'start', 3000, 1);
    } else if (k === 'Enter') {
      this.openSelect();
    } else if (k === 'Escape') {
      this.openMenu();
    }
  }

  // --- Drawing ---

  draw(ctx) {
    this.begin(ctx);
    switch (this.mode) {
      case 'menu': this.drawMenu(); break;
      case 'controls': this.drawControls(); break;
      case 'select': this.drawSelect(); break;
      case 'options': this.drawOptions(); break;
      case 'pause': this.drawPause(); break;
      case 'result': this.drawResult(); break;
      default: break;
    }
    this.end();
  }

  drawMenu() {
    this.shade(0.25);
    const title = (VEHICLE_NAMES[SETTINGS.vehicle] || C.TITLE).toUpperCase();
    this.text(title, UW / 2, 18, '#000', 4.2, 'center', null);
    this.text(title, UW / 2 - 1, 16, '#ffd23a', 4.2, 'center', '#a05a10');
    this.roundel(46, 58, 11);
    this.roundel(UW - 46, 58, 11);
    this.text('SIMULADOR DE ATAQUE A TIERRA', UW / 2, 50, '#7fd0ff', 1.1, 'center');
    this.text('GAU-8 · MAVERICK · MK-82 · HYDRA', UW / 2, 62, '#8a9ab0', 1, 'center');

    const veh = (VEHICLE_NAMES[SETTINGS.vehicle] || SETTINGS.vehicle).toUpperCase();
    const items = [
      ['VEHÍCULO', veh, '←/→ O ENTER: A-10 · APACHE · F-14 · F-18'],
      ['MISIÓN', 'INICIAR', 'ELIGE ESCENARIO, DIFICULTAD, HORA Y TIEMPO; DESPEGA DESDE LA PISTA'],
      ['OPCIONES', '', 'VOLUMEN, MOTOR, VOZ, SONIDO, CRT, INSTRUMENTOS Y PANTALLA COMPLETA'],
      ['CONTROLES', '', 'TECLAS Y AJUSTES DE TECLADO EN UNA SOLA PANTALLA'],
    ];
    items.forEach(([name, value, desc], i) => {
      const y = 92 + i * 18, sel = i === this.menuSel;
      this.box(UW / 2 - 145, y - 3, 290, 15, sel ? SEL : 'rgba(2,6,18,0.7)', sel ? '#ffd23a' : LINE);
      this.text(name, UW / 2 - 136, y + 1, sel ? '#ffd23a' : '#c8d0e0', 1.1);
      if (value) this.text(value, UW / 2 + 136, y + 1, sel ? '#ffffff' : '#9aa8be', 1, 'right', '#000', 160);
      if (sel) this.text(desc, UW / 2, 176, '#e8ecff', 1, 'center', '#000', UW - 20);
    });
    this.text('FLECHAS: ELEGIR · ENTER: ACEPTAR', UW / 2, 262, '#5a6a80', 1, 'center');
  }

  drawControls() {
    this.shade(0.55);
    this.text('CONTROLES', UW / 2, 8, '#ffd23a', 2.4, 'center');
    // Compact key reference
    const climb = SETTINGS.invertPitch ? '↓ / ↑' : '↑ / ↓';
    const apache = SETTINGS.vehicle === 'apache';
    const rows = apache ? [
      [climb, 'PITCH'], ['← →', 'ROLL/VIRA'], ['W/S', 'COLECTIVO'], ['A/D', 'YAW'], ['Q/E', 'ACEL/FRENO'],
      ['ESPACIO', 'DISPARAR'], ['X/MAYÚS+X', 'ARMA'], ['TAB/MAYÚS+TAB', 'BLANCO'], ['F', 'BENGALAS'],
      ['V/H/T', 'VISTA/HUD/NV'], ['P/ESC', 'PARKING/PAUSA'],
    ] : [
      [climb, 'PITCH'], ['← →', 'GIRAR'], ['W/S', 'ACEL/FRENO'], ['A/D', 'EJE'], ['Q/E', 'TONEL'],
      ['ESPACIO', 'DISPARAR'], ['X/MAYÚS+X', 'ARMA'], ['TAB/MAYÚS+TAB', 'BLANCO'], ['F/G', 'BENGALAS/TREN'],
      ['V/H/T', 'VISTA/HUD/NV'], ['P/ESC', 'PARKING/PAUSA'],
    ];
    this.box(20, 28, UW - 40, 86);
    rows.forEach(([k, d], i) => {
      const col = i % 3, row = Math.floor(i / 3);
      const x = 28 + col * 146, yy = 34 + row * 13;
      this.text(k, x, yy, '#ffd23a');
      this.text(d, x + 58, yy, '#a8b4c8', 1, 'left', '#000', 84);
    });

    // Configurable keyboard settings
    this.text('AJUSTES DE TECLADO', UW / 2, 120, '#7fd0ff', 1.2, 'center');
    const items = this.controlsRows();
    items.forEach(([name, label, value], i) => {
      const y = 134 + i * 16, sel = i === (this.controlsSel || 0), bx = UW / 2 - 150, bw = 300;
      this.box(bx, y - 3, bw, 14, sel ? SEL : 'rgba(2,6,18,0.8)', sel ? '#ffd23a' : LINE);
      if (name === 'back') {
        this.text(value, UW / 2, y + 1, sel ? '#7dff3a' : '#c8d0e0', 1.1, 'center');
        return;
      }
      this.text(label, bx + 8, y + 1, '#8a9ab0');
      this.text('<', UW / 2 - 12, y + 1, sel ? '#ffd23a' : '#4a5a70');
      this.text('>', bx + bw - 10, y + 1, sel ? '#ffd23a' : '#4a5a70');
      if (typeof value === 'number') {
        for (let k = 0; k < 10; k++) {
          this.ctx.fillStyle = k < value / 10 ? '#ffb040' : '#1a2436';
          this.ctx.fillRect(UW / 2 - 2 + k * 10, y + 1, 8, 5);
        }
        this.text(String(value), bx + bw - 22, y + 1, '#ffffff', 1, 'right');
      } else {
        this.text(value, UW / 2 + 56, y + 1, sel ? '#ffffff' : '#c8d0e0', 1, 'center');
      }
    });
    this.text('FLECHAS: ELEGIR Y CAMBIAR · ESC: VOLVER', UW / 2, 254, '#5a6a80', 1, 'center');
  }

  drawSelect() {
    const sc = SCENARIOS[this.scenario];
    const best = this.record();
    const rows = [
      ['ESCENARIO', sc.name],
      ['VEHÍCULO', (VEHICLE_NAMES[SETTINGS.vehicle] || SETTINGS.vehicle).toUpperCase()],
      ['DIFICULTAD', SETTINGS.difficulty.toUpperCase()],
      ['HORA', SETTINGS.timeOfDay.toUpperCase()],
      ['TIEMPO', SETTINGS.weather.toUpperCase()],
      ['VISIÓN', SETTINGS.view.toUpperCase()],
      ['', '» DESPEGAR «'],
    ];
    this.shade(0.42);
    this.text('MISIÓN', UW / 2, 6, '#ffd23a', 2.4, 'center');

    rows.forEach(([label, value], i) => {
      const y = 32 + i * 20, sel = i === this.selectSel;
      this.box(8, y - 4, 224, 17, sel ? SEL : 'rgba(2,6,18,0.75)', sel ? '#ffd23a' : LINE);
      if (i === 6) {
        this.text(value, 120, y + 1, sel ? '#7dff3a' : '#c8d0e0', 1.1, 'center');
        return;
      }
      this.text(label, 14, y + 1, '#8a9ab0');
      this.text('<', 74, y + 1, sel ? '#ffd23a' : '#4a5a70');
      this.text(value, 152, y + 1, sel ? '#ffffff' : '#c8d0e0', 1, 'center', '#000', 136);
      this.text('>', 222, y + 1, sel ? '#ffd23a' : '#4a5a70');
    });

    // Scenario card on the right
    this.box(242, 22, 230, 152, 'rgba(2,6,18,0.72)');
    this.text(sc.name, 250, 28, '#ffffff', 1.8);
    this.text(`${this.scenario + 1} DE ${SCENARIOS.length}`, 464, 28, '#7fd0ff', 1, 'right');
    let y = this.wrap(sc.description, 250, 46, 214, 10, '#c8d0e0');
    y = Math.max(y, 78);
    const level = this.level;
    const defenceCount = Math.min(level.defenses + 1, level.max_defenses, sc.defenses.length);
    this.text('OBJETIVOS', 250, y + 4, '#8a9ab0');
    this.text(String(C.TARGETS), 464, y + 4, '#ffffff', 1, 'right');
    this.text('DEFENSAS AAA / SAM', 250, y + 15, '#8a9ab0');
    this.text(`${defenceCount} EN LA MISIÓN 1`, 464, y + 15, '#ff9a5a', 1, 'right');
    this.text('AVIONES', 250, y + 26, '#8a9ab0');
    this.text(String(level.aircraft), 464, y + 26, '#7dff3a', 1, 'right');
    this.text('PISTA', 250, y + 37, '#8a9ab0');
    this.text('1.400 M', 464, y + 37, '#ffffff', 1, 'right');
    this.text('RÉCORD', 250, y + 52, '#8a9ab0');
    if (best.score) {
      let line = `${best.score} PTS · MISIÓN ${best.mission}`;
      if (best.bestTime !== null) line += ` · ${Math.floor(best.bestTime / 60)}:${String(Math.round(best.bestTime) % 60).padStart(2, '0')}`;
      this.text(line, 250, y + 63, '#ffd23a', 1, 'left', '#000', 214);
    } else {
      this.text('SIN VUELOS', 250, y + 63, '#5a6a80');
    }

    // Briefing and controls
    this.box(8, 180, UW - 16, 68);
    let by = 185;
    this.text('OBJETIVO: DESTRUIR LOS 10 BLANCOS DE LA ZONA.', 16, by, '#ffd23a'); by += 11;
    by = this.wrap('CONVOYES, DEPÓSITOS, TORRES Y ANTIAÉREOS PROTEGEN EL VALLE. CADA MISIÓN CUMPLIDA SUMA PUNTOS Y AÑADE DEFENSAS.', 16, by, UW - 34, 9, '#c8d0e0');
    this.text(`DIFICULTAD ${SETTINGS.difficulty.toUpperCase()}: ${Math.round(this.level.damage * 100)}% DAÑO ENEMIGO · ${this.level.aircraft} AVIONES`, 16, 237, '#7fd0ff');

    this.text('FLECHAS: ELEGIR Y CAMBIAR · ENTER: DESPEGAR · ESC: MENÚ', UW / 2, 254, '#5a6a80', 1, 'center');
  }

  drawOptions() {
    this.shade(this.optFrom === 'pause' ? 0.7 : 0.4);
    this.text('OPCIONES', UW / 2, 8, '#ffd23a', 3, 'center');
    const rows = this.optRows();
    const step = rows.length > 16 ? 12 : 15;
    const boxH = rows.length > 16 ? 11 : 14;
    rows.forEach(([name, label, value], i) => {
      const y = 31 + i * step, sel = i === this.optSel, bx = UW / 2 - 150, bw = 300;
      this.box(bx, y - 3, bw, boxH, sel ? SEL : 'rgba(2,6,18,0.8)', sel ? '#ffd23a' : LINE);
      if (name === 'back') {
        this.text(value, UW / 2, y + 1, sel ? '#7dff3a' : '#c8d0e0', 1.1, 'center');
        return;
      }
      this.text(label, bx + 8, y + 1, '#8a9ab0');
      this.text('<', UW / 2 - 12, y + 1, sel ? '#ffd23a' : '#4a5a70');
      this.text('>', bx + bw - 10, y + 1, sel ? '#ffd23a' : '#4a5a70');
      if (typeof value === 'number') {
        for (let k = 0; k < 10; k++) {
          this.ctx.fillStyle = k < value / 10 ? '#ffb040' : '#1a2436';
          this.ctx.fillRect(UW / 2 - 2 + k * 10, y + 1, 8, 5);
        }
        this.text(String(value), bx + bw - 22, y + 1, '#ffffff', 1, 'right');
      } else {
        this.text(value, UW / 2 + 56, y + 1, sel ? '#ffffff' : '#c8d0e0', 1, 'center');
      }
    });
    this.text('FLECHAS: ELEGIR Y CAMBIAR · ESC: VOLVER', UW / 2, 254, '#5a6a80', 1, 'center');
  }

  drawPause() {
    this.shade(0.6);
    this.text('PAUSA', UW / 2, 12, '#ffd23a', 3, 'center');
    Menus.PAUSE.forEach((name, i) => {
      const y = 48 + i * 18, sel = i === this.pauseSel;
      this.box(UW / 2 - 80, y - 4, 160, 15, sel ? 'rgba(60,40,10,0.9)' : 'rgba(2,6,18,0.85)', sel ? '#ffd23a' : LINE);
      this.text(name, UW / 2, y, sel ? '#ffd23a' : '#c8d0e0', 1.1, 'center');
    });
    const sound = this.game.sound.muted ? 'NO' : 'SÍ';
    this.text(`VOLUMEN ${SETTINGS.volume} · MOTOR ${SETTINGS.engine} · SONIDO ${sound} · CRT ${SETTINGS.crt ? 'SÍ' : 'NO'}`, UW / 2, 232, '#8a9ab0', 1, 'center');
    this.text('PUNTOS ' + this.game.score + ' · MISIÓN ' + this.game.world.mission, UW / 2, 244, '#7fd0ff', 1, 'center');
  }

  drawResult() {
    const g = this.game;
    const world = g.world;
    const total = world.targets.length;
    const done = total - world.targetsLeft;
    const over = g.aircraft <= 0;
    this.shade(0.68);
    const title = over ? 'FIN DE LA PARTIDA' : g.crashTitle.replace(/¡|!/g, '');
    this.text(title, UW / 2, 44, over ? '#ff4a3a' : '#ffb040', 4, 'center', '#200000');
    this.text(over ? 'NO QUEDAN AVIONES' : `TE QUEDAN ${g.aircraft} ${g.aircraft === 1 ? 'AVIÓN' : 'AVIONES'}`, UW / 2, 82, '#e8ecff', 1.2, 'center');
    this.text(`PUNTOS ${g.score} · MISIÓN ${world.mission} · OBJETIVOS ${done}/${total}`, UW / 2, 98, '#ffd23a', 1.1, 'center');
    const best = Records.get(g.recordKey);
    this.text(g.newRecord ? '¡NUEVO RÉCORD!' : `RÉCORD ${best.score}`, UW / 2, 112, g.newRecord ? '#7dff3a' : '#8a9ab0', 1.1, 'center');

    const options = [];
    if (!over) options.push(['R', 'OTRO AVIÓN']);
    options.push(['ENTER', 'MISIÓN'], ['ESC', 'MENÚ']);
    const w = 90, gap = 8;
    const startX = UW / 2 - (options.length * (w + gap) - gap) / 2;
    options.forEach(([key, name], i) => {
      const x = startX + i * (w + gap), y = 140;
      this.box(x, y, w, 18, 'rgba(2,6,18,0.85)', LINE);
      this.text(`${key} ${name}`, x + w / 2, y + 5, '#c8d0e0', 1, 'center');
    });

    if (!over && g.crashTitle.includes('derribado')) {
      this.text('VUELVE A LA PISTA ANTES DE QUE TE DERRIBEN', UW / 2, 174, '#8a9ab0', 1, 'center');
    }
    this.text('CADA AVIÓN NUEVO DESPEGA DESDE LA PISTA CON TODO EL ARMAMENTO', UW / 2, 196, '#5a6a80', 1, 'center');
  }
}

Menus.PAUSE = ['CONTINUAR', 'REINICIAR', 'OPCIONES', 'CONTROLES', 'MISIÓN', 'MENÚ'];
