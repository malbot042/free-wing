"use strict";
// Drawing the scene: sky, mountains, terrain, scenery, targets and anything passed in as extras.
// Terrain tiles and objects are drawn together far to near (painter's algorithm), so canyon
// walls hide what is behind them.

const SUN = [0.36, 0.84, -0.41]; // unit vector toward the sun
const FLAT_LIGHT = 0.55 + 0.45 * SUN[1];
const ITEM_TILE = 0, ITEM_OBJECT = 1, ITEM_CALL = 2;

function fog(dist, sc) {
  if (dist <= sc.fogStart) return 0;
  return Math.min(1, (dist - sc.fogStart) / (sc.far - sc.fogStart));
}

/** Shade a tile by how much its slope faces the sun; flat tiles keep their color. */
function lit(color, heights, size) {
  const [h00, h10, h11, h01] = heights;
  const dx = (h10 + h11 - (h00 + h01)) / (2 * size);
  const dz = (h01 + h11 - (h00 + h10)) / (2 * size);
  const length = Math.sqrt(dx * dx + 1 + dz * dz);
  const light = 0.55 + 0.45 * Math.max(0, (-dx * SUN[0] + SUN[1] - dz * SUN[2]) / length);
  return shade(color, light / FLAT_LIGHT);
}

function convexHull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const pts = [];
  for (const p of sorted) {
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

// --- Sky ---

/** Two far-apart screen points on the horizon, or null when looking too far up/down. */
function horizon(cam) {
  const left = cam.headingDirection(-0.9), right = cam.headingDirection(0.9);
  if (!left || !right) return null;
  let dx = right[0] - left[0], dy = right[1] - left[1];
  const length = Math.hypot(dx, dy) || 1;
  const reach = farReach();
  dx = (dx / length) * reach;
  dy = (dy / length) * reach;
  return [[left[0] - dx, left[1] - dy], [right[0] + dx, right[1] + dy]];
}

/** A distance in pixels that is always well past the window's edges. */
function farReach() {
  return 2 * (C.WIDTH + C.HEIGHT);
}

function offset(points, vec, amount) {
  return points.map(([x, y]) => [x + vec[0] * amount, y + vec[1] * amount]);
}

/** Sky gradient, mountains on the horizon, and a hazy ground plane under the terrain. */
function drawSky(ctx, cam, sc) {
  ctx.fillStyle = css(sc.skyTop);
  ctx.fillRect(0, 0, C.WIDTH, C.HEIGHT);
  const line = horizon(cam);
  if (!line) return;
  const down = cam.groundDown();
  const [a, b] = line;
  const reach = farReach();
  const bands = 24;
  const step = C.HEIGHT / 50;
  const below = offset([b, a], down, reach);
  for (let k = bands; k > 0; k--) {
    const top = offset([a, b], down, -k * step);
    fillPoly(ctx, css(mix(sc.skyTop, sc.haze, 1 - k / (bands + 1))), top.concat(below));
  }
  for (const [azimuth, slope, bright] of sc.stars) {
    const rel = mod(azimuth - cam.yaw + Math.PI, TAU) - Math.PI;
    if (Math.abs(rel) < 1.3) {
      const p = cam.headingDirection(rel, slope);
      if (p && p[0] >= -2 && p[0] <= C.WIDTH + 2 && p[1] >= -2 && p[1] <= C.HEIGHT + 2) {
        ctx.fillStyle = css([bright, bright, Math.min(255, bright + 15)]);
        ctx.fillRect(p[0], p[1], 2, 2);
      }
    }
  }
  drawMountains(ctx, cam, a, b, sc.mountainScale, 0, mix(sc.mountain, sc.haze, 0.45));
  drawMountains(ctx, cam, a, b, sc.mountainScale * 0.6, 2.1, mix(sc.mountain, sc.haze, 0.15));
  fillPoly(ctx, css(sc.haze), [a, b].concat(below));
}

function mountainHeight(theta, phase) {
  const h = 0.03 + 0.022 * Math.sin(3 * theta + phase) + 0.016 * Math.sin(7 * theta + 2 * phase)
    + 0.008 * Math.sin(17 * theta + phase);
  return Math.max(0.003, h);
}

function drawMountains(ctx, cam, a, b, scale, phase, color) {
  const points = [];
  const steps = 60;
  for (let k = -steps; k <= steps; k++) {
    const angle = (k / steps) * 1.3;
    const p = cam.headingDirection(angle, mountainHeight(cam.yaw + angle, phase) * scale);
    if (p) points.push(p);
  }
  if (points.length > 2) fillPoly(ctx, css(color), points.concat([b, a]));
}

// --- Scene ---

/** Draw everything. `extras` is a list of [distance, fn(ctx)] drawn in depth order too. */
function drawScene(ctx, cam, world, extras, time) {
  const sc = world.look;
  drawSky(ctx, cam, sc);
  const items = extras.map(([d, f]) => [d, ITEM_CALL, f]);
  collectGround(cam, world, items);
  for (const t of world.targetsNear(cam.x, cam.z, sc.far)) {
    const d = objectDistance(cam, t.x, t.y + t.height * 0.3, t.z);
    if (d !== null) items.push([d, ITEM_OBJECT, t]);
  }
  items.sort((p, q) => q[0] - p[0]);
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  for (const [, code, payload] of items) {
    if (code === ITEM_TILE) fillPoly(ctx, payload[1], payload[0], true);
    else if (code === ITEM_CALL) payload(ctx);
    else drawObject(ctx, cam, payload, sc, time);
  }
}

/** Sort distance of an object, or null when it is behind the camera. */
function objectDistance(cam, x, y, z) {
  const p = cam.toCam(x, y, z);
  if (p[2] < NEAR + 2) return null;
  return Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]) - 1.0;
}

