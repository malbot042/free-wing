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

function speedAngle(kmh, maxKmh = SPEED_DIAL_MAX) {
  const m = Math.max(1, maxKmh);
  return -SPEED_SWEEP / 2 + (clamp(kmh, 0, m) / m) * SPEED_SWEEP;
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
    this.radarZoomIndex = 0;
    this.radarZooms = [1, 1.6, 0.65]; // 1=normal, >1=zoom in, <1=zoom out
  }

  get radarRange() {
    return C.RADAR_RANGE * (this.radarZooms[this.radarZoomIndex] || 1);
  }

  cycleRadarZoom() {
    this.radarZoomIndex = (this.radarZoomIndex + 1) % this.radarZooms.length;
  }

  /** Y of the panel's top edge, or the window bottom when hidden. */
  get top() {
    this.layout();
    return this.visible ? this.rect.y : C.HEIGHT;
  }

  /** Size the gauges to the window; rebuilt only when the window changes. */
  layout(vehicleType = this._vehicleType || 'a10') {
    const w = C.WIDTH, h = C.HEIGHT;
    const r = Math.trunc(Math.max(30, Math.min(64, h * 0.1, (w - 40) / 20)));
    const key = `${w}x${h}x${r}x${vehicleType}`;
    if (this.size === key) return;
    this.size = key;
    this._vehicleType = vehicleType;
    this._spec = (typeof VEHICLE_SPECS !== 'undefined' && VEHICLE_SPECS[vehicleType]) || null;
    this.r = r;
    this.gap = Math.max(6, Math.trunc(r * 0.45));
    this.labelH = Math.max(15, Math.trunc(r * 0.4));
    const barW = Math.max(10, Math.trunc(r * 0.28));
    const barGap = Math.max(12, Math.trunc(r * 0.55));
    const baseInfoW = Math.max(120, Math.trunc(r * 2.8));
    const baseMfdW = Math.max(170, Math.trunc(r * 4.8));
    // [4 dials] [4 bars] [INFO] [RADAR] [TARGET MFD] [STATUS]
    const baseWidth = 4 * 2 * r + 8 * this.gap + 4 * barW + 3 * barGap + baseInfoW + baseMfdW;
    const fullW = Math.max(baseWidth, w - 12);
    const extra = fullW - baseWidth;
    const infoW = baseInfoW + Math.floor(extra * 0.28);
    const mfdW = baseMfdW + (extra - Math.floor(extra * 0.28));
    const width = fullW;
    const height = 2 * r + this.labelH + 2 * (this.gap >> 1) + 6;
    this.rect = { x: Math.floor((w - width) / 2), y: h - height - 6, w: width, h: height };
    const cy = this.rect.y + (this.gap >> 1) + r + 2;
    let x = this.rect.x + this.gap + r;
    this.mapRect = null;
    this.centers = [0, 1, 2, 3].map((k) => [x + k * (2 * r + this.gap), cy]);
    const barX = this.centers[3][0] + r + this.gap;
    const bar = (k) => ({ x: barX + k * (barW + barGap), y: cy - r + 4, w: barW, h: 2 * r - 8 });
    this.throttleRect = bar(0);
    this.rotorRect = bar(1);
    this.fuelRect = bar(2);
    this.healthRect = bar(3);
    const infoX = this.healthRect.x + this.healthRect.w + this.gap;
    this.infoRect = { x: infoX, y: cy - r + 2, w: infoW, h: 2 * r - 4 };
    const panelX = infoX + infoW + this.gap;
    const panelH = 2 * r - 4;
    const radarW = Math.floor(panelH * 1.2); // larger radar priority
    const remaining = mfdW - radarW - 12;
    const planeW = Math.max(84, Math.floor(remaining * 0.28));
    const armW = Math.floor((remaining - planeW) * 0.55);
    const objW = remaining - planeW - armW;
    this.radarRect = { x: panelX, y: cy - r + 2, w: radarW, h: panelH };
    this.mfdRect = { x: panelX + radarW + 4, y: cy - r + 2, w: objW, h: panelH };      // OBJETIVO
    this.planeRect = { x: panelX + radarW + 4 + objW + 4, y: cy - r + 2, w: planeW, h: panelH }; // NAVE
    this.statusRect = { x: panelX + radarW + 4 + objW + 4 + planeW + 4, y: cy - r + 2, w: armW, h: panelH }; // ARMAMENTO
    this.ilsRect = null;
    this.fontDial = pgFont(Math.max(11, Math.trunc(r * 0.27)));
    this.fontLabel = pgFont(Math.max(13, Math.trunc(r * 0.3)));
    this.fontMfd = pgFont(Math.max(10, Math.trunc(r * 0.22)));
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
    const spec = this._spec;
    const maxMs = spec ? spec.maxSpeed : C.MAX_SPEED;
    const stallMs = spec ? (spec.stallSpeed || (spec.type==='heli'?0:C.STALL_SPEED)) : C.STALL_SPEED;
    const top = Math.max(100, maxMs * 3.6);
    const dialMax = this.speedDialMax = Math.ceil((top * 1.15) / 100) * 100; // nice round dial
    const cruise = top * 0.82;
    const stall = stallMs * 3.6;
    this.arc(g, center, r - 8, speedAngle(stall, dialMax), speedAngle(cruise, dialMax), I_GREEN, band);
    this.arc(g, center, r - 8, speedAngle(cruise, dialMax), speedAngle(top, dialMax), I_AMBER, band);
    drawLine(g, I_RED, polar(center, r - 14, speedAngle(top, dialMax)), polar(center, r - 3, speedAngle(top, dialMax)), 3);
    const step = dialMax > 1200 ? 100 : 20;
    for (let kmh = 0; kmh <= dialMax; kmh += step) {
      const major = kmh % (dialMax > 1200 ? 200 : 100) === 0;
      const a = speedAngle(kmh, dialMax);
      drawLine(g, I_TICK, polar(center, r - (major ? 13 : 8), a), polar(center, r - 4, a), major ? 2 : 1);
      if (major) centeredText(g, this.fontDial, String(Math.round(kmh / 100)), I_TICK, polar(center, r * 0.62, a));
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

  draw(ctx, plane, groundH, target = null, game = null) {
    if (!this.visible) return;
    this.layout(plane ? plane.vehicleType : 'a10');
    const r = this.r;
    roundRectPath(ctx, this.rect.x, this.rect.y, this.rect.w, this.rect.h, Math.max(6, Math.trunc(r / 5)));
    ctx.fillStyle = I_PANEL;
    ctx.fill();

    const kmh = plane.speed * 3.6;
    const aboveGround = Math.max(0, plane.y - groundH - C.GROUND_CLEARANCE);
    const altitude = aboveGround; // AGL: always relative to ground directly below (canyons/mountains)
    const heading = plane.headingDeg;
    const [speedC, attC, altC, hdgC] = this.centers;

    this.drawNeedleGauge(ctx, this.speedFace, speedC, [[speedAngle(kmh, this.speedDialMax || SPEED_DIAL_MAX), 0.8, 3]]);
    // Marcas externas: mínima sustentación, mínima despegue, sónica/supersónica
    {
      const dialMax = this.speedDialMax || SPEED_DIAL_MAX;
      const spec = this._spec;
      const stallKmh = ((spec ? (spec.stallSpeed || 0) : C.STALL_SPEED) * 3.6);
      const takeoff = ((spec ? (spec.takeoffSpeed || 0) : C.TAKEOFF_SPEED) * 3.6);
      const marks = [
        [stallKmh, "rgb(255,180,80)", "VS"],
        [takeoff,  "rgb(120,220,255)", "TO"],
        [1235,     "rgb(255,255,120)", "M1"],
        [1482,     "rgb(255,140,255)", "M1.2"],
      ];
      for (const [kv, color, label] of marks) {
        if (kv <= 0 || kv > dialMax) continue;
        const a = speedAngle(kv, dialMax);
        // tick outside bezel
        drawLine(ctx, color, polar(speedC, r + 1, a), polar(speedC, r + 9, a), 2.5);
        // label outside
        centeredText(ctx, this.fontDial, label, color, polar(speedC, r + 16, a));
      }
    }
    this.drawAttitude(ctx, attC, deg(plane.pitch), deg(plane.roll));
    this.drawNeedleGauge(ctx, this.altFace, altC, [
      [((altitude % 10000) / 10000) * 360, 0.5, 5], // thousands
      [((altitude % 1000) / 1000) * 360, 0.82, 3], // hundreds
    ]);
    const vario = plane.vy > 0.5 ? I_GREEN : plane.vy < -0.5 ? I_AMBER : I_LABEL;
    const vy = Math.round(plane.vy);
    centeredText(ctx, this.fontDial, `${vy >= 0 ? "+" : ""}${vy} m/s`, vario, [altC[0], altC[1] + r * 0.42]);
    this.drawHeading(ctx, hdgC, heading, plane, target, game);
    const isApache = plane.vehicleType === 'apache';
    const motValue = isApache ? clamp(Math.abs(plane.speedCmd || 0) / ((C.APACHE && C.APACHE.MAX_SPEED) || 1), 0, 1) : plane.throttle;
    const motColor = (!isApache && plane.throttle > 0.9) ? I_AMBER : I_GREEN;
    this.drawBar(ctx, this.throttleRect, motValue, motColor);
    // Marcas en barra MOTOR: velocidad (VS/TO/M1) y altitud
    {
      const b = this.throttleRect;
      const spec = this._spec;
      const maxSpd = (spec && spec.maxSpeed) || C.MAX_SPEED;
      const stallK = ((spec ? (spec.stallSpeed||0) : C.STALL_SPEED) * 3.6);
      const toK = ((spec ? (spec.takeoffSpeed||0) : C.TAKEOFF_SPEED) * 3.6);
      const maxK = maxSpd * 3.6;
      const markV = (kmh, color, label) => {
        if (kmh <= 0 || kmh > maxK) return;
        const frac = clamp(kmh / maxK, 0, 1);
        const yy = b.y + b.h - frac * b.h;
        ctx.strokeStyle = color; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(b.x - 3, yy); ctx.lineTo(b.x + b.w + 3, yy); ctx.stroke();
        ctx.fillStyle = color; ctx.font = '9px monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(label, b.x - 4, yy);
      };
      markV(stallK, 'rgb(255,180,80)', 'VS');
      markV(toK, 'rgb(120,220,255)', 'TO');
      markV(1235, 'rgb(255,255,120)', 'M1');
      markV(1482, 'rgb(255,140,255)', 'M1.2');
      // indicador velocidad actual (marca derecha)
      const spdFrac = clamp((plane.speed * 3.6) / Math.max(1, maxK), 0, 1);
      const sy = b.y + b.h - spdFrac * b.h;
      ctx.fillStyle = 'rgb(255,255,255)';
      ctx.beginPath(); ctx.moveTo(b.x + b.w + 4, sy); ctx.lineTo(b.x + b.w + 9, sy - 3); ctx.lineTo(b.x + b.w + 9, sy + 3); ctx.closePath(); ctx.fill();
      // marca altitud (línea fina azul a la derecha, escala 0-12000m)
      const altFrac = clamp(Math.max(0, plane.y - C.GROUND_CLEARANCE) / 12000, 0, 1);
      const ay = b.y + b.h - altFrac * b.h;
      ctx.strokeStyle = 'rgba(120,200,255,0.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(b.x + b.w + 1, ay); ctx.lineTo(b.x + b.w + 4, ay); ctx.stroke();
    }
    // ROTOR (Apache collective / climb-descent). A-10 shows afterburner state.
    const rotValue = isApache ? plane.throttle : (plane.throttle > 0.9 ? 1 : 0);
    const rotColor = isApache ? "rgb(120,220,255)" : (plane.throttle > 0.9 ? "rgb(255,120,60)" : "rgb(55,70,75)");
    this.drawBar(ctx, this.rotorRect, rotValue, rotColor);
    this.drawBar(ctx, this.fuelRect, plane.fuel, plane.fuel < C.FUEL_LOW ? I_RED : "rgb(90,170,230)");
    const damaged = plane.health < C.PLANE_DAMAGED;
    this.drawBar(ctx, this.healthRect, plane.health / 100, damaged ? I_RED : "rgb(200,200,205)");

    const cardinal = COMPASS[Math.trunc((heading + 22.5) / 45) % 8];
    const pitch = Math.round(deg(plane.pitch));
    const mach = (plane.speed / 343).toFixed(2);
    const speedLabel = kmh >= 400 ? `${Math.round(kmh)} km/h M${mach}` : `${Math.round(kmh)} km/h`;
    const labels = [
      speedLabel,
      `${pitch >= 0 ? "+" : ""}${pitch}°  ${Math.round(Math.abs(deg(plane.roll)))}°`,
      `AGL ${Math.round(aboveGround)} m`,
      `${String(Math.round(heading) % 360).padStart(3, "0")}° ${cardinal}`,
    ];
    const y = this.rect.y + this.rect.h - (this.labelH >> 1) - 4;
    this.centers.forEach(([x], k) => centeredText(ctx, this.fontLabel, labels[k] || "", I_TICK, [x, y]));
    const warn = plane.speed < C.STALL_SPEED * 1.1 && !plane.onGround;
    const mid = (b) => b.x + b.w / 2;
    centeredText(ctx, this.fontDial, "MOT", warn ? I_RED : I_LABEL, [mid(this.throttleRect), y]);
    const rotLabel = isApache ? "ROT" : "PC";
    const rotLblColor = isApache ? "rgb(120,220,255)" : (plane.throttle > 0.9 ? I_AMBER : I_LABEL);
    centeredText(ctx, this.fontDial, rotLabel, rotLblColor, [mid(this.rotorRect), y]);
    const combWarn = plane.fuel < C.FUEL_LOW;
    const combColor = combWarn ? (Math.trunc((game && game.time || 0) * 2) % 2 === 0 ? I_RED : I_AMBER) : I_LABEL;
    centeredText(ctx, this.fontDial, "COMB", combColor, [mid(this.fuelRect), y]);
    centeredText(ctx, this.fontDial, "INTEG", damaged ? I_RED : I_LABEL, [mid(this.healthRect), y]);
    this.drawInfo(ctx, plane, game);
    this.drawRadarPanel(ctx, plane, target, game);
    this.drawMfd(ctx, plane, target, game);
    this.drawAircraftPanel(ctx, plane, game);
    this.drawArmamentPanel(ctx, plane, game);
  }

  approachState(plane, game) {
    const rw = game && game.world ? game.world.runway : null;
    if (!rw || plane.onGround) return null;
    const northBound = Math.cos(plane.yaw) > 0;
    const headingError = deg(Math.atan2(Math.sin(plane.yaw), northBound ? Math.cos(plane.yaw) : -Math.cos(plane.yaw)));
    const thresholdZ = northBound ? rw.z - rw.length / 2 : rw.z + rw.length / 2;
    const along = northBound ? thresholdZ - plane.z : plane.z - thresholdZ;
    const height = plane.y - rw.y;
    if (!(along > -200 && along < 8000 && Math.abs(headingError) < 30 && height < 600 && plane.speed < C.APPROACH_SPEED)) return null;
    const ahead = Math.max(along + 300, 50);
    const glideErr = deg(Math.atan2(height, ahead)) - C.GLIDE_SLOPE;
    const off = northBound ? plane.x - rw.x : rw.x - plane.x;
    return [glideErr, deg(Math.atan2(off, ahead)), along];
  }

  drawRadarPanel(ctx, plane, target, game) {
    const m = this.radarRect;
    if (!m) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const cx = m.x + m.w / 2;
    const cy = m.y + m.h / 2 + 2;
    const r = Math.floor(Math.min(m.w, m.h) / 2) - 10;
    centeredText(ctx, this.fontDial, `RADAR Z ${(this.radarRange / 1000).toFixed(1)} km`, "rgb(120,255,150)", [cx, m.y + 10]);
    if (game && game.mapOverlay) {
      this.drawMapOverlay(ctx, { x: m.x + 3, y: m.y + 18, w: m.w - 6, h: m.h - 22 }, plane, game);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      this.drawRadarScope(ctx, [cx, cy], plane, target, game, r, { noBackground: true });
      ctx.restore();
    } else {
      this.drawRadarScope(ctx, [cx, cy], plane, target, game, r);
    }
  }

  drawMapOverlay(ctx, rect, plane, game) {
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = 'rgb(10,25,18)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = 'rgba(120,255,150,0.35)';
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    this._drawMapContent(ctx, rect, plane, game, plane.x, plane.z, this.radarRange * 1.2, false);
    ctx.restore();
  }

  drawFullMap(ctx, plane, game) {
    const w = C.WIDTH, h = C.HEIGHT;
    ctx.save();
    ctx.fillStyle = 'rgba(6,18,12,0.94)';
    ctx.fillRect(0, 0, w, h);
    const rect = { x: 30, y: 40, w: w - 60, h: h - 90 };
    ctx.strokeStyle = 'rgba(120,255,150,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    const zoom = game.mapZoom || 1;
    const range = 4000 * zoom;
    const cxp = game.mapPanX != null ? game.mapPanX : plane.x;
    const czp = game.mapPanZ != null ? game.mapPanZ : plane.z;
    this._drawMapContent(ctx, rect, plane, game, cxp, czp, range, true);
    ctx.fillStyle = 'rgb(160,255,170)';
    ctx.font = '14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('MAPA (Shift+M cerrar)  +/- zoom  Flechas/WASD mover  M overlay radar', 30, 24);
    ctx.textAlign = 'right';
    ctx.fillText(`Zoom ${(1/zoom).toFixed(2)}x  Centro ${Math.round(cxp)},${Math.round(czp)}`, w - 30, 24);
    ctx.restore();
  }

  _getMapImage(game, centerX, centerZ, range, w, h, detailed=false) {
    const q = detailed ? 200 : 500;
    const key = `${Math.round(centerX/q)}:${Math.round(centerZ/q)}:${Math.round(range/200)}:${w}:${h}:${game.world && game.world.mission}`;
    if (this._mapCache && this._mapCache.key === key) return this._mapCache.canvas;
    const sw = 220, sh = Math.max(120, Math.round(sw * (h / Math.max(1, w))));
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const g = c.getContext('2d');
    const img = g.createImageData(sw, sh);
    const data = img.data;
    for (let py = 0; py < sh; py++) {
      for (let px = 0; px < sw; px++) {
        const wx = centerX + ((px / sw) - 0.5) * range * 2;
        const wz = centerZ + (0.5 - (py / sh)) * range * 2;
        const hh = game.world.height(wx, wz);
        const kind = game.world.kindAt(wx, wz);
        let r, gc, b;
        if (kind === 'water') { r = 28; gc = 88; b = 155; const d = clamp(-hh / 30, 0, 1); r += 0; gc += (1-d)*25; b += (1-d)*20; }
        else if (kind === 'sand' || kind === 'beach') { r = 214; gc = 198; b = 145; }
        else if (kind === 'forest' || kind === 'jungle') { r = 48; gc = 100; b = 52; }
        else if (kind === 'rock' || kind === 'mountain') { r = 120; gc = 110; b = 100; }
        else { r = 78; gc = 138; b = 68; }
        const shade = clamp(0.72 + hh / 420, 0.55, 1.35);
        r = clamp(r * shade, 0, 255); gc = clamp(gc * shade, 0, 255); b = clamp(b * shade, 0, 255);
        const i = (py * sw + px) * 4;
        data[i] = r; data[i+1] = gc; data[i+2] = b; data[i+3] = 235;
      }
    }
    g.putImageData(img, 0, 0);
    // contour lines
    const levels = 8;
    const maxH = 400;
    for (let li = 1; li <= levels; li++) {
      const level = (li / levels) * maxH;
      g.strokeStyle = (li % 2 === 0) ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.14)';
      g.lineWidth = (li % 2 === 0) ? 1 : 0.6;
      g.beginPath();
      // marching-ish dots/segments
      const gx = 72, gy = 52;
      for (let y = 0; y < gy; y++) {
        for (let x = 0; x < gx; x++) {
          const wx = centerX + ((x / gx) - 0.5) * range * 2;
          const wz = centerZ + (0.5 - (y / gy)) * range * 2;
          const wx2 = centerX + (((x+1) / gx) - 0.5) * range * 2;
          const wz2 = centerZ + (0.5 - ((y+1) / gy)) * range * 2;
          const a = game.world.height(wx, wz);
          const b = game.world.height(wx2, wz);
          const d = game.world.height(wx, wz2);
          if ((a < level) !== (b < level)) {
            const t = (level - a) / ((b - a) || 1);
            const sxp = ((x + t) / gx) * sw;
            const syp = (y / gy) * sh;
            g.moveTo(sxp, syp); g.lineTo(sxp, syp + (sh/gy));
          }
          if ((a < level) !== (d < level)) {
            const t = (level - a) / ((d - a) || 1);
            const sxp = (x / gx) * sw;
            const syp = ((y + t) / gy) * sh;
            g.moveTo(sxp, syp); g.lineTo(sxp + (sw/gx), syp);
          }
        }
      }
      g.stroke();
      if (li % 2 === 0) {
        g.fillStyle = 'rgba(255,255,255,0.45)';
        g.font = '8px monospace';
        g.fillText(String(Math.round(level)) + 'm', 4, (1 - (level / maxH) * 0.9) * sh - 2);
      }
    }
    this._mapCache = { key, canvas: c, sw, sh };
    return c;
  }

  _drawMapContent(ctx, rect, plane, game, centerX, centerZ, range, detailed) {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const scale = Math.min(rect.w, rect.h) / (range * 2);
    const toX = (x) => cx + (x - centerX) * scale;
    const toY = (z) => cy - (z - centerZ) * scale;
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    // satellite/terrain background + contours
    try {
      const terrain = this._getMapImage(game, centerX, centerZ, range, rect.w, rect.h, detailed);
      ctx.drawImage(terrain, rect.x, rect.y, rect.w, rect.h);
    } catch (_) {
      ctx.fillStyle = 'rgba(20,50,30,0.9)'; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
    // grid
    ctx.strokeStyle = 'rgba(80,140,90,0.25)';
    ctx.lineWidth = 1;
    const step = range > 6000 ? 2000 : range > 2500 ? 1000 : 500;
    const startX = Math.floor((centerX - range) / step) * step;
    const startZ = Math.floor((centerZ - range) / step) * step;
    for (let x = startX; x <= centerX + range; x += step) { ctx.beginPath(); ctx.moveTo(toX(x), rect.y); ctx.lineTo(toX(x), rect.y + rect.h); ctx.stroke(); }
    for (let z = startZ; z <= centerZ + range; z += step) { ctx.beginPath(); ctx.moveTo(rect.x, toY(z)); ctx.lineTo(rect.x + rect.w, toY(z)); ctx.stroke(); }
    // runway
    const rw = game.world && game.world.runway;
    if (rw) {
      const rwx = toX(rw.x - rw.width/2);
      const rwy = toY(rw.z + rw.length/2);
      const rww = Math.max(3, rw.width*scale);
      const rwh = Math.max(8, rw.length*scale);
      ctx.fillStyle = 'rgba(30,30,30,0.85)';
      ctx.fillRect(rwx-1, rwy-1, rww+2, rwh+2);
      ctx.fillStyle = 'rgba(240,240,240,0.95)';
      ctx.fillRect(rwx, rwy, rww, rwh);
      ctx.strokeStyle = 'rgba(255,255,80,0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rwx, rwy, rww, rwh);
      ctx.fillStyle = '#fff';
      ctx.font = detailed ? '11px monospace' : '9px monospace';
      ctx.textAlign = 'left';
      ctx.fillText('PISTA', toX(rw.x) + 4, toY(rw.z));
    }
    // helipad
    const hp = game.world && game.world.helipad;
    if (hp) {
      ctx.strokeStyle = '#7dff9a'; ctx.beginPath(); ctx.arc(toX(hp.x), toY(hp.z), Math.max(3, hp.radius*scale), 0, Math.PI*2); ctx.stroke();
      if (detailed) { ctx.fillStyle = '#7dff9a'; ctx.font='11px monospace'; ctx.textAlign='left'; ctx.fillText('HELIPUERTO', toX(hp.x)+4, toY(hp.z)-4); }
    }
    // targets
    for (const t of (game.world && game.world.targets ? game.world.targets : [])) {
      if (!t.alive) continue;
      const x = toX(t.x), y = toY(t.z);
      if (x < rect.x-10 || x > rect.x+rect.w+10 || y < rect.y-10 || y > rect.y+rect.h+10) continue;
      const isLocked = game.locked === t;
      ctx.fillStyle = isLocked ? 'rgb(255,240,90)' : (isDefense(t.kind) ? 'rgb(255,120,90)' : 'rgb(90,255,140)');
      ctx.beginPath(); ctx.arc(x, y, isLocked ? 4 : 3, 0, Math.PI*2); ctx.fill();
      if (detailed) {
        ctx.fillStyle = isLocked ? 'rgb(255,240,120)' : 'rgb(190,255,200)';
        ctx.font = '10px monospace';
        ctx.textAlign = 'left';
        const d = Math.hypot(t.x - plane.x, (plane.y||0) - (t.y||0), t.z - plane.z);
        ctx.fillText(`${t.name} ${(d/1000).toFixed(1)}km`, x + 5, y - 4);
      }
    }
    // player
    const px = toX(plane.x), py = toY(plane.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-plane.yaw);
    ctx.fillStyle = 'rgb(120,220,255)';
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5, 7); ctx.lineTo(0, 4); ctx.lineTo(-5, 7); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (detailed) {
      ctx.fillStyle = 'rgb(120,220,255)'; ctx.font='11px monospace'; ctx.textAlign='left';
      ctx.fillText('TÚ', px + 8, py + 4);
      // distance line from center/player to cursor center point
      const cd = Math.hypot(centerX - plane.x, centerZ - plane.z);
      if (cd > 10) {
        ctx.strokeStyle = 'rgba(255,255,120,0.5)'; ctx.setLineDash([4,4]);
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(toX(centerX), toY(centerZ)); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,255,120,0.9)'; ctx.fillText(`${(cd/1000).toFixed(2)} km`, (px+toX(centerX))/2 + 4, (py+toY(centerZ))/2 - 4);
      }
    }
    // scale bar
    const barM = step;
    const barW = barM * scale;
    const bx = rect.x + 10, by = rect.y + rect.h - 10;
    ctx.strokeStyle = 'rgba(180,255,190,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + barW, by); ctx.stroke();
    ctx.fillStyle = 'rgba(180,255,190,0.8)'; ctx.font='10px monospace'; ctx.textAlign='left';
    ctx.fillText(`${barM}m`, bx, by - 4);
    ctx.restore();
  }

  drawRadarScope(ctx, center, plane, locked, game, radius = null, opts = {}) {
    const r = radius != null ? radius : (this.r - 2);
    const [cx, cy] = center;
    if (!opts.noBackground) fillCircle(ctx, "rgba(8,28,16,0.96)", center, r);
    for (const k of [1, 2, 3]) ringCircle(ctx, opts.noBackground ? "rgba(90,190,110,0.55)" : "rgb(70,160,90)", center, Math.trunc((r * k) / 4), 1);
    drawLine(ctx, opts.noBackground ? "rgba(90,190,110,0.45)" : "rgb(70,160,90)", [cx, cy - r + 2], [cx, cy + r - 2], 1);
    drawLine(ctx, opts.noBackground ? "rgba(90,190,110,0.45)" : "rgb(70,160,90)", [cx - r + 2, cy], [cx + r - 2, cy], 1);
    // diagonal marks
    drawLine(ctx, opts.noBackground ? "rgba(70,150,90,0.35)" : "rgb(50,120,70)", [cx - (r-4)*0.707, cy - (r-4)*0.707], [cx + (r-4)*0.707, cy + (r-4)*0.707], 1);
    drawLine(ctx, opts.noBackground ? "rgba(70,150,90,0.35)" : "rgb(50,120,70)", [cx - (r-4)*0.707, cy + (r-4)*0.707], [cx + (r-4)*0.707, cy - (r-4)*0.707], 1);
    const time = game ? game.time : 0;
    const sweep = time * 2.2;
    drawLine(ctx, "rgb(120,255,150)", [cx, cy], [cx + Math.sin(sweep) * (r - 2), cy - Math.cos(sweep) * (r - 2)], 2);
    ringCircle(ctx, "rgb(110,140,120)", center, r, 2);

    const range = this.radarRange;
    const sinY = Math.sin(plane.yaw), cosY = Math.cos(plane.yaw);
    const scopePoint = (x, z) => {
      const dx = x - plane.x, dz = z - plane.z;
      const right = dx * cosY - dz * sinY;
      const ahead = dx * sinY + dz * cosY;
      if (Math.hypot(right, ahead) > range) return null;
      return [cx + (right / range) * (r - 4), cy - (ahead / range) * (r - 4)];
    };

    if (game && game.world && game.world.runway) {
      const rw = game.world.runway;
      const ends = [-1, 1].map((s) => scopePoint(rw.x, rw.z + (s * rw.length) / 2));
      if (ends[0] && ends[1]) drawLine(ctx, "rgb(225,228,235)", ends[0], ends[1], 2);
    }
    const targets = game ? (game.nearby || []) : [];
    for (const t of targets) {
      const p = scopePoint(t.x, t.z);
      if (!p) continue;
      if (t.alive && typeof isDefense === "function" && isDefense(t.kind)) {
        fillPoly(ctx, "rgb(255,150,40)", [[p[0], p[1] - 4], [p[0] - 4, p[1] + 3], [p[0] + 4, p[1] + 3]]);
      } else {
        fillCircle(ctx, t.alive ? "rgb(255,80,60)" : "rgb(120,120,120)", p, 2.5);
      }
      if (t === locked) strokeRectIn(ctx, "rgb(255,225,90)", p[0] - 5, p[1] - 5, 10, 10, 1.5);
    }
    const missiles = game && game.defenses ? (game.defenses.missiles || []) : [];
    for (const m of missiles) {
      const p = scopePoint(m.pos[0], m.pos[2]);
      if (p && Math.trunc(time * 8) % 2 === 0) fillCircle(ctx, "#fff", p, 2.5);
    }
    // Allied wingmen
    const allies = (game && game.allies) || [];
    for (const a of allies) {
      if (!a.alive) continue;
      const p = scopePoint(a.x, a.z);
      if (!p) continue;
      const col = a.role === 'cap' ? 'rgb(80,170,255)' : 'rgb(90,220,120)';
      fillCircle(ctx, col, p, 3);
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(p[0]-4,p[1]); ctx.lineTo(p[0]+4,p[1]); ctx.stroke();
    }
    // Off-radar edge indicators for runway and objective (telemetry in radar)
    const edgeMark = (x, z, color, short) => {
      const dx = x - plane.x, dz = z - plane.z;
      const dist = Math.hypot(dx, dz);
      const right = dx * cosY - dz * sinY;
      const ahead = dx * sinY + dz * cosY;
      if (Math.hypot(right, ahead) <= range) return;
      const a = Math.atan2(right, ahead);
      const ex = cx + Math.sin(a) * (r - 7);
      const ey = cy - Math.cos(a) * (r - 7);
      ctx.save();
      ctx.translate(ex, ey); ctx.rotate(a);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(-3, 3); ctx.lineTo(3, 3); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = color;
      ctx.font = '6px monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lx = cx + Math.sin(a) * (r - 16);
      const ly = cy - Math.cos(a) * (r - 16);
      ctx.fillText(short, lx, ly - 4);
      ctx.fillText(`${(dist / 1000).toFixed(1)}`, lx, ly + 4);
    };
    if (game && game.world && game.world.runway) {
      const rw = game.world.runway;
      edgeMark(rw.x, rw.z, 'rgb(225,228,235)', 'RWY');
    }
    const obj = locked && locked.alive ? locked : (game && game.world ? game.world.targets.find(t => t.alive) : null);
    if (obj) edgeMark(obj.x, obj.z, locked && locked.alive ? 'rgb(255,225,90)' : 'rgb(255,80,60)', 'OBJ');
    fillPoly(ctx, "rgb(120,255,150)", [[cx, cy - 5], [cx - 3, cy + 3], [cx + 3, cy + 3]]);
  }

  drawWeaponRow(ctx, game, cx, y, m) {
    // legacy (kept unused) - weapon selector moved to armament panel
  }

  drawInfo(ctx, plane, game) {
    const m = this.infoRect;
    if (!m || !game || !game.world) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const green = "rgb(110,255,130)", dim = "rgb(55,110,65)", amber = "rgb(255,190,70)", white = I_TICK;
    const cx = m.x + m.w / 2;
    const warnGround = game.groundWarning && game.groundWarning();
    const fuelLow = plane.fuel > 0 && plane.fuel < C.FUEL_LOW && !plane.onGround;
    const fuelOut = plane.fuel <= 0 && !plane.onGround;
    const missileWarn = game.defenses && game.defenses.missileWarning;
    const hdr = warnGround || missileWarn || game.warningReason ? "⚠ ALERTA" : "MISIÓN";
    const hdrColor = warnGround || missileWarn || game.warningReason ? I_RED : green;
    centeredText(ctx, this.fontMfd, hdr, hdrColor, [cx, m.y + 10]);
    drawLine(ctx, dim, [m.x + 6, m.y + 17], [m.x + m.w - 6, m.y + 17], 1);

    const world = game.world;
    const total = world.targets.length;
    const done = total - world.targetsLeft;
    const time = typeof fmtTime === "function" ? fmtTime(game.missionTime) : "";
    const rw = world.runway;
    const rwDist = rw.distance(plane.x, plane.z);
    const rwBrg = mod(deg(Math.atan2(rw.x - plane.x, rw.z - plane.z)) - plane.headingDeg + 540, 360) - 180;
    const rwBrgTxt = `${rwBrg >= 0 ? 'D' : 'I'}${Math.abs(Math.round(rwBrg))}°`;
    const rwLine = rwDist > 0 ? `PISTA ${(rwDist / 1000).toFixed(1)}KM ${rwBrgTxt}` : `SOBRE PISTA`;

    // All warnings/alerts go here (mission/info panel)
    let alert = null;
    if (game.warningReason) alert = [I_RED, game.warningReason];
    else if (warnGround) alert = [I_RED, Math.trunc(game.time * 8) % 2 === 0 ? 'PULL UP - SUELO' : 'TIRA ARRIBA'];
    else if (missileWarn) alert = [I_RED, Math.trunc(game.time * 6) % 2 === 0 ? '¡MISIL! F:BENGALAS' : `BENGALAS ${game.flares}`];
    else if (plane.stalled && !plane.onGround) alert = [I_RED, '¡PÉRDIDA! BAJA MORRO'];
    else if (fuelOut) alert = [I_RED, Math.trunc(game.time * 4) % 2 === 0 ? 'SIN COMBUSTIBLE' : 'PLANEA A PISTA'];
    else if (fuelLow) alert = [amber, Math.trunc(game.time * 2) % 2 === 0 ? 'COMBUSTIBLE BAJO' : 'VUELVE A PISTA'];
    else if (game.onRunway && game.onRunway()) alert = [amber, 'EN PISTA P:REARMAR'];
    else if (plane.onGround) alert = [amber, 'EN TIERRA: VE A PISTA'];
    else if (game.messageTime > 0 && game.message) alert = [amber, game.message.toUpperCase().slice(0, 28)];

    const fuelPct = Math.round((plane.fuel || 0) * 100);
    const burnRate = (0.35 + 0.65 * (plane.throttle || 0)) / (C.FUEL_MINUTES * 60);
    const fuelSec = burnRate > 0 ? (plane.fuel / burnRate) : 0;
    const fuelTxt = (typeof fmtTime === 'function') ? fmtTime(Math.max(0, fuelSec)) : '0:00';
    const lines = [
      [white, `M${world.mission} OBJ ${done}/${total}  ${time}`],
      [white, `COMB ${fuelPct}%  TIEMPO ~${fuelTxt}`],
      [dim, `PTS ${game.score} AV ${game.aircraft}  ${rwLine}`],
      alert || (game.locked ? [amber, `BLANCO: ${game.locked.name}`] : [dim, `OBJ REST ${world.targetsLeft}/${total}`]),
    ];
    const lh = Math.max(11, Math.trunc((m.h - 24) / 4));
    lines.slice(0, 4).forEach((l, i) => {
      const ly = m.y + 26 + i * lh;
      centeredText(ctx, this.fontMfd, l[1], l[0], [cx, ly]);
    });
  }

  drawAircraftPanel(ctx, plane, game) {
    const m = this.planeRect;
    if (!m || !game) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const green = "rgb(110,255,130)", dim = "rgb(55,110,65)", amber = "rgb(255,190,70)";
    const cx = m.x + m.w / 2;
    centeredText(ctx, this.fontMfd, "NAVE", green, [cx, m.y + 10]);
    drawLine(ctx, dim, [m.x + 6, m.y + 17], [m.x + m.w - 6, m.y + 17], 1);
    const mm = { x: m.x + 4, y: m.y + 20, w: m.w - 8, h: m.h - 24 };
    this.drawAircraftStatus(ctx, plane, game, mm);
  }

  drawArmamentPanel(ctx, plane, game) {
    const m = this.statusRect; // reuse panel slot
    if (!m || !game) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const green = "rgb(110,255,130)", dim = "rgb(55,110,65)", amber = "rgb(255,190,70)";
    const cx = m.x + m.w / 2;
    centeredText(ctx, this.fontMfd, "ARMAMENTO", green, [cx, m.y + 10]);
    drawLine(ctx, dim, [m.x + 6, m.y + 17], [m.x + m.w - 6, m.y + 17], 1);

    const kinds = [
      ['gun', 'CAÑON', game.gun.rounds],
      ['maverick', 'MAVERICK', game.launcher.count],
      ['bomb', 'BOMBA', game.bombs.count],
      ['rocket', 'COHETE', game.rockets.count],
    ];
    const selKind = SECONDARY[game.secondary][0];
    const selIdx = Math.max(0, kinds.findIndex(k => k[0] === selKind));
    const sel = kinds[selIdx];

    // Selected weapon + big ammo
    centeredText(ctx, this.fontLabel, sel[1], green, [cx, m.y + 32]);
    ctx.save();
    ctx.fillStyle = green;
    ctx.font = `bold ${Math.max(20, Math.trunc(this.r * 0.5))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(sel[2]), cx, m.y + 54);
    ctx.restore();
    centeredText(ctx, this.fontDial, "MUNICION", dim, [cx, m.y + 68]);

    // Weapon selector row
    const n = kinds.length;
    const pad = 6, gap = 4;
    const w = Math.min(42, Math.trunc((m.w - pad * 2 - gap * (n - 1)) / n));
    const h = 24;
    const totalW = n * w + (n - 1) * gap;
    let x0 = cx - totalW / 2;
    const top = m.y + 78;
    for (let i = 0; i < n; i++) {
      const [kind, label, ammo] = kinds[i];
      const selected = kind === selKind;
      const x = x0 + i * (w + gap);
      ctx.save();
      ctx.fillStyle = selected ? 'rgba(110,255,130,0.18)' : 'rgba(30,40,35,0.55)';
      ctx.strokeStyle = selected ? 'rgb(110,255,130)' : 'rgb(55,70,60)';
      ctx.lineWidth = selected ? 1.8 : 1;
      roundRectPath(ctx, x, top, w, h, 3);
      ctx.fill();
      ctx.stroke();
      const ic = selected ? 'rgb(110,255,130)' : 'rgb(120,140,125)';
      const ix = x + w / 2, iy = top + 7;
      ctx.strokeStyle = ic; ctx.fillStyle = ic; ctx.lineWidth = 1.2;
      if (kind === 'gun') { for (let b = -2; b <= 2; b++) { ctx.fillRect(ix - 6 + b * 3, iy - 1, 1.5, 4); } }
      else if (kind === 'maverick') { ctx.beginPath(); ctx.moveTo(ix, iy - 4); ctx.lineTo(ix + 3, iy + 2); ctx.lineTo(ix - 3, iy + 2); ctx.closePath(); ctx.fill(); ctx.fillRect(ix - 1, iy + 2, 2, 2); }
      else if (kind === 'bomb') { ctx.beginPath(); ctx.ellipse(ix, iy + 1, 3, 4, 0, 0, TAU); ctx.fill(); }
      else if (kind === 'rocket') { ctx.fillRect(ix - 1.5, iy - 3, 3, 6); ctx.beginPath(); ctx.moveTo(ix, iy - 5); ctx.lineTo(ix + 2.5, iy - 2); ctx.lineTo(ix - 2.5, iy - 2); ctx.closePath(); ctx.fill(); }
      ctx.fillStyle = selected ? 'rgb(110,255,130)' : 'rgb(140,160,145)';
      ctx.font = '9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ammo), ix, top + 18);
      ctx.restore();
    }

    const gear = plane.gearDown ? 'TREN DOWN' : 'TREN UP';
    centeredText(ctx, this.fontDial, `${gear}  BENGALAS:${game.flares}`, plane.gearDown ? dim : amber, [cx, m.y + m.h - 8]);
  }

  drawAircraftStatus(ctx, plane, game, m) {
    const cx = m.x + m.w / 2;
    const cy = m.y + Math.floor(m.h * 0.56);
    const green = "rgb(110,255,130)", dim = "rgb(55,110,65)", amber = "rgb(255,190,70)", red = "rgb(255,80,70)";
    const damaged = plane.health < C.PLANE_DAMAGED;
    const bodyCol = damaged ? amber : "rgb(150,210,160)";
    const sel = game ? (SECONDARY[game.secondary] && SECONDARY[game.secondary][0]) : null;
    ctx.save();
    const apache = plane.vehicleType === 'apache';
    const S = Math.min(1.0, m.w / 120); // scale
    const hl = (kind) => sel === kind ? "rgb(120,255,140)" : dim;
    const hlFill = (kind) => sel === kind ? "rgba(120,255,140,0.25)" : "rgba(40,60,45,0.2)";

    if (apache) {
      // fuselage
      ctx.strokeStyle = bodyCol; ctx.lineWidth = 1.4;
      ctx.strokeRect(cx - 5*S, cy - 12*S, 10*S, 22*S);
      // cockpit
      ctx.strokeRect(cx - 3*S, cy - 9*S, 6*S, 5*S);
      // rotor
      ctx.beginPath(); ctx.moveTo(cx - 20*S, cy - 7*S); ctx.lineTo(cx + 20*S, cy - 7*S); ctx.stroke();
      // tail boom
      ctx.beginPath(); ctx.moveTo(cx, cy + 10*S); ctx.lineTo(cx, cy + 20*S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 5*S, cy + 20*S); ctx.lineTo(cx + 5*S, cy + 20*S); ctx.stroke();
      // stub wings
      ctx.beginPath(); ctx.moveTo(cx - 14*S, cy + 1*S); ctx.lineTo(cx + 14*S, cy + 1*S); ctx.stroke();

      // weapon stations
      const stations = [
        {x: cx - 14*S, y: cy + 4*S, kind: 'rocket'},
        {x: cx - 9*S,  y: cy + 4*S, kind: 'maverick'},
        {x: cx + 9*S,  y: cy + 4*S, kind: 'bomb'},
        {x: cx + 14*S, y: cy + 4*S, kind: 'rocket'},
      ];
      for (const st of stations) {
        ctx.strokeStyle = hl(st.kind); ctx.fillStyle = hlFill(st.kind); ctx.lineWidth = sel === st.kind ? 1.8 : 1;
        ctx.fillRect(st.x - 2.5*S, st.y - 2*S, 5*S, 5*S);
        ctx.strokeRect(st.x - 2.5*S, st.y - 2*S, 5*S, 5*S);
      }
      // gun nose
      ctx.strokeStyle = hl('gun'); ctx.fillStyle = hlFill('gun'); ctx.lineWidth = sel === 'gun' ? 1.8 : 1;
      ctx.fillRect(cx - 2*S, cy - 17*S, 4*S, 5*S);
      ctx.strokeRect(cx - 2*S, cy - 17*S, 4*S, 5*S);

      // gear/skids
      const gearCol = plane.gearDown ? green : amber;
      ctx.strokeStyle = gearCol; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(cx - 8*S, cy + 2*S); ctx.lineTo(cx - 8*S, cy + 12*S); ctx.moveTo(cx + 8*S, cy + 2*S); ctx.lineTo(cx + 8*S, cy + 12*S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 10*S, cy + 12*S); ctx.lineTo(cx - 6*S, cy + 12*S); ctx.moveTo(cx + 6*S, cy + 12*S); ctx.lineTo(cx + 10*S, cy + 12*S); ctx.stroke();

      if (plane.throttle > 0.8 && !plane.onGround) {
        ctx.fillStyle = "rgb(255,140,40)";
        ctx.fillRect(cx - 3*S, cy + 10*S, 2*S, 3*S); ctx.fillRect(cx + 1*S, cy + 10*S, 2*S, 3*S);
      }
    } else if (plane.vehicleType === 'f14') {
      // F-14 schematic
      ctx.strokeStyle = bodyCol; ctx.lineWidth = 1.4;
      // fuselage
      ctx.beginPath(); ctx.moveTo(cx, cy - 22*S); ctx.lineTo(cx + 3.5*S, cy - 14*S); ctx.lineTo(cx + 4*S, cy + 12*S); ctx.lineTo(cx - 4*S, cy + 12*S); ctx.lineTo(cx - 3.5*S, cy - 14*S); ctx.closePath(); ctx.stroke();
      // glove / fixed root
      ctx.beginPath(); ctx.moveTo(cx - 10*S, cy - 2*S); ctx.lineTo(cx + 10*S, cy - 2*S); ctx.lineTo(cx + 8*S, cy + 4*S); ctx.lineTo(cx - 8*S, cy + 4*S); ctx.closePath(); ctx.stroke();
      // swept wings
      ctx.beginPath(); ctx.moveTo(cx - 10*S, cy - 1*S); ctx.lineTo(cx - 20*S, cy + 8*S); ctx.lineTo(cx - 16*S, cy + 10*S); ctx.lineTo(cx - 7*S, cy + 4*S); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 10*S, cy - 1*S); ctx.lineTo(cx + 20*S, cy + 8*S); ctx.lineTo(cx + 16*S, cy + 10*S); ctx.lineTo(cx + 7*S, cy + 4*S); ctx.closePath(); ctx.stroke();
      // tailplanes
      ctx.beginPath(); ctx.moveTo(cx - 9*S, cy + 12*S); ctx.lineTo(cx + 9*S, cy + 12*S); ctx.lineTo(cx + 7*S, cy + 15*S); ctx.lineTo(cx - 7*S, cy + 15*S); ctx.closePath(); ctx.stroke();
      // twin vertical tails
      ctx.strokeRect(cx - 5*S, cy + 7*S, 1.5*S, 6*S); ctx.strokeRect(cx + 3.5*S, cy + 7*S, 1.5*S, 6*S);
      // engine nozzles
      ctx.strokeRect(cx - 5*S, cy + 10*S, 3*S, 6*S); ctx.strokeRect(cx + 2*S, cy + 10*S, 3*S, 6*S);
      // weapon stations (AIMs)
      const stations = [
        {x: cx - 16*S, y: cy + 8*S, kind: 'maverick', label: 'M'},
        {x: cx - 10*S, y: cy + 5*S, kind: 'maverick', label: 'M'},
        {x: cx + 10*S, y: cy + 5*S, kind: 'maverick', label: 'M'},
        {x: cx + 16*S, y: cy + 8*S, kind: 'maverick', label: 'M'},
      ];
      for (const st of stations) {
        const active = sel === st.kind;
        ctx.strokeStyle = hl(st.kind); ctx.fillStyle = hlFill(st.kind); ctx.lineWidth = active ? 1.8 : 1;
        ctx.fillRect(st.x - 2.2*S, st.y - 2.5*S, 4.4*S, 6*S);
        ctx.strokeRect(st.x - 2.2*S, st.y - 2.5*S, 4.4*S, 6*S);
        ctx.fillStyle = active ? "rgb(120,255,140)" : "rgb(70,100,75)";
        ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(st.label, st.x, st.y + 0.5*S);
      }
      // gun
      const gunActive = sel === 'gun';
      ctx.strokeStyle = hl('gun'); ctx.fillStyle = hlFill('gun'); ctx.lineWidth = gunActive ? 1.8 : 1;
      ctx.fillRect(cx - 2*S, cy - 23*S, 4*S, 5*S); ctx.strokeRect(cx - 2*S, cy - 23*S, 4*S, 5*S);
      ctx.fillStyle = gunActive ? "rgb(120,255,140)" : "rgb(70,100,75)";
      ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`; ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillText('G', cx, cy - 20.5*S);
      const gearCol = plane.gearDown ? green : amber;
      ctx.strokeStyle = gearCol; ctx.lineWidth = 1.8;
      if (plane.gearDown) {
        ctx.beginPath(); ctx.moveTo(cx, cy - 10*S); ctx.lineTo(cx, cy - 5*S); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke();
        for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + side*5*S, cy + 4*S); ctx.lineTo(cx + side*5*S, cy + 9*S); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + side*5*S, cy + 10.5*S, 1.8*S, 0, TAU); ctx.stroke(); }
      } else {
        ctx.setLineDash([2,2]); ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke(); for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(cx + side*5*S, cy + 10.5*S, 1.8*S, 0, TAU); ctx.stroke(); } ctx.setLineDash([]);
      }
      if (plane.throttle > 0.9 && plane.fuel > 0 && !plane.onGround) {
        ctx.fillStyle = "rgba(255,70,30,0.9)"; ctx.fillRect(cx - 4.5*S, cy + 16*S, 2.5*S, 5*S); ctx.fillRect(cx + 2*S, cy + 16*S, 2.5*S, 5*S);
        ctx.fillStyle = "rgba(90,170,255,0.95)"; ctx.fillRect(cx - 4*S, cy + 16*S, 1*S, 3*S); ctx.fillRect(cx + 3*S, cy + 16*S, 1*S, 3*S);
      }
    } else if (plane.vehicleType === 'f18') {
      // F/A-18 schematic
      ctx.strokeStyle = bodyCol; ctx.lineWidth = 1.4;
      // fuselage
      ctx.beginPath(); ctx.moveTo(cx, cy - 21*S); ctx.lineTo(cx + 4*S, cy - 13*S); ctx.lineTo(cx + 4*S, cy + 11*S); ctx.lineTo(cx - 4*S, cy + 11*S); ctx.lineTo(cx - 4*S, cy - 13*S); ctx.closePath(); ctx.stroke();
      // LEX
      ctx.beginPath(); ctx.moveTo(cx - 4*S, cy - 8*S); ctx.lineTo(cx - 10*S, cy - 2*S); ctx.lineTo(cx - 6*S, cy + 2*S); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 4*S, cy - 8*S); ctx.lineTo(cx + 10*S, cy - 2*S); ctx.lineTo(cx + 6*S, cy + 2*S); ctx.closePath(); ctx.stroke();
      // wings
      ctx.beginPath(); ctx.moveTo(cx - 10*S, cy - 1*S); ctx.lineTo(cx - 22*S, cy + 4*S); ctx.lineTo(cx - 20*S, cy + 7*S); ctx.lineTo(cx - 7*S, cy + 4*S); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 10*S, cy - 1*S); ctx.lineTo(cx + 22*S, cy + 4*S); ctx.lineTo(cx + 20*S, cy + 7*S); ctx.lineTo(cx + 7*S, cy + 4*S); ctx.closePath(); ctx.stroke();
      // tailplanes
      ctx.beginPath(); ctx.moveTo(cx - 9*S, cy + 11*S); ctx.lineTo(cx + 9*S, cy + 11*S); ctx.lineTo(cx + 7*S, cy + 14*S); ctx.lineTo(cx - 7*S, cy + 14*S); ctx.closePath(); ctx.stroke();
      // canted twin vertical tails
      ctx.beginPath(); ctx.moveTo(cx - 6*S, cy + 8*S); ctx.lineTo(cx - 8*S, cy + 3*S); ctx.lineTo(cx - 6.5*S, cy + 2.5*S); ctx.lineTo(cx - 4.5*S, cy + 8*S); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 6*S, cy + 8*S); ctx.lineTo(cx + 8*S, cy + 3*S); ctx.lineTo(cx + 6.5*S, cy + 2.5*S); ctx.lineTo(cx + 4.5*S, cy + 8*S); ctx.closePath(); ctx.stroke();
      // engines
      ctx.strokeRect(cx - 4*S, cy + 9*S, 3*S, 6*S); ctx.strokeRect(cx + 1*S, cy + 9*S, 3*S, 6*S);
      // weapon stations
      const stations = [
        {x: cx - 18*S, y: cy + 5*S, kind: 'maverick', label: 'M'},
        {x: cx - 12*S, y: cy + 4*S, kind: 'maverick', label: 'M'},
        {x: cx + 12*S, y: cy + 4*S, kind: 'maverick', label: 'M'},
        {x: cx + 18*S, y: cy + 5*S, kind: 'maverick', label: 'M'},
      ];
      for (const st of stations) {
        const active = sel === st.kind;
        ctx.strokeStyle = hl(st.kind); ctx.fillStyle = hlFill(st.kind); ctx.lineWidth = active ? 1.8 : 1;
        ctx.fillRect(st.x - 2.2*S, st.y - 2.5*S, 4.4*S, 6*S);
        ctx.strokeRect(st.x - 2.2*S, st.y - 2.5*S, 4.4*S, 6*S);
        ctx.fillStyle = active ? "rgb(120,255,140)" : "rgb(70,100,75)";
        ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(st.label, st.x, st.y + 0.5*S);
      }
      // gun
      const gunActive = sel === 'gun';
      ctx.strokeStyle = hl('gun'); ctx.fillStyle = hlFill('gun'); ctx.lineWidth = gunActive ? 1.8 : 1;
      ctx.fillRect(cx - 2*S, cy - 22*S, 4*S, 5*S); ctx.strokeRect(cx - 2*S, cy - 22*S, 4*S, 5*S);
      ctx.fillStyle = gunActive ? "rgb(120,255,140)" : "rgb(70,100,75)";
      ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`; ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillText('G', cx, cy - 19.5*S);
      // gear
      const gearCol = plane.gearDown ? green : amber;
      ctx.strokeStyle = gearCol; ctx.lineWidth = 1.8;
      if (plane.gearDown) {
        ctx.beginPath(); ctx.moveTo(cx, cy - 10*S); ctx.lineTo(cx, cy - 5*S); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke();
        for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + side*5*S, cy + 4*S); ctx.lineTo(cx + side*5*S, cy + 9*S); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + side*5*S, cy + 10.5*S, 1.8*S, 0, TAU); ctx.stroke(); }
      } else {
        ctx.setLineDash([2,2]); ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke(); for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(cx + side*5*S, cy + 10.5*S, 1.8*S, 0, TAU); ctx.stroke(); } ctx.setLineDash([]);
      }
      if (plane.throttle > 0.9 && plane.fuel > 0 && !plane.onGround) {
        ctx.fillStyle = "rgba(255,70,30,0.9)"; ctx.fillRect(cx - 3.5*S, cy + 15*S, 2*S, 5*S); ctx.fillRect(cx + 1.5*S, cy + 15*S, 2*S, 5*S);
        ctx.fillStyle = "rgba(90,170,255,0.95)"; ctx.fillRect(cx - 3*S, cy + 15*S, 1*S, 3*S); ctx.fillRect(cx + 2*S, cy + 15*S, 1*S, 3*S);
      }
    } else {
      // A-10 schematic (bigger)
      ctx.strokeStyle = bodyCol; ctx.lineWidth = 1.4;
      // fuselage
      ctx.beginPath(); ctx.moveTo(cx, cy - 20*S); ctx.lineTo(cx + 4*S, cy - 12*S); ctx.lineTo(cx + 4*S, cy + 10*S); ctx.lineTo(cx - 4*S, cy + 10*S); ctx.lineTo(cx - 4*S, cy - 12*S); ctx.closePath(); ctx.stroke();
      // wings
      ctx.beginPath(); ctx.moveTo(cx - 22*S, cy - 2*S); ctx.lineTo(cx + 22*S, cy - 2*S); ctx.lineTo(cx + 22*S, cy + 3*S); ctx.lineTo(cx - 22*S, cy + 3*S); ctx.closePath(); ctx.stroke();
      // tailplane
      ctx.beginPath(); ctx.moveTo(cx - 9*S, cy + 10*S); ctx.lineTo(cx + 9*S, cy + 10*S); ctx.lineTo(cx + 8*S, cy + 14*S); ctx.lineTo(cx - 8*S, cy + 14*S); ctx.closePath(); ctx.stroke();
      // vertical tails
      ctx.strokeRect(cx - 7*S, cy + 6*S, 1.5*S, 5*S); ctx.strokeRect(cx + 5.5*S, cy + 6*S, 1.5*S, 5*S);
      // engines
      ctx.strokeRect(cx - 9*S, cy + 0*S, 5*S, 9*S); ctx.strokeRect(cx + 4*S, cy + 0*S, 5*S, 9*S);

      // weapon stations on wings/fuselage
      const stations = [
        {x: cx - 18*S, y: cy + 4*S, kind: 'rocket', label: 'R'},
        {x: cx - 12*S, y: cy + 4*S, kind: 'bomb',   label: 'B'},
        {x: cx - 7*S,  y: cy + 4*S, kind: 'maverick',label: 'M'},
        {x: cx + 7*S,  y: cy + 4*S, kind: 'maverick',label: 'M'},
        {x: cx + 12*S, y: cy + 4*S, kind: 'bomb',   label: 'B'},
        {x: cx + 18*S, y: cy + 4*S, kind: 'rocket', label: 'R'},
      ];
      for (const st of stations) {
        const active = sel === st.kind;
        ctx.strokeStyle = hl(st.kind); ctx.fillStyle = hlFill(st.kind); ctx.lineWidth = active ? 1.8 : 1;
        ctx.fillRect(st.x - 2.8*S, st.y - 2.5*S, 5.6*S, 6*S);
        ctx.strokeRect(st.x - 2.8*S, st.y - 2.5*S, 5.6*S, 6*S);
        if (active) {
          // pylon glow
          ctx.strokeStyle = "rgb(120,255,140)";
          ctx.beginPath(); ctx.moveTo(st.x, cy + 3*S); ctx.lineTo(st.x, st.y - 2.5*S); ctx.stroke();
        }
        ctx.fillStyle = active ? "rgb(120,255,140)" : "rgb(70,100,75)";
        ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(st.label, st.x, st.y + 0.5*S);
      }
      // gun (GAU-8) nose
      const gunActive = sel === 'gun';
      ctx.strokeStyle = hl('gun'); ctx.fillStyle = hlFill('gun'); ctx.lineWidth = gunActive ? 1.8 : 1;
      ctx.fillRect(cx - 2.2*S, cy - 22*S, 4.4*S, 6*S); ctx.strokeRect(cx - 2.2*S, cy - 22*S, 4.4*S, 6*S);
      if (gunActive) {
        ctx.fillStyle = "rgb(120,255,140)";
        ctx.fillRect(cx - 1*S, cy - 24*S, 2*S, 2*S);
      }
      ctx.fillStyle = gunActive ? "rgb(120,255,140)" : "rgb(70,100,75)";
      ctx.font = `${Math.max(6, Math.floor(6*S))}px monospace`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('G', cx, cy - 19*S);

      // landing gear
      const gearCol = plane.gearDown ? green : amber;
      ctx.strokeStyle = gearCol; ctx.lineWidth = 1.8;
      if (plane.gearDown) {
        // nose
        ctx.beginPath(); ctx.moveTo(cx, cy - 10*S); ctx.lineTo(cx, cy - 5*S); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke();
        // mains
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(cx + side*7*S, cy + 3*S); ctx.lineTo(cx + side*7*S, cy + 9*S); ctx.stroke();
          ctx.beginPath(); ctx.arc(cx + side*7*S, cy + 10.5*S, 1.8*S, 0, TAU); ctx.stroke();
        }
      } else {
        // retracted indicators
        ctx.setLineDash([2,2]);
        ctx.beginPath(); ctx.arc(cx, cy - 3.8*S, 1.8*S, 0, TAU); ctx.stroke();
        for (const side of [-1, 1]) ctx.beginPath(), ctx.arc(cx + side*7*S, cy + 10.5*S, 1.8*S, 0, TAU), ctx.stroke();
        ctx.setLineDash([]);
      }

      // afterburner / engine glow
      if (plane.throttle > 0.9 && plane.fuel > 0 && !plane.onGround) {
        ctx.fillStyle = "rgba(255,70,30,0.9)";
        ctx.fillRect(cx - 8*S, cy + 9*S, 3*S, 5*S); ctx.fillRect(cx + 5*S, cy + 9*S, 3*S, 5*S);
        ctx.fillStyle = "rgba(90,170,255,0.95)";
        ctx.fillRect(cx - 7*S, cy + 9*S, 1*S, 3*S); ctx.fillRect(cx + 6*S, cy + 9*S, 1*S, 3*S);
      }
    }

    // damage marks
    if (damaged) {
      ctx.strokeStyle = red; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(cx - 12*S, cy - 14*S); ctx.lineTo(cx - 6*S, cy - 8*S); ctx.moveTo(cx - 6*S, cy - 14*S); ctx.lineTo(cx - 12*S, cy - 8*S); ctx.stroke();
    }

    const gearLabel = plane.gearDown ? "TREN DOWN" : "TREN UP";
    centeredText(ctx, this.fontDial, gearLabel, plane.gearDown ? dim : amber, [cx, m.y + m.h - 20]);
    if (game) {
      const name = (SECONDARY[game.secondary] && SECONDARY[game.secondary][1]) || '';
      centeredText(ctx, this.fontDial, name.toUpperCase().slice(0, 12), green, [cx, m.y + m.h - 8]);
    }
    if (plane.vehicleType !== 'apache' && plane.throttle > 0.9 && plane.fuel > 0) {
      centeredText(ctx, this.fontDial, "POSTCOMB", "rgb(255,140,60)", [cx, m.y + 18]);
    }
    ctx.restore();
  }

  drawMfd(ctx, plane, target, game = null) {
    const m = this.mfdRect;
    if (!m) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();

    const green = "rgb(110,255,130)";
    const dim = "rgb(55,110,65)";
    const amber = "rgb(255,190,70)";
    const red = "rgb(255,80,70)";
    const cx = m.x + m.w / 2;
    centeredText(ctx, this.fontMfd, "OBJETIVO", green, [cx, m.y + 10]);
    drawLine(ctx, dim, [m.x + 6, m.y + 17], [m.x + m.w - 6, m.y + 17], 1);

    if (!target) {
      centeredText(ctx, this.fontMfd, "SIN BLANCO", dim, [cx, m.y + m.h / 2 - 2]);
      centeredText(ctx, this.fontMfd, "TAB: FIJAR", dim, [cx, m.y + m.h / 2 + 12]);
      return;
    }

    const dist = dist3([plane.x, plane.y, plane.z], target.center);
    const bearing = mod(deg(Math.atan2(target.center[0] - plane.x, target.center[2] - plane.z)) - plane.headingDeg + 540, 360) - 180;
    const alive = target.alive;
    const status = alive ? "ACTIVO" : "DESTRUIDO";
    const statusCol = alive ? (isDefense(target.kind) ? amber : green) : red;

    // miniatura de avión objetivo
    if (['bandit','mig21','mig29','su27'].includes(target.kind)) {
      const ax = cx, ay = m.y + 38;
      ctx.save();
      ctx.strokeStyle = statusCol; ctx.lineWidth = 1.4;
      if (target.kind === 'mig21') {
        // MiG-21: delta wing, single tail
        ctx.beginPath(); ctx.moveTo(ax, ay - 12); ctx.lineTo(ax + 2.5, ay - 5); ctx.lineTo(ax + 2.5, ay + 7); ctx.lineTo(ax - 2.5, ay + 7); ctx.lineTo(ax - 2.5, ay - 5); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 12, ay + 4); ctx.lineTo(ax - 2.5, ay - 2); ctx.lineTo(ax + 2.5, ay - 2); ctx.lineTo(ax + 12, ay + 4); ctx.lineTo(ax + 2.5, ay + 4); ctx.lineTo(ax - 2.5, ay + 4); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 4, ay + 7); ctx.lineTo(ax + 4, ay + 7); ctx.lineTo(ax + 3, ay + 10); ctx.lineTo(ax - 3, ay + 10); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax, ay + 4); ctx.lineTo(ax, ay + 9); ctx.stroke();
      } else if (target.kind === 'su27') {
        // Su-27: large twin-tail, swept wings
        ctx.beginPath(); ctx.moveTo(ax, ay - 13); ctx.lineTo(ax + 3, ay - 6); ctx.lineTo(ax + 3, ay + 8); ctx.lineTo(ax - 3, ay + 8); ctx.lineTo(ax - 3, ay - 6); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 13, ay + 2); ctx.lineTo(ax - 3, ay - 2); ctx.lineTo(ax + 3, ay - 2); ctx.lineTo(ax + 13, ay + 2); ctx.lineTo(ax + 9, ay + 5); ctx.lineTo(ax + 3, ay + 3); ctx.lineTo(ax - 3, ay + 3); ctx.lineTo(ax - 9, ay + 5); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 6, ay + 8); ctx.lineTo(ax + 6, ay + 8); ctx.lineTo(ax + 5, ay + 11); ctx.lineTo(ax - 5, ay + 11); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 2, ay + 5); ctx.lineTo(ax - 3, ay + 10); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax + 2, ay + 5); ctx.lineTo(ax + 3, ay + 10); ctx.stroke();
      } else {
        // MiG-29 / bandit: twin-tail, swept wings
        ctx.beginPath(); ctx.moveTo(ax, ay - 12); ctx.lineTo(ax + 3, ay - 5); ctx.lineTo(ax + 3, ay + 7); ctx.lineTo(ax - 3, ay + 7); ctx.lineTo(ax - 3, ay - 5); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 12, ay + 1); ctx.lineTo(ax - 3, ay - 2); ctx.lineTo(ax + 3, ay - 2); ctx.lineTo(ax + 12, ay + 1); ctx.lineTo(ax + 8, ay + 4); ctx.lineTo(ax + 3, ay + 2); ctx.lineTo(ax - 3, ay + 2); ctx.lineTo(ax - 8, ay + 4); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 5, ay + 7); ctx.lineTo(ax + 5, ay + 7); ctx.lineTo(ax + 4, ay + 10); ctx.lineTo(ax - 4, ay + 10); ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 2, ay + 4); ctx.lineTo(ax - 2, ay + 9); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax + 2, ay + 4); ctx.lineTo(ax + 2, ay + 9); ctx.stroke();
      }
      ctx.restore();
    } else {
      this.drawTargetIcon(ctx, target, cx, m.y + 34, Math.min(14, m.h * 0.14), statusCol);
    }
    const name = (target.name || target.kind || "OBJETIVO").toUpperCase();
    centeredText(ctx, this.fontMfd, name.length > 14 ? name.slice(0, 14) : name, green, [cx, m.y + 56]);
    centeredText(ctx, this.fontMfd, `${(dist / 1000).toFixed(2)} KM`, green, [cx, m.y + 68]);
    const brg = `${bearing >= 0 ? "D" : "I"} ${Math.abs(Math.round(bearing))}°`;
    centeredText(ctx, this.fontMfd, `RUMBO ${brg}`, green, [cx, m.y + 80]);
    const spd = (typeof target.moveSpeed === 'number' && target.moveSpeed > 0) ? Math.round(target.moveSpeed * 3.6) : 0;
    const tAlt = Math.max(0, Math.round((target.y || 0) - C.GROUND_CLEARANCE));
    centeredText(ctx, this.fontMfd, `VEL ${spd} KM/H  ALT ${tAlt} M`, green, [cx, m.y + 92]);
    if (alive) {
      const maxHp = (TARGET_SPECS[target.kind] || [target.hp])[0];
      const frac = clamp(target.hp / Math.max(1, maxHp), 0, 1);
      const bx = m.x + 8, bw = m.w - 16, by = m.y + 101, bh = 4;
      ctx.fillStyle = "rgb(25,45,30)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = frac > 0.5 ? green : frac > 0.25 ? amber : red;
      ctx.fillRect(bx, by, bw * frac, bh);
    }
    centeredText(ctx, this.fontMfd, status, statusCol, [cx, m.y + m.h - 12]);
  }

  drawIlsScreen(ctx, plane, game = null) {
    const m = this.ilsRect;
    if (!m) return;
    roundRectPath(ctx, m.x, m.y, m.w, m.h, 6);
    ctx.fillStyle = "rgb(8,14,10)";
    ctx.fill();
    roundRectPath(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - 2, 5);
    ctx.strokeStyle = "rgb(55,70,60)";
    ctx.lineWidth = 2;
    ctx.stroke();

    const green = "rgb(110,255,130)";
    const dim = "rgb(55,110,65)";
    const amber = "rgb(255,190,70)";
    const cx = m.x + m.w / 2;
    centeredText(ctx, this.fontMfd, "APROX / ILS", green, [cx, m.y + 10]);
    drawLine(ctx, dim, [m.x + 6, m.y + 17], [m.x + m.w - 6, m.y + 17], 1);

    const appr = game ? this.approachState(plane, game) : null;
    if (appr) {
      const [glideErr, lateral, dist] = appr;
      const cy = m.y + m.h / 2 + 4;
      const size = Math.min(m.w - 24, m.h - 54);
      const x0 = cx - size / 2, y0 = cy - size / 2;
      strokeRectIn(ctx, dim, x0, y0, size, size, 1);
      drawLine(ctx, dim, [cx, y0], [cx, y0 + size], 1);
      drawLine(ctx, dim, [x0, cy], [x0 + size, cy], 1);
      const gx = cx - (clamp(lateral / 3.0, -1, 1) * size) / 2;
      const gy = cy + (clamp(glideErr / 1.5, -1, 1) * size) / 2;
      drawLine(ctx, amber, [gx, y0 + 3], [gx, y0 + size - 3], 2);
      drawLine(ctx, amber, [x0 + 3, gy], [x0 + size - 3, gy], 2);
      centeredText(ctx, this.fontMfd, `${(dist / 1000).toFixed(1)} KM`, dim, [cx, m.y + m.h - 12]);
      return;
    }

    // Standby: show runway bearing/distance
    const rw = game && game.world ? game.world.runway : null;
    if (rw) {
      const dist = rw.distance(plane.x, plane.z);
      const bearing = mod(deg(Math.atan2(rw.x - plane.x, rw.z - plane.z)) - plane.headingDeg + 540, 360) - 180;
      centeredText(ctx, this.fontMfd, "PISTA", dim, [cx, m.y + 38]);
      centeredText(ctx, this.fontMfd, `${(dist / 1000).toFixed(1)} KM`, green, [cx, m.y + 56]);
      const brg = `${bearing >= 0 ? "D" : "I"} ${Math.abs(Math.round(bearing))}°`;
      centeredText(ctx, this.fontMfd, `RUMBO ${brg}`, dim, [cx, m.y + 72]);
      centeredText(ctx, this.fontMfd, "ALINEA Y REDUCE", dim, [cx, m.y + m.h - 24]);
      centeredText(ctx, this.fontMfd, "<340 KM/H", dim, [cx, m.y + m.h - 12]);
    } else {
      centeredText(ctx, this.fontMfd, "ILS EN ESPERA", dim, [cx, m.y + m.h / 2]);
    }
  }

  drawTargetIcon(ctx, target, x, y, s, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    const k = target.kind;
    if (k === "aaa") {
      // Flak gun: base + crossed barrels
      strokePoly(ctx, color, [[x - s, y + s * 0.6], [x + s, y + s * 0.6], [x + s * 0.6, y], [x - s * 0.6, y]], 1.5, true);
      drawLine(ctx, color, [x - s * 0.2, y], [x - s * 0.9, y - s * 0.9], 1.5);
      drawLine(ctx, color, [x + s * 0.2, y], [x + s * 0.9, y - s * 0.9], 1.5);
    } else if (k === "sam") {
      // Launcher: box + missile
      strokePoly(ctx, color, [[x - s * 0.9, y + s * 0.6], [x + s * 0.9, y + s * 0.6], [x + s * 0.9, y - s * 0.1], [x - s * 0.9, y - s * 0.1]], 1.5, true);
      drawLine(ctx, color, [x, y - s * 0.1], [x, y - s], 2);
      fillPoly(ctx, color, [[x, y - s * 1.1], [x - s * 0.25, y - s * 0.7], [x + s * 0.25, y - s * 0.7]]);
    } else if (k === "vehicle") {
      // Tank: hull + turret + barrel
      strokePoly(ctx, color, [[x - s, y + s * 0.3], [x + s, y + s * 0.3], [x + s * 0.8, y - s * 0.2], [x - s * 0.8, y - s * 0.2]], 1.5, true);
      strokePoly(ctx, color, [[x - s * 0.4, y - s * 0.2], [x + s * 0.4, y - s * 0.2], [x + s * 0.3, y - s * 0.55], [x - s * 0.3, y - s * 0.55]], 1.5, true);
      drawLine(ctx, color, [x + s * 0.2, y - s * 0.4], [x + s * 1.1, y - s * 0.7], 1.5);
    } else if (k === "radar") {
      // Dish
      drawLine(ctx, color, [x, y + s * 0.7], [x, y - s * 0.1], 1.5);
      ctx.beginPath(); ctx.arc(x, y - s * 0.35, s * 0.55, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
      drawLine(ctx, color, [x, y - s * 0.35], [x + s * 0.45, y - s * 0.75], 1.5);
    } else if (k === "tower" || k === "column" || k === "flare" || k === "derrick") {
      // Tall structure
      drawLine(ctx, color, [x, y - s], [x - s * 0.5, y + s * 0.7], 1.5);
      drawLine(ctx, color, [x, y - s], [x + s * 0.5, y + s * 0.7], 1.5);
      drawLine(ctx, color, [x - s * 0.35, y + s * 0.2], [x + s * 0.35, y + s * 0.2], 1);
      drawLine(ctx, color, [x - s * 0.2, y - s * 0.3], [x + s * 0.2, y - s * 0.3], 1);
    } else if (k === "depot" || k === "storage") {
      // Tank/cylinder
      ctx.beginPath(); ctx.ellipse(x, y - s * 0.45, s * 0.8, s * 0.25, 0, 0, TAU); ctx.stroke();
      drawLine(ctx, color, [x - s * 0.8, y - s * 0.45], [x - s * 0.8, y + s * 0.55], 1.5);
      drawLine(ctx, color, [x + s * 0.8, y - s * 0.45], [x + s * 0.8, y + s * 0.55], 1.5);
      ctx.beginPath(); ctx.ellipse(x, y + s * 0.55, s * 0.8, s * 0.25, 0, 0, Math.PI); ctx.stroke();
    } else if (k === "ship") {
      // Ship: hull + bridge + mast
      strokePoly(ctx, color, [[x - s, y + s * 0.1], [x + s * 0.9, y + s * 0.1], [x + s * 1.1, y - s * 0.2], [x - s * 0.8, y - s * 0.2]], 1.5, true);
      drawLine(ctx, color, [x - s * 1.1, y + s * 0.2], [x + s * 1.2, y + s * 0.2], 1); // waterline
      strokePoly(ctx, color, [[x - s * 0.3, y - s * 0.2], [x + s * 0.3, y - s * 0.2], [x + s * 0.2, y - s * 0.7], [x - s * 0.2, y - s * 0.7]], 1.5, true);
      drawLine(ctx, color, [x + s * 0.05, y - s * 0.7], [x + s * 0.05, y - s * 1.05], 1.5); // mast
    } else {
      strokePoly(ctx, color, [[x - s * 0.7, y - s * 0.7], [x + s * 0.7, y - s * 0.7], [x + s * 0.7, y + s * 0.7], [x - s * 0.7, y + s * 0.7]], 1.5, true);
      drawLine(ctx, color, [x - s * 0.7, y - s * 0.7], [x + s * 0.7, y + s * 0.7], 1);
      drawLine(ctx, color, [x + s * 0.7, y - s * 0.7], [x - s * 0.7, y + s * 0.7], 1);
    }
    ctx.restore();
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
  drawHeading(ctx, center, heading, plane = null, target = null, game = null) {
    const r = this.r;
    ctx.save();
    ctx.translate(center[0], center[1]);
    ctx.rotate(-rad(heading));
    ctx.drawImage(this.rose, -r, -r);
    // Yellow marker for runway/airport direction (outside, pointing inward)
    const rw = game && game.world && game.world.runway;
    if (plane && rw) {
      const brg = mod(deg(Math.atan2(rw.x - plane.x, rw.z - plane.z)), 360);
      ctx.save();
      ctx.rotate(rad(brg));
      ctx.fillStyle = 'rgb(255,220,70)';
      ctx.beginPath();
      ctx.moveTo(0, -r + 2);      // tip toward center
      ctx.lineTo(-5, -r - 8);     // outer base
      ctx.lineTo(5, -r - 8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgb(255,245,140)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    // Red marker for selected target bearing (outside, pointing inward)
    if (plane && target && target.alive) {
      const brg = mod(deg(Math.atan2(target.center[0] - plane.x, target.center[2] - plane.z)), 360);
      ctx.save();
      ctx.rotate(rad(brg));
      ctx.fillStyle = 'rgb(255,70,70)';
      ctx.beginPath();
      ctx.moveTo(0, -r + 2);      // tip toward center
      ctx.lineTo(-5, -r - 8);     // outer base
      ctx.lineTo(5, -r - 8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgb(255,120,120)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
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
