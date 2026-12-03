"use strict";
// Instrument panel: airspeed, artificial horizon, altimeter, heading, throttle, fuel and integrity.
// The panel sits at the bottom of the window and scales with it. Dial faces are drawn once per
// window size; only needles and the horizon are drawn each frame.

const I_PANEL = "rgba(14,17,24,0.78)";
const I_BEZEL = "rgb(52,56,66)";
const I_FACE = "rgb(16,18,24)";
const I_TICK = "rgb(225,228,235)";
const I_NEEDLE = "rgb(250,250,250)";
const I_ACCENT = "rgb(255,165,40)";
const I_LABEL = "rgb(170,176,190)";
const I_GREEN = "rgb(70,200,90)";
const I_AMBER = "rgb(240,190,50)";
const I_RED = "rgb(230,60,50)";
const ATT_SKY = "rgb(60,135,215)";
const ATT_GROUND = "rgb(140,92,50)";

const SPEED_DIAL_MAX = 800; // km/h at the end of the airspeed scale
const SPEED_SWEEP = 300; // degrees the airspeed scale spans
const CRUISE_LIMIT = 560; // km/h where the green arc turns amber
const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];

/** Point at `d` degrees clockwise from 12 o'clock. */
function polar(center, radius, d) {
  const a = rad(d);
  return [center[0] + Math.sin(a) * radius, center[1] - Math.cos(a) * radius];
}

function speedAngle(kmh) {
  return -SPEED_SWEEP / 2 + (clamp(kmh, 0, SPEED_DIAL_MAX) / SPEED_DIAL_MAX) * SPEED_SWEEP;
}

function centeredText(ctx, font, text, color, pos) {
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, pos[0], pos[1]);
}

class Instruments {
  constructor() {
    this.visible = true;
    this.size = null;
  }

  /** Y of the panel's top edge, or the window bottom when hidden. */
  get top() {
    this.layout();
    return this.visible ? this.rect.y : C.HEIGHT;
  }

  /** Size the gauges to the window; rebuilt only when the window changes. */
  layout() {
    const w = C.WIDTH, h = C.HEIGHT;
    const r = Math.trunc(Math.max(32, Math.min(68, h * 0.11, (w - 60) / 13.4)));
    const key = `${w}x${h}x${r}`;
    if (this.size === key) return;
    this.size = key;
    this.r = r;
    this.gap = Math.max(8, r >> 1);
    this.labelH = Math.max(16, Math.trunc(r * 0.42));
    const barW = Math.max(10, r >> 2);
    const barGap = Math.max(14, Math.trunc(r * 0.6)); // room for the labels under the bars
    const width = 4 * 2 * r + 5 * this.gap + 3 * barW + 2 * barGap + this.gap;
    const height = 2 * r + this.labelH + 2 * (this.gap >> 1) + 6;
    this.rect = { x: Math.floor((w - width) / 2), y: h - height - 6, w: width, h: height };
    const cy = this.rect.y + (this.gap >> 1) + r + 2;
    const x = this.rect.x + this.gap + r;
    this.centers = [0, 1, 2, 3].map((k) => [x + k * (2 * r + this.gap), cy]);
    const barX = this.centers[3][0] + r + this.gap;
    const bar = (k) => ({ x: barX + k * (barW + barGap), y: cy - r + 4, w: barW, h: 2 * r - 8 });
    this.throttleRect = bar(0);
    this.fuelRect = bar(1);
    this.healthRect = bar(2);
    this.fontDial = pgFont(Math.max(13, Math.trunc(r * 0.3)));
    this.fontLabel = pgFont(Math.max(15, Math.trunc(r * 0.34)));
    this.speedFace = this.makeSpeedFace();
    this.altFace = this.makeAltimeterFace();
    this.rose = this.makeCompassRose();
  }

  // --- Static faces ---

