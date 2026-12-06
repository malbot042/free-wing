"use strict";
// Main loop, scenario choice, chase camera, weapons and game states.

const TITLE = "title", FLYING = "flying", PAUSED = "paused", CRASHED = "crashed", OPTIONS = "options";
const CAMERAS = [["chase", "Cámara de persecución"], ["weapon", "Cámara de arma"]];
const WINGTIP = 8.7; // m from the centre line

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.settings = SETTINGS;
    this.hud = new Hud(this.ctx);
    this.menu = new OptionsMenu(this.settings, (name) => this.applySetting(name));
    this.menuReturn = TITLE;
    this.secondary = 0; // index into SECONDARY
    this.cameraMode = "chase";
    this.watch = null; // projectile followed by the weapon camera
    this.watchHold = 0; // seconds to keep looking at where it exploded
    this.nightVision = false;
    this.allies = [];
    this.camera = new Camera();
    this.plane = new Plane();
    this.instruments = new Instruments();
    this.radar = new Radar();
    this.sound = new Sound();
    this.voice = new Voice();
    this.voice.configure(this.settings);
    for (const name of ["volume", "engine", "view", "instruments", "voice", "voiceVolume", "voiceGender"]) this.applySetting(name);
    this.shake = 0; // camera shake, in metres
    this.burst = 0; // full-speed effect, 0..1
    this.flash = 0; // white screen flash, 0..1
    this.message = "";
    this.messageTime = 0;
    this.state = TITLE;
    this.time = 0;
    this.loadScenario(0);
  }

  loadScenario(index) {
    this.scenarioIndex = mod(index, SCENARIOS.length);
    this.difficulty = this.settings.difficulty; // kept for the whole game; a change applies to the next one
    this.world = new World(SCENARIOS[this.scenarioIndex], 1, this.level);
    this.world.look = new Look(this.world.sc, this.settings.timeOfDay, this.settings.weather);
    this.score = 0;
    this.aircraft = this.level.aircraft;
    this.missionTime = 0;
    this.nextMissionIn = null; // countdown after a mission is cleared
    this.newRecord = false;
    this.messageTime = 0;
    this.missionReturn = false;
    this.restart(true);
    this.maybeDogfightMode();
    this.normalizeMissionRules();
    // ensure strike missions have SAM/radar/tank primaries
    const vt = this.plane ? this.plane.vehicleType : 'a10';
    if ((vt==='a10'||vt==='apache')) {
      const world=this.world; const rw=world.runway||{x:this.plane.x,z:this.plane.z};
      const mains=world.targets.filter(t=>t.mainObjective);
      const kinds=['sam','radar','vehicle','aaa'];
      for(let i=mains.length;i<2;i++){
        const kind=kinds[(world.mission+i)%kinds.length];
        const x=rw.x + (i%2===0?-900:900), z=rw.z + 2600 + i*900;
        const t=new Target(kind,x,world.height(x,z),z,8,6,[120,120,120]);
        t.mainObjective=true; t.secondaryObjective=false;
        world.targets.push(t);
      }
    }
    this.spawnWingmen();
  }

  get gameOver() {
    return this.state === CRASHED && this.aircraft <= 0;
  }

  get level() {
    return DIFFICULTIES[this.difficulty];
  }

  /** Records are kept per scenario and difficulty. */
  get recordKey() {
    return Records.key(this.world.sc.key, this.difficulty);
  }

  saveRecords() {
    this.newRecord = Records.update(this.recordKey, this.score, this.world.mission) || this.newRecord;
  }

  spawnBandits(count = 4) {
    const world = this.world;
    if (!world || !world.targets) return;
    const p = this.plane;
    const types = ['mig29', 'su27', 'mig21', 'mig29'];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 1800 + i * 250;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      const y = 500 + (i % 3) * 120;
      const kind = types[i % types.length];
      const t = new Target(kind, x, y, z, 10, 5, [120,140,160]);
      t.moveSpeed = (kind === 'su27' ? 185 : kind === 'mig29' ? 170 : kind === 'mig21' ? 160 : 145) + i * 8;
      t.routeRadius = 900 + (i % 4) * 250;
      t.routeCenter = [p.x + Math.cos(a) * 1200, p.z + Math.sin(a) * 1200];
      t.baseAlt = y;
      t._angle = a;
      t.aimYaw = Math.atan2(-Math.sin(a), Math.cos(a));
      t.enemy = true;
      world.targets.push(t);
    }
  }

  maybeDogfightMode() {
    const fighter = this.plane && (this.plane.vehicleType === 'f14' || this.plane.vehicleType === 'f18');
    if (!fighter) return;
    const mission = this.world ? this.world.mission : 1;
    const count = Math.min(2 + mission + (this.level ? this.level.defenses : 0), 8);
    this.spawnBandits(count);
    this.say(`Dogfight: ${count} cazas enemigos en el sector`, 4.0);
  }

  normalizeMissionRules() {
    const world = this.world; if (!world) return;
    const vt = this.plane ? this.plane.vehicleType : 'a10';
    const isStrike = (vt === 'a10' || vt === 'apache');
    const isFighter = (vt === 'f14' || vt === 'f18');
    let primaries;
    if (isFighter) {
      primaries = world.targets.filter(t => ['mig21','mig29','su27','bandit'].includes(t.kind));
      if (primaries.length === 0) primaries = world.targets.filter(t => !isDefense(t.kind));
    } else if (isStrike) {
      // Apache/A-10: eliminar radares/SAM/tanques/AAA (vuelo bajo)
      primaries = world.targets.filter(t => ['sam','radar','vehicle','aaa'].includes(t.kind));
      if (primaries.length === 0) primaries = world.targets.filter(t => !isDefense(t.kind));
    } else {
      primaries = world.targets.filter(t => !isDefense(t.kind));
    }
    const keep = new Set(primaries.slice(0, 2));
    // drop extra primaries of same role to keep max 2
    if (isFighter) {
      world.targets = world.targets.filter(t => !(['mig21','mig29','su27','bandit'].includes(t.kind)) || keep.has(t));
    } else if (isStrike) {
      world.targets = world.targets.filter(t => !(['sam','radar','vehicle','aaa'].includes(t.kind)) || keep.has(t));
    } else {
      world.targets = world.targets.filter(t => isDefense(t.kind) || keep.has(t));
    }
    for (const t of world.targets) {
      const main = keep.has(t);
      t.mainObjective = main;
      t.secondaryObjective = !main;
    }
    this.missionReturn = false;
  }

  updateMissionReturn() {
    const world = this.world; if (!world || (world.sc && world.sc.key === 'training')) return;
    const mains = world.targets.filter(t => t.mainObjective);
    const done = mains.length > 0 && mains.every(t => !t.alive);
    if (done && !this.missionReturn) {
      this.missionReturn = true;
      this.say('Objetivos principales destruidos. Regresa a base y aterriza vivo.', 6.0);
      this.sound.play('chime', 0.7);
      this.announce('Objetivos cumplidos. Regresa a base', 'rtb', 2500, 1);
    }
    if (this.missionReturn && this.plane && this.plane.onGround) {
      const p = this.plane;
      const rw = world.runway; const hp = world.helipad;
      const nearRunway = rw && Math.hypot(p.x-rw.x, p.z-rw.z) < rw.length*0.6;
      const nearHeli = hp && Math.hypot(p.x-hp.x, p.z-hp.z) < 80;
      const stopped = p.speed < 3 && (p.vehicleType === 'apache' || p.parkingBrake);
      if ((nearRunway || nearHeli) && stopped) {
        this.missionReturn = false;
        this.score += 500;
        this.say('Misión cumplida. Siguiente misión.', 4.0);
        this.startNextMission();
        this.sound.play('chime', 0.8);
      }
    }
  }

  spawnWingmen() {
    this.allies = [];
    const p = this.plane; const world = this.world; if (!p||!world) return;
    const vt = p.vehicleType || 'a10';
    const rw = world.runway || {x:p.x,z:p.z};
    const isStrike = (vt==='a10'||vt==='apache');
    const isFighter = (vt==='f14'||vt==='f18');
    if (isStrike) {
      // CAP wingmen protecting strike aircraft
      const types = ['f14','f18'];
      for (let i=0;i<2;i++) {
        this.allies.push({ kind:types[i%2], x:p.x + (i? -250:250), y:p.y+120, z:p.z - 300 - i*120, yaw:p.yaw, speed:180, hp:20, alive:true, role:'cap', fireCd:1+i*0.3, name:types[i%2].toUpperCase()+' wingman' });
      }
      this.say('Cobertura aérea aliada en posición.', 3.0);
    } else if (isFighter) {
      // strike wingmen going for ground targets
      const types = ['a10','apache'];
      for (let i=0;i<2;i++) {
        this.allies.push({ kind:types[i%2], x:rw.x + (i? -120:120), y: (types[i%2]==='apache'?120:180), z:rw.z + 300 + i*80, yaw:0, speed: types[i%2]==='apache'?55:120, hp:24, alive:true, role:'strike', fireCd:2+i*0.5, name:types[i%2].toUpperCase()+' strike' });
      }
      this.say('Paquete de ataque aliado despegando. Da cobertura.', 3.0);
    }
  }

  updateAllies(dt) {
    if (!this.allies || !this.world || !this.plane) return;
    const p = this.plane; const world=this.world;
    for (const a of this.allies) {
      if (!a.alive) continue;
      a.fireCd = Math.max(0, (a.fireCd||0)-dt);
      if (a.role === 'cap') {
        // engage enemy fighters first, else orbit player
        const enemies = world.targets.filter(t=>t.alive && ['mig21','mig29','su27','bandit'].includes(t.kind));
        let tx=p.x, ty=p.y+120, tz=p.z, target=null, spd=190;
        if (enemies.length) {
          target = enemies.reduce((best,t)=>{ const d=Math.hypot(t.x-a.x,t.y-a.y,t.z-a.z); return (!best||d<best.d)?{t,d}:best; },null).t;
          tx=target.x; ty=target.y; tz=target.z; spd=220;
        } else {
          // orbit around player
          a._ang = (a._ang||0) + dt*0.25;
          tx = p.x + Math.cos(a._ang)*(a._r||700);
          tz = p.z + Math.sin(a._ang)*(a._r||700);
          ty = p.y + 150;
        }
        const dx=tx-a.x, dz=tz-a.z, dy=ty-a.y;
        const dist=Math.hypot(dx,dy,dz)||1;
        const want=Math.atan2(dx,dz);
        let dyaw=mod(want-a.yaw+Math.PI,TAU)-Math.PI;
        a.yaw += clamp(dyaw, -1.2*dt, 1.2*dt);
        a.speed = clamp(spd, 120, 260);
        a.x += Math.sin(a.yaw)*a.speed*dt;
        a.z += Math.cos(a.yaw)*a.speed*dt;
        a.y += clamp(dy-a.y, -50*dt, 50*dt);
        // fire at enemy fighter
        if (target && a.fireCd<=0) {
          const d2=Math.hypot(target.x-a.x,target.y-a.y,target.z-a.z);
          if (d2 < 1200 && Math.abs(dyaw) < 0.25) {
            a.fireCd = 0.35 + Math.random()*0.3;
            if (Math.random() < 0.35) {
              target.damage ? target.damage(3) : (target.hp -= 3);
              if (target.hp <= 0 && target.alive) { target.alive=false; this.score += (TARGET_SPECS[target.kind]||[0,100])[1]||100; }
              if (this.effects && this.effects.flash) this.effects.flash(target.x,target.y,target.z,2.0);
            }
          }
        }
      } else if (a.role === 'strike') {
        // go low, attack ground primary targets (SAM/radar/tank/aaa), avoid flying high
        const grounds = world.targets.filter(t=>t.alive && t.mainObjective && !['mig21','mig29','su27','bandit'].includes(t.kind));
        let tx=p.x+600, tz=p.z+2600, ty=80, target=null;
        if (grounds.length) {
          target = grounds.reduce((best,t)=>{ const d=Math.hypot(t.x-a.x,t.z-a.z); return (!best||d<best.d)?{t,d}:best; },null).t;
          tx=target.x; tz=target.z; ty = world.height(tx,tz) + (a.kind==='apache'?60:90);
        }
        const dx=tx-a.x, dz=tz-a.z;
        const dist=Math.hypot(dx,dz)||1;
        const want=Math.atan2(dx,dz);
        let dyaw=mod(want-a.yaw+Math.PI,TAU)-Math.PI;
        a.yaw += clamp(dyaw, -0.8*dt, 0.8*dt);
        a.x += Math.sin(a.yaw)*a.speed*dt;
        a.z += Math.cos(a.yaw)*a.speed*dt;
        a.y += clamp(ty-a.y, -30*dt, 30*dt);
        if (target && a.fireCd<=0 && dist < 900) {
          a.fireCd = 0.8 + Math.random()*0.5;
          if (Math.random() < 0.45) {
            target.damage ? target.damage(4) : (target.hp -= 4);
            this.effects && this.effects.flash(target.x, target.y+2, target.z, 2.0);
            if (target.hp <= 0 && target.alive) { target.alive=false; this.score += (TARGET_SPECS[target.kind]||[0,100])[1]||100; }
          }
        }
      }
      // keep above terrain
      const gh = world.height(a.x, a.z);
      if (a.y < gh + 30) a.y = gh + 30;
    }
  }

  startNextMission() {
    const world = this.world;
    world.startMission(world.mission + 1);
    this.missionTime = 0;
    this.nextMissionIn = null;
    this.locked = null;
    this.scanTimer = 0;
    this.defenses = new Defenses();
    this.maybeDogfightMode();
    this.normalizeMissionRules();
    // ensure strike missions have SAM/radar/tank primaries
    const vt = this.plane ? this.plane.vehicleType : 'a10';
    if ((vt==='a10'||vt==='apache')) {
      const world=this.world; const rw=world.runway||{x:this.plane.x,z:this.plane.z};
      const mains=world.targets.filter(t=>t.mainObjective);
      const kinds=['sam','radar','vehicle','aaa'];
      for(let i=mains.length;i<2;i++){
        const kind=kinds[(world.mission+i)%kinds.length];
        const x=rw.x + (i%2===0?-900:900), z=rw.z + 2600 + i*900;
        const t=new Target(kind,x,world.height(x,z),z,8,6,[120,120,120]);
        t.mainObjective=true; t.secondaryObjective=false;
        world.targets.push(t);
      }
    }
    this.spawnWingmen();
    const defenses = world.targets.filter((t) => isDefense(t.kind)).length;
    const mains = world.targets.filter((t) => t.mainObjective).length;
    const role = (vt==='a10'||vt==='apache')
      ? 'Vuela bajo para evitar radar/SAM. Elimina objetivos principales y vuelve.'
      : 'Da cobertura aérea: derriba cazas enemigos y vuelve a base.';
    this.say(`Misión ${world.mission}: ${mains} objetivos principales. ${role}`, 6.0);
    this.sound.play("chime", 0.6);
  }

  /** Put the plane back in the air: over the runway, or above where it was. */
  restart(atStart = false) {
    const p = this.plane, world = this.world;
    const rw = world.runway;
    if (atStart) {
      const hp = world.helipad;
      if (p.vehicleType === 'apache' && hp) {
        p.reset(hp.x, hp.z, 0, hp.y + C.GROUND_CLEARANCE);
      } else {
        p.reset(rw.x, rw.z - rw.length / 2 + 120, 0, rw.y + C.GROUND_CLEARANCE);
      }
      p.onGround = true;
      p.speed = 0; p.throttle = 0; p.vy = 0;
      p._hvx = 0; p._hvz = 0; p.speedCmd = 0;
      p.gearDown = true;
      p.parkingBrake = p.vehicleType !== 'apache';
    } else {
      const [x, z, yaw] = [p.x, p.z, p.yaw];
      const altitude = Math.max(world.sc.startAltitude, world.height(x, z) + 150);
      p.reset(x, z, yaw, altitude);
      p.gearDown = p.vehicleType === 'apache';
      p.parkingBrake = false;
    }
    this.gun = new Gun();
    this.launcher = new Launcher();
    this.bombs = new Bombs();
    this.rockets = new Rockets();
    this.defenses = new Defenses();
    const spec = (typeof VEHICLE_SPECS !== 'undefined' && VEHICLE_SPECS[this.plane.vehicleType]) || null;
    this.flares = spec ? spec.flares : C.FLARES;
    if (spec) {
      this.gun.rounds = spec.gunRounds;
      this.launcher.count = spec.missiles;
      this.bombs.count = spec.bombs;
      this.rockets.count = spec.rockets;
    }
    this.crashTitle = "¡Te has estrellado!";
    this.flash = this.shake = 0;
    this.effects = new Effects();
    this.locked = null;
    this.candidates = [];
    this.nearby = [];
    this.scanTimer = 0;
    this.updateCamera(1.0);
    // Generate the targets now, so the first frames of flight don't stutter
    this.scan(0);
  }

  resize(width, height) {
    C.WIDTH = Math.max(width, 1);
    C.HEIGHT = Math.max(height, 1);
    this.camera.resize(C.WIDTH, C.HEIGHT);
  }

  /** Make a changed setting take effect at once. */
  applySetting(name) {
    const s = this.settings;
    if (name === "volume") this.sound.setVolume(s.volume / 100);
    else if (name === "engine") this.sound.setEngineVolume(s.engine / 100);
    else if (name === "view") Scenario.viewScale = VIEW_DISTANCES[s.view];
    else if (name === "instruments") this.instruments.visible = s.instruments;
    else if ((name === "timeOfDay" || name === "weather") && this.world) {
      this.world.look = new Look(this.world.sc, s.timeOfDay, s.weather);
    } else if (name === "difficulty" && this.world) {
      if (this.menuReturn === TITLE) this.loadScenario(this.scenarioIndex);
      else this.say("La nueva dificultad se aplica en la próxima partida", 3.0);
    } else if (name === "fullscreen") {
      setFullscreen(s.fullscreen);
    } else if (name === "voice" || name === "voiceVolume" || name === "voiceGender") {
      if (this.voice) this.voice.configure(s);
    }
  }

  // --- Input ---

  /** Process one key press (a KeyboardEvent.code). */
  handleKey(code, e) {
    if (this.state === OPTIONS) {
      if (!this.menu.handleKey(code)) this.state = this.menuReturn;
      return;
    }
    if (code === "KeyI") {
      this.settings.instruments = !this.settings.instruments;
      this.settings.save();
      this.applySetting("instruments");
      return;
    }
    if (code === "KeyH") {
      const colors = ["off", "green", "red", "yellow", "white"];
      const names = { off: "desactivado", green: "verde", red: "rojo", yellow: "amarillo", white: "blanco" };
      const i = colors.indexOf(this.settings.helmetHud);
      this.settings.helmetHud = colors[(i + 1) % colors.length];
      this.settings.save();
      this.say(`HUD casco: ${names[this.settings.helmetHud]}`);
      return;
    }
    if (code === "KeyT") {
      this.nightVision = !this.nightVision;
      this.say(this.nightVision ? "Visor nocturno/térmico: activado" : "Visor nocturno/térmico: desactivado");
      return;
    }
    if (code === "KeyO" && (this.state === TITLE || this.state === PAUSED)) {
      this.menuReturn = this.state;
      this.state = OPTIONS;
      return;
    }
    if (code === "KeyN") {
      this.sound.toggleMute();
      this.say(this.sound.muted ? "Sonido desactivado" : "Sonido activado");
      return;
    }
    if (code === "KeyZ") {
      if (this.instruments && this.instruments.cycleRadarZoom) this.instruments.cycleRadarZoom();
      return;
    }
    if (this.state === TITLE) {
      const digit = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3 }[code];
      if (digit !== undefined) this.loadScenario(digit);
      else if (code === "ArrowLeft" || code === "ArrowRight") {
        this.loadScenario(this.scenarioIndex + (code === "ArrowRight" ? 1 : -1));
      } else if (code === "Space" || code === "Enter") {
        this.restart(true);
        this.state = FLYING;
      }
    } else if (this.state === FLYING) {
      if (code === "Escape") {
        if (this.mapFull) { this.mapFull = false; return; }
        this.state = PAUSED;
        this.sound.pause(true);
      } else if (code === "KeyP") {
        this.plane.parkingBrake = !this.plane.parkingBrake;
        this.say(this.plane.parkingBrake ? "Freno de parking: activado" : "Freno de parking: desactivado");
      } else if (code === "KeyG") {
        if (this.plane.vehicleType !== 'apache') {
          this.plane.gearDown = !this.plane.gearDown;
          this.say(this.plane.gearDown ? "Tren de aterrizaje: desplegado" : "Tren de aterrizaje: replegado");
        }
      } else if (code === "KeyM") {
        this.mapOverlay = !this.mapOverlay;
      } else if (code === "Space") {
        if (SECONDARY[this.secondary][0] !== "gun") this.fireSecondary();
      }
      else if (code === "KeyF") {
        if (this.flares >= 2) {
          this.flares -= 2;
          this.defenses.dropFlares(this.plane, this.effects);
          this.sound.play("flare", 0.7);
          this.announce("Bengalas", 'flare', 1200, 0);
        }
      } else if (code === "KeyV") this.cycleView();
      else if (code === "KeyQ" || code === "KeyE") {
        if (this.plane.vehicleType !== 'apache' && this.plane.barrelRoll(code === "KeyQ" ? -1 : 1, true)) this.sound.play("wind", 0.5);
      } else if (code === "KeyX") {
        const dir = (e && e.shiftKey) ? -1 : 1;
        this.secondary = (this.secondary + dir + SECONDARY.length) % SECONDARY.length;
        this.say(`Arma: ${SECONDARY[this.secondary][1]}`, 1.5);
      } else if (code === "Tab") this.cycleLock(e && e.shiftKey ? -1 : 1);
    } else if (this.state === PAUSED) {
      if (code === "KeyP" || code === "Escape" || code === "Space") {
        this.state = FLYING;
        this.sound.pause(false);
      } else if (code === "KeyQ") {
        this.saveRecords();
        this.state = TITLE;
        this.sound.pause(false);
      }
    } else if (this.state === CRASHED) {
      if (code === "KeyR" && this.aircraft > 0) {
        this.restart(true); // the next aircraft takes off from the runway
        this.state = FLYING;
        if (this.plane.vehicleType !== 'apache') this.sound.play('start', 0.8);
      } else if (code === "Escape" || (this.gameOver && (code === "Space" || code === "Enter"))) {
        this.saveRecords();
        this.loadScenario(this.scenarioIndex);
        this.state = TITLE;
      }
    }
  }

  fireSecondary() {
    const kind = SECONDARY[this.secondary][0];
    if (kind === "gun") return; // cannon is fired by holding Space
    if (kind === "maverick") {
      const missile = this.launcher.fire(this.plane, this.locked, this.effects);
      if (missile) {
        this.follow(missile);
        this.sound.play("missile", 0.8);
        this.shake = Math.max(this.shake, 1.2);
        this.say("Misil fuera" + (this.locked ? "" : " (sin blanco fijado)"));
      }
    } else if (kind === "bomb") {
      const bomb = this.bombs.drop(this.plane);
      if (bomb) {
        this.follow(bomb);
        this.sound.play("release", 0.8);
        this.shake = Math.max(this.shake, 0.6);
        this.announce("Bomba lanzada", 'bomb', 900, 0);
      }
    } else if (kind === "rocket") {
      if (this.rockets.fire()) {
        this.sound.play("missile", 0.4);
        this.shake = Math.max(this.shake, 0.8);
        this.announce("Cohetes", 'rocket', 900, 0);
      }
    }
  }

  /** In weapon-camera mode, ride along with what was just fired. */
  follow(projectile) {
    if (this.cameraMode === "weapon") {
      this.watch = projectile;
      this.watchHold = 0;
    }
  }

  projectiles() {
    return this.launcher.missiles.concat(this.bombs.bombs, this.rockets.rockets);
  }

  /** What the radar has selected: the locked target, or the first contact. */
  viewTarget() {
    if (this.locked && this.locked.alive) return this.locked;
    return this.nearby.find((t) => t.alive) || null;
  }

  /** V: cycle chase -> target -> front -> chase. */
  cycleView() {
    const order = ["chase", "target", "front"];
    let next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    if (next === "target" && !this.viewTarget()) next = "front";
    this.cameraMode = next;
    this.say(next === "target" ? "Vista objetivo"
      : next === "front" ? "Vista frontal" : "Cámara de persecución", 1.3);
  }

  /** Camera in front of the plane, looking back at it. */
  frontCamera() {
    const p = this.plane, cam = this.camera;
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const ux = cy * sr - sy * cr * sp;
    const uy = cr * cp;
    const uz = -sy * sr - cy * cr * sp;
    const D = 48, H = 8;
    cam.x = p.x + fx * D + ux * H;
    cam.y = p.y + fy * D + uy * H;
    cam.z = p.z + fz * D + uz * H;
    cam.y = Math.max(this.world.height(cam.x, cam.z) + 3, cam.y);
    cam.yaw = p.yaw + Math.PI;
    cam.pitch = -p.pitch - Math.atan2(H, D);
    cam.roll = -p.roll;
  }

  /** Camera beyond the radar contact, looking back at it. */
  targetCamera() {
    const t = this.viewTarget();
    if (!t) return;
    const cam = this.camera, p = this.plane;
    const [tx, ty, tz] = t.center;
    const ang = Math.atan2(p.x - tx, p.z - tz); // target → player
    const R = Math.max(70, (t.radius || 8) * 8);
    cam.x = tx - Math.sin(ang) * R;
    cam.z = tz - Math.cos(ang) * R;
    cam.y = ty + Math.max(18, (t.height || 10) * 3);
    cam.y = Math.max(this.world.height(cam.x, cam.z) + 4, cam.y);
    const dx = tx - cam.x, dz = tz - cam.z;
    cam.yaw = Math.atan2(dx, dz);
    cam.pitch = Math.atan2(ty - cam.y, Math.hypot(dx, dz));
    cam.roll = 0;
  }

  cycleCamera() {
    const modes = CAMERAS.map(([m]) => m);
    let mode = modes[(modes.indexOf(this.cameraMode) + 1) % modes.length];
    if (mode === "weapon") {
      const flying = this.projectiles();
      if (!flying.length) {
        mode = "chase";
        this.say("Cámara de arma: dispara un misil, una bomba o un cohete y pulsa C", 2.5);
      } else {
        this.watch = flying[flying.length - 1];
        this.watchHold = 0;
      }
    }
    this.cameraMode = mode;
    this.say(Object.fromEntries(CAMERAS)[mode], 1.5);
  }

  secondaryCount() {
    const kind = SECONDARY[this.secondary][0];
    if (kind === "gun") return this.gun.rounds;
    return { maverick: this.launcher.count, bomb: this.bombs.count, rocket: this.rockets.count }[kind];
  }

  /** Which stores still hang under the wings, for the plane's sprite. */
  stores() {
    const pair = (count, full) => [count > 0, count > Math.trunc(full / 2)];
    const bomb = pair(this.bombs.count, C.BOMBS);
    const missile = pair(this.launcher.count, C.MISSILES);
    const pod = pair(this.rockets.count, C.ROCKETS);
    return [bomb[0], missile[0], pod[0], bomb[1], missile[1], pod[1]];
  }

  // --- Update ---

  update(dt, roll = 0, pitch = 0, throttle = 0, fire = false, axial = 0, speedIn = 0) {
    if (this.state === PAUSED || (this.state === OPTIONS && this.menuReturn === PAUSED)) return;
    this.time += dt;
    this.messageTime = Math.max(0, this.messageTime - dt);
    if (this.state === TITLE || this.state === OPTIONS) {
      // Demo backdrop: gentle autopilot orbiting the mission area
      const t = this.world.targets.find((tg) => tg.alive);
      let roll = this.plane.roll > -0.3 ? -1 : 0;
      if (t) {
        const [tx, , tz] = t.center;
        const desired = Math.atan2(tx - this.plane.x, tz - this.plane.z);
        const diff = mod(desired - this.plane.yaw + Math.PI, TAU) - Math.PI;
        roll = clamp(diff * 0.8, -1, 1);
      }
      this.fly(dt, roll, 0, 0);
      this.plane.y = Math.max(this.plane.y, this.world.height(this.plane.x, this.plane.z) + 150);
    } else if (this.state === FLYING) {
      this.fly(dt, roll, pitch, throttle, axial, speedIn);
      if (this.nextMissionIn === null) this.missionTime += dt;
      else {
        this.nextMissionIn -= dt;
        if (this.nextMissionIn <= 0) this.startNextMission();
      }
      this.updateMissionReturn();
      this.updateAllies(dt);
    }
    const gunSelected = SECONDARY[this.secondary][0] === "gun";
    const firing = fire && gunSelected && this.state === FLYING && this.gun.rounds > 0;
    if (this.state === FLYING || this.state === CRASHED) {
      const destroyed = (t) => this.destroyed(t);
      this.gun.update(dt, firing, this.plane, this.world, this.effects, destroyed, (t) => { this.gunHitFlash = 0.18; this.gunHitTarget = t; });
      this.launcher.update(dt, this.world, this.effects, destroyed);
      this.bombs.update(dt, this.world, this.effects, destroyed);
      const rocketsBefore = this.rockets.last;
      this.rockets.update(dt, this.plane, this.world, this.effects, destroyed);
      if (this.rockets.last !== rocketsBefore && this.rockets.last) this.follow(this.rockets.last);
      this.defenses.update(dt, this, this.state === FLYING);
      this.scan(dt);
      this.rearm();
    }
    if (this.state === FLYING) {
      this.trails(dt);
      if (firing) this.shake = Math.max(this.shake, 0.5); // the GAU-8 shakes the whole airframe
    }
    this.burn(dt);
    this.effects.update(dt);
    this.reactToEffects();
    this.updateBurst(dt);
    this.sound.update(dt, this.plane, firing, this.state === TITLE || this.state === FLYING,
      this.state === FLYING && this.defenses.missileWarning, this.burst, this.world.look.rain);
    this.shake *= Math.exp(-dt * 5);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.gunHitFlash = Math.max(0, (this.gunHitFlash || 0) - dt);

    // Warnings (beep + reason shown on instruments)
    this.warningReason = null;
    if (this.state === FLYING && !this.plane.onGround) {
      const agl = this.plane.y - (this.world.height(this.plane.x, this.plane.z) + C.GROUND_CLEARANCE);
      const kmh = this.plane.speed * 3.6;
      if (agl < 15 && kmh > 100) {
        this.warningReason = "SUELO < 15m V>100";
        this._lowAltTimer = (this._lowAltTimer || 0) - dt;
        if (this._lowAltTimer <= 0) {
          this.sound.play('warning', 0.7);
          this.announce('Terreno. Sube', 'warn-terrain', 2000, 1);
          this._lowAltTimer = 0.18;
        }
      } else if (agl < 15 && kmh > 20) {
        this.warningReason = "SUELO < 15m V>20";
        this._lowAltTimer = (this._lowAltTimer || 0) - dt;
        if (this._lowAltTimer <= 0) {
          this.sound.play('warning', 0.6);
          this.announce('Terreno', 'warn-terrain', 2500, 1);
          this._lowAltTimer = 0.35;
        }
      } else {
        this._lowAltTimer = 0;
      }

      // Gear down warning at speed/altitude (not for helicopter: gear is fixed)
      const gearWarn = this.plane.vehicleType !== 'apache' && this.plane.gearDown && kmh > 100 && agl > 20;
      if (gearWarn) {
        this.warningReason = "TREN ABAJO V>100";
        this._gearWarnTimer = (this._gearWarnTimer || 0) - dt;
        if (this._gearWarnTimer <= 0) {
          this.sound.play('warning', 0.5);
          this.announce('Tren abajo. Demasiada velocidad', 'warn-gear', 3000, 1);
          this._gearWarnTimer = 0.6;
        }
      } else {
        this._gearWarnTimer = 0;
      }

      // Obstacle ahead warning: same flight level, impact within 1 km
      const obs = this.obstacleAhead();
      this.obstacleWarning = obs;
      if (obs) {
        const dist = Math.max(0, Math.round(obs.dist));
        const name = (obs.name || 'obstaculo').toUpperCase().slice(0, 10);
        this.warningReason = `COLISION ${name} ${dist}M`;
        this._obstacleWarnTimer = (this._obstacleWarnTimer || 0) - dt;
        if (this._obstacleWarnTimer <= 0) {
          this.sound.play('warning', 0.8);
          this.announce(`Alerta colisión, ${obs.name || 'obstáculo'} a ${dist} metros`, 'warn-obs', 2500, 1);
          this._obstacleWarnTimer = 0.3;
        }
      } else {
        this._obstacleWarnTimer = 0;
      }
      // missile warning voice (transition)
      const mWarn = !!(this.defenses && this.defenses.missileWarning);
      if (mWarn && !this._missileWarned) this.announce('¡Humo en el aire! Atención misil', 'missile-warn', 4000, 1);
      this._missileWarned = mWarn;
    } else {
      this._lowAltTimer = 0;
      this._gearWarnTimer = 0;
      this._obstacleWarnTimer = 0;
      this._missileWarned = false;
    }

    this.updateCamera(dt);
  }

  /** Sounds, camera shake and screen flash for explosions and impacts, scaled by distance. */
  reactToEffects() {
    const p = this.plane;
    for (const [kind, x, y, z, size] of this.effects.popEvents()) {
      const dist = dist3([x, y, z], [p.x, p.y, p.z]);
      if (kind === "impact") {
        this.sound.impact(dist);
        continue;
      }
      this.sound.explosion(dist, size);
      this.shake = Math.max(this.shake, size * 0.15 * Math.max(0, 1 - dist / 700));
      if (dist < 350) this.flash = Math.max(this.flash, 0.6 * (1 - dist / 350));
    }
  }

  /** Fade the full-speed effect in and out; boom when it kicks in. */
  updateBurst(dt) {
    const p = this.plane;
    const flying = this.state === FLYING && !p.onGround;
    const target = flying ? clamp((p.speed - C.BURST_START) / (C.BURST_FULL - C.BURST_START), 0, 1) : 0;
    const before = this.burst;
    this.burst += (target - this.burst) * Math.min(1, 2.5 * dt);
    if (before < 0.4 && this.burst >= 0.4) {
      this.sound.play("boom", 0.9);
      this.shake = Math.max(this.shake, 1.8);
    }
    if (this.burst > 0.05) this.shake = Math.max(this.shake, 0.35 * this.burst);
  }

  /** Flak or a missile hit the plane. */
  planeHit(amount) {
    const p = this.plane;
    const wasDamaged = p.health < C.PLANE_DAMAGED;
    p.health = Math.max(0, p.health - amount);
    this.sound.play("hit", 0.8);
    this.shake = Math.max(this.shake, 1.5 + amount * 0.05);
    this.flash = Math.max(this.flash, 0.25);
    for (let k = 0; k < 6; k++) {
      this.effects.flash(p.x + uniform(-4, 4), p.y + uniform(-1, 2), p.z + uniform(-4, 4), 1.2);
    }
    if (p.health <= 0) this.crash("¡Te han derribado!");
    else if (p.health < C.PLANE_DAMAGED && !wasDamaged) {
      this.say("¡Daños graves! Vuelve a la pista para reparar", 3.5);
      this.announce("Daños graves. Vuelve a la pista para reparar", 'damage', 5000, 1);
    } else {
      this.announce("Impacto", 'hit', 1200, 0);
    }
  }

  /** Wingtip vapour in hard turns, smoke from a damaged engine, and dust or spray when flying very low. */
  trails(dt) {
    const p = this.plane, world = this.world;
    if (p.health < C.PLANE_DAMAGED && Math.random() < dt * (p.health < 25 ? 25 : 12)) {
      const [fx, fy, fz] = p.forward();
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const side = choice([-1, 1]) * 2.1;
      this.effects.puff(p.x - fx * 6 + rx * side, p.y + 1.6 - fy * 6, p.z - fz * 6 + rz * side,
        uniform(1.5, 2.5), 2.5, randint(40, 70), 1);
    }
    if (p.onGround) return;
    if (Math.abs(p.roll) > rad(50) && p.speed > 110) {
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const reach = WINGTIP * Math.cos(p.roll);
      for (const side of [-1, 1]) {
        this.effects.puff(p.x + rx * reach * side, p.y - Math.sin(p.roll) * WINGTIP * side,
          p.z + rz * reach * side, 0.7, 0.6, [240, 242, 248], 0);
      }
    }
    const ground = world.height(p.x, p.z);
    const above = p.y - ground;
    if (above < 30 && Math.random() < dt * 40 * (1 - above / 30)) {
      const tile = world.tileAt(p.x, p.z);
      const color = tile.kind === "water" ? [236, 242, 248] : mix(tile.color, [228, 218, 200], 0.65);
      // Beside the wings rather than right under the plane, where the instrument panel would hide it
      const [fx, , fz] = p.forward();
      const side = choice([-1, 1]) * uniform(5, 14), back = uniform(0, 10);
      const x = p.x + fz * side - fx * back, z = p.z - fx * side - fz * back;
      this.effects.puff(x, world.height(x, z) + 1, z, uniform(4, 8), 1.8, color, 7);
    }
  }

  fly(dt, roll, pitch, throttle, axial = 0, speedIn = 0) {
    const p = this.plane, world = this.world;
    const ground = world.height(p.x, p.z);
    const onRunway = (world.runway && Math.abs(p.x - world.runway.x) < world.runway.width/2 + 5 && Math.abs(p.z - world.runway.z) < world.runway.length/2 + 5);
    const onHelipad = world.helipad && Math.hypot(p.x-world.helipad.x, p.z-world.helipad.z) < 40;
    const groundOk = onRunway || onHelipad || (world.kindAt(p.x, p.z) !== "water" && world.slope(p.x, p.z) < 0.15);
    let event = p.update(dt, roll, pitch, throttle, ground, groundOk, axial, speedIn);
    if (event !== "crash" && (this.hitsTerrain() || world.collides(p.x, p.y, p.z))) event = "crash";
    if (event === "crash") this.crash();
    else if (event === "landed") {
      this.say("¡Aterrizaje!");
      this.sound.play("touchdown", 0.7);
      this.shake = Math.max(this.shake, 0.6);
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      for (const side of [-1, 1]) { // tyre smoke from the main gear
        const x = p.x + rx * 2.5 * side, z = p.z + rz * 2.5 * side;
        for (let k = 0; k < 4; k++) this.effects.puff(x, world.height(x, z) + 0.5, z, uniform(1.5, 3), 1.3, 215, 1);
      }
    }
  }

  /** Wingtips can clip canyon walls even when the fuselage is clear. */
  hitsTerrain() {
    const p = this.plane;
    if (p.onGround) return false;
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const reach = WINGTIP * Math.cos(p.roll);
    for (const side of [-1, 1]) {
      const x = p.x + rx * reach * side, z = p.z + rz * reach * side;
      const y = p.y - Math.sin(p.roll) * WINGTIP * side;
      if (y < this.world.height(x, z)) return true;
    }
    return false;
  }

  crash(title = "¡Te has estrellado!") {
    const p = this.plane;
    if (this.state === TITLE || this.state === OPTIONS) {
      this.restart(true);
      return;
    }
    this.state = CRASHED;
    this.crashTitle = title;
    this.messageTime = 0;
    this.aircraft -= 1;
    if (this.aircraft <= 0) this.saveRecords();
    this.flash = 1.0;
    this.shake = 4.0;
    this.effects.explosion(p.x, p.y, p.z, 26);
    this.effects.explosion(p.x, p.y + 4, p.z, 16);
    this.announce(title.replace(/[¡!]/g, ''), 'crash', 3000, 1);
  }

  destroyed(target) {
    this.score += target.points;
    this.shake = Math.max(this.shake, 0.8);
    if (target.kind === 'house' || target.kind === 'tree') this._decorDirty = true;
    const size = Math.max(10, target.radius * 2.2 + target.height * 0.3);
    this.effects.explosion(...target.center, size);
    if (false && this.world.targetsLeft === 0 && this.nextMissionIn === null) {
      const bonus = C.MISSION_BONUS + 5 * Math.max(0, Math.trunc(C.MISSION_PAR - this.missionTime));
      this.score += bonus;
      this.say(`¡Misión ${this.world.mission} cumplida en ${fmtTime(this.missionTime)}! +${bonus}`, 6.0);
      this.sound.play("chime", 0.8);
      this.newRecord = Records.update(this.recordKey, this.score, this.world.mission, this.missionTime) || this.newRecord;
      this.nextMissionIn = C.NEXT_MISSION_DELAY;
    } else {
      this.say(`¡${target.name.charAt(0).toUpperCase() + target.name.slice(1)} destruido! +${target.points}`);
    }
    if (target === this.locked) {
      this.locked = null;
      this.scanTimer = 0;
    }
  }

  /** A few times a second: refresh targets around for the radar and pick a lock. */
  scan(dt) {
    this.scanTimer -= dt;
    if (this.scanTimer > 0) return;
    this.scanTimer = 0.2;
    const p = this.plane;
    this.nearby = this.world.targetsNear(p.x, p.z, C.RADAR_RANGE);
    const [fx, fy, fz] = p.forward();
    const limit = Math.cos(rad(C.LOCK_CONE));
    const scored = [];
    for (const t of this.nearby) {
      if (!t.alive) continue;
      const [tx, ty, tz] = t.center;
      const vx = tx - p.x, vy = ty - p.y, vz = tz - p.z;
      const dist = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (dist > 150 && dist < C.LOCK_RANGE) {
        const cosAngle = (vx * fx + vy * fy + vz * fz) / dist;
        if (cosAngle > limit) scored.push([cosAngle, t]);
      }
    }
    scored.sort((a, b) => b[0] - a[0]);
    this.candidates = scored.map(([, t]) => t);
    const radarAlive = this.nearby.filter((t) => t.alive);
    if (this.locked && (!this.locked.alive || !radarAlive.includes(this.locked))) {
      this.locked = this.candidates.length ? this.candidates[0] : (radarAlive[0] || null);
      if (this.locked) this.sound.play("lock", 0.45);
    } else if (!this.locked && this.candidates.length) {
      this.locked = this.candidates[0];
      this.sound.play("lock", 0.45);
    }
  }

  cycleLock(dir = 1) {
    const p = this.plane;
    const targets = this.nearby
      .filter((t) => t.alive)
      .map((t) => {
        const [tx, ty, tz] = t.center;
        return { t, d: Math.hypot(tx - p.x, ty - p.y, tz - p.z) };
      })
      .sort((a, b) => a.d - b.d)
      .map((o) => o.t);
    if (!targets.length) return;
    const k = targets.indexOf(this.locked);
    // Always start from closest when there is no current lock.
    const next = k >= 0 ? (k + (dir < 0 ? -1 : 1) + targets.length) % targets.length : 0;
    this.locked = targets[next];
    this.sound.play("lock", 0.45);
    if (this.locked) this.announce(`Blanco ${this.locked.name || 'fijado'}`, 'lock', 900, 0);
  }

  onRunway() {
    const p = this.plane;
    return p.onGround && this.world.runway.contains(p.x, p.z);
  }

  onHelipad() {
    const p = this.plane;
    const hp = this.world && this.world.helipad;
    return !!(hp && p.onGround && hp.contains(p.x, p.z));
  }

  obstacleAhead() {
    const p = this.plane;
    if (this.state !== FLYING || p.onGround) return null;
    const [vx, vy, vz] = p.velocity();
    const speed = Math.hypot(vx, vy, vz);
    if (speed < 5) return null;
    const nx = vx / speed, ny = vy / speed, nz = vz / speed;
    const margin = 28;
    const lookDist = 1000;
    let best = null;

    const consider = (obj, name) => {
      if (!obj || !obj.alive || obj.kind === 'cloud') return;
      const dx = obj.x - p.x;
      const dz = obj.z - p.z;
      const along = dx * nx + dz * nz;
      if (along < 0 || along > lookDist) return;
      const cxp = p.x + nx * along;
      const cyp = p.y + ny * along;
      const czp = p.z + nz * along;
      const lateral = Math.hypot(cxp - obj.x, czp - obj.z);
      const radius = obj.radius || Math.max(obj.halfLen || 0, obj.halfWid || 0, 4);
      if (lateral > radius + margin) return;
      const top = obj.y + (obj.height || 0) + (obj.roof || 0) + 10;
      const bottom = obj.y - 5;
      if (cyp < bottom || cyp > top) return;
      const dist = Math.hypot(cxp - p.x, cyp - p.y, czp - p.z);
      if (!best || dist < best.dist) best = { name: name || obj.name || obj.kind || 'obstáculo', dist };
    };

    // Alive targets/buildings ahead at same flight level within 1 km.
    for (const t of this.world.targetsNear(p.x, p.z, lookDist + 200)) consider(t, t.name);

    // Scenery obstacles (houses/trees) ahead at same level.
    for (const obj of this.world.sceneryNear(p.x, p.z, lookDist + 200)) consider(obj, obj.name);

    // Fallback dense sampling for any solid object directly on path.
    const steps = 50; // 20m spacing
    for (let i = 1; i <= steps; i++) {
      const d = (lookDist * i) / steps;
      const x = p.x + nx * d;
      const y = p.y + ny * d;
      const z = p.z + nz * d;
      const gh = this.world.height(x, z);
      if (y < gh + 2) continue; // terrain handled by groundWarning
      const ti = Math.floor(x / C.TILE);
      const tj = Math.floor(z / C.TILE);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (const obj of this.world.tile(ti + di, tj + dj).objects) {
            if (obj.kind === "cloud" || obj.alive === false || !obj.blocks || !obj.blocks(x, y, z)) continue;
            const dist = Math.hypot(x - p.x, y - p.y, z - p.z);
            if (!best || dist < best.dist) best = { name: obj.name || obj.kind || 'obstáculo', dist };
          }
        }
      }
    }
    return best;
  }

  groundWarning() {
    const p = this.plane;
    if (this.state !== FLYING || p.onGround) return false;
    const world = this.world;
    const [vx, vy, vz] = p.velocity();
    const speed = Math.hypot(vx, vy, vz);
    if (speed < 10) return false;
    // Project current trajectory ahead and warn only on real terrain collision danger.
    const lookAhead = clamp(900 / Math.max(30, speed), 2.5, 8);
    const steps = 8;
    let minClearance = Infinity;
    let minTTI = Infinity;
    for (let i = 1; i <= steps; i++) {
      const t = (lookAhead * i) / steps;
      const y = p.y + vy * t;
      const gh = world.height(p.x + vx * t, p.z + vz * t) + C.GROUND_CLEARANCE;
      const clearance = y - gh;
      if (clearance < minClearance) minClearance = clearance;
      if (clearance <= 0) {
        minTTI = Math.min(minTTI, t);
      }
    }
    if (minTTI < 4) return true; // projected impact within 4s
    // Descending into rising terrain: close clearance and closing vertically
    if (minClearance < 40 && vy < -3) {
      const agl = p.y - (world.height(p.x, p.z) + C.GROUND_CLEARANCE);
      const tti = agl / Math.max(1, -vy);
      if (tti < 5) return true;
    }
    return false;
  }

  /** Stopped on the runway/helipad: fill the tank and reload the cannon and missiles. */
  rearm() {
    const p = this.plane;
    const spec = (typeof VEHICLE_SPECS !== 'undefined' && VEHICLE_SPECS[p.vehicleType]) || null;
    const maxGun = spec ? spec.gunRounds : C.GUN_ROUNDS;
    const maxMis = spec ? spec.missiles : C.MISSILES;
    const maxBomb = spec ? spec.bombs : C.BOMBS;
    const maxRkt = spec ? spec.rockets : C.ROCKETS;
    const maxFlares = spec ? spec.flares : C.FLARES;
    const full = this.gun.rounds === maxGun && this.launcher.count === maxMis && p.fuel >= 0.999
      && this.bombs.count === maxBomb && this.rockets.count === maxRkt && p.health >= 100 && this.flares === maxFlares;
    const onPad = this.onRunway() || (p.vehicleType === 'apache' && this.onHelipad());
    if (onPad && p.parkingBrake && p.speed < C.REARM_SPEED && !full) {
      this.gun.rounds = maxGun;
      this.launcher.count = maxMis;
      this.bombs.count = maxBomb;
      this.rockets.count = maxRkt;
      this.flares = maxFlares;
      p.fuel = 1.0;
      p.health = 100.0;
      this.say("Repostado, rearmado y reparado");
      this.sound.play("chime", 0.6);
    }
  }

  /** Destroyed targets nearby keep burning and smoking for a while. */
  burn(dt) {
    for (const t of this.nearby) {
      if (!t.alive && t.burn > 0) {
        t.burn -= dt;
        if (Math.random() < dt * 5) {
          this.effects.puff(t.x + uniform(-2, 2), t.y + t.height * 0.3, t.z + uniform(-2, 2),
            Math.max(4, t.radius), 4.0, randint(35, 60), 7);
        }
      }
    }
  }

  say(text, seconds = 2.5, speak = true) {
    this.message = text;
    this.messageTime = seconds;
    if (speak) this.announce(text, 'say:' + text, 2000, 0);
  }

  announce(text, key = null, cooldownMs = 1800, priority = 0) {
    if (this.voice) this.voice.speak(text, key, cooldownMs, priority);
  }

  /** Place the camera for the current mode, then add shake. */
  updateCamera(dt) {
    let mode = [FLYING, PAUSED, CRASHED].includes(this.state) ? this.cameraMode : "chase";
    if (this.lookAround) {
      this.lookAroundCamera(this.lookAround);
    } else if (mode === "weapon" && !this.weaponCamera(dt)) mode = this.cameraMode = "chase";
    else if (mode === "target") {
      if (!this.viewTarget()) mode = this.cameraMode = "chase";
      else this.targetCamera();
    } else if (mode === "front") this.frontCamera();
    else if (mode !== "weapon") this.chaseCamera(dt);
    const cam = this.camera;
    cam.focal = cam.baseFocal * (1 - C.BURST_FOV * this.burst); // the view widens at full speed
    if (this.shake > 0.02) {
      const s = Math.min(this.shake, 4.0) * 0.35;
      cam.x += uniform(-s, s);
      cam.y += uniform(-s, s);
      cam.z += uniform(-s, s);
      cam.roll += uniform(-s, s) * 0.01;
    }
    cam.prepare();
  }

  /** Orbit camera around the plane for numpad look-around. */
  lookAroundCamera(dir) {
    const p = this.plane, cam = this.camera;
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const r0x = cy, r0z = -sy;
    const u0x = -sp * sy, u0y = cp, u0z = -sp * cy;
    const rx = r0x * cr - u0x * sr, ry = -u0y * sr, rz = r0z * cr - u0z * sr;
    const ux = r0x * sr + u0x * cr, uy = u0y * cr, uz = r0z * sr + u0z * cr;

    const yawOff = dir.yaw;
    const pitchOff = dir.pitch;
    const dist = dir.dist || 55;
    const cosy = Math.cos(yawOff), siny = Math.sin(yawOff);
    const cosp = Math.cos(pitchOff), sinp = Math.sin(pitchOff);
    // start from behind (-forward), rotate by yaw around up, then pitch
    let dx = -fx * cosy + rx * siny;
    let dy = -fy * cosy + ry * siny;
    let dz = -fz * cosy + rz * siny;
    dx = dx * cosp + ux * sinp;
    dy = dy * cosp + uy * sinp;
    dz = dz * cosp + uz * sinp;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;

    cam.x = p.x + dx * dist;
    cam.y = Math.max(this.world.height(p.x + dx * dist, p.z + dz * dist) + 3, p.y + dy * dist);
    cam.z = p.z + dz * dist;
    const tx = p.x - cam.x, ty = p.y - cam.y, tz = p.z - cam.z;
    cam.yaw = Math.atan2(tx, tz);
    cam.pitch = Math.asin(clamp(ty / (Math.hypot(tx, ty, tz) || 1), -1, 1));
    cam.roll = 0;
  }

  /** Ride behind the watched projectile; linger on the blast, then give up. False when done. */
  weaponCamera(dt) {
    const cam = this.camera;
    if (this.watch && this.projectiles().includes(this.watch)) {
      const [px, py, pz] = this.watch.pos;
      const [vx, vy, vz] = this.watch.vel;
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      const dx = vx / speed, dy = vy / speed, dz = vz / speed;
      // Behind, a little above and to the side, so its own smoke trail doesn't block the view
      const sideX = dz, sideZ = -dx;
      cam.x = px - dx * 20 + sideX * 5;
      cam.y = py - dy * 20 + 3;
      cam.z = pz - dz * 20 + sideZ * 5;
      cam.y = Math.max(cam.y, this.world.height(cam.x, cam.z) + 2);
      const tx = px + dx * 40, ty = py + dy * 40 - 4, tz = pz + dz * 40; // look ahead of it
      cam.yaw = Math.atan2(tx - cam.x, tz - cam.z);
      cam.pitch = Math.atan2(ty - cam.y, Math.hypot(tx - cam.x, tz - cam.z));
      cam.roll = 0;
      this.watchHold = 1.8;
      return true;
    }
    this.watch = null;
    this.watchHold -= dt;
    return this.watchHold > 0; // the camera stays where it was, looking at the explosion
  }

  /** Follow behind the plane in its own frame, so loops and barrel rolls stay centred. */
  chaseCamera(dt) {
    const p = this.plane, cam = this.camera;
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    // Nose and body axes in world coordinates (x east, y up, z north)
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const r0x = cy, r0z = -sy; // right before roll
    const u0x = -sp * sy, u0y = cp, u0z = -sp * cy; // up before roll
    const rx = r0x * cr - u0x * sr, ry = -u0y * sr, rz = r0z * cr - u0z * sr;
    const ux = r0x * sr + u0x * cr, uy = u0y * cr, uz = r0z * sr + u0z * cr;
    // Camera a little above the canopy; tilt it down about the plane's own right axis so the
    // aircraft keeps the same place on screen through banks, loops and barrel rolls.
    const tilt = rad(C.CAM_TILT), ct = Math.cos(tilt), st = Math.sin(tilt);
    const fpx = fx * ct + ux * st, fpy = fy * ct + uy * st, fpz = fz * ct + uz * st;
    const camDist = p.vehicleType === 'apache' ? C.APACHE.CAM_DISTANCE : C.CAM_DISTANCE;
    const camH = p.vehicleType === 'apache' ? C.APACHE.CAM_HEIGHT : C.CAM_HEIGHT;
    cam.x = p.x - fx * camDist + ux * camH;
    cam.y = p.y - fy * camDist + uy * camH;
    cam.z = p.z - fz * camDist + uz * camH;
    // Never inside the ground: in a canyon the camera rises over a wall rather than through it
    cam.y = Math.max(this.world.height(cam.x, cam.z) + 3, cam.y);
    // Euler angles that describe that camera orientation (the HUD projects with the same ones)
    cam.yaw = Math.atan2(fpx, fpz);
    cam.pitch = Math.asin(clamp(fpy, -1, 1));
    const cy2 = Math.cos(cam.yaw), sy2 = Math.sin(cam.yaw);
    const v0x = -fpy * sy2, v0y = fpz * cy2 + fpx * sy2, v0z = -fpy * cy2;
    cam.roll = Math.atan2(-(rx * v0x + ry * v0y + rz * v0z), rx * cy2 - rz * sy2);
  }

  // --- Drawing ---

  draw() {
    const ctx = this.ctx, cam = this.camera, p = this.plane, world = this.world;
    const extras = [];
    const shadow = shadowItem(cam, world, p);
    if (shadow) extras.push(shadow);
    const look = world.look;
    if (this.state !== CRASHED) {
      const d = objectDistance(cam, p.x, p.y, p.z);
      if (d !== null) extras.push([d, (c) => p.draw(c, cam, look.light)]);
    }
    extras.push(...runwayItems(cam, world, p));
    extras.push(...this.effects.items(cam, look));
    extras.push(...this.launcher.items(cam));
    extras.push(...this.bombs.items(cam));
    extras.push(...this.rockets.items(cam));
    extras.push(...this.defenses.items(cam, look));
    p.stores = this.stores();
    drawScene(ctx, cam, world, extras, this.time);
    this.gun.draw(ctx, cam);
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,245,225,${(200 * Math.min(1, this.flash)) / 255})`;
      ctx.fillRect(0, 0, C.WIDTH, C.HEIGHT);
    }

    const hud = this.hud;
    if (this.state === OPTIONS) {
      if (this.menuReturn === TITLE) {
        const t = (typeof VEHICLE_NAMES !== 'undefined' && VEHICLE_NAMES[SETTINGS.vehicle]) ? VEHICLE_NAMES[SETTINGS.vehicle].toUpperCase() : C.TITLE;
        hud.text(FONT_BIG, t, C.WHITE, [C.WIDTH / 2, C.HEIGHT * 0.1]);
      }
      this.menu.draw(hud);
      return;
    }
    if (this.state === TITLE) {
      hud.title(this);
      return;
    }
    if (look.rain) hud.rain(this);
    if (this.burst > 0.02) hud.burst(this);
    if (this.state === FLYING) {
      hud.sight(this);
    }
    this.instruments.draw(ctx, p, world.height(p.x, p.z), this.locked, this);
    hud.status(this);
    if (this.state === PAUSED) {
      hud.overlay("PAUSA", ["P o Espacio: continuar", "O: opciones  ·  Q: volver al menú"]);
    } else if (this.gameOver) {
      const best = Records.get(this.recordKey);
      hud.overlay("FIN DE LA PARTIDA", [
        `${this.crashTitle.slice(1, -1)}. Puntos: ${this.score}  ·  misión ${world.mission}`,
        this.newRecord ? "¡Nuevo récord!" : `Récord: ${best.score}`,
        "Espacio o Esc: menú",
      ]);
    } else if (this.state === CRASHED) {
      const total = world.targets.length;
      const done = total - world.targetsLeft;
      const plural = this.aircraft === 1 ? "avión" : "aviones";
      hud.overlay(this.crashTitle, [`Puntos: ${this.score}  ·  misión ${world.mission}: ${done}/${total}`,
        `R: siguiente avión (te quedan ${this.aircraft} ${plural})`, "Esc: menú"]);
    }
  }
}

/** Switch the page to or from fullscreen (only works right after a key press). */
function setFullscreen(on) {
  const isFull = Boolean(document.fullscreenElement);
  if (on === isFull) return;
  try {
    const result = on ? document.documentElement.requestFullscreen() : document.exitFullscreen();
    if (result && result.catch) result.catch(() => {});
  } catch (e) {
    // fullscreen not available: keep playing in the window
  }
}

// --- Start ---

const GAME_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab", "KeyW", "KeyS",
  "KeyA", "KeyD", "KeyQ", "KeyE", "Enter", "Escape", "KeyM", "KeyX", "KeyF", "KeyV", "KeyH", "KeyI", "KeyN",
  "KeyO", "KeyP", "KeyR", "KeyT", "KeyG", "KeyZ",
  "Numpad0", "Numpad1", "Numpad2", "Numpad3", "Numpad4", "Numpad5", "Numpad6", "Numpad7", "Numpad8", "Numpad9",
  "Minus", "Equal", "NumpadAdd", "NumpadSubtract"]);

function run() {
  const canvas = document.getElementById("game");
  const fit = () => {
    C.WIDTH = Math.max(1, window.innerWidth);
    C.HEIGHT = Math.max(1, window.innerHeight);
    canvas.width = C.WIDTH;
    canvas.height = C.HEIGHT;
  };
  fit();
  const game = new Game(canvas);
  const crt = new CRT();
  const keys = new Set();

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    game.sound.unlock();
    keys.add(e.code);
    if (!e.repeat) game.handleKey(e.code);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("resize", () => {
    fit();
    game.resize(C.WIDTH, C.HEIGHT);
  });
  document.addEventListener("fullscreenchange", () => {
    game.settings.fullscreen = Boolean(document.fullscreenElement);
  });

  const key = (code) => (keys.has(code) ? 1 : 0);
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, 0.05); // cap dt so a stall doesn't jump the plane
    last = now;
    game.update(dt, key("ArrowRight") - key("ArrowLeft"), key("ArrowUp") - key("ArrowDown"),
      key("KeyW") - key("KeyS"), keys.has("Space"));
    game.draw();
    if (game.settings.crt) crt.apply(canvas, game.ctx);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.game = game; // handy from the browser console
}

// The 3D build (js/main.js) makes its own Game and draws the world with three.js;
// the classic 2D build still starts itself when that flag is absent.
if (!window.FREEWING_3D) run();
