"use strict";
// Things that stand on the ground: scenery and the targets you can destroy.
// `y` is always the height of the ground under the object.

class Tree {
  constructor(x, y, z, height, radius, color, pine) {
    this.kind = "tree";
    this.x = x; this.y = y; this.z = z;
    this.height = height; this.radius = radius; this.color = color; this.pine = pine;
    this.alive = true;
    this.hp = 2;
    this.burn = 0;
    this.points = 5;
    this.name = "árbol";
  }
  get center() { return [this.x, this.y + this.height * 0.5, this.z]; }
  contains(x, y, z, margin = 0) {
    return Math.hypot(x - this.x, z - this.z) < this.radius + margin
      && this.y - margin <= y && y <= this.y + this.height + margin;
  }
  blocks(x, y, z) {
    return this.alive && y < this.y + this.height && Math.hypot(x - this.x, z - this.z) < this.radius * 0.8;
  }
  damage(amount) {
    if (!this.alive) return false;
    this.hp -= amount;
    if (this.hp <= 0) { this.alive = false; this.burn = 10.0; return true; }
    return false;
  }
}

class House {
  constructor(x, y, z, halfLen, halfWid, height, roof, wallColor, roofColor, alongX) {
    this.kind = "house";
    this.x = x; this.y = y; this.z = z;
    this.halfLen = halfLen; this.halfWid = halfWid; this.height = height; this.roof = roof;
    this.wallColor = wallColor; this.roofColor = roofColor; this.alongX = alongX;
    this.alive = true;
    this.hp = 8;
    this.burn = 0;
    this.points = 20;
    this.name = "casa";
    this.radius = Math.max(halfLen, halfWid);
  }
  get center() { return [this.x, this.y + (this.height + this.roof * 0.4) * 0.5, this.z]; }
  contains(x, y, z, margin = 0) {
    const hx = (this.alongX ? this.halfLen : this.halfWid) + margin;
    const hz = (this.alongX ? this.halfWid : this.halfLen) + margin;
    return Math.abs(x - this.x) < hx && Math.abs(z - this.z) < hz && y >= this.y - margin && y <= this.y + this.height + this.roof * 0.6 + margin;
  }
  blocks(x, y, z) {
    if (!this.alive) return false;
    const hx = this.alongX ? this.halfLen : this.halfWid;
    const hz = this.alongX ? this.halfWid : this.halfLen;
    return Math.abs(x - this.x) < hx && Math.abs(z - this.z) < hz && y < this.y + this.height + this.roof * 0.6;
  }
  damage(amount) {
    if (!this.alive) return false;
    this.hp -= amount;
    if (this.hp <= 0) { this.alive = false; this.burn = 18.0; return true; }
    return false;
  }
}

class Cloud {
  constructor(x, y, z, puffs) {
    this.kind = "cloud";
    this.x = x; this.y = y; this.z = z; this.puffs = puffs;
  }
  blocks() {
    return false;
  }
}

// kind: [hit points, score, name shown on the HUD]
const TARGET_SPECS = {
  storage: [14, 150, "depósito de crudo"],
  column: [16, 200, "columna de destilación"],
  flare: [8, 100, "antorcha"],
  derrick: [10, 120, "torre de petróleo"],
  vehicle: [6, 100, "tanque"],
  tower: [10, 150, "torre de radio"],
  radar: [10, 180, "radar"],
  depot: [8, 80, "depósito de combustible"],
  aaa: [12, 250, "antiaéreo"],
  sam: [10, 300, "lanzador SAM"],
  ship: [20, 220, "barco"],
  bandit: [12, 500, "caza enemigo"],
  mig21:  [9,  420, "MiG-21 Fishbed"],
  mig29:  [11, 480, "MiG-29 Fulcrum"],
  su27:   [14, 560, "Su-27 Flanker"],
};

const DEFENSES = ["aaa", "sam"];
const isDefense = (kind) => kind === "aaa" || kind === "sam";

/** A destructible object. Its size is a cylinder (radius, height) for hits and collisions. */
class Target {
  constructor(kind, x, y, z, radius, height, color, alongX = true) {
    this.kind = kind;
    this.x = x; this.y = y; this.z = z;
    this.radius = radius; this.height = height;
    this.color = color;
    this.alongX = alongX;
    [this.hp, this.points, this.name] = TARGET_SPECS[kind];
    this.alive = true;
    this.burn = 0; // seconds of fire left after being destroyed
    // Air defences only: where the guns point, and their firing rhythm
    this.aimYaw = 0;
    this.reload = 0;
    this.burst = 0;
    // Ground vehicles: patrol route and light fire
    this.route = null;
    this.routeIndex = 0;
    this.moveSpeed = 0;
    this.fireCooldown = 1 + Math.random() * 2;
  }