  blankFace() {
    const r = this.r;
    const face = makeCanvas(2 * r, 2 * r);
    const g = face.getContext("2d");
    fillCircle(g, I_FACE, [r, r], r - 2);
    ringCircle(g, I_BEZEL, [r, r], r - 1, 4);
    return face;
  }

  arc(g, center, radius, startDeg, endDeg, color, width) {
    const steps = Math.max(2, Math.trunc(Math.abs(endDeg - startDeg) / 4));
    const points = [];
    for (let k = 0; k <= steps; k++) points.push(polar(center, radius, startDeg + ((endDeg - startDeg) * k) / steps));
    strokePoly(g, color, points, width, false);
  }

  makeSpeedFace() {
    const r = this.r;
    const face = this.blankFace();
    const g = face.getContext("2d");
    const center = [r, r];
    const band = Math.max(3, Math.trunc(r / 12));
    const stall = C.STALL_SPEED * 3.6, top = C.MAX_SPEED * 3.6;
    this.arc(g, center, r - 8, speedAngle(stall), speedAngle(CRUISE_LIMIT), I_GREEN, band);
    this.arc(g, center, r - 8, speedAngle(CRUISE_LIMIT), speedAngle(top), I_AMBER, band);
    drawLine(g, I_RED, polar(center, r - 14, speedAngle(top)), polar(center, r - 3, speedAngle(top)), 3);
    for (let kmh = 0; kmh <= SPEED_DIAL_MAX; kmh += 20) {
      const major = kmh % 100 === 0;
      const a = speedAngle(kmh);
      drawLine(g, I_TICK, polar(center, r - (major ? 13 : 8), a), polar(center, r - 4, a), major ? 2 : 1);
      if (major) centeredText(g, this.fontDial, String(kmh / 100), I_TICK, polar(center, r * 0.62, a));
    }
    centeredText(g, this.fontDial, "km/h", I_LABEL, [r, r + r * 0.4]);
    centeredText(g, this.fontDial, "x100", I_LABEL, [r, r - r * 0.35]);
    return face;
  }

  makeAltimeterFace() {
    const r = this.r;
    const face = this.blankFace();
    const g = face.getContext("2d");
    const center = [r, r];
    for (let k = 0; k < 50; k++) {
      const major = k % 5 === 0;
      const a = (k * 360) / 50;
      drawLine(g, I_TICK, polar(center, r - (major ? 13 : 8), a), polar(center, r - 4, a), major ? 2 : 1);
      if (major) centeredText(g, this.fontDial, String(k / 5), I_TICK, polar(center, r * 0.64, a));
    }
    centeredText(g, this.fontDial, "x100 m", I_LABEL, [r, r - r * 0.35]);
    return face;
  }

  makeCompassRose() {
    const r = this.r;
    const rose = makeCanvas(2 * r, 2 * r);
    const g = rose.getContext("2d");
    fillCircle(g, I_FACE, [r, r], r - 4);
    const center = [r, r];
    const names = { 0: "N", 90: "E", 180: "S", 270: "O" };
    for (let d = 0; d < 360; d += 5) {
      const length = d % 30 === 0 ? 12 : d % 10 === 0 ? 8 : 5;
      drawLine(g, I_TICK, polar(center, r - 4 - length, d), polar(center, r - 5, d), d % 30 === 0 ? 2 : 1);
      if (d % 30 === 0) {
        const text = names[d] || String(d / 10);
        const p = polar(center, r * 0.62, d);
        g.save();
        g.translate(p[0], p[1]);
        g.rotate(rad(d));
        centeredText(g, this.fontDial, text, d === 0 ? I_ACCENT : I_TICK, [0, 0]);
        g.restore();
      }
    }
    return rose;
  }

  // --- Per frame ---

