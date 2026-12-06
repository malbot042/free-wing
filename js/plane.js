"use strict";
// The player's plane: an arcade flight model and its look from behind.

const SPRITE_SPAN_PX = 302; // wingspan of the sprite drawn below, tip to tip, in pixels
const SPRITE_W = 320, SPRITE_H = 168;

class Plane {
  constructor() {
    this.sprites = new Map(); // one sprite per combination of stores and light
    this.stores = [true, true, true, true, true, true];
    this.vehicleType = (typeof SETTINGS !== 'undefined' && SETTINGS.vehicle) ? SETTINGS.vehicle : 'a10';
    this.reset(0, 0, 0, 250);
  }

  reset(x, z, yaw, altitude) {
    this.vehicleType = (typeof SETTINGS !== 'undefined' && SETTINGS.vehicle) ? SETTINGS.vehicle : 'a10';
    this.spec = (typeof VEHICLE_SPECS !== 'undefined' && VEHICLE_SPECS[this.vehicleType]) || VEHICLE_SPECS?.a10 || null;
    this.x = x;
    this.y = altitude;
    this.z = z;
    this.yaw = yaw;
    this.pitch = 0;
    this.bank = 0; // bank used by the flight model (turns, lift)
    this.axis = 0; // extra roll about the nose (A/D), does not turn
    this.roll = 0; // total roll shown by the model, camera and instruments
    const apache = this.vehicleType === 'apache';
    const spec = this.spec;
    this.speed = apache ? 0 : (spec ? spec.startSpeed : C.START_SPEED);
    this.throttle = apache ? 0.55 : (spec ? spec.startThrottle : C.START_THROTTLE);
    this.vy = 0;
    this.onGround = false;
    this.stalled = false;
    this.fuel = 1.0;
    this.health = 100.0; // structural integrity; 0 means shot down
    this.spinTime = 0; // time left in a barrel roll, seconds
    this.spinTotal = 1;
    this.spinDir = 1;
    this.spinBase = 0;
    this.spinDodge = false;
    this._hvx = 0;
    this._hvz = 0;
    this.yawRate = 0;
    this.speedCmd = 0;
    this.gearDown = this.vehicleType === 'apache';
    this.parkingBrake = apache;
  }

  /** Q/E: a full 360° barrel roll about the nose, with a sideways drift. */
  barrelRoll(dir, dodge = false) {
    if (this.vehicleType === 'apache') return false; // helicopter: no barrel roll
    if (this.onGround || this.spinTime > 0) return false;
    this.spinTotal = dodge ? C.BARREL_DODGE_TIME : TAU / C.BARREL_ROLL_RATE;
    this.spinTime = this.spinTotal;
    this.spinDir = dir < 0 ? -1 : 1;
    this.spinBase = this.axis;
    this.spinDodge = dodge;
    return true;
  }

  get headingDeg() {
    return mod(deg(this.yaw), 360);
  }

  /** Unit vector along the nose. */
  forward() {
    const cp = Math.cos(this.pitch);
    return [Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp];
  }

  velocity() {
    if (this.vehicleType === 'apache') return [this._hvx || 0, this.vy, this._hvz || 0];
    const horizontal = this.speed * Math.cos(this.pitch);
    return [Math.sin(this.yaw) * horizontal, this.vy, Math.cos(this.yaw) * horizontal];
  }