/** Add the visible terrain tiles, and the scenery standing on them, to `items`. */
function collectGround(cam, world, items) {
  const sc = world.look;
  const size = world.size, radius = sc.radius, far = sc.far;
  const ci = Math.floor(cam.x / size), cj = Math.floor(cam.z / size);
  const span = 2 * radius + 2;
  const verts = new Array(span * span);
  const vertex = (i, j) => {
    const k = (i - ci + radius) * span + (j - cj + radius);
    let v = verts[k];
    if (v === undefined) v = verts[k] = cam.toCam(i * size, world.corner(i, j), j * size);
    return v;
  };
  // Half the window's diagonal as a slope, with room for banked views
  const sideLimit = (Math.hypot(C.WIDTH, C.HEIGHT) / 2 / cam.focal) * 1.5;
  for (let di = -radius; di < radius; di++) {
    for (let dj = -radius; dj < radius; dj++) {
      if (di * di + dj * dj > radius * radius) continue;
      const i = ci + di, j = cj + dj;
      const dx = (i + 0.5) * size - cam.x, dz = (j + 0.5) * size - cam.z;
      const ahead = dx * cam.sinYaw + dz * cam.cosYaw;
      if (ahead < -size * 1.5) continue; // behind the camera
      if (Math.abs(dx * cam.cosYaw - dz * cam.sinYaw) > Math.max(ahead, 0) * sideLimit + size * 1.5) continue;
      const dist = Math.hypot(dx, dz);
      if (dist > far) continue; // lost in the fog: the hazy ground plane already shows there
      const tile = world.tile(i, j);
      const quad = [vertex(i, j), vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j + 1)];
      const minZ = Math.min(quad[0][2], quad[1][2], quad[2][2], quad[3][2]);
      const maxZ = Math.max(quad[0][2], quad[1][2], quad[2][2], quad[3][2]);
      if (maxZ < NEAR) continue;
      const screen = minZ >= NEAR ? quad.map((p) => cam.toScreen(p)) : cam.clip(quad);
      if (screen.length < 3) continue;
      let farthest = 0;
      for (const p of quad) farthest = Math.max(farthest, Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]));
      items.push([farthest, ITEM_TILE, [screen, css(tone(tile.lit, fog(dist, sc), sc))]]);
      for (const obj of tile.objects) {
        const d = objectDistance(cam, obj.x, obj.y, obj.z);
        if (d !== null && d < far + 80) items.push([d, ITEM_OBJECT, obj]);
      }
    }
  }
}

function drawObject(ctx, cam, obj, sc, time) {
  switch (obj.kind) {
    case "tree": drawTree(ctx, cam, obj, sc); break;
    case "house": drawHouse(ctx, cam, obj, sc); break;
    case "cloud": drawCloud(ctx, cam, obj, sc); break;
    default: drawTarget(ctx, cam, obj, sc, time);
  }
}

function depthOf(cam, x, y, z) {
  return cam.toCam(x, y, z)[2];
}