  draw(ctx, plane, groundH) {
    if (!this.visible) return;
    this.layout();
    const r = this.r;
    roundRectPath(ctx, this.rect.x, this.rect.y, this.rect.w, this.rect.h, Math.max(6, Math.trunc(r / 5)));
    ctx.fillStyle = I_PANEL;
    ctx.fill();

    const kmh = plane.speed * 3.6;
    const altitude = Math.max(0, plane.y - C.GROUND_CLEARANCE);
    const aboveGround = Math.max(0, plane.y - groundH - C.GROUND_CLEARANCE);
    const heading = plane.headingDeg;
    const [speedC, attC, altC, hdgC] = this.centers;

    this.drawNeedleGauge(ctx, this.speedFace, speedC, [[speedAngle(kmh), 0.8, 3]]);
    this.drawAttitude(ctx, attC, deg(plane.pitch), deg(plane.roll));
    this.drawNeedleGauge(ctx, this.altFace, altC, [
      [((altitude % 10000) / 10000) * 360, 0.5, 5], // thousands
      [((altitude % 1000) / 1000) * 360, 0.82, 3], // hundreds
    ]);
    const vario = plane.vy > 0.5 ? I_GREEN : plane.vy < -0.5 ? I_AMBER : I_LABEL;
    const vy = Math.round(plane.vy);
    centeredText(ctx, this.fontDial, `${vy >= 0 ? "+" : ""}${vy} m/s`, vario, [altC[0], altC[1] + r * 0.42]);
    this.drawHeading(ctx, hdgC, heading);
    this.drawBar(ctx, this.throttleRect, plane.throttle, plane.throttle > 0.9 ? I_AMBER : I_GREEN);
    this.drawBar(ctx, this.fuelRect, plane.fuel, plane.fuel < C.FUEL_LOW ? I_RED : "rgb(90,170,230)");
    const damaged = plane.health < C.PLANE_DAMAGED;
    this.drawBar(ctx, this.healthRect, plane.health / 100, damaged ? I_RED : "rgb(200,200,205)");

    const cardinal = COMPASS[Math.trunc((heading + 22.5) / 45) % 8];
    const pitch = Math.round(deg(plane.pitch));
    const labels = [
      `${Math.round(kmh)} km/h`,
      `${pitch >= 0 ? "+" : ""}${pitch}°  ${Math.round(Math.abs(deg(plane.roll)))}°`,
      `${Math.round(altitude)} m  suelo ${Math.round(aboveGround)}`,
      `${String(Math.round(heading) % 360).padStart(3, "0")}° ${cardinal}`,
    ];
    const y = this.rect.y + this.rect.h - (this.labelH >> 1) - 4;
    this.centers.forEach(([x], k) => centeredText(ctx, this.fontLabel, labels[k], I_TICK, [x, y]));
    const warn = plane.speed < C.STALL_SPEED * 1.1 && !plane.onGround;
    const mid = (b) => b.x + b.w / 2;
    centeredText(ctx, this.fontDial, "MOT", warn ? I_RED : I_LABEL, [mid(this.throttleRect), y]);
    centeredText(ctx, this.fontDial, "COMB", plane.fuel < C.FUEL_LOW ? I_RED : I_LABEL, [mid(this.fuelRect), y]);
    centeredText(ctx, this.fontDial, "INTEG", damaged ? I_RED : I_LABEL, [mid(this.healthRect), y]);
  }

  drawNeedleGauge(ctx, face, center, needles) {
    const r = this.r;
    ctx.drawImage(face, center[0] - r, center[1] - r);
    ctx.lineCap = "round";
    for (const [d, length, width] of needles) {
      drawLine(ctx, I_NEEDLE, polar(center, r * 0.15, d + 180), polar(center, r * length, d), width);
    }
    ctx.lineCap = "butt";
    fillCircle(ctx, I_BEZEL, center, Math.max(3, Math.trunc(r / 10)));
  }