  helicopterUpdate(dt, rollIn, pitchIn, throttleIn, groundH, groundOk, axialIn = 0, speedIn = 0) {
    const H = C.APACHE;
    const assist = SETTINGS.heliAssist !== false;
    // Collective (W/S): throttle reused as collective power 0..1
    this.throttle = clamp(this.throttle + throttleIn * 0.5 * dt, 0, 1);
    if (this.fuel <= 0) this.throttle = 0;
    if (assist && Math.abs(throttleIn) < 0.01 && !this.onGround) {
      this.throttle += (0.52 - this.throttle) * 1.2 * dt;
    }

    // Yaw pedals (A/D) - progressive smoothing
    const yawTarget = Math.abs(axialIn) > 0.01 ? axialIn * H.YAW_RATE : 0;
    const yawSmooth = yawTarget !== 0 ? 4.5 : 3.0;
    this.yawRate = (this.yawRate || 0) + (yawTarget - (this.yawRate || 0)) * Math.min(1, yawSmooth * dt);
    if (Math.abs(this.yawRate) > 0.001) this.yaw = mod(this.yaw + this.yawRate * dt, TAU);
    else { this.yawRate = 0; if (SETTINGS.autoLevel) this.yaw = mod(this.yaw, TAU); }

    // Cyclic: pitch and roll (attitude). Bank induces turn while banked; stabilize by leveling.
    const maxBank = rad(H.MAX_BANK);
    const pitchReturn = assist ? 0.8 : 1.8;
    const bankReturn = assist ? 0.9 : 2.0;
    if (Math.abs(pitchIn) > 0.01) this.pitch = clamp(this.pitch + pitchIn * H.CYCLIC_PITCH * dt, -rad(35), rad(35));
    else if (SETTINGS.autoLevel) {
      // Auto-trim: al avanzar inclina morro 5°, al retroceder eleva 5°
      const maxFwdRef = 280 / 3.6;
      const moveDir = clamp((this.speedCmd || 0) / maxFwdRef, -1, 1);
      const trimPitch = -rad(5) * moveDir;
      this.pitch += (trimPitch - this.pitch) * pitchReturn * dt;
    }
    if (Math.abs(rollIn) > 0.01) {
      this.bank = clamp(this.bank + rollIn * H.CYCLIC_ROLL * dt, -maxBank, maxBank);
    } else if (SETTINGS.autoLevel) this.bank -= this.bank * bankReturn * dt;
    // At low speed: bank gives lateral strafe, not turn. At speed: bank turns.
    const speedNow = Math.hypot(this._hvx || 0, this._hvz || 0);
    const turnFactor = clamp(speedNow / 25, 0, 1);
    if (!this.onGround) this.yaw = mod(this.yaw + Math.sin(this.bank) * H.YAW_RATE * 0.55 * dt * turnFactor, TAU);
    this.axis = 0;
    this.roll = this.bank;

    // Simple arcade physics
    const power = this.fuel > 0 ? this.throttle : 0;

    // Collective controls vertical rate (separated from forward speed)
    const hoverThrottle = 0.52;
    let targetVy = power <= 0 ? -H.DESCENT_RATE - 6
      : (this.throttle - hoverThrottle) * (this.throttle >= hoverThrottle
        ? (H.CLIMB_RATE / (1 - hoverThrottle))
        : (H.DESCENT_RATE / hoverThrottle));
    if (assist && Math.abs(throttleIn) < 0.01 && !this.onGround && power > 0) targetVy = 0;
    const vyRate = this.onGround ? 4.0 : (assist ? 3.5 : 2.8);
    this.vy += (clamp(targetVy, -H.DESCENT_RATE - 6, H.CLIMB_RATE) - this.vy) * vyRate * dt;

    // Forward speed controlled by Q/E (maintained until changed). Nose pitch moves forward/backward.
    if (!Number.isFinite(this.speedCmd)) this.speedCmd = Math.hypot(this._hvx || 0, this._hvz || 0);
    const maxFwd = 280 / 3.6; // 280 km/h
    const maxRev = -60 / 3.6; // marcha atrás
    if (Math.abs(speedIn) > 0.01) {
      this.speedCmd = clamp(this.speedCmd + speedIn * H.ACCEL * dt, maxRev, maxFwd);
    } else {
      this.speedCmd = clamp(this.speedCmd, maxRev, maxFwd); // se mantiene hasta cambiar con Q/E
    }
    if (this.fuel <= 0) this.speedCmd *= Math.max(0, 1 - 0.15 * dt);
    if (this.onGround) this.speedCmd *= Math.max(0, 1 - 1.5 * dt);

    // Nose down => forward, nose up => backward (proportional to tilt)
    const pitchFwd = -Math.sin(this.pitch) * H.MAX_SPEED * 0.45;
    const targetSpeed = clamp(this.speedCmd + pitchFwd, maxRev, maxFwd);
    const targetHx = Math.sin(this.yaw) * targetSpeed;
    const targetHz = Math.cos(this.yaw) * targetSpeed;
    // Lateral strafe from cyclic roll (hover/low speed => sideways displacement)
    const strafeFactor = 1 - turnFactor * 0.45;
    const strafeSpeed = Math.sin(this.bank) * H.MAX_SPEED * 0.20 * strafeFactor;
    const targetX = targetHx + Math.cos(this.yaw) * strafeSpeed;
    const targetZ = targetHz - Math.sin(this.yaw) * strafeSpeed;
    if (!this._hvx) this._hvx = 0;
    if (!this._hvz) this._hvz = 0;
    const follow = 1 - Math.exp(-3.5 * dt);
    this._hvx += (targetX - this._hvx) * follow;
    this._hvz += (targetZ - this._hvz) * follow;
    this.speed = Math.hypot(this._hvx, this._hvz, 0);

    this.x += this._hvx * dt;
    this.y += this.vy * dt;
    this.z += this._hvz * dt;

    // Fuel
    if (this.fuel > 0) this.fuel = Math.max(0, this.fuel - ((0.4 + 0.6 * this.throttle) / (C.FUEL_MINUTES * 60)) * dt);

    // Ground
    const minY = groundH + C.GROUND_CLEARANCE;
    const wasOnGround = this.onGround;
    this.onGround = false;
    if (this.y <= minY) {
      const hard = Math.abs(this.vy) > 8 || Math.abs(this.bank) > rad(25) || Math.abs(this.pitch) > rad(20);
      this.y = minY;
      if (this.vy < 0) this.vy = 0;
      if (hard || !groundOk) return 'crash';
      if (Math.abs(this._hvx) < 1 && Math.abs(this._hvz) < 1 && this.throttle < 0.35) {
        this.onGround = true;
        this._hvx = 0; this._hvz = 0; this.speed = 0; this.speedCmd = 0;
        this.pitch *= Math.max(0, 1 - 2.5 * dt);
        this.bank *= Math.max(0, 1 - 2.5 * dt);
        return wasOnGround ? null : 'landed';
      }
      // Rolling/sliding on ground: damp horizontal movement
      this._hvx *= Math.max(0, 1 - 1.5 * dt);
      this._hvz *= Math.max(0, 1 - 1.5 * dt);
      this.speedCmd *= Math.max(0, 1 - 1.5 * dt);
    }
    return null;
  }

