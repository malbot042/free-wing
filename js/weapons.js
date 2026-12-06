"use strict";
// Weapons and their effects: the GAU-8 cannon, guided missiles, bombs, rockets, explosions and smoke.

// Weapons, chosen with X: [kind, name shown on the HUD]. Cannon included in rotation.
const SECONDARY = [["gun", "Cañón GAU-8"], ["maverick", "Maverick"], ["bomb", "Bombas Mk-82"], ["rocket", "Cohetes Hydra"]];

function normalize(v) {
  const length = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

const vlen = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

/**
 * Fireballs, smoke, dust and flying debris in the world, drawn in depth order with everything else.
 * Explosions and impacts are also queued in `events` so the game can play sounds and shake the camera.
 */
class Effects {
  constructor() {
    this.fire = []; // [x, y, z, age, life, size]
    this.smoke = []; // [x, y, z, rise, age, life, size, color]
    this.debris = []; // [x, y, z, vx, vy, vz, age, life, size]
    this.events = []; // ["explosion" | "impact", x, y, z, size]
  }

  explosion(x, y, z, size) {
    this.events.push(["explosion", x, y, z, size]);
    this.fire.push([x, y, z, 0, 0.45 + size / 45, size]);
    this.fire.push([x, y, z, 0, 0.12, size * 1.8]); // the first bright flash
    const puffs = Math.trunc(4 + size / 3);
    for (let k = 0; k < puffs; k++) {
      this.puff(x + uniform(-size, size) * 0.4, y + uniform(0, size * 0.5), z + uniform(-size, size) * 0.4,
        size * uniform(0.4, 0.8), uniform(2.5, 4.5), randint(45, 90), uniform(4, 9));
    }
    const pieces = Math.trunc(6 + size / 1.5);
    for (let k = 0; k < pieces; k++) {
      const speed = uniform(0.6, 2.2) * size;
      const angle = uniform(0, TAU), up = uniform(0.3, 1.0);
      if (this.debris.length >= Effects.MAX_DEBRIS) this.debris.shift();
      this.debris.push([x, y, z, Math.cos(angle) * speed, up * speed, Math.sin(angle) * speed, 0,
        uniform(1.0, 2.5), uniform(0.3, 0.9)]);
    }
  }

  impact(x, y, z, color = [150, 150, 150]) {
    this.events.push(["impact", x, y, z, 1.0]);
    this.fire.push([x, y, z, 0, 0.08, 1.6]);
    this.puff(x, y + 0.5, z, 2.2, 0.7, color, 2);
  }

  /** A short burst of light: muzzle flash, missile ignition. */
  flash(x, y, z, size) {
    this.fire.push([x, y, z, 0, 0.05, size]);
  }

  puff(x, y, z, size, life, color, rise = 1.0) {
    if (typeof color === "number") color = [color, color, Math.min(255, color + 4)];
    if (this.smoke.length >= Effects.MAX_SMOKE) this.smoke.shift();
    this.smoke.push([x, y, z, rise, 0, life, size, color]);
  }

  popEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }

  update(dt) {
    for (const f of this.fire) f[3] += dt;
    this.fire = this.fire.filter((f) => f[3] < f[4]);
    for (const s of this.smoke) {
      s[1] += s[3] * dt;
      s[4] += dt;
    }
    this.smoke = this.smoke.filter((s) => s[4] < s[5]);
    for (const d of this.debris) {
      d[4] -= GRAVITY * dt;
      d[0] += d[3] * dt;
      d[1] += d[4] * dt;
      d[2] += d[5] * dt;
      d[6] += dt;
    }
    this.debris = this.debris.filter((d) => d[6] < d[7]);
  }

  /** [distance, fn] pairs for drawScene. */
  items(cam, sc) {
    const out = [];
    for (const s of this.smoke) {
      const d = objectDistance(cam, s[0], s[1], s[2]);
      if (d !== null && d < sc.far) out.push([d, smokeDrawer(cam, sc, s)]);
    }
    for (const f of this.fire) {
      const d = objectDistance(cam, f[0], f[1], f[2]);
      if (d !== null && d < sc.far) out.push([d - 2, fireDrawer(cam, f)]);
    }
    if (this.debris.length) out.push([0, (ctx) => this.drawDebris(ctx, cam, sc)]); // tiny and fast: drawn last
    return out;
  }

  drawDebris(ctx, cam, sc) {
    for (const d of this.debris) {
      const p = cam.project(d[0], d[1], d[2]);
      if (!p || p[1] > sc.far) continue;
      const size = Math.max(1, Math.trunc((cam.focal * d[8]) / p[1]));
      ctx.fillStyle = d[6] < 0.4 ? "rgb(255,170,60)" : css(tone([40, 38, 36], fog(p[1], sc), sc));
      ctx.fillRect(p[0][0] - size / 2, p[0][1] - size / 2, size, size);
    }
  }
}
Effects.MAX_SMOKE = 700;
Effects.MAX_DEBRIS = 250;

