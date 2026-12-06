"use strict";
// The three worlds: green farmland, desert oil fields and a canyon maze.
// Each scenario decides the terrain height, how each ground tile looks, the scenery on it,
// where its runway can go and where its ten targets stand.

const TREE_GREENS = [[40, 100, 45], [55, 115, 50], [35, 85, 40]];
const OLIVE = [92, 100, 62];
const SILVER = [205, 208, 212];
const VEHICLE_COLORS = [OLIVE, [110, 104, 80], [84, 92, 70]];

class Scenario {
  constructor() {
    this.key = "";
    this.name = "";
    this.description = "";
    this.tile = 80; // m per ground tile
    this.viewTiles = 16; // radius of the visible ground grid, in tiles
    this.fogStart = 350;
    this.startAltitude = 250;
    this.cloudBase = 260;
    this.skyTop = [70, 130, 210];
    this.haze = [190, 210, 228];
    this.mountain = [110, 130, 160];
    this.mountainScale = 1.0;
    this.water = [60, 115, 175];
    // Objective groups [kind, how many targets, where], in order of priority
    this.groups = [];
    this.defenses = [["aaa", "guard"], ["sam", "guard"], ["aaa", "guard"], ["aaa", "guard"], ["sam", "guard"],
      ["aaa", "guard"]];
  }

  /** Radius of the visible ground grid, in tiles. */
  get radius() {
    return Math.max(6, Math.round(this.viewTiles * Scenario.viewScale));
  }

  get far() {
    return this.radius * this.tile * 0.92;
  }

  height() {
    return 0;
  }

  decorate() {
    return [];
  }

  runwayOk() {
    return true;
  }

  /** Whether a target group can stand here. `where` is the group's placement hint. */
  spotOk(world, x, z) {
    return world.kindAt(x, z) !== "water" && world.slope(x, z) < 0.2;
  }

  // --- Targets ---

  /** A mission's targets around the runway: more air defences each mission, ten objectives in all. */
  placeTargets(world, rng, mission = 1) {
    const level = world.level;
    const defenseCount = Math.min(level.defenses + mission, level.max_defenses, this.defenses.length);
    let room = C.TARGETS - defenseCount;
    const plan = [];
    for (const [kind, n, where] of this.groups) {
      const count = Math.min(n, room);
      if (count > 0) {
        plan.push([kind, count, where]);
        room -= count;
      }
    }
    for (const [kind, where] of this.defenses.slice(0, defenseCount)) plan.push([kind, 1, where]);
    const targets = [], taken = [];
    for (const [kind, count, where] of plan) {
      const spot = this.findSpot(world, rng, kind, where, taken);
      if (spot === null) continue;
      taken.push(spot);
      targets.push(...this.build(kind, count, rng, spot[0], spot[1], (x, z) => world.height(x, z)));
    }
    return targets;
  }

  /** A free spot for a group. "guard" groups (air defences) go near one already placed. */
  findSpot(world, rng, kind, where, taken) {
    const rw = world.runway;
    const clear = isDefense(kind) ? C.DEFENSE_MIN_RUNWAY : 0;
    const [near, far] = C.TARGET_DISTANCE;
    for (let attempt = 0; attempt < 900; attempt++) {
      if (where === "guard" && taken.length && attempt < 600) {
        const [gx, gz] = rng.choice(taken);
        const angle = rng.uniform(0, TAU), dist = rng.uniform(150, 350);
        const x = gx + Math.sin(angle) * dist, z = gz + Math.cos(angle) * dist;
        if (rw.distance(x, z) >= clear && this.spotOk(world, x, z, where)
          && taken.every(([tx, tz]) => Math.hypot(x - tx, z - tz) > 100)) {
          return [x, z];
        }
        continue;
      }
      const angle = rng.uniform(0, TAU);
      const dist = rng.uniform(Math.max(near, clear), Math.max(far, clear + 1500));
      const x = rw.x + Math.sin(angle) * dist, z = rw.z + Math.cos(angle) * dist;
      if (rw.distance(x, z) >= clear && taken.every(([tx, tz]) => Math.hypot(x - tx, z - tz) > 600)
        && this.spotOk(world, x, z, where)) {
        return [x, z];
      }
    }
    return null;
  }

