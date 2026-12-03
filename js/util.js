"use strict";
// Small helpers: deterministic noise, random numbers, color math and canvas drawing.

const TAU = Math.PI * 2;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Modulo that is never negative, like Python's %. */
function mod(a, n) {
  return ((a % n) + n) % n;
}

function dist3(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Deterministic pseudo-random number in [0, 1] for a grid cell. */
function hash01(i, j, salt) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(salt, 1442695041)
    + Math.imul(C.SEED, 2654435761 | 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 0xffffffff;
}

/** Smooth value noise in [0, 1]. */
function noise(x, z, salt) {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash01(i, j, salt), b = hash01(i + 1, j, salt);
  const d = hash01(i, j + 1, salt), e = hash01(i + 1, j + 1, salt);
  const near = a + (b - a) * sx;
  const far = d + (e - d) * sx;
  return near + (far - near) * sz;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function mix(color, target, t) {
  return [
    Math.trunc(color[0] + (target[0] - color[0]) * t),
    Math.trunc(color[1] + (target[1] - color[1]) * t),
    Math.trunc(color[2] + (target[2] - color[2]) * t),
  ];
}

function shade(color, factor) {
  return [
    clamp(Math.trunc(color[0] * factor), 0, 255),
    clamp(Math.trunc(color[1] * factor), 0, 255),
    clamp(Math.trunc(color[2] * factor), 0, 255),
  ];
}

/** Seeded random numbers (mulberry32), for a world that is the same every time. */
class RNG {
  constructor(seed) {
    this.s = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  }
  random() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(a, b) {
    return a + (b - a) * this.random();
  }
  randint(a, b) {
    return a + Math.floor(this.random() * (b - a + 1));
  }
  choice(arr) {
    return arr[Math.floor(this.random() * arr.length)];
  }
}

// Unseeded randomness for effects
const uniform = (a, b) => a + (b - a) * Math.random();
const randint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const choice = (arr) => arr[Math.floor(Math.random() * arr.length)];

// --- Canvas drawing ---

function css(c) {
  return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
}

function cssa(c, a) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

function tracePoly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  ctx.closePath();
}

/** Fill a polygon. `seam` also strokes its edge so neighbouring tiles leave no hairline gaps. */
function fillPoly(ctx, style, pts, seam) {
  if (pts.length < 3) return;
  tracePoly(ctx, pts);
  ctx.fillStyle = style;
  ctx.fill();
  if (seam) {
    ctx.strokeStyle = style;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function strokePoly(ctx, style, pts, width = 1, closed = true) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  if (closed) ctx.closePath();
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawLine(ctx, style, a, b, width = 1) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function fillCircle(ctx, style, p, r) {
  if (!(r > 0)) return;
  ctx.beginPath();
  ctx.arc(p[0], p[1], Math.max(0.5, r), 0, TAU);
  ctx.fillStyle = style;
  ctx.fill();
}

/** A ring of `width` pixels whose outer edge is at radius r, like pygame.draw.circle with a width. */
function ringCircle(ctx, style, p, r, width) {
  ctx.beginPath();
  ctx.arc(p[0], p[1], Math.max(0.5, r - width / 2), 0, TAU);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** A rectangle outline drawn inside its bounds. */
function strokeRectIn(ctx, style, x, y, w, h, width = 1) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.strokeRect(x + width / 2, y + width / 2, w - width, h - width);
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function makeCanvas(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
}

const FONT_FAMILY = '"Liberation Sans", Arial, Helvetica, sans-serif';

/** A CSS font roughly as large as pygame's default font at `size`. */
function pgFont(size) {
  return `bold ${Math.max(8, Math.round(size * 0.68))}px ${FONT_FAMILY}`;
}