function smokeDrawer(cam, sc, s) {
  return (ctx) => {
    const p = cam.project(s[0], s[1], s[2]);
    if (!p) return;
    const t = s[4] / s[5];
    const radius = (cam.focal * s[6] * (0.5 + t)) / p[1];
    // Fading toward the haze stands in for transparency
    fillCircle(ctx, css(tone(s[7], Math.min(1, t * 0.85 + fog(p[1], sc)), sc)), p[0], Math.max(1, radius));
  };
}

function fireDrawer(cam, f) {
  return (ctx) => {
    const p = cam.project(f[0], f[1], f[2]);
    if (!p) return;
    const t = f[3] / f[4];
    const radius = (cam.focal * f[5] * (0.4 + 0.8 * t)) / p[1];
    const outer = mix([255, 150, 40], [190, 60, 30], t);
    fillCircle(ctx, css(outer), p[0], Math.max(1, radius));
    fillCircle(ctx, css(mix([255, 245, 170], outer, t)), p[0], Math.max(1, radius * 0.55));
  };
}

/** The GAU-8 cannon: hold the trigger for a stream of tracers along the nose. */
class Gun {
  constructor() {
    this.rounds = C.GUN_ROUNDS;
    this.bullets = []; // [x, y, z, vx, vy, vz, age]
    this.timer = 0;
  }

  update(dt, firing, plane, world, effects, onDestroy, onHit = null) {
    this.timer -= dt;
    if (firing && this.rounds > 0) {
      while (this.timer <= 0 && this.rounds > 0) {
        this.spawn(plane);
        this.timer += 1 / C.GUN_SHOTS_PER_SEC;
      }
      const [fx, fy, fz] = plane.forward();
      effects.flash(plane.x + fx * 10, plane.y + fy * 10 - 0.8, plane.z + fz * 10, 1.4);
    } else {
      this.timer = Math.max(this.timer, 0);
    }
    const alive = [];
    for (const b of this.bullets) {
      b[6] += dt;
      b[4] -= GRAVITY * dt;
      const start = [b[0], b[1], b[2]];
      b[0] += b[3] * dt;
      b[1] += b[4] * dt;
      b[2] += b[5] * dt;
      if (b[6] < C.GUN_LIFE && !Gun.hits(start, b, world, effects, onDestroy, onHit)) alive.push(b);
    }
    this.bullets = alive;
  }

  spawn(plane) {
    this.rounds = Math.max(0, this.rounds - C.GUN_ROUNDS_PER_SHOT);
    const [fx, fy, fz] = plane.forward();
    const s = C.GUN_SPREAD;
    const d = normalize([fx + uniform(-s, s), fy + uniform(-s, s), fz + uniform(-s, s)]);
    const [vx, vy, vz] = plane.velocity();
    this.bullets.push([plane.x + fx * 9, plane.y + fy * 9 - 0.8, plane.z + fz * 9,
      vx + d[0] * C.GUN_SPEED, vy + d[1] * C.GUN_SPEED, vz + d[2] * C.GUN_SPEED, 0]);
  }

