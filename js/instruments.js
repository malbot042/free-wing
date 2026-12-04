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
    const r = Math.trunc(Math.max(30, Math.min(64, h * 0.1, (w - 40) / 20)));
    const key = `${w}x${h}x${r}`;
    if (this.size === key) return;
    this.size = key;
    this.r = r;
    this.gap = Math.max(6, Math.trunc(r * 0.45));
    this.labelH = Math.max(15, Math.trunc(r * 0.4));
    const barW = Math.max(10, Math.trunc(r * 0.28));
    const barGap = Math.max(12, Math.trunc(r * 0.55));
    const mapSize = 2 * r;
    const baseInfoW = Math.max(120, Math.trunc(r * 2.8));
    const baseMfdW = Math.max(150, Math.trunc(r * 4.0));
    // [MAP] [5 dials] [3 bars] [INFO] [TARGET MFD] [ILS MFD]
    const baseWidth = mapSize + 5 * 2 * r + 9 * this.gap + 3 * barW + 2 * barGap + baseInfoW + baseMfdW;
    const fullW = Math.max(baseWidth, w - 12);
    const extra = fullW - baseWidth;
    const infoW = baseInfoW + Math.floor(extra * 0.28);
    const mfdW = baseMfdW + (extra - Math.floor(extra * 0.28));
    const width = fullW;
    const height = 2 * r + this.labelH + 2 * (this.gap >> 1) + 6;
    this.rect = { x: Math.floor((w - width) / 2), y: h - height - 6, w: width, h: height };
    const cy = this.rect.y + (this.gap >> 1) + r + 2;
    let x = this.rect.x + this.gap;
    this.mapRect = { x, y: cy - r, w: mapSize, h: 2 * r };
    x += mapSize + this.gap + r;
    this.centers = [0, 1, 2, 3, 4].map((k) => [x + k * (2 * r + this.gap), cy]);
    const barX = this.centers[4][0] + r + this.gap;
    const bar = (k) => ({ x: barX + k * (barW + barGap), y: cy - r + 4, w: barW, h: 2 * r - 8 });
    this.throttleRect = bar(0);
    this.fuelRect = bar(1);
    this.healthRect = bar(2);
    const infoX = this.healthRect.x + this.healthRect.w + this.gap;
    this.infoRect = { x: infoX, y: cy - r + 2, w: infoW, h: 2 * r - 4 };
    const mfdX = infoX + infoW + this.gap;
    const halfW = Math.floor((mfdW - 4) / 2);
    this.mfdRect = { x: mfdX, y: cy - r + 2, w: halfW, h: 2 * r - 4 };
    this.ilsRect = { x: mfdX + halfW + 4, y: cy - r + 2, w: mfdW - halfW - 4, h: 2 * r - 4 };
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

  draw(ctx, plane, groundH, target = null, game = null) {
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
    const [speedC, attC, altC, hdgC, radarC] = this.centers;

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
    this.drawRadarScope(ctx, radarC, plane, target, game);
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
      `RADAR ${(C.RADAR_RANGE / 1000).toFixed(0)} km`,
    ];
    const y = this.rect.y + this.rect.h - (this.labelH >> 1) - 4;
    this.centers.forEach(([x], k) => centeredText(ctx, this.fontLabel, labels[k] || "", I_TICK, [x, y]));
    const warn = plane.speed < C.STALL_SPEED * 1.1 && !plane.onGround;
    const mid = (b) => b.x + b.w / 2;
    centeredText(ctx, this.fontDial, "MOT", warn ? I_RED : I_LABEL, [mid(this.throttleRect), y]);
    const combWarn = plane.fuel < C.FUEL_LOW && !plane.onGround;
    const combColor = combWarn ? (Math.trunc((game && game.time || 0) * 2) % 2 === 0 ? I_RED : I_AMBER) : I_LABEL;
    centeredText(ctx, this.fontDial, combWarn ? "COMB BAJO" : "COMB", combColor, [mid(this.fuelRect), y]);
    centeredText(ctx, this.fontDial, "INTEG", damaged ? I_RED : I_LABEL, [mid(this.healthRect), y]);
    if (this.mapRect && game && game.minimap) {
      const mr = this.mapRect;
      // inset map slightly for bezel
      game.minimap.draw(ctx, game.world, plane, game.nearby || [], game.locked, { x: mr.x + 2, y: mr.y + 2, w: mr.w - 4, h: mr.h - 4 });
      centeredText(ctx, this.fontDial, "MAPA Z", I_LABEL, [mr.x + mr.w / 2, y]);
    }
    this.drawInfo(ctx, plane, game);
    this.drawMfd(ctx, plane, target, game);
    this.drawIlsScreen(ctx, plane, game);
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

  drawRadarScope(ctx, center, plane, locked, game) {
    const r = this.r - 2;
    const [cx, cy] = center;
    fillCircle(ctx, "rgba(8,28,16,0.92)", center, r);
    for (const k of [1, 2]) ringCircle(ctx, "rgb(50,120,70)", center, Math.trunc((r * k) / 3), 1);
    drawLine(ctx, "rgb(50,120,70)", [cx, cy - r + 2], [cx, cy + r - 2], 1);
    drawLine(ctx, "rgb(50,120,70)", [cx - r + 2, cy], [cx + r - 2, cy], 1);
    const time = game ? game.time : 0;
    const sweep = time * 2.2;
    drawLine(ctx, "rgb(120,255,150)", [cx, cy], [cx + Math.sin(sweep) * (r - 2), cy - Math.cos(sweep) * (r - 2)], 2);
    ringCircle(ctx, I_BEZEL, center, r, 3);

    const sinY = Math.sin(plane.yaw), cosY = Math.cos(plane.yaw);
    const scopePoint = (x, z) => {
      const dx = x - plane.x, dz = z - plane.z;
      const right = dx * cosY - dz * sinY;
      const ahead = dx * sinY + dz * cosY;
      if (Math.hypot(right, ahead) > C.RADAR_RANGE) return null;
      return [cx + (right / C.RADAR_RANGE) * (r - 4), cy - (ahead / C.RADAR_RANGE) * (r - 4)];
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
    // Off-radar edge indicators for runway and objective (telemetry in radar)
    const edgeMark = (x, z, color, short) => {
      const dx = x - plane.x, dz = z - plane.z;
      const dist = Math.hypot(dx, dz);
      const right = dx * cosY - dz * sinY;
      const ahead = dx * sinY + dz * cosY;
      if (Math.hypot(right, ahead) <= C.RADAR_RANGE) return;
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
    const kinds = [
      ['gun', 'CAÑ', game.gun.rounds],
      ['maverick', 'MAV', game.launcher.count],
      ['bomb', 'BOMB', game.bombs.count],
      ['rocket', 'RKT', game.rockets.salvos],
    ];
    const selKind = SECONDARY[game.secondary][0];
    const n = kinds.length;
    const pad = 6, gap = 4;
    const w = Math.min(34, Math.trunc((m.w - pad * 2 - gap * (n - 1)) / n));
    const h = 16;
    const totalW = n * w + (n - 1) * gap;
    let x0 = cx - totalW / 2;
    const top = y - h / 2;
    for (let i = 0; i < n; i++) {
      const [kind, label, ammo] = kinds[i];
      const sel = kind === selKind;
      const x = x0 + i * (w + gap);
      ctx.save();
      ctx.fillStyle = sel ? 'rgba(110,255,130,0.18)' : 'rgba(30,40,35,0.55)';
      ctx.strokeStyle = sel ? 'rgb(110,255,130)' : 'rgb(55,70,60)';
      ctx.lineWidth = sel ? 1.5 : 1;
      roundRectPath(ctx, x, top, w, h, 3);
      ctx.fill();
      ctx.stroke();
      // icon
      const ic = sel ? 'rgb(110,255,130)' : 'rgb(120,140,125)';
      const ix = x + w / 2, iy = top + 5;
      ctx.strokeStyle = ic; ctx.fillStyle = ic; ctx.lineWidth = 1.2;
      if (kind === 'gun') {
        for (let b = -2; b <= 2; b++) { ctx.fillRect(ix - 6 + b * 3, iy - 1, 1.5, 3.5); }
      } else if (kind === 'maverick') {
        ctx.beginPath(); ctx.moveTo(ix, iy - 3); ctx.lineTo(ix + 3, iy + 2); ctx.lineTo(ix - 3, iy + 2); ctx.closePath(); ctx.fill();
        ctx.fillRect(ix - 1, iy + 2, 2, 2);
      } else if (kind === 'bomb') {
        ctx.beginPath(); ctx.ellipse(ix, iy + 1, 3, 4, 0, 0, TAU); ctx.fill();
      } else if (kind === 'rocket') {
        ctx.fillRect(ix - 1.5, iy - 3, 3, 6);
        ctx.beginPath(); ctx.moveTo(ix, iy - 5); ctx.lineTo(ix + 2.5, iy - 2); ctx.lineTo(ix - 2.5, iy - 2); ctx.closePath(); ctx.fill();
      }
      // ammo label
      ctx.fillStyle = sel ? 'rgb(110,255,130)' : 'rgb(140,160,145)';
      ctx.font = '6px monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(ammo), ix, top + 12);
      ctx.restore();
    }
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
    const hdr = warnGround ? "⚠ SUELO" : missileWarn ? "⚠ MISIL" : "MISIÓN";
    const hdrColor = warnGround || missileWarn ? I_RED : green;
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
    const rwDir = 'N-S'; // runway aligned along Z axis
    const rwLine = rwDist > 0
      ? `PISTA ${rwDir} ${(rwDist / 1000).toFixed(1)}KM BRG ${rwBrgTxt}`
      : `SOBRE PISTA ${rwDir}`;

    // Status/warning line (all varied info goes in bottom panel)
    let status = [dim, rwLine];
    if (warnGround) status = [I_RED, Math.trunc(game.time * 8) % 2 === 0 ? 'PULL UP - SUELO' : 'TIRA ARRIBA'];
    else if (game.defenses && game.defenses.missileWarning) status = [I_RED, Math.trunc(game.time * 6) % 2 === 0 ? '¡MISIL! F:BENGALAS' : `BENGALAS ${game.flares}`];
    else if (plane.stalled && !plane.onGround) status = [I_RED, '¡PÉRDIDA! BAJA MORRO'];
    else if (fuelOut) status = [I_RED, Math.trunc(game.time * 4) % 2 === 0 ? 'SIN COMBUSTIBLE' : 'PLANEA A PISTA'];
    else if (fuelLow) status = [amber, Math.trunc(game.time * 2) % 2 === 0 ? 'COMBUSTIBLE BAJO' : 'VUELVE A PISTA'];
    else if (game.onRunway && game.onRunway()) status = [amber, 'EN PISTA: S FRENA/REARMA'];
    else if (plane.onGround) status = [amber, 'EN TIERRA: VE A PISTA'];
    else if (game.messageTime > 0 && game.message) status = [amber, game.message.toUpperCase().slice(0, 28)];
    else if (game.locked) status = [amber, `BLANCO: ${game.locked.name}`];

    const lines = [
      [white, `M${world.mission} OBJ ${done}/${total} ${time}`],
      [white, `PTS ${game.score} AV ${game.aircraft}`],
      null, // weapon row drawn graphically
      [dim, rwLine],
      status,
    ];
    // Avoid duplicating runway line in status slot
    if (status[1] === rwLine) {
      if (game.locked) lines[4] = [amber, `BLANCO: ${game.locked.name}`];
      else lines[4] = [dim, `OBJ REST ${world.targetsLeft}/${total}`];
    }
    const lh = Math.max(10, Math.trunc((m.h - 24) / 5));
    lines.slice(0, 5).forEach((l, i) => {
      const ly = m.y + 24 + i * lh;
      if (!l) { this.drawWeaponRow(ctx, game, cx, ly, m); return; }
      centeredText(ctx, this.fontMfd, l[1], l[0], [cx, ly]);
    });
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

    this.drawTargetIcon(ctx, target, cx, m.y + 36, Math.min(16, m.h * 0.16), statusCol);
    const name = (target.name || target.kind || "OBJETIVO").toUpperCase();
    centeredText(ctx, this.fontMfd, name.length > 14 ? name.slice(0, 14) : name, green, [cx, m.y + 58]);
    centeredText(ctx, this.fontMfd, `${(dist / 1000).toFixed(2)} KM`, green, [cx, m.y + 71]);
    const brg = `${bearing >= 0 ? "D" : "I"} ${Math.abs(Math.round(bearing))}°`;
    centeredText(ctx, this.fontMfd, `RUMBO ${brg}`, dim, [cx, m.y + 84]);
    if (alive) {
      const maxHp = (TARGET_SPECS[target.kind] || [target.hp])[0];
      const frac = clamp(target.hp / Math.max(1, maxHp), 0, 1);
      const bx = m.x + 8, bw = m.w - 16, by = m.y + 90, bh = 4;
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