function drawTree(ctx, cam, t, sc) {
  const depth = depthOf(cam, t.x, t.y, t.z);
  const f = fog(depth, sc);
  const leaf = css(tone(t.color, f, sc));
  if (depth > 450) {
    // Far away a tree is just a dot of foliage
    const crown = cam.project(t.x, t.y + t.height * 0.6, t.z);
    if (crown) fillCircle(ctx, leaf, crown[0], Math.max(1, (cam.focal * t.radius * 0.8) / crown[1]));
    return;
  }
  const trunk = css(tone([95, 70, 45], f, sc));
  const base = cam.project(t.x, t.y, t.z);
  if (!base) return;
  const width = Math.max(1, Math.trunc((cam.focal * 0.8) / depth));
  if (t.pine) {
    const top = cam.project(t.x, t.y + t.height * 0.3, t.z);
    const rx = cam.cosYaw * t.radius, rz = -cam.sinYaw * t.radius;
    const apex = cam.project(t.x, t.y + t.height, t.z);
    const left = cam.project(t.x - rx, t.y + t.height * 0.22, t.z - rz);
    const right = cam.project(t.x + rx, t.y + t.height * 0.22, t.z + rz);
    if (top) drawLine(ctx, trunk, base[0], top[0], width);
    if (apex && left && right) fillPoly(ctx, leaf, [apex[0], left[0], right[0]]);
  } else {
    const top = cam.project(t.x, t.y + t.height * 0.6, t.z);
    const crown = cam.project(t.x, t.y + t.height * 0.68, t.z);
    if (top) drawLine(ctx, trunk, base[0], top[0], width);
    if (crown) fillCircle(ctx, leaf, crown[0], Math.max(1, (cam.focal * t.radius) / crown[1]));
  }
}

/** Draw the faces of a convex solid that point toward the camera, lit by the sun. */
function drawFaces(ctx, cam, faces, sc, depth) {
  const f = fog(depth, sc);
  for (const [points, n, color] of faces) {
    const [px, py, pz] = points[0];
    if (n[0] * (cam.x - px) + n[1] * (cam.y - py) + n[2] * (cam.z - pz) <= 0) continue;
    const camPoints = points.map((p) => cam.toCam(p[0], p[1], p[2]));
    if (camPoints.some((p) => p[2] < NEAR)) return;
    const length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    const light = Math.max(0, (n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]) / length);
    fillPoly(ctx, css(tone(shade(color, 0.62 + 0.45 * light), f, sc)), camPoints.map((p) => cam.toScreen(p)), true);
  }
}

/** Walls and top of an axis-aligned box standing at height y. */
function boxFaces(x, y, z, hx, hz, height, color) {
  const t = y + height;
  return [
    [[[x + hx, y, z - hz], [x + hx, y, z + hz], [x + hx, t, z + hz], [x + hx, t, z - hz]], [1, 0, 0], color],
    [[[x - hx, y, z + hz], [x - hx, y, z - hz], [x - hx, t, z - hz], [x - hx, t, z + hz]], [-1, 0, 0], color],
    [[[x - hx, y, z + hz], [x + hx, y, z + hz], [x + hx, t, z + hz], [x - hx, t, z + hz]], [0, 0, 1], color],
    [[[x + hx, y, z - hz], [x - hx, y, z - hz], [x - hx, t, z - hz], [x + hx, t, z - hz]], [0, 0, -1], color],
    [[[x - hx, t, z - hz], [x + hx, t, z - hz], [x + hx, t, z + hz], [x - hx, t, z + hz]], [0, 1, 0], color],
  ];
}

/** Faces of a gabled house as [world points, outward normal, color]. */
function houseFaces(h) {
  const { x, y, z } = h;
  const w = (u, up, v) => (h.alongX ? [x + u, y + up, z + v] : [x + v, y + up, z + u]);
  const nrm = (nu, ny, nv) => (h.alongX ? [nu, ny, nv] : [nv, ny, nu]);
  const L = h.halfLen, W = h.halfWid, H = h.height, R = h.height + h.roof;
  const wall = h.wallColor, roof = h.roofColor;
  return [
    [[w(L, 0, -W), w(L, 0, W), w(L, H, W), w(L, R, 0), w(L, H, -W)], nrm(1, 0, 0), wall],
    [[w(-L, 0, W), w(-L, 0, -W), w(-L, H, -W), w(-L, R, 0), w(-L, H, W)], nrm(-1, 0, 0), wall],
    [[w(-L, 0, W), w(L, 0, W), w(L, H, W), w(-L, H, W)], nrm(0, 0, 1), wall],
    [[w(L, 0, -W), w(-L, 0, -W), w(-L, H, -W), w(L, H, -W)], nrm(0, 0, -1), wall],
    [[w(-L, H, W), w(L, H, W), w(L, R, 0), w(-L, R, 0)], nrm(0, W, h.roof), roof],
    [[w(L, H, -W), w(-L, H, -W), w(-L, R, 0), w(L, R, 0)], nrm(0, W, -h.roof), roof],
  ];
}