  /** Check the bullet's path this frame against targets and the ground. */
  static hits(start, b, world, effects, onDestroy, onHit = null) {
    const midX = (start[0] + b[0]) / 2, midZ = (start[2] + b[2]) / 2;
    const reach = Math.hypot(b[0] - start[0], b[2] - start[2]) / 2 + 20;
    const targets = world.destructiblesNear(midX, midZ, reach).filter((t) => t.alive);
    const steps = 5;
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      const x = start[0] + (b[0] - start[0]) * u;
      const y = start[1] + (b[1] - start[1]) * u;
      const z = start[2] + (b[2] - start[2]) * u;
      for (const t of targets) {
        if (t.contains(x, y, z, 1.0)) {
          effects.impact(x, y, z, [90, 88, 86]);
          if (onHit) onHit(t);
          if (t.damage(1)) onDestroy(t);
          return true;
        }
      }
      const ground = world.height(x, z);
      if (y < ground) {
        const tile = world.tileAt(x, z);
        const spray = tile.kind === "water" ? [235, 240, 245] : mix(tile.color, [200, 200, 200], 0.3);
        effects.impact(x, ground, z, spray);
        return true;
      }
    }
    return false;
  }

  /** Tracers on top of the scene. */
  draw(ctx, cam) {
    for (const b of this.bullets) {
      const speed = Math.sqrt(b[3] * b[3] + b[4] * b[4] + b[5] * b[5]) || 1;
      const tail = 45 / speed;
      const a = cam.project(b[0], b[1], b[2]);
      const t = cam.project(b[0] - b[3] * tail, b[1] - b[4] * tail, b[2] - b[5] * tail);
      if (a && t) drawLine(ctx, "rgb(255,235,130)", t[0], a[0], a[1] < 300 ? 3 : 2);
    }
  }
}

/** Full damage to a target hit directly, falling off with distance for the others around. */
function splash(world, pos, radius, damage, onDestroy, direct = null) {
  const [x, y, z] = pos;
  for (const t of world.destructiblesNear(x, z, radius + 15)) {
    if (!t.alive) continue;
    const dist = Math.max(0, dist3(t.center, pos) - t.radius);
    let amount;
    if (t === direct) amount = damage;
    else if (dist < radius) amount = damage * 0.6 * (1 - dist / radius);
    else continue;
    if (t.damage(amount)) onDestroy(t);
  }
}

/** First [point, target] where the segment start→end meets a live target or the ground (target null). */
function hitAlong(world, start, end, steps = 4) {
  const targets = world.destructiblesNear((start[0] + end[0]) / 2, (start[2] + end[2]) / 2, dist3(start, end) / 2 + 20)
    .filter((t) => t.alive);
  for (let k = 1; k <= steps; k++) {
    const u = k / steps;
    const x = start[0] + (end[0] - start[0]) * u;
    const y = start[1] + (end[1] - start[1]) * u;
    const z = start[2] + (end[2] - start[2]) * u;
    for (const t of targets) if (t.contains(x, y, z, 1.5)) return [[x, y, z], t];
    const ground = world.height(x, z);
    if (y < ground) return [[x, ground, z], null];
  }
  return null;
}

class Missile {
  constructor(pos, vel, target) {
    this.pos = pos;
    this.vel = vel;
    this.target = target;
    this.age = 0;
    this.trail = 0;
  }
}

/** Guided missiles: each one chases the target that was locked when it was fired. */
class Launcher {
  constructor() {
    this.count = C.MISSILES;
    this.missiles = [];
    this.cooldown = 0;
    this.side = 1;
  }

  fire(plane, target, effects) {
    if (this.count <= 0 || this.cooldown > 0) return null;
    this.count -= 1;
    this.cooldown = C.MISSILE_COOLDOWN;
    const [fx, fy, fz] = plane.forward();
    const rx = Math.cos(plane.yaw), rz = -Math.sin(plane.yaw);
    this.side = -this.side; // alternate wings
    const pos = [plane.x + rx * 4.5 * this.side, plane.y - 1.5, plane.z + rz * 4.5 * this.side];
    const [vx, vy, vz] = plane.velocity();
    const missile = new Missile(pos, [vx + fx * 15, vy + fy * 15 - 3, vz + fz * 15], target);
    this.missiles.push(missile);
    effects.flash(...pos, 3.0);
    effects.puff(...pos, 3.0, 1.2, 220, 0.5);
    return missile;
  }

