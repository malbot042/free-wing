"use strict";
// Enemy air defences: anti-aircraft guns, surface-to-air missiles, and the player's flares.
// AAA guns lead the plane and fire bursts of flak that explode near it. SAM launchers fire
// missiles that chase the plane; flares can lure them away. Both need a clear line of sight,
// so canyon walls give cover.

/** What enemy missiles chase: the plane, while it is flying. */
class PlaneTarget {
  constructor(game) {
    this.game = game;
  }
  get center() {
    const p = this.game.plane;
    return [p.x, p.y, p.z];
  }
  get alive() {
    return this.game.state === "flying";
  }
}

class Flare {
  constructor(pos, vel) {
    this.pos = pos;
    this.vel = vel;
    this.age = 0;
  }
  get center() {
    return this.pos.slice();
  }
  get alive() {
    return this.age < Flare.LIFE;
  }
}
Flare.LIFE = 4.0;

/** What a missile that lost its lock chases: nothing. */
const LOST = { alive: false, center: [0, 0, 0], pos: [0, 0, 0] };

class EnemyMissile {
  constructor(pos, vel, target) {
    this.pos = pos;
    this.vel = vel;
    this.target = target;
    this.age = 0;
    this.decoyChecked = new Set(); // flares this missile has already been tempted by
  }
}

class Defenses {
  constructor() {
    this.shells = []; // [x, y, z, vx, vy, vz, age, fuse]
    this.missiles = [];
    this.flares = [];
  }

  /** True while an enemy missile is chasing the plane. */
  get missileWarning() {
    return this.missiles.some((m) => m.target instanceof PlaneTarget);
  }

  /** Two flares, thrown out to the sides and falling slowly. */
  dropFlares(plane, effects) {
    const [vx, vy, vz] = plane.velocity();
    const rx = Math.cos(plane.yaw), rz = -Math.sin(plane.yaw);
    for (const side of [-1, 1]) {
      const vel = [vx * 0.6 + rx * side * 25, vy * 0.6 - 8, vz * 0.6 + rz * side * 25];
      this.flares.push(new Flare([plane.x, plane.y - 1, plane.z], vel));
      effects.flash(plane.x, plane.y - 1, plane.z, 2.0);
    }
  }

  // --- Update ---

  /** Aim and fire the defences (if `shooting`), and move everything in flight. */
  update(dt, game, shooting) {
    const p = game.plane, world = game.world, level = game.level;
    const target = new PlaneTarget(game);
    if (world.runway.distance(p.x, p.z) < C.RUNWAY_SAFE_RADIUS) shooting = false; // the airfield is a safe zone
    for (const t of world.targets) t.updateMove(dt, world, p);
    for (const t of world.targets) {
      if (!t.alive) continue;
      const isTank = t.kind === 'vehicle';
      if (!isDefense(t.kind) && !isTank) continue;
      const dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      t.aimYaw = Math.atan2(dx, dz);
      t.reload -= dt;
      if (!shooting || t.reload > 0) continue;
      const agl = p.y - world.height(p.x, p.z);
      const low = agl < 120; // vuelo bajo: más difícil detectar/enganchar
      if (t.kind === "aaa" || isTank) {
        const range = isTank ? 1200 : C.AAA_RANGE;
        const effRange = low ? range * 0.45 : range;
        if (dist < effRange) {
          if (t.burst === 0 && !Defenses.clearLine(world, t, p)) {
            t.reload = 0.5; // look again in a moment
            continue;
          }
          this.fireFlak(t, p, dist, isTank ? level.spread * 1.4 : level.spread, isTank ? 0.35 : 1.0);
          t.burst += 1;
          const maxBurst = isTank ? 3 : C.AAA_BURST;
          if (t.burst >= maxBurst) {
            t.burst = 0;
            t.reload = (isTank ? uniform(2.5, 4.0) : uniform(...C.AAA_RELOAD)) * level.reload;
          } else {
            t.reload = isTank ? 0.18 : 0.09;
          }
        }
      } else if (t.kind === "sam") {
        const samRange = low ? C.SAM_RANGE * 0.35 : C.SAM_RANGE;
        if (dist < samRange) {
          if (!Defenses.clearLine(world, t, p)) {
            t.reload = 1.0;
            continue;
          }
          this.missiles.push(new EnemyMissile([t.x, t.y + 3.5, t.z], [(dx / dist) * 40, 50.0, (dz / dist) * 40], target));
          t.reload = C.SAM_RELOAD * level.reload;
          game.sound.play("missile", 0.6 * Math.max(0.2, 1 - dist / C.SAM_RANGE));
          if (game.announce) game.announce('¡Humo en el aire! Atención misil', 'sam-launch', 4000, 1);
        }
      }
    }
    this.moveFlak(dt, game);
    // Simple fighter AI: gun bursts when aligned
    if (shooting) {
      for (const t of world.targets) {
        if (!t.alive) continue;
        if (!['mig21','mig29','su27','bandit'].includes(t.kind)) continue;
        t._fireCd = Math.max(0, (t._fireCd || (0.6 + Math.random()*0.6)) - dt);
        const dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z;
        const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
        const aim = t.aimYaw || 0;
        const toYaw = Math.atan2(dx, dz);
        let dyaw = mod(toYaw - aim + Math.PI, TAU) - Math.PI;
        if (Math.abs(dyaw) < 0.18 && dist < 1400 && dist > 120 && t._fireCd <= 0) {
          t._fireCd = (t.kind === 'su27' ? 0.18 : 0.24) + Math.random() * 0.25;
          // tracer
          this.shells.push([t.x + Math.sin(aim)*12, t.y, t.z + Math.cos(aim)*12, Math.sin(aim)*900, (dy/dist)*900, Math.cos(aim)*900, 0, dist/900, (game.level?game.level.damage:0.7)*0.35]);
          game.sound.play("gun", 0.15);
          // simple hit chance (lead approximation)
          const chance = (0.10 + 0.06 * (game.level ? game.level.damage : 0.7)) * clamp(1 - dist/1600, 0.1, 1);
          if (Math.random() < chance && game.state === "flying") {
            target.damage((2.5 + Math.random() * 2.5) * (game.level ? game.level.damage : 0.7));
            game.shake = Math.max(game.shake, 0.6);
            if (game.announce) game.announce('Impacto de caza enemigo', 'enemy-hit', 1200, 1);
          }
        }
      }
    }
    this.moveMissiles(dt, game);
    this.moveFlares(dt, game);
  }