function drawHouse(ctx, cam, h, sc) {
  drawFaces(ctx, cam, houseFaces(h), sc, depthOf(cam, h.x, h.y, h.z));
}

function drawCloud(ctx, cam, cl, sc) {
  for (const [dx, dy, dz, r] of cl.puffs) {
    const p = cam.project(cl.x + dx, cl.y + dy, cl.z + dz);
    if (!p || p[1] < 60) continue;
    fillCircle(ctx, css(tone([248, 250, 255], fog(p[1], sc) * 0.8, sc)), p[0], (cam.focal * r) / p[1]);
  }
}

// --- Targets ---

function drawTarget(ctx, cam, t, sc, time) {
  const depth = depthOf(cam, t.x, t.y, t.z);
  if (depth < NEAR + 2) return;
  if (!t.alive) {
    drawWreck(ctx, cam, t, sc, depth, time);
    return;
  }
  switch (t.kind) {
    case "storage":
    case "depot":
      drawCylinder(ctx, cam, t.x, t.y, t.z, t.radius, t.height, t.color, sc, depth);
      break;
    case "column":
      drawCylinder(ctx, cam, t.x, t.y, t.z, t.radius, t.height, t.color, sc, depth, 3);
      break;
    case "flare":
      drawFlareStack(ctx, cam, t, sc, depth, time);
      break;
    case "derrick":
      drawLattice(ctx, cam, t, sc, depth, [t.color]);
      break;
    case "tower":
      drawLattice(ctx, cam, t, sc, depth, [[210, 50, 40], [235, 235, 235]], time);
      break;
    case "vehicle":
      drawVehicle(ctx, cam, t, sc, depth);
      break;
    case "aaa":
      drawAaa(ctx, cam, t, sc, depth);
      break;
    case "sam":
      drawSam(ctx, cam, t, sc, depth);
      break;
    case "radar": {
      drawCylinder(ctx, cam, t.x, t.y, t.z, t.radius * 0.7, t.height * 0.6, [150, 150, 145], sc, depth);
      const dome = cam.project(t.x, t.y + t.height * 0.75, t.z);
      if (dome) fillCircle(ctx, css(tone(t.color, fog(depth, sc), sc)), dome[0], (cam.focal * t.radius) / dome[1]);
      break;
    }
  }
}