  get center() {
    return [this.x, this.y + this.height * 0.5, this.z];
  }

  contains(x, y, z, margin = 0) {
    return Math.hypot(x - this.x, z - this.z) < this.radius + margin
      && this.y - margin <= y && y <= this.y + this.height + margin;
  }

  blocks(x, y, z) {
    return this.alive && this.contains(x, y, z);
  }

  /** Move along a patrol route (ground vehicles / air bandits). */
  updateMove(dt, world, player = null) {
    if (!this.alive || this.moveSpeed <= 0) return;
    if (this.kind === 'bandit' || this.kind === 'mig21' || this.kind === 'mig29' || this.kind === 'su27') {
      // simple air combat AI: pursue player when known, else orbit
      const hasPlayer = player && isFinite(player.x);
      if (hasPlayer) {
        const dx = player.x - this.x, dy = (player.y - this.y), dz = player.z - this.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const desiredYaw = Math.atan2(dx, dz);
        let dyaw = mod(desiredYaw - (this.aimYaw || 0) + Math.PI, TAU) - Math.PI;
        const maxTurn = (this.kind === 'mig21' ? 1.0 : this.kind === 'su27' ? 0.75 : 0.9) * dt;
        this.aimYaw = (this.aimYaw || 0) + clamp(dyaw, -maxTurn, maxTurn);
        // keep some distance; don't ram
        const desiredDist = 450;
        const speedMul = dist < desiredDist ? 0.85 : 1.0;
        const spd = (this.moveSpeed || 150) * speedMul;
        this.x += Math.sin(this.aimYaw) * spd * dt;
        this.z += Math.cos(this.aimYaw) * spd * dt;
        const targetY = clamp(player.y + 30 + (this._angle||0)*0, 180, 5000);
        this.y += clamp(targetY - this.y, -55 * dt, 55 * dt);
        this._aiDist = dist;
        this._aiDyaw = dyaw;
      } else {
        this._angle = (this._angle || 0) + (this.moveSpeed / Math.max(200, this.routeRadius || 800)) * dt;
        const r = this.routeRadius || 800;
        const cx = this.routeCenter ? this.routeCenter[0] : this.x;
        const cz = this.routeCenter ? this.routeCenter[1] : this.z;
        this.x = cx + Math.cos(this._angle) * r;
        this.z = cz + Math.sin(this._angle) * r;
        this.aimYaw = Math.atan2(-Math.sin(this._angle), Math.cos(this._angle));
        this.y = this.baseAlt || 450;
      }
      return;
    }
    if (!this.route || this.route.length < 2) return;
    const [tx, tz] = this.route[this.routeIndex];
    const dx = tx - this.x;
    const dz = tz - this.z;
    const dist = Math.hypot(dx, dz);
    const step = this.moveSpeed * dt;
    if (dist <= step || dist < 0.5) {
      this.x = tx; this.z = tz;
      this.routeIndex = (this.routeIndex + 1) % this.route.length;
      const [nx, nz] = this.route[this.routeIndex];
      this.aimYaw = Math.atan2(nx - this.x, nz - this.z);
    } else {
      this.x += (dx / dist) * step;
      this.z += (dz / dist) * step;
      this.aimYaw = Math.atan2(dx, dz);
    }
    this.y = this.kind === 'ship' ? 0 : world.height(this.x, this.z);
  }

  /** Apply damage. Returns true if this destroyed the target. */
  damage(amount) {
    if (!this.alive) return false;
    this.hp -= amount;
    if (this.hp <= 0) {
      this.alive = false;
      this.burn = 25.0;
      return true;
    }
    return false;
  }
}

/** A paved strip running north-south, centred on (x, z) at height y. */
class Runway {
  constructor(x, y, z, length, width) {
    this.x = x; this.y = y; this.z = z;
    this.length = length; this.width = width;
  }
  contains(x, z, pad = 0) {
    return Math.abs(x - this.x) <= this.width / 2 + pad && Math.abs(z - this.z) <= this.length / 2 + pad;
  }
  /** Horizontal distance from (x, z) to the strip grown by `pad`; 0 inside it. */
  distance(x, z, pad = 0) {
    const dx = Math.max(0, Math.abs(x - this.x) - this.width / 2 - pad);
    const dz = Math.max(0, Math.abs(z - this.z) - this.length / 2 - pad);
    return Math.hypot(dx, dz);
  }
}
