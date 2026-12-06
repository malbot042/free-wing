"use strict";
// Everything drawn on top of the 3D view: sight, status panel, warnings, title and overlays.

const HUD_GREEN = "rgb(120,240,140)";
const MUTED = [170, 176, 190];
const YELLOW = css(C.YELLOW);
const FONT_BIG = pgFont(76);
const FONT = pgFont(30);
const FONT_SMALL = pgFont(24);

const ANCHORS = {
  center: ["center", "middle"],
  midtop: ["center", "top"],
  midbottom: ["center", "bottom"],
  midleft: ["left", "middle"],
  midright: ["right", "middle"],
};

const fmtTime = (seconds) => {
  const s = Math.trunc(seconds);
  return `${Math.trunc(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

class Hud {
  constructor(ctx) {
    this.ctx = ctx;
    // Speed lines: [angle, starting phase, speed, length] each
    const rng = new RNG(7);
    this.streaks = [];
    for (let k = 0; k < 80; k++) {
      this.streaks.push([rng.uniform(0, TAU), rng.random(), rng.uniform(1.2, 2.2), rng.uniform(0.12, 0.26)]);
    }
    // Raindrops: [x across the screen, starting phase, speed, length]
    this.drops = [];
    for (let k = 0; k < 140; k++) {
      this.drops.push([rng.random(), rng.random(), rng.uniform(1.6, 2.6), rng.uniform(0.03, 0.07)]);
    }
  }

  // --- Primitives ---

  text(font, string, color, center, shadow = true, maxWidth = undefined) {
    const ctx = this.ctx;
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (shadow) {
      ctx.fillStyle = css(C.DARK);
      ctx.fillText(string, center[0] + 2, center[1] + 2, maxWidth);
    }
    ctx.fillStyle = typeof color === "string" ? color : css(color);
    ctx.fillText(string, center[0], center[1], maxWidth);
  }

  blitText(font, string, color, pos, anchor = "center") {
    const ctx = this.ctx;
    ctx.font = font;
    [ctx.textAlign, ctx.textBaseline] = ANCHORS[anchor];
    ctx.fillStyle = typeof color === "string" ? color : css(color);
    ctx.fillText(string, pos[0], pos[1]);
  }

  textWidth(font, string) {
    this.ctx.font = font;
    return this.ctx.measureText(string).width;
  }

  panel(x, y, w, h, alpha = 140) {
    this.ctx.fillStyle = `rgba(10,14,25,${alpha / 255})`;
    this.ctx.fillRect(x, y, w, h);
  }

  /** Draw text word-wrapped to a width, centred. */
  wrap(text, cx, width, top) {
    let line = "", y = top;
    for (const word of text.split(" ")) {
      const trial = line ? `${line} ${word}` : word;
      if (line && this.textWidth(FONT_SMALL, trial) > width) {
        this.text(FONT_SMALL, line, [200, 205, 215], [cx, y], false);
        y += 18;
        line = word;
      } else {
        line = trial;
      }
    }
    if (line) this.text(FONT_SMALL, line, [200, 205, 215], [cx, y], false);
  }

  overlay(title, lines) {
    this.ctx.fillStyle = "rgba(0,0,0,0.47)";
    this.ctx.fillRect(0, 0, C.WIDTH, C.HEIGHT);
    const cx = C.WIDTH / 2;
    this.text(FONT_BIG, title, C.WHITE, [cx, C.HEIGHT * 0.4], true, C.WIDTH - 20);
    lines.forEach((line, i) => this.text(FONT, line, C.WHITE, [cx, C.HEIGHT * 0.4 + 80 + i * 36], true, C.WIDTH - 20));
  }

  // --- In flight ---

  /** Streaks of rain falling past the camera. */
  rain(game) {
    const ctx = this.ctx;
    const slant = 0.25 + (game.plane.speed / C.MAX_SPEED) * 0.5; // faster flight drives the rain sideways
    ctx.beginPath();
    for (const [x, phase, speed, length] of this.drops) {
      const y = mod(phase + game.time * speed, 1) * (C.HEIGHT + 80) - 40;
      const sx = x * (C.WIDTH + 200) - 100 + y * slant * 0.3;
      const dy = length * C.HEIGHT;
      ctx.moveTo(sx, y);
      ctx.lineTo(sx - dy * slant, y - dy);
    }
    ctx.strokeStyle = "rgba(205,215,230,0.41)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** Full-speed effect: streaks rushing out from the centre and a vapour cone around the plane. */
  burst(game) {
    const ctx = this.ctx;
    const level = game.burst;
    const cx = C.WIDTH / 2, cy = C.HEIGHT * 0.45;
    const reach = Math.hypot(C.WIDTH, C.HEIGHT) / 2;
    for (const [angle, phase, speed, length] of this.streaks) {
      const r = mod(phase + game.time * speed, 1) ** 1.6; // accelerate outward, like passing scenery
      if (r < 0.2) continue;
      const inner = reach * r;
      const outer = inner + reach * length * r;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const alpha = (200 * level * Math.min(1, (r - 0.2) * 3)) / 255;
      drawLine(ctx, `rgba(255,255,255,${alpha})`, [cx + dx * inner, cy + dy * inner], [cx + dx * outer, cy + dy * outer],
        r > 0.6 ? 3 : 2);
    }
  }

  /** Gun pipper where the shells will be in ~0.7 s, and a box on the locked target. */
  sight(game) {
    const ctx = this.ctx;
    const p = game.plane, cam = game.camera;
    const [fx, fy, fz] = p.forward();
    const [pvx, pvy, pvz] = p.velocity();
    const t = 700 / C.GUN_SPEED;
    const aim = cam.project(
      p.x + fx * 700 + pvx * t,
      p.y + fy * 700 + pvy * t - 0.5 * GRAVITY * t * t,
      p.z + fz * 700 + pvz * t
    );
    const locked = game.locked;
    // Predicción: ¿los proyectiles impactarán en el objetivo?
    let gunSolutionHit = false;
    if (aim && locked && locked.alive) {
      const distT = dist3([p.x, p.y, p.z], locked.center);
      const tFlight = distT / Math.max(1, C.GUN_SPEED + p.speed);
      const tvx = (locked.moveSpeed || 0) * Math.sin(locked.aimYaw || 0);
      const tvz = (locked.moveSpeed || 0) * Math.cos(locked.aimYaw || 0);
      const pred = cam.project(locked.center[0] + tvx * tFlight, locked.center[1] + (locked.height ? locked.height*0.5 : 0), locked.center[2] + tvz * tFlight);
      if (pred) {
        const dx = aim[0][0] - pred[0][0];
        const dy = aim[0][1] - pred[0][1];
        const dpx = Math.hypot(dx, dy);
        const rHit = Math.max(22, Math.min(70, 12000 / Math.max(distT, 200)));
        gunSolutionHit = dpx < rHit;
      }
    }
    // Nose boresight reference - helps align the helicopter nose
    const nose = cam.project(p.x + fx * 900, p.y + fy * 900, p.z + fz * 900);
    if (nose) {
      const [nx, ny] = nose[0];
      drawLine(ctx, HUD_GREEN, [nx - 7, ny], [nx - 3, ny], 1.5);
      drawLine(ctx, HUD_GREEN, [nx + 3, ny], [nx + 7, ny], 1.5);
      drawLine(ctx, HUD_GREEN, [nx, ny - 7], [nx, ny - 3], 1.5);
      drawLine(ctx, HUD_GREEN, [nx, ny + 3], [nx, ny + 7], 1.5);
    }
    if (aim) {
      const [x, y] = aim[0];
      const hit = (game.gunHitFlash || 0) > 0;
      const sol = gunSolutionHit;
      const col = hit ? "rgb(255,255,120)" : (sol ? "rgb(120,255,140)" : HUD_GREEN);
      const w = (hit || sol) ? 3 : 2;
      ringCircle(ctx, col, [x, y], hit ? 18 : (sol ? 17 : 15), w);
      fillCircle(ctx, col, [x, y], hit ? 3 : 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        drawLine(ctx, col, [x + dx * 19, y + dy * 19], [x + dx * (hit ? 30 : (sol ? 29 : 27)), y + dy * (hit ? 30 : (sol ? 29 : 27))], w);
      }
      if (hit) {
        drawLine(ctx, col, [x - 6, y - 6], [x + 6, y + 6], 2);
        drawLine(ctx, col, [x + 6, y - 6], [x - 6, y + 6], 2);
      }
      if (sol && !hit) {
        this.blitText(FONT_SMALL, "IMPACTO", col, [x, y - 24], "midbottom");
      }
    }
    const kind = SECONDARY[game.secondary][0];
    if (kind === "bomb") this.ccip(game, aim);
    else if (kind === "rocket") this.rocketSight(game);
    if (locked && locked.alive) {
      const target = cam.project(...locked.center);
      if (target) {
        const [x, y] = target[0];
        const size = 16;
        const col = gunSolutionHit ? "rgb(120,255,140)" : YELLOW;
        strokePoly(ctx, col, [[x, y - size], [x + size, y], [x, y + size], [x - size, y]], 2);
        const dist = dist3([p.x, p.y, p.z], locked.center);
        this.blitText(FONT_SMALL, `${(dist / 1000).toFixed(1)} km`, col, [x, y + size + 3], "midtop");
      }
    }
  }

  /** Continuously computed impact point: where a bomb released now would land. */
  ccip(game, gunAim) {
    const point = game.bombs.impactPoint(game.plane, game.world);
    const hit = point ? game.camera.project(...point) : null;
    if (!hit) return;
    const [x, y] = hit[0];
    if (gunAim) drawLine(this.ctx, YELLOW, gunAim[0], [x, y], 1); // the bomb fall line
    ringCircle(this.ctx, YELLOW, [x, y], 14, 2);
    fillCircle(this.ctx, YELLOW, [x, y], 2);
    this.blitText(FONT_SMALL, "CCIP", YELLOW, [x + 18, y], "midleft");
  }

  /** Where a rocket fired now will be at 1 km, with its drop. */
  rocketSight(game) {
    const p = game.plane, cam = game.camera;
    const [fx, fy, fz] = p.forward();
    const t = 1000 / (C.ROCKET_SPEED + p.speed);
    const aim = cam.project(p.x + fx * 1000, p.y + fy * 1000 - 0.5 * GRAVITY * t * t, p.z + fz * 1000);
    if (!aim) return;
    const [x, y] = aim[0];
    const color = "rgb(255,190,90)";
    strokePoly(this.ctx, color, [[x, y - 11], [x + 11, y], [x, y + 11], [x - 11, y]], 2);
    drawLine(this.ctx, color, [x - 18, y], [x - 13, y], 2);
    drawLine(this.ctx, color, [x + 13, y], [x + 18, y], 2);
  }

  /** Score, weapons and navigation between the minimap and radar, then warnings below it. */
  /** Helmet visor HUD: speed, altitude and horizon line. */
  helmetHud(game) {
    const ctx = this.ctx;
    const p = game.plane, cam = game.camera;
    const W = C.WIDTH, H = C.HEIGHT;
    const cx = W / 2, cy = H * 0.45;
    const palettes = {
      green: { main: "rgb(120,240,140)", dim: "rgba(120,240,140,0.45)", box: "rgba(120,240,140,0.35)" },
      red: { main: "rgb(255,90,90)", dim: "rgba(255,90,90,0.45)", box: "rgba(255,90,90,0.35)" },
      yellow: { main: "rgb(255,230,90)", dim: "rgba(255,230,90,0.45)", box: "rgba(255,230,90,0.35)" },
      white: { main: "rgb(245,248,255)", dim: "rgba(245,248,255,0.45)", box: "rgba(245,248,255,0.35)" },
    };
    const pal = palettes[game.settings.helmetHud] || palettes.green;
    const green = pal.main;
    const dim = pal.dim;
    ctx.save();
    ctx.strokeStyle = green;
    ctx.fillStyle = green;
    ctx.lineWidth = 1.5;
    ctx.font = FONT_SMALL;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Horizon / pitch ladder
    const roll = p.roll - cam.roll;
    const pitchDeg = deg(p.pitch);
    const fovY = 2 * Math.atan((H / 2) / cam.focal);
    const pxPerDeg = (H / 2) / deg(fovY / 2);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-roll);
    // Horizon line
    const hy = pitchDeg * pxPerDeg;
    ctx.strokeStyle = green;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-120, hy); ctx.lineTo(-30, hy);
    ctx.moveTo(30, hy); ctx.lineTo(120, hy);
    ctx.stroke();
    // Pitch ladder
    ctx.lineWidth = 1;
    ctx.font = pgFont(14);
    for (let a = -30; a <= 30; a += 10) {
      if (a === 0) continue;
      const y = (pitchDeg - a) * pxPerDeg;
      if (Math.abs(y) > H * 0.28) continue;
      const w = a % 20 === 0 ? 44 : 28;
      const gap = 10;
      ctx.strokeStyle = a > 0 ? green : dim;
      ctx.fillStyle = a > 0 ? green : dim;
      ctx.beginPath();
      if (a > 0) {
        ctx.moveTo(-w - gap, y); ctx.lineTo(-gap, y); ctx.lineTo(-gap, y + 4);
        ctx.moveTo(w + gap, y); ctx.lineTo(gap, y); ctx.lineTo(gap, y + 4);
      } else {
        ctx.moveTo(-w - gap, y + 4); ctx.lineTo(-w - gap, y); ctx.lineTo(-gap, y); ctx.lineTo(-gap, y + 4);
        ctx.moveTo(w + gap, y + 4); ctx.lineTo(w + gap, y); ctx.lineTo(gap, y); ctx.lineTo(gap, y + 4);
      }
      ctx.stroke();
      ctx.fillText(String(Math.abs(a)), -w - gap - 14, y);
      ctx.fillText(String(Math.abs(a)), w + gap + 14, y);
    }
    ctx.restore();

    // Fixed aircraft reference
    ctx.strokeStyle = green;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 35, cy); ctx.lineTo(cx - 12, cy); ctx.lineTo(cx - 8, cy + 5);
    ctx.moveTo(cx + 35, cy); ctx.lineTo(cx + 12, cy); ctx.lineTo(cx + 8, cy + 5);
    ctx.stroke();
    fillCircle(ctx, green, [cx, cy], 2);

    // Speed (left)
    const spd = Math.round(p.speed * 3.6);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.font = FONT_SMALL;
    this.panel(cx - 170, cy - 20, 62, 40, 90);
    strokeRectIn(ctx, pal.box, cx - 170, cy - 20, 62, 40, 1);
    ctx.fillStyle = green;
    ctx.fillText(String(spd), cx - 118, cy - 2);
    ctx.font = pgFont(13);
    ctx.fillStyle = dim;
    ctx.fillText("KM/H", cx - 118, cy + 12);

    // Altitude (right) - AGL relative to ground directly below
    const groundH = (game.world && game.world.height) ? game.world.height(p.x, p.z) : 0;
    const alt = Math.round(Math.max(0, p.y - groundH - C.GROUND_CLEARANCE));
    ctx.textAlign = "left";
    ctx.font = FONT_SMALL;
    this.panel(cx + 108, cy - 20, 72, 40, 90);
    strokeRectIn(ctx, pal.box, cx + 108, cy - 20, 72, 40, 1);
    ctx.fillStyle = green;
    ctx.fillText(String(alt), cx + 118, cy - 2);
    ctx.font = pgFont(13);
    ctx.fillStyle = dim;
    ctx.fillText("M AGL", cx + 118, cy + 12);

    // Heading small
    ctx.textAlign = "center";
    ctx.fillStyle = dim;
    ctx.font = pgFont(13);
    ctx.fillText(`${String(Math.round(p.headingDeg) % 360).padStart(3, "0")}°`, cx, cy - 38);

    ctx.restore();
  }

  compassTape(game) {
    const ctx = this.ctx;
    const p = game.plane;
    const hdg = ((p.headingDeg % 360) + 360) % 360;
    const palettes = {
      green: { main: "rgb(120,240,140)", dim: "rgba(120,240,140,0.45)" },
      red: { main: "rgb(255,90,90)", dim: "rgba(255,90,90,0.45)" },
      yellow: { main: "rgb(255,230,90)", dim: "rgba(255,230,90,0.45)" },
      white: { main: "rgb(245,248,255)", dim: "rgba(245,248,255,0.45)" },
    };
    const pal = palettes[game.settings && game.settings.helmetHud] || palettes.green;
    const hudCol = pal.main;
    const hudDim = pal.dim;
    const w = Math.min(520, C.WIDTH * 0.46);
    const h = 28;
    const x = (C.WIDTH - w) / 2;
    const y = 10;
    const pxPerDeg = w / 120; // visible 120 degrees
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = hudDim;
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    const start = Math.floor((hdg - 70) / 10) * 10;
    for (let d0 = start; d0 <= hdg + 70; d0 += 10) {
      const d = ((d0 % 360) + 360) % 360;
      const px = x + w/2 + (d0 - hdg) * pxPerDeg;
      const major = d % 30 === 0;
      ctx.strokeStyle = major ? hudCol : hudDim;
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(px, y + h); ctx.lineTo(px, y + h - (major ? 10 : 6)); ctx.stroke();
      if (major) {
        const names = {0:'N',90:'E',180:'S',270:'W'};
        const label = names[d] || String(Math.round(d/10));
        ctx.fillStyle = names[d] ? hudCol : hudCol;
        ctx.font = '12px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(label, px, y + 2);
      }
    }
    ctx.restore();

    // runway/airport marker (yellow) - above the bar, pointing down
    const rw = game.world && game.world.runway;
    if (rw) {
      const brg = ((deg(Math.atan2(rw.x - p.x, rw.z - p.z)) % 360) + 360) % 360;
      let diff = brg - hdg;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      if (Math.abs(diff) <= 65) {
        const pxm = x + w/2 + diff * pxPerDeg;
        ctx.fillStyle = 'rgb(255,220,70)';
        ctx.beginPath(); ctx.moveTo(pxm, y - 1); ctx.lineTo(pxm - 5, y - 8); ctx.lineTo(pxm + 5, y - 8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgb(255,235,120)';
        ctx.font = '9px monospace'; ctx.textAlign='center'; ctx.textBaseline='bottom';
        ctx.fillText('RWY', pxm, y - 9);
      } else {
        const side = diff > 0 ? 1 : -1;
        const pxm = x + w/2 + side * (w/2 - 40);
        ctx.fillStyle = 'rgb(255,220,70)';
        ctx.font = 'bold 11px monospace'; ctx.textAlign='center'; ctx.textBaseline='bottom';
        ctx.fillText(side > 0 ? 'RWY >' : '< RWY', pxm, y - 2);
      }
    }
    // target marker (red) - below the bar, pointing up
    const t = game.locked;
    if (t && t.alive) {
      const brg = ((deg(Math.atan2(t.center[0] - p.x, t.center[2] - p.z)) % 360) + 360) % 360;
      let diff = brg - hdg;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      if (Math.abs(diff) <= 65) {
        const px = x + w/2 + diff * pxPerDeg;
        ctx.fillStyle = 'rgb(255,70,70)';
        ctx.beginPath(); ctx.moveTo(px, y + h + 1); ctx.lineTo(px - 5, y + h + 8); ctx.lineTo(px + 5, y + h + 8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgb(255,90,90)';
        ctx.font = '9px monospace'; ctx.textAlign='center'; ctx.textBaseline='top';
        ctx.fillText('TGT', px, y + h + 9);
      } else {
        const side = diff > 0 ? 1 : -1;
        const px = x + w/2 + side * (w/2 - 16);
        ctx.fillStyle = 'rgb(255,70,70)';
        ctx.font = 'bold 11px monospace'; ctx.textAlign='center'; ctx.textBaseline='top';
        ctx.fillText(side > 0 ? 'TGT >' : '< TGT', px, y + h + 2);
      }
    }

    // center reference (HUD color) - pointing down
    ctx.strokeStyle = hudCol;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w/2, y - 6); ctx.lineTo(x + w/2, y + h + 1); ctx.stroke();
    ctx.fillStyle = hudCol;
    ctx.beginPath();
    ctx.moveTo(x + w/2, y + 8);
    ctx.lineTo(x + w/2 - 5, y - 1);
    ctx.lineTo(x + w/2 + 5, y - 1);
    ctx.closePath();
    ctx.fill();
  }

  status(game) {
    // Mission/runway/status info is shown in the bottom telemetry panel (instruments).
  }

  // --- Title ---

  title(game) {
    const settings = game.settings;
    const cx = C.WIDTH / 2;
    const title = (typeof VEHICLE_NAMES !== 'undefined' && typeof SETTINGS !== 'undefined' && VEHICLE_NAMES[SETTINGS.vehicle]) ? VEHICLE_NAMES[SETTINGS.vehicle].toUpperCase() : C.TITLE;
    this.text(FONT_BIG, title, C.WHITE, [cx, C.HEIGHT * 0.12]);
    this.text(FONT, "Elige escenario con 1, 2, 3 o las flechas, y pulsa Espacio", C.YELLOW,
      [cx, C.HEIGHT * 0.12 + 55], true, C.WIDTH - 20);

    const count = SCENARIOS.length;
    const cardW = Math.min(260, (C.WIDTH - 40) / count - 10);
    const top = C.HEIGHT * 0.12 + 85;
    SCENARIOS.forEach((sc, k) => {
      const x = cx + (k - (count - 1) / 2) * (cardW + 10);
      const rect = { x: x - cardW / 2, y: top, w: cardW, h: 116 };
      const selected = k === game.scenarioIndex;
      this.panel(rect.x, rect.y, rect.w, rect.h, selected ? 190 : 120);
      roundRectPath(this.ctx, rect.x, rect.y, rect.w, rect.h, 6);
      this.ctx.strokeStyle = selected ? YELLOW : "rgb(90,96,110)";
      this.ctx.lineWidth = selected ? 3 : 1;
      this.ctx.stroke();
      this.text(FONT, `${k + 1}  ${sc.name}`, selected ? C.YELLOW : C.WHITE, [x, rect.y + 20], false, cardW - 10);
      this.wrap(sc.description, x, cardW - 14, rect.y + 44);
      const best = Records.get(Records.key(sc.key, settings.difficulty));
      if (best.score) {
        let line = `Récord ${best.score}  ·  misión ${best.mission}`;
        if (best.bestTime !== null) line += `  ·  ${fmtTime(best.bestTime)}`;
        this.text(FONT_SMALL, line, C.YELLOW, [x, rect.y + rect.h - 14], false, cardW - 10);
      }
    });

    const climb = settings.climbKey.charAt(0).toUpperCase() + settings.climbKey.slice(1);
    const apache = settings.vehicle === 'apache';
    const controls = apache ? [
      `${climb}: morro arriba/abajo  ·  ←→: roll/vira  ·  W/S: colectivo  ·  Q/E: acelerar/frenar`,
      "Morro abajo avanza, morro arriba retrocede  ·  A/D: yaw  ·  la velocidad se mantiene sola",
      "Espacio: disparar  ·  X/Mayús+X: arma  ·  Tab/Mayús+Tab: blanco  ·  F: bengalas  ·  V: cambiar vista",
      "Aterriza suave y activa P (parking) para rearmar  ·  T: visor NV  ·  ESC: pausa",
    ] : [
      `${climb}: subir  ·  ${settings.diveKey}: bajar  ·  flechas laterales: girar  ·  W / S: motor`,
      "Mantén el morro arriba o abajo para el loop completo  ·  A/D: girar sobre el eje  ·  Q/E: tonel de esquiva",
      "M: arma secundaria  ·  X/Mayús+X: arma  ·  Tab/Mayús+Tab: blanco  ·  F: bengalas  ·  V: cambiar vista",
      "Tren G para despegue/aterrizaje · P parking para rearmar  ·  T: visor NV  ·  ESC: pausa",
    ];
    const width = Math.min(660, C.WIDTH - 20);
    const boxTop = C.HEIGHT - 146;
    this.panel(cx - width / 2, boxTop, width, 128);
    controls.forEach((line, i) => this.text(FONT_SMALL, line, C.WHITE, [cx, boxTop + 22 + i * 28], false, width - 16));
  }

  // --- Navigation aids ---

  /** Edge arrows to the runway and the nearest objective, and a marker on the runway threshold. */
  navigation(game) {
    const p = game.plane, cam = game.camera, world = game.world;
    const rw = world.runway;
    const northBound = Math.cos(p.yaw) > 0;
    const thresholdZ = northBound ? rw.z - rw.length / 2 : rw.z + rw.length / 2;
    const dist = Math.hypot(rw.x - p.x, thresholdZ - p.z);
    this.mark(cam, game, [rw.x, rw.y, thresholdZ], C.WHITE, `Pista ${(dist / 1000).toFixed(1)} km`, dist > 1200);
    const live = world.targets.filter((t) => t.alive);
    if (live.length) {
      let best = live[0], bestD = Infinity;
      for (const t of live) {
        const d = Math.hypot(t.x - p.x, t.z - p.z);
        if (d < bestD) {
          best = t;
          bestD = d;
        }
      }
      this.mark(cam, game, best.center, C.RED, `Objetivo ${(bestD / 1000).toFixed(1)} km`, false);
    }
  }

  /**
   * Draw an arrow at the screen edge toward `point` when it is off screen. When it is on screen,
   * optionally draw a small marker on it instead. Returns true if the point is on screen.
   */
  mark(cam, game, point, color, label, marker) {
    const ctx = this.ctx;
    const colorCss = css(color);
    const [x3, y3, z3] = cam.toCam(...point);
    const top = game.instruments.visible ? cornerSize() + 40 : 30;
    const bottom = game.instruments.visible ? game.instruments.top - 24 : C.HEIGHT - 30;
    const left = 30, right = C.WIDTH - 30;
    if (z3 > 1) {
      const [sx, sy] = cam.toScreen([x3, y3, z3]);
      if (left <= sx && sx <= right && top <= sy && sy <= bottom) {
        if (marker) {
          strokeRectIn(ctx, colorCss, sx - 9, sy - 5, 18, 10, 2);
          this.blitText(FONT_SMALL, label, colorCss, [sx, sy - 9], "midbottom");
        }
        return true;
      }
    }
    // Direction to turn toward the point, from the screen centre. Behind the plane,
    // point left or right so the arrow says which way to turn.
    let dx, dy;
    if (z3 > 1) {
      dx = x3;
      dy = -y3;
    } else {
      dx = x3 >= 0 ? 1 : -1;
      dy = 0.25;
    }
    const length = Math.hypot(dx, dy) || 1;
    dx /= length;
    dy /= length;
    const cx = C.WIDTH / 2, cy = (top + bottom) / 2;
    const reach = Math.min(dx ? (right - cx) / Math.abs(dx) : 1e9, dy ? (bottom - top) / 2 / Math.abs(dy) : 1e9);
    const ax = cx + dx * reach, ay = cy + dy * reach;
    const tip = [ax + dx * 12, ay + dy * 12];
    const side = [-dy * 9, dx * 9];
    fillPoly(ctx, colorCss, [tip, [ax + side[0], ay + side[1]], [ax - side[0], ay - side[1]]]);
    const half = this.textWidth(FONT_SMALL, label) / 2;
    this.blitText(FONT_SMALL, label, colorCss, [ax - dx * (half + 20), ay - dy * 18]);
    return false;
  }

  /** Landing guide on a final approach: glide slope and centre line, like an ILS. */
  approach(game) {
    const guide = approachState(game);
    if (!guide) return;
    const ctx = this.ctx;
    const [glideErr, lateral, dist] = guide;
    const size = 84;
    const bx = C.WIDTH / 2 + 150 - size / 2, by = C.HEIGHT * 0.34 - size / 2;
    const bcx = bx + size / 2, bcy = by + size / 2;
    this.panel(bx - 60, by - 30, size + 120, size + 60, 150);
    const muted = css(MUTED);
    strokeRectIn(ctx, muted, bx, by, size, size, 1);
    drawLine(ctx, muted, [bcx, by], [bcx, by + size], 1);
    drawLine(ctx, muted, [bx, bcy], [bx + size, bcy], 1);
    // Needles point where the path is: fly toward them
    const gx = bcx - (clamp(lateral / 3.0, -1, 1) * size) / 2;
    const gy = bcy + (clamp(glideErr / 1.5, -1, 1) * size) / 2;
    drawLine(ctx, YELLOW, [gx, by + 4], [gx, by + size - 4], 3);
    drawLine(ctx, YELLOW, [bx + 4, gy], [bx + size - 4, gy], 3);
    let hint;
    if (Math.abs(glideErr) < 0.4) hint = "En senda";
    else hint = glideErr > 0 ? "Senda alta: baja" : "Senda baja: sube";
    this.blitText(FONT_SMALL, "APROXIMACIÓN", muted, [bcx, by - 6], "midbottom");
    this.blitText(FONT_SMALL, `${hint}  ·  ${(dist / 1000).toFixed(1)} km`, YELLOW, [bcx, by + size + 6], "midtop");
  }
}

/**
 * [glide error in degrees, centre-line offset in degrees, distance in m], or null when not on approach.
 * Positive glide error: the plane is above the 3° path. Positive offset: right of the centre line.
 */
function approachState(game) {
  const p = game.plane, rw = game.world.runway;
  if (p.onGround) return null;
  const northBound = Math.cos(p.yaw) > 0;
  const headingError = deg(Math.atan2(Math.sin(p.yaw), northBound ? Math.cos(p.yaw) : -Math.cos(p.yaw)));
  const thresholdZ = northBound ? rw.z - rw.length / 2 : rw.z + rw.length / 2;
  const along = northBound ? thresholdZ - p.z : p.z - thresholdZ;
  const height = p.y - rw.y;
  // Only when it looks like a landing: lined up, low and slow (not while attacking at speed)
  if (!(along > -200 && along < 8000 && Math.abs(headingError) < 30 && height < 600 && p.speed < C.APPROACH_SPEED)) {
    return null;
  }
  const ahead = Math.max(along + 300, 50); // aim at the touchdown zone, 300 m past the threshold
  const glideErr = deg(Math.atan2(height, ahead)) - C.GLIDE_SLOPE;
  const off = northBound ? p.x - rw.x : rw.x - p.x;
  return [glideErr, deg(Math.atan2(off, ahead)), along];
}