  build(kind, count, rng, x, z, ground) {
    if (kind === "convoy") {
      const alongX = rng.random() < 0.5;
      const dx = alongX ? 14 : 0, dz = alongX ? 0 : 14;
      const out = [];
      for (let k = 0; k < count; k++) {
        const vx = x + dx * k, vz = z + dz * k;
        const v = new Target("vehicle", vx, ground(vx, vz), vz, 4.0, 3.2,
          rng.choice(VEHICLE_COLORS), alongX);
        const travel = 120 + rng.uniform(0, 80);
        const ax = alongX ? 1 : 0, az = alongX ? 0 : 1;
        v.route = [[vx - ax * travel, vz - az * travel], [vx + ax * travel, vz + az * travel]];
        v.routeIndex = rng.random() < 0.5 ? 0 : 1;
        v.moveSpeed = 7 + rng.uniform(0, 4); // m/s
        const [tx0, tz0] = v.route[v.routeIndex];
        v.aimYaw = Math.atan2(tx0 - vx, tz0 - vz);
        out.push(v);
      }
      return out;
    }
    if (kind === "depot") {
      const out = [];
      for (let k = 0; k < count; k++) {
        const px = x + (k % 2) * 14, pz = z + Math.floor(k / 2) * 14;
        out.push(new Target("depot", px, ground(px, pz), pz, 4.5, 5.5, OLIVE));
      }
      return out;
    }
    if (kind === "tower" || kind === "derrick") {
      const out = [];
      for (let k = 0; k < count; k++) {
        const ox = rng.uniform(-60, 60), oz = rng.uniform(-60, 60);
        const px = x + (k > 0 ? ox : 0), pz = z + (k > 0 ? oz : 0);
        const height = kind === "tower" ? rng.uniform(45, 60) : rng.uniform(26, 34);
        const color = kind === "tower" ? [70, 62, 55] : [78, 64, 52];
        out.push(new Target(kind, px, ground(px, pz), pz, 4.0, height, color));
      }
      return out;
    }
    if (kind === "radar") return [new Target("radar", x, ground(x, z), z, 5.0, 14, [200, 200, 195])];
    if (kind === "aaa") return [new Target("aaa", x, ground(x, z), z, 3.5, 3.0, [96, 98, 78])];
    if (kind === "sam") {
      return [new Target("sam", x, ground(x, z), z, 4.0, 3.2, rng.choice(VEHICLE_COLORS), rng.random() < 0.5)];
    }
    if (kind === "refinery") {
      const out = [];
      for (let k = 0; k < 3; k++) { // storage tanks in a row
        const px = x - 26 + k * 26, pz = z - 30;
        out.push(new Target("storage", px, ground(px, pz), pz, rng.uniform(9, 11), rng.uniform(10, 14), SILVER));
      }
      out.push(new Target("column", x, ground(x, z + 20), z + 20, 2.6, rng.uniform(34, 44), [180, 182, 176]));
      out.push(new Target("flare", x + 40, ground(x + 40, z + 30), z + 30, 1.4, 42, [150, 150, 150]));
      return out.slice(0, count);
    }
    if (kind === "ship") {
      const out = [];
      for (let k = 0; k < count; k++) {
        const ox = rng.uniform(-80, 80), oz = rng.uniform(-80, 80);
        const px = x + (k > 0 ? ox : 0), pz = z + (k > 0 ? oz : 0);
        const alongX = rng.random() < 0.5;
        const t = new Target("ship", px, 0, pz, 8.0, 8.5, rng.choice([[110,120,130],[90,100,110],[130,120,100]]), alongX);
        // slow patrol
        const travel = 120 + rng.uniform(0, 120);
        const ax = alongX ? 1 : 0, az = alongX ? 0 : 1;
        t.route = [[px - ax * travel, pz - az * travel], [px + ax * travel, pz + az * travel]];
        t.routeIndex = rng.random() < 0.5 ? 0 : 1;
        t.moveSpeed = 5 + rng.uniform(0, 3);
        const [tx0, tz0] = t.route[t.routeIndex];
        t.aimYaw = Math.atan2(tx0 - px, tz0 - pz);
        out.push(t);
      }
      return out;
    }
    throw new Error(kind);
  }

  // --- Shared helpers ---

  spot(i, j, rng, margin = 6) {
    const t = this.tile;
    return [i * t + rng.uniform(margin, t - margin), j * t + rng.uniform(margin, t - margin)];
  }

  tree(rng, [x, z], ground, greens = TREE_GREENS, pineChance = 0.4) {
    const pine = rng.random() < pineChance;
    const height = pine ? rng.uniform(12, 20) : rng.uniform(8, 14);
    const radius = pine ? rng.uniform(3, 4.5) : rng.uniform(3.5, 6);
    return new Tree(x, ground(x, z), z, height, radius, rng.choice(greens), pine);
  }

