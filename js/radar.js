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
    this.zoomIndex = 0;
    this.zooms = [1, 1.6, 0.65]; // 1=normal, >1=zoom in, <1=zoom out
  }

  get zoom() { return this.zooms[this.zoomIndex] || 1; }

  cycleZoom() {
    this.zoomIndex = (this.zoomIndex + 1) % this.zooms.length;
    this.key = null; // force repaint
  }

  /** Repaint the terrain picture when the plane moves to another tile or zoom changes. */
  prepare(world, plane) {
    const n = C.MINIMAP_TILES;
    const z = this.zoom;
    const tileSpan = Math.max(4, Math.round(n / z));
    const ci = Math.floor(plane.x / world.size), cj = Math.floor(plane.z / world.size);
    const key = `${ci},${cj},${tileSpan},${world.sc.key},${world.look.timeOfDay}`;
    if (key === this.key && this.world === world) return;
    this.key = key;
    this.world = world;
    this.tileSpan = tileSpan;
    const g = this.image.getContext("2d");
    const img = g.createImageData(n, n);
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        const wx = ci - tileSpan / 2 + (a / n) * tileSpan;
        const wz = cj + tileSpan / 2 - (b / n) * tileSpan;
        const c = world.tile(Math.floor(wx), Math.floor(wz)).lit;
        const k = (b * n + a) * 4;
        img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }

  draw(ctx, world, plane, targets, locked, rect) {
    const size = rect ? Math.min(rect.w, rect.h) : cornerSize();
    const r = rect || { x: 10, y: 10, w: size, h: size };
    const x0 = r.x + Math.floor((r.w - size) / 2);
    const y0 = r.y + Math.floor((r.h - size) / 2);
    const n = C.MINIMAP_TILES;
    const tile = world.size;
    this.prepare(world, plane);
    const tileSpan = this.tileSpan || n;
    const ci = Math.floor(plane.x / tile), cj = Math.floor(plane.z / tile);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.image, x0, y0, size, size);
    ctx.imageSmoothingEnabled = true;
    strokeRectIn(ctx, FRAME, x0, y0, size, size, 2);

    const leftX = (ci - tileSpan / 2) * tile;
    const topZ = (cj + tileSpan / 2) * tile;
    const scale = size / (tileSpan * tile);
    const toMap = (x, z) => [x0 + (x - leftX) * scale, y0 + (topZ - z) * scale];
    const inside = (p) => p[0] >= x0 && p[0] < x0 + size && p[1] >= y0 && p[1] < y0 + size;

    const rw = world.runway;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 + 2, y0 + 2, size - 4, size - 4);
    ctx.clip();
    drawLine(ctx, RUNWAY_COLOR, toMap(rw.x, rw.z - rw.length / 2), toMap(rw.x, rw.z + rw.length / 2),
      Math.max(2, Math.trunc(rw.width * scale) + 1));
    for (const t of targets) {
      const p = toMap(t.x, t.z);
      if (!inside(p)) continue;
      ctx.fillStyle = t.alive ? BLIP : WRECK;
      ctx.fillRect(p[0] - 2, p[1] - 2, 4, 4);
      if (t === locked) ringCircle(ctx, LOCK, p, 5, 1.5);
    }
    ctx.restore();

    const [px, py] = toMap(plane.x, plane.z);
    if (inside([px, py])) {
      const a = plane.yaw;
      const rot = (u, v) => [px + u * Math.cos(a) + v * Math.sin(a), py + u * Math.sin(a) - v * Math.cos(a)];
      fillPoly(ctx, "#fff", [rot(0, 7), rot(-4, -4), rot(0, -2), rot(4, -4)]);
    }

    // Edge indicators for runway (always) and objective (when off-map)
    const edgeMark = (wx, wz, color, short, always = false) => {
      const p = toMap(wx, wz);
      if (!always && inside(p)) return;
      const cxm = x0 + size / 2, cym = y0 + size / 2;
      const dx = p[0] - cxm, dy = p[1] - cym;
      const len = Math.hypot(dx, dy) || 1;
      const tx = dx / len, ty = dy / len;
      const t = Math.min(
        tx > 0 ? (x0 + size - 6 - cxm) / tx : tx < 0 ? (x0 + 6 - cxm) / tx : Infinity,
        ty > 0 ? (y0 + size - 6 - cym) / ty : ty < 0 ? (y0 + 6 - cym) / ty : Infinity,
      );
      const ex = cxm + tx * t, ey = cym + ty * t;
      const a = Math.atan2(tx, -ty);
      ctx.save();
      ctx.translate(ex, ey); ctx.rotate(a);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(-3, 3); ctx.lineTo(3, 3); ctx.closePath(); ctx.fill();
      ctx.restore();
      const dist = Math.hypot(wx - plane.x, wz - plane.z);
      ctx.fillStyle = color;
      ctx.font = '8px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lx = cxm + tx * (t - 12), ly = cym + ty * (t - 12);
      ctx.fillText(`${short} ${(dist / 1000).toFixed(1)}`, lx, ly);
    };
    edgeMark(rw.x, rw.z, RUNWAY_COLOR, 'RWY', true);
    const obj = locked && locked.alive ? locked : (world.targets || []).find(t => t.alive);
    if (obj) edgeMark(obj.x, obj.z, locked && locked.alive ? LOCK : BLIP, 'OBJ');

    smallLabel(ctx, "N", "#fff", x0 + size / 2, y0 + 3);
    const zLabel = this.zoomIndex === 0 ? "" : this.zoom > 1 ? " +" : " -";
    smallLabel(ctx, `MAPA${zLabel}`, "rgb(230,232,238)", x0 + size / 2, y0 + size - 14);
  }
}
