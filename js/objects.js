"use strict";
// Things that stand on the ground: scenery and the targets you can destroy.
// `y` is always the height of the ground under the object.

class Tree {
  constructor(x, y, z, height, radius, color, pine) {
    this.kind = "tree";
    this.x = x; this.y = y; this.z = z;
    this.height = height; this.radius = radius; this.color = color; this.pine = pine;
  }
  blocks(x, y, z) {
    return y < this.y + this.height && Math.hypot(x - this.x, z - this.z) < this.radius * 0.8;
  }
}

class House {
  constructor(x, y, z, halfLen, halfWid, height, roof, wallColor, roofColor, alongX) {
    this.kind = "house";
    this.x = x; this.y = y; this.z = z;
    this.halfLen = halfLen; this.halfWid = halfWid; this.height = height; this.roof = roof;
    this.wallColor = wallColor; this.roofColor = roofColor; this.alongX = alongX;
  }
  blocks(x, y, z) {
    const hx = this.alongX ? this.halfLen : this.halfWid;
    const hz = this.alongX ? this.halfWid : this.halfLen;
    return Math.abs(x - this.x) < hx && Math.abs(z - this.z) < hz && y < this.y + this.height + this.roof * 0.6;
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
  vehicle: [6, 100, "vehículo"],
  tower: [10, 150, "torre de radio"],
  radar: [10, 180, "radar"],
  depot: [8, 80, "depósito de combustible"],
  aaa: [12, 250, "antiaéreo"],
  sam: [10, 300, "lanzador SAM"],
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