  /** Artificial horizon: the sky/ground ball moves with pitch and turns with bank. */
  drawAttitude(ctx, center, pitchDeg, rollDeg) {
    const r = this.r;
    const [cx, cy] = center;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 3, 0, TAU);
    ctx.clip();
    ctx.fillStyle = ATT_SKY;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    const pxPerDeg = r / 35;
    const off = pitchDeg * pxPerDeg; // nose up moves the horizon down
    const a = rad(rollDeg);
    const ca = Math.cos(a), sa = Math.sin(a);
    // Banking right makes the horizon rise on the right, as seen from the cockpit
    const place = (u, v) => [cx + u * ca + v * sa, cy - u * sa + v * ca];
    const big = 3 * r;
    fillPoly(ctx, ATT_GROUND, [place(-big, off), place(big, off), place(big, off + big), place(-big, off + big)]);
    drawLine(ctx, I_NEEDLE, place(-big, off), place(big, off), 2);
    for (let d = -60; d <= 60; d += 10) {
      if (d === 0) continue;
      const v = off - d * pxPerDeg;
      const half = r * (d % 20 === 0 ? 0.3 : 0.18);
      drawLine(ctx, I_NEEDLE, place(-half, v), place(half, v), 1);
    }
    ctx.restore();
    ringCircle(ctx, I_BEZEL, center, r - 1, 4);

    // Fixed bank scale on the bezel, and the pointer that turns with the bank
    for (const d of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
      const long = Math.abs(d) === 30 || Math.abs(d) === 60;
      drawLine(ctx, I_TICK, polar(center, r - (long ? 11 : 8), d), polar(center, r - 3, d), 2);
    }
    fillPoly(ctx, I_ACCENT, [polar(center, r - 3, 0), polar(center, r - 12, -5), polar(center, r - 12, 5)]);
    const pointer = -rollDeg;
    fillPoly(ctx, I_NEEDLE, [polar(center, r - 14, pointer), polar(center, r - 22, pointer - 6),
      polar(center, r - 22, pointer + 6)]);

    // Fixed aircraft symbol
    const wing = r * 0.55;
    for (const side of [-1, 1]) {
      strokePoly(ctx, I_ACCENT, [[cx + side * wing, cy], [cx + side * r * 0.18, cy], [cx + side * r * 0.1, cy + r * 0.1]], 3, false);
    }
    fillCircle(ctx, I_ACCENT, center, 3);
  }

  /** Compass card turns so the current heading sits under the top mark. */
  drawHeading(ctx, center, heading) {
    const r = this.r;
    ctx.save();
    ctx.translate(center[0], center[1]);
    ctx.rotate(-rad(heading));
    ctx.drawImage(this.rose, -r, -r);
    ctx.restore();
    ringCircle(ctx, I_BEZEL, center, r - 1, 4);
    const top = [center[0], center[1] - r + 3];
    fillPoly(ctx, I_ACCENT, [top, [top[0] - 6, top[1] + 9], [top[0] + 6, top[1] + 9]]);
    // Small plane in the middle, nose up
    const [cx, cy] = center;
    const s = r * 0.22;
    drawLine(ctx, I_ACCENT, [cx, cy - s], [cx, cy + s], 3);
    drawLine(ctx, I_ACCENT, [cx - s, cy - s * 0.1], [cx + s, cy - s * 0.1], 3);
    drawLine(ctx, I_ACCENT, [cx - s * 0.45, cy + s * 0.8], [cx + s * 0.45, cy + s * 0.8], 2);
  }

  drawBar(ctx, bar, level, color) {
    roundRectPath(ctx, bar.x, bar.y, bar.w, bar.h, 4);
    ctx.fillStyle = I_FACE;
    ctx.fill();
    const h = Math.trunc(bar.h * clamp(level, 0, 1));
    if (h > 0) {
      roundRectPath(ctx, bar.x, bar.y + bar.h - h, bar.w, h, 4);
      ctx.fillStyle = color;
      ctx.fill();
    }
    roundRectPath(ctx, bar.x + 1, bar.y + 1, bar.w - 2, bar.h - 2, 4);
    ctx.strokeStyle = I_BEZEL;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
