"use strict";
// Endless procedural world for one scenario, with a runway and a fixed set of targets.
// The ground is a grid of square tiles with a height at every corner. Each tile's look and
// scenery come from a hash of its coordinates, so the world is the same every time you fly
// over it and only a cache of recently seen tiles is kept.

const RUNWAY_PAD = 30; // m of cleared, level ground around the strip
const RUNWAY_BLEND = 150; // m over which the levelled ground blends back into the terrain

const gridKey = (i, j) => (i + 0x100000) * 0x200000 + (j + 0x100000);

class Tile {
  constructor(kind, color, objects, heights, size) {
    this.kind = kind;
    this.color = color;
    this.lit = lit(color, heights, size); // shaded by slope, as drawn
    this.objects = objects;
    this.heights = heights; // corners: (i, j), (i+1, j), (i+1, j+1), (i, j+1)
  }
}

class World {
  constructor(scenario, mission = 1, level = null) {
    this.sc = scenario;
    this.level = level || DIFFICULTIES.normal;
    this.look = new Look(scenario); // the game replaces it to match the time of day and weather
    this.size = scenario.tile;
    this.tiles = new Map();
    this.cornerHeights = new Map();
    this.runway = this.placeRunway();
    this.helipad = this.placeHelipad();
    this.startMission(mission);
  }

  /** Place a new set of targets; each mission puts them in different spots. */
  startMission(mission) {
    this.mission = mission;
    const rng = new RNG(C.SEED + this.sc.key.length * 7 + mission * 1009);
    this.targets = this.sc.placeTargets(this, rng, mission);
  }

  // --- Terrain ---

  corner(i, j) {
    const key = gridKey(i, j);
    let h = this.cornerHeights.get(key);
    if (h === undefined) {
      if (this.cornerHeights.size > 80000) this.cornerHeights.clear();
      const x = i * this.size, z = j * this.size;
      h = this.sc.height(x, z);
      // Level the ground under and around the runway
      const t = smoothstep(0, RUNWAY_BLEND, this.runway.distance(x, z, RUNWAY_PAD));
      h = this.runway.y + (h - this.runway.y) * t;
      // Level ground under helipad
      if (this.helipad) {
        const th = smoothstep(0, 35, Math.max(0, this.helipad.distance(x, z) - 20));
        h = this.helipad.y + (h - this.helipad.y) * th;
      }
      this.cornerHeights.set(key, h);
    }
    return h;
  }

  /** Ground height, interpolated from the tile corners exactly as it is drawn. */
  height(x, z) {
    const fx = x / this.size, fz = z / this.size;
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const h00 = this.corner(i, j), h10 = this.corner(i + 1, j);
    const h01 = this.corner(i, j + 1), h11 = this.corner(i + 1, j + 1);
    return (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;
  }

  slope(x, z) {
    const h = this.tileAt(x, z).heights;
    return (Math.max(...h) - Math.min(...h)) / this.size;
  }

  placeHelipad() {
    const rw = this.runway;
    const x = rw.x + rw.width / 2 + 55;
    const z = rw.z - rw.length / 2 + 160;
    return { x, y: rw.y, z, radius: 18,
      contains(px, pz, margin = 0) { return Math.hypot(px - this.x, pz - this.z) <= this.radius + margin; },
      distance(px, pz) { return Math.hypot(px - this.x, pz - this.z); }
    };
  }

  /** The nearest spot to the origin where the whole strip fits on suitable ground. */
  placeRunway() {
    const halfL = C.RUNWAY_LENGTH / 2 + RUNWAY_PAD;
    const halfW = C.RUNWAY_WIDTH / 2 + RUNWAY_PAD;
    const samples = [];
    for (let dz = -Math.trunc(halfL); dz <= Math.trunc(halfL); dz += 50) {
      for (const dx of [-halfW, 0, halfW]) samples.push([dx, dz]);
    }
    for (let k = 0; k < 3000; k++) {
      const angle = k * 2.4, dist = 60 * Math.sqrt(k);
      const x = Math.cos(angle) * dist, z = Math.sin(angle) * dist;
      if (samples.every(([dx, dz]) => this.sc.runwayOk(x + dx, z + dz))) {
        let sum = 0;
        for (const [dx, dz] of samples) sum += this.sc.height(x + dx, z + dz);
        return new Runway(x, sum / samples.length, z, C.RUNWAY_LENGTH, C.RUNWAY_WIDTH);
      }
    }
    // Fallback: place at origin
    const y = this.sc.height(0, 0);
    return new Runway(0, y, 0, C.RUNWAY_LENGTH, C.RUNWAY_WIDTH);
  }

  // --- Tiles ---

  tile(i, j) {
    const key = gridKey(i, j);
    let tile = this.tiles.get(key);
    if (tile === undefined) {
      if (this.tiles.size > 40000) this.tiles.clear();
      tile = this.makeTile(i, j);
      this.tiles.set(key, tile);
    }
    return tile;
  }

  tileAt(x, z) {
    return this.tile(Math.floor(x / this.size), Math.floor(z / this.size));
  }

  kindAt(x, z) {
    return this.tileAt(x, z).kind;
  }

  makeTile(i, j) {
    const rng = new RNG(hash01(i, j, 7) * 4294967296);
    const heights = [this.corner(i, j), this.corner(i + 1, j), this.corner(i + 1, j + 1), this.corner(i, j + 1)];
    const [kind, color] = this.sc.style(i, j, heights, rng);
    let objects = this.sc.decorate(i, j, kind, rng, (x, z) => this.height(x, z));
    // Nothing may stand on or right beside the runway
    objects = objects.filter((o) => o.kind === "cloud" || !this.runway.contains(o.x, o.z, RUNWAY_PAD));
    return new Tile(kind, color, objects, heights, this.size);
  }

  // --- Targets ---

  /** Targets (alive or not) within `radius` metres horizontally. */
  targetsNear(x, z, radius) {
    return this.targets.filter((t) => Math.hypot(t.x - x, t.z - z) <= radius);
  }

  /** Destructible scenery objects (trees/houses) within radius. */
  sceneryNear(x, z, radius) {
    const out = [];
    const ti = Math.floor(x / this.size), tj = Math.floor(z / this.size);
    for (let i = ti - 2; i <= ti + 2; i++) {
      for (let j = tj - 2; j <= tj + 2; j++) {
        for (const obj of this.tile(i, j).objects) {
          if (!obj.alive || obj.kind === 'cloud') continue;
          if (Math.hypot(obj.x - x, obj.z - z) <= radius) out.push(obj);
        }
      }
    }
    return out;
  }

  /** All destructible things (targets + scenery) within radius. */
  destructiblesNear(x, z, radius) {
    return this.targetsNear(x, z, radius).concat(this.sceneryNear(x, z, radius));
  }

  get targetsLeft() {
    let n = 0;
    for (const t of this.targets) if (t.alive) n++;
    return n;
  }

  // --- Collisions ---

  /** True when a point is under the ground or inside a tree, house or standing target. */
  collides(x, y, z) {
    if (y < this.height(x, z)) return true;
    const ti = Math.floor(x / this.size), tj = Math.floor(z / this.size);
    for (let i = ti - 1; i <= ti + 1; i++) {
      for (let j = tj - 1; j <= tj + 1; j++) {
        for (const obj of this.tile(i, j).objects) if (obj.blocks(x, y, z)) return true;
      }
    }
    return this.targetsNear(x, z, 40).some((t) => t.blocks(x, y, z));
  }
}