  /** Advance the flight model. Returns "crash", "landed" or null. */
  update(dt, rollIn, pitchIn, throttleIn, groundH, groundOk, axialIn = 0, speedIn = 0) {
    if (SETTINGS.invertPitch) pitchIn = -pitchIn;
    const ks = 2 ** ((SETTINGS.keySens - 50) / 58); // keyboard sensitivity, same curve as free-xwing
    rollIn *= ks;
    pitchIn *= ks;
    axialIn *= ks;
    speedIn *= ks;
    if (this.vehicleType === 'apache') return this.helicopterUpdate(dt, rollIn, pitchIn, throttleIn, groundH, groundOk, axialIn, speedIn);
    const spec = this.spec || (typeof VEHICLE_SPECS!=='undefined' && VEHICLE_SPECS.a10) || null;
    this.throttle = clamp(this.throttle + throttleIn * ((spec&&spec.throttleRate)||C.THROTTLE_RATE) * dt, 0, 1);

    // Arrows bank and turn. A/D roll the plane about its nose without turning. Q/E is a barrel roll.
    const maxRoll = rad(C.MAX_ROLL);
    const spinning = this.spinTime > 0;
    if (this.onGround) {
      this.bank *= Math.max(0, 1 - 6 * dt);
      this.axis *= Math.max(0, 1 - 6 * dt);
      this.spinTime = 0;
    } else if (spinning) {
      this.spinTime = Math.max(0, this.spinTime - dt);
      const p = 1 - this.spinTime / this.spinTotal;
      const ease = p * p * (3 - 2 * p); // smooth start and end of the roll
      this.axis = this.spinBase + this.spinDir * TAU * ease;
      if (this.spinDodge) {
        const lat = this.spinDir * C.BARREL_DODGE_SPEED * Math.sin(Math.PI * p);
        this.x += Math.cos(this.yaw) * lat * dt;
        this.z -= Math.sin(this.yaw) * lat * dt;
      }
      if (this.spinTime <= 1e-9) {
        this.spinTime = 0;
        this.axis = this.spinBase;
      }
    } else {
      if (rollIn) this.bank += rollIn * ((spec&&spec.rollRate)||C.ROLL_RATE) * dt;
      else if (SETTINGS.autoLevel) this.bank -= this.bank * 1.3 * dt;
      this.bank = clamp(this.bank, -maxRoll, maxRoll);
      if (axialIn) this.axis += axialIn * C.AXIAL_ROLL_RATE * dt;
      else if (SETTINGS.autoLevel) {
        this.axis = mod(this.axis + Math.PI, TAU) - Math.PI;
        this.axis -= this.axis * 1.3 * dt;
      }
      this.axis = mod(this.axis + Math.PI, TAU) - Math.PI;
    }
    this.roll = this.bank + this.axis;

    // Pitch: no stop at the vertical, so a held key flies a complete loop; near level it settles.
    const pDelta = pitchIn ? pitchIn * ((spec&&spec.pitchRate)||C.PITCH_RATE) * dt : 0;
    // When canonicalized upside-down (over top of loop), pitch control is inverted.
    const loopInv = Math.abs(this.axis) > Math.PI * 0.5;
    const effP = (loopInv ? -pDelta : pDelta);
    if (effP) this.pitch += effP;
    this.pitch = mod(this.pitch + Math.PI, TAU) - Math.PI;
    // Past the vertical: canonicalize to keep cos(pitch)>=0 (forward flight).
    // Flip heading+roll 180° and mirror pitch so physics/camera stay sane.
    if (!this.onGround && !spinning && Math.cos(this.pitch) < 0) {
      this.yaw = mod(this.yaw + Math.PI, TAU);
      this.pitch = Math.PI - this.pitch;
      this.pitch = mod(this.pitch + Math.PI, TAU) - Math.PI;
      // flip axis by PI (properly, not via mod(x+PI,2PI)-PI which is identity)
      let ax = this.axis + Math.PI;
      ax = ((ax % TAU) + TAU) % TAU;
      if (ax > Math.PI) ax -= TAU;
      this.axis = ax;
      this.roll = this.bank + this.axis;
      // continue loop through vertical (undo pre-canonical delta, apply post-canonical)
      if (pDelta) this.pitch -= 2 * effP;
      this.pitch = clamp(this.pitch, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
    }
    if (!pitchIn && SETTINGS.autoLevel && !loopInv) {
      this.pitch -= this.pitch * 0.9 * dt;
    }
    const stallSpd = (spec&&spec.stallSpeed)||C.STALL_SPEED;
    this.stalled = this.speed < stallSpd && !this.onGround;
    // nose drops when stalled, but don't fight an intentional loop/pitch input
    if (this.stalled && !pitchIn) this.pitch -= 0.7 * dt;
    if (this.onGround) {
      // The nose can't go below the runway, and only lifts once fast enough to take off
      const canTakeOff = this.speed >= ((spec&&spec.takeoffSpeed)||C.TAKEOFF_SPEED) && (this.gearDown || this.vehicleType === 'apache');
      this.pitch = canTakeOff ? clamp(this.pitch, 0, rad(45)) : 0;
    }

    // Speed: the engine pulls toward a target, climbing costs speed and diving gains it
    if (this.fuel > 0) {
      this.fuel = Math.max(0, this.fuel - ((0.35 + 0.65 * this.throttle) / (C.FUEL_MINUTES * 60)) * dt);
    }
    let power = this.fuel > 0 ? this.throttle : 0;
    if (this.health < C.PLANE_DAMAGED) power *= 0.75; // a damaged engine can't give full thrust
    const topSpeed = (spec && spec.maxSpeed) || C.MAX_SPEED;
    // Proportional: throttle 50% -> target 50% of max speed
    const target = power * topSpeed;
    const response = this.onGround ? C.GROUND_ENGINE_RESPONSE : C.ENGINE_RESPONSE;
    // Thrust and drag are limited, so a steep climb bleeds speed like in a real A-10
    const engine = clamp((target - this.speed) * response, -C.ENGINE_MAX_DECEL, C.ENGINE_MAX_ACCEL);
    let gravityDrag = GRAVITY * Math.sin(this.pitch);
    // arcade assist: allow loops when player keeps pulling
    if (pitchIn && Math.abs(pitchIn) > 0.01 && !this.onGround) gravityDrag *= 0.45;
    let accel = engine - gravityDrag;
    if (this.onGround) {
      const rolling = 0.8;
      const brakes = this.parkingBrake ? 10.0 : (this.throttle < 0.15 ? 1.2 : 0);
      accel -= rolling + brakes;
    }
    const low = this.onGround ? 0 : ((spec&&spec.minSpeed)||C.MIN_SPEED);
    this.speed = clamp(this.speed + accel * dt, low, ((spec&&spec.maxSpeed)||C.MAX_SPEED));

    // Turning: banked wings turn the plane; on the ground the arrows steer
    if (this.onGround) this.yaw += rollIn * 0.6 * dt;
    else if (!spinning) this.yaw += ((GRAVITY * Math.tan(this.bank)) / Math.max(this.speed, 15)) * C.TURN_GAIN * dt;
    this.yaw = mod(this.yaw, TAU);

    // Vertical speed: along the nose, minus height lost in steep turns and when too slow
    const stallRef = (spec&&spec.stallSpeed)||C.STALL_SPEED;
    let lift = clamp((this.speed - stallRef * 0.6) / Math.max(1, stallRef * 0.4), 0, 1);
    // allow intentional loops: don't punish an active pitch maneuver as hard
    if (pitchIn && Math.abs(pitchIn) > 0.01) lift = Math.max(lift, 0.55);
    this.vy = this.speed * Math.sin(this.pitch) - (1 - Math.cos(this.bank)) * 9 - (1 - lift) * 12;
    const horizontal = this.speed * Math.cos(this.pitch);
    this.x += Math.sin(this.yaw) * horizontal * dt;
    this.z += Math.cos(this.yaw) * horizontal * dt;
    this.y += this.vy * dt;

    return this.touchGround(groundH, groundOk);
  }

  touchGround(groundH, groundOk) {
    const floor = groundH + C.GROUND_CLEARANCE;
    if (this.y > floor) {
      this.onGround = false;
      return null;
    }
    if (!groundOk) return "crash";
    if (this.onGround) {
      this.y = floor;
      this.vy = 0;
      return null;
    }
    const gentle = this.vy > -C.LANDING_MAX_SINK && Math.abs(deg(this.roll)) < C.LANDING_MAX_ROLL;
    const gearOk = this.gearDown || this.vehicleType === 'apache';
    if (!gentle || !gearOk) return "crash";
    this.onGround = true;
    this.y = floor;
    this.vy = 0;
    this.pitch = Math.max(0, this.pitch);
    return "landed";
  }

  sprite(light) {
    const white = !light || (light[0] === 255 && light[1] === 255 && light[2] === 255);
    const key = this.stores.map((s) => (s ? 1 : 0)).join("") + (white ? "" : light.join(","));
    let img = this.sprites.get(key);
    if (!img) {
      if (this.sprites.size > 64) this.sprites.clear();
      img = drawSprite(this.stores);
      if (!white) {
        // Darken it for dusk or night, keeping its outline
        const tinted = makeCanvas(SPRITE_W, SPRITE_H);
        const t = tinted.getContext("2d");
        t.drawImage(img, 0, 0);
        t.globalCompositeOperation = "multiply";
        t.fillStyle = css(light);
        t.fillRect(0, 0, SPRITE_W, SPRITE_H);
        t.globalCompositeOperation = "destination-in";
        t.drawImage(img, 0, 0);
        img = tinted;
      }
      this.sprites.set(key, img);
    }
    return img;
  }

  /** Draw the plane; `light` (r, g, b 0..255) darkens it for dusk or night. */
  draw(ctx, cam, light = null) {
    const p = cam.project(this.x, this.y, this.z);
    if (!p) return null;
    const [[sx, sy], depth] = p;
    const scale = (cam.focal * C.WINGSPAN) / depth / SPRITE_SPAN_PX;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(this.roll - cam.roll);
    ctx.scale(scale, scale);
    ctx.drawImage(this.sprite(light), -SPRITE_W / 2, -SPRITE_H / 2);
    ctx.restore();
    if (light && light[0] + light[1] + light[2] < 450) {
      // In the dark only the navigation lights stand out: red on the left wing, green on the right
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      for (const [side, color] of [[-1, "rgb(255,60,50)"], [1, "rgb(60,255,110)"]]) {
        const tip = cam.project(this.x + rx * 8.7 * Math.cos(this.roll) * side,
          this.y - Math.sin(this.roll) * 8.7 * side,
          this.z + rz * 8.7 * Math.cos(this.roll) * side);
        if (tip) fillCircle(ctx, color, tip[0], Math.max(2, (cam.focal * 0.35) / tip[1]));
      }
    }
    return [sx, sy];
  }
}

/**
 * An A-10 Thunderbolt II seen from behind. Straight low wing with drooped tips, two big
 * engines high on the rear fuselage, an H-tail, landing-gear pods and stores under the wings.
 */
function drawSprite(loaded) {
  const canvas = makeCanvas(SPRITE_W, SPRITE_H);
  const g = canvas.getContext("2d");
  const cx = 160, cy = 84;
  const body = css([118, 124, 130]);
  const wing = css([134, 140, 146]);
  const dark = css([84, 88, 95]);
  const line = css([58, 62, 68]);
  const exhaust = css([30, 30, 34]);
  const stores = css([96, 102, 84]);
  const shape = (color, pts) => {
    fillPoly(g, color, pts);
    strokePoly(g, line, pts, 1);
  };
  const disc = (color, p, r, outline) => {
    fillCircle(g, color, p, r);
    if (outline) ringCircle(g, line, p, r, 1);
  };

  const wingBottom = (dx) => {
    const d = Math.abs(dx);
    return d <= 52 ? cy + 12 : cy + 12 - ((d - 52) / 92) * 7;
  };

  // Wing: flat centre section, outer panels with dihedral, drooped tips
  shape(wing, [[cx - 144, cy - 2], [cx - 52, cy + 5], [cx + 52, cy + 5], [cx + 144, cy - 2],
    [cx + 144, cy + 5], [cx + 52, cy + 12], [cx - 52, cy + 12], [cx - 144, cy + 5]]);
  for (const side of [-1, 1]) {
    shape(wing, [[cx + side * 144, cy - 2], [cx + side * 144, cy + 5], [cx + side * 151, cy + 9], [cx + side * 151, cy + 3]]);
  }

  // Stores on the pylons: a bomb inboard, a Maverick in the middle, a rocket pod outboard.
  [-1, 1].forEach((side, sIndex) => {
    [68, 90, 114].forEach((dx, k) => {
      const top = wingBottom(dx);
      const x = cx + side * dx;
      drawLine(g, dark, [x, top], [x, top + 5], 2);
      if (!loaded[sIndex * 3 + k]) return;
      if (k === 0) { // Mk-82 bomb: fat olive body
        disc(stores, [x, top + 10], 6, true);
      } else if (k === 1) { // Maverick: slim, light, with fins
        drawLine(g, line, [x - 6, top + 9], [x + 6, top + 9], 1);
        drawLine(g, line, [x, top + 3], [x, top + 15], 1);
        disc(css([205, 208, 200]), [x, top + 9], 4);
      } else { // Hydra pod: tubes seen from behind
        disc(css([120, 124, 112]), [x, top + 10], 6);
        for (const [ox, oy] of [[-2, -2], [2, -2], [-2, 2], [2, 2], [0, 0]]) disc(css([40, 40, 40]), [x + ox, top + 10 + oy], 1);
      }
    });
    g.beginPath();
    g.ellipse(cx + side * 44, cy + 15, 8, 6, 0, 0, TAU);
    g.fillStyle = dark;
    g.fill();
  });

  // Cockpit canopy peeking over the fuselage, far ahead
  disc(css([70, 85, 100]), [cx, cy - 18], 7, true);

  // Fuselage, slightly taller than wide
  g.beginPath();
  g.ellipse(cx, cy, 15, 19, 0, 0, TAU);
  g.fillStyle = body;
  g.fill();
  g.strokeStyle = line;
  g.lineWidth = 1;
  g.stroke();

  // Engines on pylons above the rear fuselage
  for (const side of [-1, 1]) {
    const ex = cx + side * 34, ey = cy - 26;
    fillPoly(g, dark, [[cx + side * 8, cy - 14], [cx + side * 14, cy - 18], [ex, ey + 8], [ex - side * 6, ey + 12]]);
    disc(body, [ex, ey], 15, true);
    disc(exhaust, [ex, ey], 10);
    disc(dark, [ex, ey], 4);
  }

  // H-tail: horizontal stabilizer with a fin at each end, closest to the camera
  shape(wing, [[cx - 54, cy - 12], [cx + 54, cy - 12], [cx + 54, cy - 8], [cx - 54, cy - 8]]);
  for (const side of [-1, 1]) {
    const x = cx + side * 54;
    shape(body, [[x - 3, cy + 2], [x - 3, cy - 42], [x, cy - 47], [x + 3, cy - 42], [x + 3, cy + 2]]);
  }

  fillCircle(g, css([225, 60, 50]), [cx - 150, cy + 5], 3); // left navigation light
  fillCircle(g, css([60, 220, 90]), [cx + 150, cy + 5], 3); // right navigation light
  return canvas;
}