  /** Whether the defence can see the plane: no terrain in between. */
  static clearLine(world, t, p) {
    for (let k = 1; k < 16; k++) {
      const u = k / 16;
      const x = t.x + (p.x - t.x) * u, y = t.y + 3 + (p.y - t.y - 3) * u, z = t.z + (p.z - t.z) * u;
      if (world.height(x, z) > y) return false;
    }
    return true;
  }

  /** A shell aimed where the plane will be, with a fuse set to burst there. */
  fireFlak(t, p, dist, spread = 1.0, dmgMult = 1.0) {
    const flight = dist / C.AAA_SPEED;
    const [vx, vy, vz] = p.velocity();
    const aim = [p.x + vx * flight, p.y + vy * flight + 0.5 * GRAVITY * flight * flight, p.z + vz * flight];
    const start = [t.x, t.y + 3.0, t.z];
    let d = normalize([aim[0] - start[0], aim[1] - start[1], aim[2] - start[2]]);
    const s = C.AAA_SPREAD * spread;
    d = normalize([d[0] + uniform(-s, s), d[1] + uniform(-s, s), d[2] + uniform(-s, s)]);
    const fuse = flight + uniform(-0.12, 0.12);
    this.shells.push([...start, d[0] * C.AAA_SPEED, d[1] * C.AAA_SPEED, d[2] * C.AAA_SPEED, 0, fuse, dmgMult]);
  }

  moveFlak(dt, game) {
    const p = game.plane, world = game.world, effects = game.effects;
    const flying = [];
    for (const s of this.shells) {
      s[6] += dt;
      s[4] -= GRAVITY * dt;
      for (let k = 0; k < 3; k++) s[k] += s[k + 3] * dt;
      if (s[6] >= s[7]) {
        // Burst: a black puff, and shrapnel for a plane close enough
        effects.puff(s[0], s[1], s[2], 4.5, 2.2, 55, 0.5);
        effects.flash(s[0], s[1], s[2], 3.0);
        const d = dist3(s, [p.x, p.y, p.z]);
        game.sound.play("flak", 0.5 * Math.max(0.1, 1 - d / 1500));
        if (d < C.FLAK_RADIUS && game.state === "flying") {
          const dmgMult = s[8] ?? 1.0;
          game.planeHit((C.AAA_DAMAGE * (1 - d / C.FLAK_RADIUS) + 2) * game.level.damage * dmgMult);
        }
      } else if (s[1] >= world.height(s[0], s[2])) {
        flying.push(s);
      }
    }
    this.shells = flying;
  }