  cloud(rng, x, z) {
    const y = rng.uniform(this.cloudBase, this.cloudBase + 220);
    const puffs = [];
    const n = rng.randint(4, 8);
    for (let k = 0; k < n; k++) {
      puffs.push([rng.uniform(-60, 60), rng.uniform(-10, 15), rng.uniform(-40, 40), rng.uniform(22, 45)]);
    }
    return new Cloud(x, y, z, puffs);
  }
}
Scenario.viewScale = 1.0; // set from the player's view distance setting, for every scenario

class Green extends Scenario {
  constructor() {
    super();
    this.key = "green";
    this.name = "Valle verde";
    this.description = "Campos y bosques. Convoyes, depósitos y torres de radio.";
    this.groups = [["convoy", 2, null], ["convoy", 2, null], ["depot", 2, null], ["tower", 1, null], ["convoy", 2, null]];
    this.FIELDS = [[88, 140, 62], [108, 158, 70], [72, 122, 56], [186, 172, 92], [150, 122, 82], [124, 150, 64]];
    this.FOREST_FLOOR = [52, 92, 46];
    this.WALLS = [[225, 215, 195], [240, 235, 225], [205, 180, 150]];
    this.ROOFS = [[170, 70, 55], [140, 60, 50], [95, 95, 105]];
  }

  lake(i, j) {
    return noise(i / 7, j / 7, 1) < 0.27;
  }

  runwayOk(x, z) {
    return !this.lake(Math.floor(x / this.tile), Math.floor(z / this.tile));
  }

  style(i, j, heights, rng) {
    if (this.lake(i, j)) return ["water", shade(this.water, rng.uniform(0.97, 1.03))];
    if (noise(i / 5, j / 5, 2) > 0.66) return ["forest", shade(this.FOREST_FLOOR, rng.uniform(0.92, 1.08))];
    const n = this.FIELDS.length;
    const base = this.FIELDS[Math.floor(hash01(Math.floor(i / 2), Math.floor(j / 2), 3) * n) % n];
    return ["field", shade(base, rng.uniform(0.94, 1.06))];
  }

  decorate(i, j, kind, rng, ground) {
    const objects = [];
    if (kind === "forest") {
      const n = rng.randint(4, 7);
      for (let k = 0; k < n; k++) objects.push(this.tree(rng, this.spot(i, j, rng), ground));
    } else if (kind === "field") {
      if (rng.random() < 0.3) objects.push(this.tree(rng, this.spot(i, j, rng), ground));
      if (rng.random() < 0.04) {
        const [x, z] = this.spot(i, j, rng, 20);
        objects.push(new House(x, ground(x, z), z, rng.uniform(6, 11), rng.uniform(4, 6), rng.uniform(4, 7),
          rng.uniform(2.5, 4), rng.choice(this.WALLS), rng.choice(this.ROOFS), rng.random() < 0.5));
      }
    }
    if (rng.random() < 0.012) objects.push(this.cloud(rng, (i + 0.5) * this.tile, (j + 0.5) * this.tile));
    return objects;
  }
}

class Desert extends Scenario {
  constructor() {
    super();
    this.key = "desert";
    this.name = "Desierto";
    this.description = "Dunas y oasis. Una refinería y torres de petróleo.";
    this.groups = [["refinery", 5, null], ["derrick", 2, null], ["derrick", 2, null]];
    this.skyTop = [85, 145, 215];
    this.haze = [232, 214, 182];
    this.mountain = [196, 150, 108];
    this.mountainScale = 0.55;
    this.cloudBase = 420;
    this.SANDS = [[226, 196, 140], [216, 184, 128], [232, 206, 152], [206, 172, 118]];
    this.PALMS = [[60, 110, 50], [75, 120, 55]];
  }

  oasis(i, j, size = 0.09) {
    return noise(i / 9, j / 9, 53) < size;
  }

  runwayOk(x, z) {
    return !this.oasis(Math.floor(x / this.tile), Math.floor(z / this.tile), 0.13);
  }

  height(x, z) {
    return 7 * noise(x / 260, z / 260, 51) + 3 * noise(x / 90, z / 90, 52);
  }

  style(i, j, heights, rng) {
    if (this.oasis(i, j)) return ["water", shade(this.water, rng.uniform(0.97, 1.03))];
    const base = this.SANDS[Math.floor(noise(i / 3, j / 3, 54) * 3.99)];
    return ["sand", shade(base, rng.uniform(0.97, 1.03))];
  }