function circlePoints(cam, x, y, z, r, steps = 12) {
  const out = [];
  for (let k = 0; k < steps; k++) {
    const a = (TAU * k) / steps;
    const p = cam.project(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    if (!p) return null;
    out.push(p[0]);
  }
  return out;
}

function drawCylinder(ctx, cam, x, y, z, r, h, color, sc, depth, rings = 0) {
  const bottom = circlePoints(cam, x, y, z, r);
  const top = circlePoints(cam, x, y + h, z, r);
  if (!bottom || !top) return;
  const f = fog(depth, sc);
  fillPoly(ctx, css(tone(shade(color, 0.78), f, sc)), convexHull(bottom.concat(top)));
  const line = css(tone(shade(color, 0.55), f, sc));
  for (let k = 1; k <= rings; k++) {
    const ring = circlePoints(cam, x, y + (h * k) / (rings + 1), z, r * 1.25);
    if (ring) strokePoly(ctx, line, ring, 1);
  }
  fillPoly(ctx, css(tone(shade(color, 1.05), f, sc)), top);
}

function drawFlareStack(ctx, cam, t, sc, depth, time) {
  const base = cam.project(t.x, t.y, t.z);
  const tip = cam.project(t.x, t.y + t.height, t.z);
  if (!base || !tip) return;
  const f = fog(depth, sc);
  drawLine(ctx, css(tone(t.color, f, sc)), base[0], tip[0], Math.max(1, Math.trunc((cam.focal * 1.6) / depth)));
  const flicker = 1 + 0.25 * Math.sin(time * 17 + t.x) + 0.15 * Math.sin(time * 29 + t.z);
  const size = (cam.focal * 3.2 * flicker) / tip[1];
  fillCircle(ctx, css(mix([255, 140, 40], sc.haze, f * 0.6)), [tip[0][0], tip[0][1] - size * 0.6], size);
  fillCircle(ctx, css(mix([255, 230, 120], sc.haze, f * 0.6)), [tip[0][0], tip[0][1] - size * 0.4], size * 0.5);
}

/** A tapering steel lattice tower: legs, a square at each level and cross braces. */
function drawLattice(ctx, cam, t, sc, depth, colors, light = null, heightScale = 1.0) {
  const levels = 5;
  const b = t.radius, h = t.height * heightScale;
  const rings = [];
  for (let k = 0; k < levels; k++) {
    const s = b * (1 - (0.82 * k) / (levels - 1));
    const y = t.y + (h * k) / (levels - 1);
    const ring = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = cam.project(t.x + sx * s, y, t.z + sz * s);
      if (!p) return;
      ring.push(p[0]);
    }
    rings.push(ring);
  }
  const f = fog(depth, sc);
  const width = Math.max(1, Math.trunc((cam.focal * 0.35) / depth));
  for (let k = 0; k < levels - 1; k++) {
    const color = css(tone(colors[k % colors.length], f, sc));
    const low = rings[k], high = rings[k + 1];
    for (let m = 0; m < 4; m++) {
      drawLine(ctx, color, low[m], high[m], width);
      drawLine(ctx, color, low[m], high[(m + 1) % 4], 1);
    }
    strokePoly(ctx, color, high, 1);
  }
  if (light !== null && Math.trunc(light * 2) % 2 === 0) {
    fillCircle(ctx, "rgb(255,60,50)", rings[levels - 1][0], Math.max(2, (cam.focal * 0.8) / depth));
  }
}

function drawVehicle(ctx, cam, t, sc, depth, color = null, burnt = false, turret = true) {
  color = color || t.color;
  turret = turret && !burnt;
  const hx = t.alongX ? 3.6 : 1.7, hz = t.alongX ? 1.7 : 3.6;
  let faces = boxFaces(t.x, t.y, t.z, hx, hz, 1.7, color);
  if (turret) faces = faces.concat(boxFaces(t.x, t.y + 1.7, t.z, 1.4, 1.4, 0.9, shade(color, 1.1)));
  drawFaces(ctx, cam, faces, sc, depth);
  if (turret) {
    const dx = t.alongX ? 5.5 : 0, dz = t.alongX ? 0 : 5.5;
    const a = cam.project(t.x, t.y + 2.2, t.z);
    const b = cam.project(t.x + dx, t.y + 2.3, t.z + dz);
    if (a && b) {
      drawLine(ctx, css(tone(shade(color, 0.6), fog(depth, sc), sc)), a[0], b[0],
        Math.max(1, Math.trunc((cam.focal * 0.3) / depth)));
    }
  }
}

/** A gun barrel or launch tube from `start`, pointing along yaw and elevation. */
function barrel(ctx, cam, sc, depth, start, yaw, elevation, length, color, widthM) {
  const ce = Math.cos(elevation);
  const end = [start[0] + Math.sin(yaw) * ce * length, start[1] + Math.sin(elevation) * length,
    start[2] + Math.cos(yaw) * ce * length];
  const a = cam.project(...start), b = cam.project(...end);
  if (a && b) {
    drawLine(ctx, css(tone(color, fog(depth, sc), sc)), a[0], b[0], Math.max(1, Math.trunc((cam.focal * widthM) / depth)));
  }
}

/** Twin anti-aircraft guns behind a ring of sandbags, turning to follow the plane. */
function drawAaa(ctx, cam, t, sc, depth) {
  drawCylinder(ctx, cam, t.x, t.y, t.z, t.radius, 1.2, [150, 130, 95], sc, depth);
  drawFaces(ctx, cam, boxFaces(t.x, t.y + 1.2, t.z, 1.1, 1.1, 1.0, t.color), sc, depth);
  const rx = Math.cos(t.aimYaw), rz = -Math.sin(t.aimYaw);
  for (const side of [-0.45, 0.45]) {
    const start = [t.x + rx * side, t.y + 2.0, t.z + rz * side];
    barrel(ctx, cam, sc, depth, start, t.aimYaw, rad(40), 4.5, [55, 58, 52], 0.25);
  }
}