  update(dt, world, effects, onDestroy) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.missiles = this.missiles.filter((m) => this.fly(m, dt, world, effects, onDestroy));
  }

  /** Move one missile. Returns false once it has exploded. */
  fly(m, dt, world, effects, onDestroy) {
    m.age += dt;
    const speed = Math.min(C.MISSILE_TOP_SPEED, vlen(m.vel) + C.MISSILE_ACCEL * dt);
    let heading = normalize(m.vel);
    if (m.target && m.target.alive && m.age > 0.25) {
      const [tx, ty, tz] = m.target.center;
      const want = normalize([tx - m.pos[0], ty - m.pos[1], tz - m.pos[2]]);
      const dot = clamp(heading[0] * want[0] + heading[1] * want[1] + heading[2] * want[2], -1, 1);
      const angle = Math.acos(dot);
      if (angle > 1e-4) {
        const t = Math.min(1, (C.MISSILE_TURN * dt) / angle);
        heading = normalize(heading.map((h, k) => h + (want[k] - h) * t));
      }
    } else if (m.age <= 0.25) {
      heading = normalize([heading[0], heading[1] - 0.4 * dt, heading[2]]); // drop off the rail
    }
    m.vel = heading.map((h) => h * speed);

    m.trail -= dt;
    if (m.trail <= 0) {
      m.trail = 0.03;
      effects.puff(m.pos[0], m.pos[1], m.pos[2], 1.6, 1.4, 205, 0.5);
    }

    const steps = 3;
    for (let s = 0; s < steps; s++) {
      for (let k = 0; k < 3; k++) m.pos[k] += (m.vel[k] * dt) / steps;
      const [x, y, z] = m.pos;
      if (y < world.height(x, z) || m.age > C.MISSILE_LIFE) {
        Launcher.explode(m, world, effects, onDestroy);
        return false;
      }
      for (const t of world.destructiblesNear(x, z, 20)) {
        if (t.alive && t.contains(x, y, z, 3.0)) {
          Launcher.explode(m, world, effects, onDestroy, t);
          return false;
        }
      }
    }
    return true;
  }

  static explode(m, world, effects, onDestroy, direct = null) {
    effects.explosion(...m.pos, 14);
    splash(world, m.pos, C.MISSILE_SPLASH, C.MISSILE_DAMAGE, onDestroy, direct);
  }

  items(cam) {
    const out = [];
    for (const m of this.missiles) {
      const d = objectDistance(cam, ...m.pos);
      if (d === null) continue;
      out.push([d, (ctx) => {
        const speed = vlen(m.vel) || 1;
        const back = m.pos.map((p, k) => p - (m.vel[k] / speed) * 3.0);
        const head = cam.project(...m.pos), tail = cam.project(...back);
        if (head && tail) {
          drawLine(ctx, "rgb(225,228,232)", tail[0], head[0], Math.max(2, Math.trunc((cam.focal * 0.35) / head[1])));
          fillCircle(ctx, "rgb(255,190,80)", tail[0], Math.max(2, (cam.focal * 0.3) / tail[1]));
        }
      }]);
    }
    return out;
  }
}

/** A bomb or rocket in flight. */
class Shell {
  constructor(pos, vel) {
    this.pos = pos;
    this.vel = vel;
    this.age = 0;
  }
}

/** Move a falling bomb one step: gravity and a little drag. Shared by the bombs and the CCIP. */
function bombStep(pos, vel, dt) {
  const drag = 1 - C.BOMB_DRAG * dt;
  vel[0] *= drag;
  vel[2] *= drag;
  vel[1] = vel[1] * drag - GRAVITY * dt;
  for (let k = 0; k < 3; k++) pos[k] += vel[k] * dt;
}

/** Mk-82 free-fall bombs, dropped from under the fuselage. */
class Bombs {
  constructor() {
    this.count = C.BOMBS;
    this.bombs = [];
    this.cooldown = 0;
  }

  static releasePoint(plane) {
    return [[plane.x, plane.y - 2.0, plane.z], plane.velocity()];
  }

  drop(plane) {
    if (this.count <= 0 || this.cooldown > 0) return null;
    this.count -= 1;
    this.cooldown = 0.35;
    const [pos, vel] = Bombs.releasePoint(plane);
    const bomb = new Shell(pos, vel);
    this.bombs.push(bomb);
    return bomb;
  }

  /** Where a bomb released now would land (continuously computed impact point), or null. */
  impactPoint(plane, world) {
    const [pos, vel] = Bombs.releasePoint(plane);
    for (let k = 0; k < 800; k++) {
      bombStep(pos, vel, 0.05);
      const h = world.height(pos[0], pos[2]);
      if (pos[1] < h) return [pos[0], h, pos[2]];
    }
    return null;
  }