  decorate(i, j, kind, rng, ground) {
    const objects = [];
    if (kind === "sand" && this.oasis(i, j, 0.13)) {
      const n = rng.randint(1, 4);
      for (let k = 0; k < n; k++) objects.push(this.tree(rng, this.spot(i, j, rng), ground, this.PALMS, 0.0));
    }
    if (rng.random() < 0.004) objects.push(this.cloud(rng, (i + 0.5) * this.tile, (j + 0.5) * this.tile));
    return objects;
  }
}

class Canyon extends Scenario {
  constructor() {
    super();
    this.key = "canyon";
    this.name = "Cañón";
    this.description = "Vuela entre las paredes del cañón: chocar es estrellarse.";
    this.groups = [["convoy", 3, "floor"], ["depot", 2, "floor"], ["radar", 1, "top"], ["radar", 1, "top"],
      ["convoy", 2, "floor"]];
    this.defenses = [["aaa", "guard"], ["sam", "top"], ["aaa", "guard"], ["aaa", "guard"], ["sam", "top"],
      ["aaa", "guard"]];
    this.tile = 60;
    this.viewTiles = 24;
    this.fogStart = 300;
    this.startAltitude = 320;
    this.cloudBase = 380;
    this.skyTop = [90, 145, 210];
    this.haze = [226, 200, 172];
    this.mountain = [170, 100, 70];
    this.mountainScale = 1.4;
    this.water = [70, 120, 150];
    this.FLOOR = [196, 152, 104];
    this.TOP = [190, 140, 92];
    this.STRATA = [[178, 96, 62], [160, 82, 52], [198, 122, 78], [150, 92, 66]];
    this.SCRUB = [[92, 110, 60], [110, 118, 70]];
  }

  /** 0 along the middle of a canyon, growing toward the plateau. */
  channel(x, z) {
    const n = noise(x / 900, z / 900, 41) * 0.7 + noise(x / 330, z / 330, 42) * 0.3;
    return Math.abs(n - 0.5);
  }

  plateau(x, z) {
    return 160 + 40 * noise(x / 500, z / 500, 43);
  }

  height(x, z) {
    const t = smoothstep(0.045, 0.11, this.channel(x, z));
    return t * this.plateau(x, z) + 3 * noise(x / 70, z / 70, 44);
  }

  runwayOk(x, z) {
    return this.channel(x, z) > 0.15; // well up on the plateau, away from the canyon rims
  }

  spotOk(world, x, z, where) {
    if (!super.spotOk(world, x, z, where)) return false;
    const h = world.height(x, z);
    if (where === "guard") return true;
    return where === "floor" ? h < 20 : h > 140;
  }

  style(i, j, heights, rng) {
    const x = (i + 0.5) * this.tile, z = (j + 0.5) * this.tile;
    if (this.channel(x, z) < 0.012) return ["water", shade(this.water, rng.uniform(0.97, 1.03))];
    const mean = (heights[0] + heights[1] + heights[2] + heights[3]) / 4;
    const slope = (Math.max(...heights) - Math.min(...heights)) / this.tile;
    if (slope > 0.45) {
      const band = this.STRATA[mod(Math.trunc(mean / 22), this.STRATA.length)];
      return ["wall", shade(band, rng.uniform(0.95, 1.05))];
    }
    if (mean < 25) return ["floor", shade(this.FLOOR, rng.uniform(0.95, 1.05))];
    return ["top", shade(this.TOP, rng.uniform(0.94, 1.06))];
  }

  decorate(i, j, kind, rng, ground) {
    const objects = [];
    if ((kind === "top" || kind === "floor") && rng.random() < 0.35) {
      const n = rng.randint(1, 3);
      for (let k = 0; k < n; k++) {
        const [x, z] = this.spot(i, j, rng);
        objects.push(new Tree(x, ground(x, z), z, rng.uniform(3, 5), rng.uniform(2, 3.5), rng.choice(this.SCRUB), false));
      }
    }
    if (rng.random() < 0.01) objects.push(this.cloud(rng, (i + 0.5) * this.tile, (j + 0.5) * this.tile));
    return objects;
  }
}

class Pacific extends Scenario {
  constructor() {
    super();
    this.key = "pacific";
    this.name = "Islas Pacífico";
    this.description = "Archipiélago tropical. Hunde barcos y destruye posiciones en las islas.";
    this.groups = [["ship", 3, "water"], ["ship", 2, "water"], ["depot", 1, "island"], ["radar", 1, "island"], ["ship", 2, "water"]];
    this.defenses = [["aaa", "island"], ["sam", "island"], ["aaa", "island"], ["aaa", "island"], ["sam", "island"], ["aaa", "guard"]];
    this.tile = 80;
    this.viewTiles = 18;
    this.fogStart = 420;
    this.startAltitude = 260;
    this.cloudBase = 320;
    this.skyTop = [70, 140, 225];
    this.haze = [185, 215, 235];
    this.mountain = [80, 120, 110];
    this.mountainScale = 0.4;
    this.water = [45, 120, 185];
    this.SANDS = [[236, 224, 180], [228, 214, 165], [220, 206, 156]];
    this.JUNGLE = [[45, 110, 55], [35, 95, 45], [60, 125, 60]];
  }