  moveMissiles(dt, game) {
    const p = game.plane, world = game.world, effects = game.effects, level = game.level;
    const safe = world.runway.distance(p.x, p.z) < C.RUNWAY_SAFE_RADIUS;
    const flying = [];
    for (const m of this.missiles) {
      m.age += dt;
      if (safe && m.target instanceof PlaneTarget) m.target = LOST; // over the airfield it loses its lock
      // Each new flare nearby may lure a missile chasing the plane
      if (m.target instanceof PlaneTarget) {
        for (const f of this.flares) {
          if (m.decoyChecked.has(f)) continue;
          m.decoyChecked.add(f);
          if (dist3(m.pos, f.pos) < C.FLARE_RANGE && Math.random() < level.decoy) {
            m.target = f;
            break;
          }
        }
      }
      const speed = Math.min(C.SAM_TOP_SPEED, vlen(m.vel) + C.SAM_ACCEL * dt);
      let heading = normalize(m.vel);
      if (m.target.alive) {
        const c = m.target.center;
        const want = normalize([c[0] - m.pos[0], c[1] - m.pos[1], c[2] - m.pos[2]]);
        const angle = Math.acos(clamp(heading[0] * want[0] + heading[1] * want[1] + heading[2] * want[2], -1, 1));
        if (angle > 1e-4) {
          const t = Math.min(1, (C.SAM_TURN * level.sam_turn * dt) / angle);
          heading = normalize(heading.map((h, k) => h + (want[k] - h) * t));
        }
      }
      m.vel = heading.map((h) => h * speed);
      for (let k = 0; k < 3; k++) m.pos[k] += m.vel[k] * dt;
      if (Math.random() < 0.8) effects.puff(...m.pos, 1.8, 2.0, 225, 0.3);
      // The proximity fuse only reacts to what the missile is chasing: a lured one ignores the plane
      const chasingPlane = m.target instanceof PlaneTarget;
      const nearPlane = dist3(m.pos, [p.x, p.y, p.z]);
      if (chasingPlane && nearPlane < C.SAM_FUSE && game.state === "flying") {
        effects.explosion(...m.pos, 12);
        game.planeHit(C.SAM_DAMAGE * (1 - nearPlane / (C.SAM_FUSE * 1.5)) * level.damage);
      } else if (!chasingPlane && m.target.alive && dist3(m.pos, m.target.pos) < 8) {
        effects.explosion(...m.pos, 10); // blew up on the flare
      } else if (m.pos[1] < world.height(m.pos[0], m.pos[2]) || m.age > C.SAM_LIFE) {
        effects.explosion(...m.pos, 10);
      } else {
        flying.push(m);
      }
    }
    this.missiles = flying;
  }

  moveFlares(dt, game) {
    for (const f of this.flares) {
      f.age += dt;
      f.vel[1] -= 3.0 * dt; // they hang under small parachutes of their own heat
      for (let k = 0; k < 3; k++) f.pos[k] += f.vel[k] * dt;
      if (Math.random() < 0.7) game.effects.puff(...f.pos, 1.2, 1.5, 235, 0.2);
    }
    this.flares = this.flares.filter((f) => f.alive);
  }

  // --- Drawing ---

  items(cam, sc) {
    const out = [];
    for (const s of this.shells) {
      const d = objectDistance(cam, s[0], s[1], s[2]);
      if (d === null || d >= sc.far) continue;
      out.push([d, (ctx) => {
        const a = cam.project(s[0], s[1], s[2]);
        const b = cam.project(s[0] - s[3] * 0.03, s[1] - s[4] * 0.03, s[2] - s[5] * 0.03);
        if (a && b) drawLine(ctx, "rgb(255,120,60)", b[0], a[0], 2);
      }]);
    }
    for (const m of this.missiles) {
      const d = objectDistance(cam, ...m.pos);
      if (d === null) continue;
      out.push([d, (ctx) => {
        const speed = vlen(m.vel) || 1;
        const back = m.pos.map((p, k) => p - (m.vel[k] / speed) * 4);
        const head = cam.project(...m.pos), tail = cam.project(...back);
        if (head && tail) {
          drawLine(ctx, css(tone([235, 235, 230], fog(head[1], sc), sc)), tail[0], head[0],
            Math.max(2, Math.trunc((cam.focal * 0.5) / head[1])));
          fillCircle(ctx, "rgb(255,170,60)", tail[0], Math.max(2, (cam.focal * 0.9) / tail[1]));
        }
      }]);
    }
    for (const f of this.flares) {
      const d = objectDistance(cam, ...f.pos);
      if (d === null) continue;
      out.push([d - 1, (ctx) => {
        const p = cam.project(...f.pos);
        if (!p) return;
        const r = Math.max(2, (cam.focal * 0.5) / p[1]) * (1.1 - (0.5 * f.age) / Flare.LIFE);
        fillCircle(ctx, "rgb(255,200,90)", p[0], r * 1.8);
        fillCircle(ctx, "rgb(255,255,230)", p[0], r);
      }]);
    }
    return out;
  }
}
