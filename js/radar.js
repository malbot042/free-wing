"use strict";
// Radar scope (heading up) and minimap (north up) in the top corners of the screen.

const SCOPE = "rgba(8,28,16,0.84)";
const SCOPE_LINE = "rgb(60,160,90)";
const SWEEP = "rgb(120,255,150)";
const BLIP = "rgb(255,80,60)";
const WRECK = "rgb(120,120,120)";
const LOCK = "rgb(255,225,90)";
const FRAME = "rgb(52,56,66)";
const RUNWAY_COLOR = "rgb(225,228,235)";
const THREAT = "rgb(255,150,40)";
const SMALL_FONT = pgFont(18);

/** Side of the radar and minimap squares for the current window. */
function cornerSize() {
  return Math.trunc(Math.max(84, Math.min(170, C.WIDTH * 0.16, C.HEIGHT * 0.27)));
}

function smallLabel(ctx, text, color, x, y) {
  ctx.font = SMALL_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

class Radar {
  draw(ctx, plane, targets, locked, time, runway, missiles = []) {
    const size = cornerSize();
    const r = size >> 1;
    const cx = C.WIDTH - 10 - r, cy = 10 + r;
    fillCircle(ctx, SCOPE, [cx, cy], r);
    for (const k of [1, 2]) ringCircle(ctx, SCOPE_LINE, [cx, cy], Math.trunc((r * k) / 3), 1);
    drawLine(ctx, SCOPE_LINE, [cx, cy - r + 2], [cx, cy + r - 2], 1);
    drawLine(ctx, SCOPE_LINE, [cx - r + 2, cy], [cx + r - 2, cy], 1);
    const sweep = time * 2.2;
    drawLine(ctx, SWEEP, [cx, cy], [cx + Math.sin(sweep) * r, cy - Math.cos(sweep) * r], 2);
    ringCircle(ctx, FRAME, [cx, cy], r, 3);

    const sinY = Math.sin(plane.yaw), cosY = Math.cos(plane.yaw);
    const scopePoint = (x, z) => {
      const dx = x - plane.x, dz = z - plane.z;
      const right = dx * cosY - dz * sinY;
      const ahead = dx * sinY + dz * cosY;
      if (Math.hypot(right, ahead) > C.RADAR_RANGE) return null;
      return [cx + (right / C.RADAR_RANGE) * (r - 4), cy - (ahead / C.RADAR_RANGE) * (r - 4)];
    };

    const ends = [-1, 1].map((s) => scopePoint(runway.x, runway.z + (s * runway.length) / 2));
    if (ends[0] && ends[1]) drawLine(ctx, RUNWAY_COLOR, ends[0], ends[1], 3);
    for (const t of targets) {
      const p = scopePoint(t.x, t.z);
      if (!p) continue;
      if (t.alive && isDefense(t.kind)) { // threats: orange triangles
        fillPoly(ctx, THREAT, [[p[0], p[1] - 5], [p[0] - 5, p[1] + 4], [p[0] + 5, p[1] + 4]]);
      } else {
        fillCircle(ctx, t.alive ? BLIP : WRECK, p, 3);
      }
      if (t === locked) strokeRectIn(ctx, LOCK, p[0] - 6, p[1] - 6, 12, 12, 2);
    }
    for (const m of missiles) {
      const p = scopePoint(m.pos[0], m.pos[2]);
      if (p && Math.trunc(time * 8) % 2 === 0) fillCircle(ctx, "#fff", p, 3);
    }
    // Own plane, nose up
    fillPoly(ctx, SWEEP, [[cx, cy - 6], [cx - 4, cy + 4], [cx + 4, cy + 4]]);
    smallLabel(ctx, `RADAR ${(C.RADAR_RANGE / 1000).toFixed(0)} km`, SWEEP, cx, cy + r + 3);
  }
}

class Minimap {
  constructor() {
    this.key = null;
    this.image = makeCanvas(C.MINIMAP_TILES, C.MINIMAP_TILES);
  }

  /** Repaint the terrain picture when the plane moves to another tile. */
  prepare(world, plane) {
    const n = C.MINIMAP_TILES;
    const ci = Math.floor(plane.x / world.size), cj = Math.floor(plane.z / world.size);
    const key = `${ci},${cj},${world.sc.key},${world.look.timeOfDay}`;
    if (key === this.key && this.world === world) return;
    this.key = key;
    this.world = world;
    const g = this.image.getContext("2d");
    const img = g.createImageData(n, n);
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        const c = world.tile(ci - (n >> 1) + a, cj + (n >> 1) - b).lit;
        const k = (b * n + a) * 4;
        img.data[k] = c[0];
        img.data[k + 1] = c[1];
        img.data[k + 2] = c[2];
        img.data[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }

  draw(ctx, world, plane, targets, locked) {
    const size = cornerSize();
    const rect = { x: 10, y: 10, w: size, h: size };
    const n = C.MINIMAP_TILES;
    const tile = world.size;
    const ci = Math.floor(plane.x / tile), cj = Math.floor(plane.z / tile);
    this.prepare(world, plane);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.image, rect.x, rect.y, size, size);
    ctx.imageSmoothingEnabled = true;
    strokeRectIn(ctx, FRAME, rect.x, rect.y, size, size, 3);

    const leftX = (ci - (n >> 1)) * tile;
    const topZ = (cj + (n >> 1) + 1) * tile;
    const scale = size / (n * tile);
    const toMap = (x, z) => [rect.x + (x - leftX) * scale, rect.y + (topZ - z) * scale];
    const inside = (p) => p[0] >= rect.x && p[0] < rect.x + size && p[1] >= rect.y && p[1] < rect.y + size;

    const rw = world.runway;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x + 3, rect.y + 3, size - 6, size - 6);
    ctx.clip();
    drawLine(ctx, RUNWAY_COLOR, toMap(rw.x, rw.z - rw.length / 2), toMap(rw.x, rw.z + rw.length / 2),
      Math.max(3, Math.trunc(rw.width * scale) + 2));
    ctx.restore();
    for (const t of targets) {
      const p = toMap(t.x, t.z);
      if (!inside(p)) continue;
      ctx.fillStyle = t.alive ? BLIP : WRECK;
      ctx.fillRect(p[0] - 2, p[1] - 2, 4, 4);
      if (t === locked) ringCircle(ctx, LOCK, p, 6, 2);
    }

    const [px, py] = toMap(plane.x, plane.z);
    const a = plane.yaw; // north-up map: heading 0 points up, 90 points right
    const rot = (u, v) => [px + u * Math.cos(a) + v * Math.sin(a), py + u * Math.sin(a) - v * Math.cos(a)];
    fillPoly(ctx, "#fff", [rot(0, 8), rot(-5, -5), rot(0, -2), rot(5, -5)]);
    smallLabel(ctx, "N", "#fff", rect.x + size / 2, rect.y + 4);
    smallLabel(ctx, world.sc.name, "rgb(230,232,238)", rect.x + size / 2, rect.y + size + 3);
  }
}