  island(x, z) {
    const n = noise(x / 520, z / 520, 71) * 0.7 + noise(x / 180, z / 180, 72) * 0.3;
    return n; // > ~0.60 land
  }

  runwayOk(x, z) {
    return this.island(x, z) > 0.64; // on islands
  }

  spotOk(world, x, z, where) {
    if (where === "water") return world.kindAt(x, z) === "water" && world.slope(x, z) < 0.12;
    if (where === "island") return world.kindAt(x, z) !== "water" && world.slope(x, z) < 0.2;
    if (where === "guard") return world.kindAt(x, z) !== "water" && world.slope(x, z) < 0.2;
    return world.kindAt(x, z) !== "water" && world.slope(x, z) < 0.2;
  }

  height(x, z) {
    const n = this.island(x, z);
    const land = smoothstep(0.60, 0.72, n);
    return land * (18 + 55 * noise(x / 260, z / 260, 73) + 12 * noise(x / 80, z / 80, 74));
  }

  style(i, j, heights, rng) {
    const x = (i + 0.5) * this.tile, z = (j + 0.5) * this.tile;
    const n = this.island(x, z);
    if (n < 0.60) return ["water", shade(this.water, rng.uniform(0.96, 1.04))];
    if (n < 0.64) return ["sand", shade(rng.choice(this.SANDS), rng.uniform(0.96, 1.04))];
    return ["jungle", shade(rng.choice(this.JUNGLE), rng.uniform(0.94, 1.06))];
  }

  decorate(i, j, kind, rng, ground) {
    const objects = [];
    if (kind === "jungle") {
      const n = rng.randint(3, 7);
      for (let k = 0; k < n; k++) objects.push(this.tree(rng, this.spot(i, j, rng), ground, this.JUNGLE, 0.5));
      if (rng.random() < 0.03) {
        const [x, z] = this.spot(i, j, rng, 20);
        objects.push(new House(x, ground(x, z), z, rng.uniform(5, 9), rng.uniform(4, 6), rng.uniform(3.5, 5.5),
          rng.uniform(2, 3.5), [225, 215, 190], [140, 90, 60], rng.random() < 0.5));
      }
    } else if (kind === "sand" && rng.random() < 0.25) {
      objects.push(this.tree(rng, this.spot(i, j, rng), ground, [[60, 130, 60]], 0.0));
    }
    if (rng.random() < 0.01) objects.push(this.cloud(rng, (i + 0.5) * this.tile, (j + 0.5) * this.tile));
    return objects;
  }
}

class Practice extends Scenario {
  constructor() {
    super();
    this.key = "training";
    this.name = "Misiones de entrenamiento";
    this.description = "Misiones de entrenamiento: objetivo según aeronave (Apache radares, A-10 SAM, F-14/F-18 derribar 2 cazas).";
    this.tile = 80;
    this.viewTiles = 14;
    this.fogStart = 500;
    this.startAltitude = 250;
    this.cloudBase = 320;
    this.skyTop = [85, 145, 225];
    this.haze = [190, 215, 235];
    this.mountain = [110, 140, 150];
    this.mountainScale = 0.2;
    this.water = [60, 115, 175];
    this.groups = [];
    this.defenses = [];
  }
  height(x, z) {
    return 2 + 6 * noise(x / 900, z / 900, 7) + 2 * noise(x / 220, z / 220, 9);
  }
  style(i, j, heights, rng) {
    const g = rng.choice([[110, 150, 82], [98, 140, 74], [122, 158, 86]]);
    return ["field", shade(g, rng.uniform(0.95, 1.05))];
  }
  decorate(i, j, kind, rng, ground) {
    const objects = [];
    if (rng.random() < 0.03) objects.push(this.cloud(rng, (i + 0.5) * this.tile, (j + 0.5) * this.tile));
    if (rng.random() < 0.08) objects.push(this.tree(rng, this.spot(i, j, rng), ground, [[55, 115, 50], [40, 100, 45]], 0.2));
    return objects;
  }
  placeTargets(world, rng, mission = 1) {
    // Filled by game according to selected vehicle.
    return [];
  }
}

const SCENARIOS = [new Green(), new Desert(), new Canyon(), new Pacific(), new Practice()];