  update(dt, world, effects, onDestroy) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    const falling = [];
    for (const b of this.bombs) {
      b.age += dt;
      const start = b.pos.slice();
      bombStep(b.pos, b.vel, dt);
      const hit = hitAlong(world, start, b.pos);
      if (hit === null && b.age < 60) {
        falling.push(b);
        continue;
      }
      const [point, target] = hit || [b.pos.slice(), null];
      effects.explosion(...point, 24);
      splash(world, point, C.BOMB_SPLASH, C.BOMB_DAMAGE, onDestroy, target);
    }
    this.bombs = falling;
  }

  items(cam) {
    const out = [];
    for (const b of this.bombs) {
      const d = objectDistance(cam, ...b.pos);
      if (d === null) continue;
      out.push([d, (ctx) => {
        const speed = vlen(b.vel) || 1;
        const tail = b.pos.map((p, k) => p - (b.vel[k] / speed) * 2.4);
        const head = cam.project(...b.pos), back = cam.project(...tail);
        if (head && back) drawLine(ctx, "rgb(88,96,70)", back[0], head[0], Math.max(2, Math.trunc((cam.focal * 0.5) / head[1])));
      }]);
    }
    return out;
  }
}

/** Hydra 70 unguided rockets, fired in salvoes along the nose. */
class Rockets {
  constructor() {
    this.count = C.ROCKETS;
    this.rockets = [];
    this.queued = 0;
    this.timer = 0;
    this.side = 1;
    this.last = null;
  }

  /** Queue a salvo; the rockets leave the pods one after another. */
  fire() {
    if (this.count <= 0 || this.queued > 0) return false;
    this.queued = Math.min(C.ROCKET_SALVO, this.count);
    return true;
  }

  update(dt, plane, world, effects, onDestroy) {
    this.timer -= dt;
    while (this.queued > 0 && this.timer <= 0) {
      this.launch(plane, effects);
      this.timer += 0.07;
    }
    if (this.queued === 0) this.timer = Math.max(this.timer, 0);
    const flying = [];
    for (const r of this.rockets) {
      r.age += dt;
      const start = r.pos.slice();
      r.vel[1] -= GRAVITY * dt;
      for (let k = 0; k < 3; k++) r.pos[k] += r.vel[k] * dt;
      if (Math.random() < 0.6) effects.puff(...start, 0.9, 0.9, 215, 0.3);
      const hit = hitAlong(world, start, r.pos);
      if (hit === null && r.age < C.ROCKET_LIFE) {
        flying.push(r);
        continue;
      }
      const [point, target] = hit || [r.pos.slice(), null];
      effects.explosion(...point, 8);
      splash(world, point, C.ROCKET_SPLASH, C.ROCKET_DAMAGE, onDestroy, target);
    }
    this.rockets = flying;
  }

  launch(plane, effects) {
    this.queued -= 1;
    this.count -= 1;
    const [fx, fy, fz] = plane.forward();
    const s = C.ROCKET_SPREAD;
    const d = normalize([fx + uniform(-s, s), fy + uniform(-s, s), fz + uniform(-s, s)]);
    const rx = Math.cos(plane.yaw), rz = -Math.sin(plane.yaw);
    this.side = -this.side;
    const pos = [plane.x + rx * 7.5 * this.side, plane.y - 1.2, plane.z + rz * 7.5 * this.side];
    const [vx, vy, vz] = plane.velocity();
    this.last = new Shell(pos, [vx + d[0] * C.ROCKET_SPEED, vy + d[1] * C.ROCKET_SPEED, vz + d[2] * C.ROCKET_SPEED]);
    this.rockets.push(this.last);
    effects.flash(...pos, 2.0);
  }

  items(cam) {
    const out = [];
    for (const r of this.rockets) {
      const d = objectDistance(cam, ...r.pos);
      if (d === null) continue;
      out.push([d, (ctx) => {
        const speed = vlen(r.vel) || 1;
        const tail = r.pos.map((p, k) => p - (r.vel[k] / speed) * 6);
        const head = cam.project(...r.pos), back = cam.project(...tail);
        if (head && back) drawLine(ctx, "rgb(255,200,110)", back[0], head[0], Math.max(2, Math.trunc((cam.focal * 0.35) / head[1])));
      }]);
    }
    return out;
  }
}