/** A launcher truck with two missile tubes raised toward the plane. */
function drawSam(ctx, cam, t, sc, depth) {
  drawVehicle(ctx, cam, t, sc, depth, null, false, false);
  const rx = Math.cos(t.aimYaw), rz = -Math.sin(t.aimYaw);
  for (const side of [-0.7, 0.7]) {
    const start = [t.x + rx * side, t.y + 2.0, t.z + rz * side];
    barrel(ctx, cam, sc, depth, start, t.aimYaw, rad(35), 5.5, [200, 204, 190], 0.6);
  }
}

function drawWreck(ctx, cam, t, sc, depth, time) {
  const burnt = [45, 42, 40];
  let top;
  if (t.kind === "vehicle" || t.kind === "sam") {
    drawVehicle(ctx, cam, t, sc, depth, burnt, true);
    top = t.y + 1.7;
  } else if (t.kind === "derrick" || t.kind === "tower") {
    drawLattice(ctx, cam, t, sc, depth, [burnt], null, 0.25);
    top = t.y + t.height * 0.25;
  } else {
    top = t.y + Math.max(2.0, t.height * 0.2);
    drawCylinder(ctx, cam, t.x, t.y, t.z, t.radius, top - t.y, burnt, sc, depth);
  }
  if (t.burn > 0) {
    const p = cam.project(t.x, top, t.z);
    if (p) {
      const strength = Math.min(1, t.burn / 8);
      const size = (cam.focal * Math.max(2.5, t.radius) * strength) / p[1];
      const colors = ["rgb(230,70,30)", "rgb(255,150,40)", "rgb(255,230,120)"];
      for (let k = 0; k < 3; k++) {
        const wobble = 1 + 0.25 * Math.sin(time * (11 + k * 5) + t.x + k);
        const r = size * (1 - k * 0.28) * wobble;
        fillCircle(ctx, colors[k], [p[0][0], p[0][1] - r * 0.7], r);
      }
    }
  }
}

// --- The plane's shadow ---

const SHADOW_SHAPES = [ // A-10 from above, in metres (side, forward): wing, fuselage, engines, H-tail
  [[-8.75, 1.6], [8.75, 1.6], [8.75, -0.9], [-8.75, -0.9]],
  [[-0.9, 8.0], [0.9, 8.0], [0.7, -8.2], [-0.7, -8.2]],
  [[-2.6, -2.0], [-1.4, -2.0], [-1.4, -5.0], [-2.6, -5.0]],
  [[1.4, -2.0], [2.6, -2.0], [2.6, -5.0], [1.4, -5.0]],
  [[-2.9, -6.4], [2.9, -6.4], [2.9, -7.8], [-2.9, -7.8]],
];

const ASPHALT = [74, 76, 82];
const PAINT = [232, 232, 226];
const RUNWAY_SEGMENT = 30; // m; short pieces keep depth sorting right over the flat ground

/** [distance, fn] that draws the plane's silhouette on the terrain below it, or null. */
function shadowItem(cam, world, plane) {
  const ground = world.height(plane.x, plane.z);
  const above = plane.y - ground;
  if (above > 350) return null;
  const d = objectDistance(cam, plane.x, ground, plane.z);
  if (d === null) return null;
  const fx = Math.sin(plane.yaw), fz = Math.cos(plane.yaw);
  const rx = fz, rz = -fx;
  const span = Math.cos(plane.roll);
  const under = world.runway.contains(plane.x, plane.z) ? ASPHALT : world.tileAt(plane.x, plane.z).color;
  const color = css(tone(shade(under, 0.55 + (0.4 * above) / 350), 0, world.look));
  const draw = (ctx) => {
    for (const shape of SHADOW_SHAPES) {
      const points = shape.map(([side, fwd]) => {
        const wx = plane.x + rx * side * span + fx * fwd;
        const wz = plane.z + rz * side * span + fz * fwd;
        return cam.toCam(wx, world.height(wx, wz) + 0.3, wz);
      });
      const screen = cam.clip(points);
      if (screen.length >= 3) fillPoly(ctx, color, screen);
    }
  };
  // Just in front of the ground under it, so its tile is drawn first
  return [d - world.size * 0.6, draw];
}

// --- Runway ---

/** [distance, fn] pairs drawing the runway in short pieces, with its markings and PAPI lights. */
function runwayItems(cam, world, plane = null) {
  const rw = world.runway, sc = world.look;
  const reach = sc.far * 2.5; // visible from farther than the terrain, faintly, to help find it
  if (rw.distance(cam.x, cam.z) > reach) return [];
  const count = Math.floor(rw.length / RUNWAY_SEGMENT);
  const z0 = rw.z - rw.length / 2;
  const out = [];
  for (let k = 0; k < count; k++) {
    const za = z0 + k * RUNWAY_SEGMENT, zb = z0 + (k + 1) * RUNWAY_SEGMENT;
    const mid = (za + zb) / 2;
    const dist = Math.hypot(rw.x - cam.x, mid - cam.z);
    if (dist > reach) continue;
    const corners = [[-rw.width / 2, za], [rw.width / 2, za], [rw.width / 2, zb], [-rw.width / 2, zb]]
      .map(([dx, z]) => cam.toCam(rw.x + dx, rw.y, z));
    if (Math.max(...corners.map((p) => p[2])) < NEAR) continue;
    // The nearest corner: every ground tile under this piece is at least that far, so it is drawn first
    const near = Math.min(...corners.map((p) => Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2])));
    out.push([near - 0.5, runwayPiece(cam, rw, k, count, za, zb, Math.min(0.8, fog(dist, sc) * 0.7), sc)]);
  }
  if (plane) out.push(...papiItems(cam, rw, plane));
  return out;
}

const PAPI_THRESHOLDS = [0.5, 0.17, -0.17, -0.5]; // degrees above/below the glide slope, inner light first

/** Four lights left of each threshold: two white and two red means on the glide slope. */
function papiItems(cam, rw, plane) {
  const out = [];
  for (const direction of [1, -1]) { // 1: landing northbound at the south end
    const z = rw.z - (direction * rw.length) / 2 + direction * 300;
    PAPI_THRESHOLDS.forEach((off, k) => {
      const x = rw.x - direction * (rw.width / 2 + 12 + k * 9);
      const seen = deg(Math.atan2(plane.y - rw.y, Math.max(1, Math.hypot(plane.x - x, plane.z - z))));
      const white = seen > C.GLIDE_SLOPE + off;
      const p = cam.toCam(x, rw.y + 0.8, z);
      if (p[2] < NEAR || p[2] > 9000) return;
      const dist = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
      out.push([dist - 1, (ctx) => {
        fillCircle(ctx, white ? "rgb(255,250,235)" : "rgb(255,55,45)", cam.toScreen(p), Math.max(2, (cam.focal * 1.4) / p[2]));
      }]);
    });
  }
  return out;
}

function runwayPiece(cam, rw, k, count, za, zb, f, look) {
  const flat = (x0, x1, zA, zB) => {
    const y = rw.y + 0.15;
    return cam.clip([cam.toCam(rw.x + x0, y, zA), cam.toCam(rw.x + x1, y, zA),
      cam.toCam(rw.x + x1, y, zB), cam.toCam(rw.x + x0, y, zB)]);
  };
  return (ctx) => {
    const hw = rw.width / 2;
    fillPoly(ctx, css(tone(ASPHALT, f, look)), flat(-hw, hw, za, zb), true);
    const paint = css(tone(PAINT, f, look));
    fillPoly(ctx, paint, flat(-hw + 1, -hw + 1.8, za, zb)); // side stripes
    fillPoly(ctx, paint, flat(hw - 1.8, hw - 1, za, zb));
    if (k === 1 || k === count - 2) {
      for (let s = 0; s < 8; s++) { // threshold bars
        const x = -hw + 5 + (s * (rw.width - 10)) / 7.5;
        fillPoly(ctx, paint, flat(x, x + 2.2, za + 2, zb - 2));
      }
    } else if (k > 1 && k < count - 2 && k % 2 === 0) {
      fillPoly(ctx, paint, flat(-0.5, 0.5, za + 4, zb - 4)); // centre line dash
    }
    if (look.night || look.weather !== "despejado") {
      // Edge lights, green at the ends and warm white along the sides
      const color = k === 0 || k === count - 1 ? "rgb(120,255,140)" : "rgb(255,236,180)";
      for (const x of [-hw - 2, hw + 2]) {
        const p = cam.toCam(rw.x + x, rw.y + 0.5, za);
        if (p[2] > NEAR) fillCircle(ctx, color, cam.toScreen(p), Math.max(1.5, (cam.focal * 0.5) / p[2]));
      }
    }
  };
}
