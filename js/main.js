// Three.js entry point for Alas Libres.
// The simulation, world and HUD come from the classic scripts loaded by index.html;
// this module adds the WebGL view, the X-wing style menus and the game loop.

import * as THREE from 'three';
import { View3D } from './view3d.js';
import { Menus } from './ui.js';

window.FREEWING_3D = true;

const canvas = document.getElementById('game');
const hudCanvas = document.getElementById('hud');
const crtOverlay = document.getElementById('crt');
// Ask for a transparent 2D context now: the HUD sits on top of the WebGL canvas.
hudCanvas.getContext('2d', { alpha: true });

const dpr = Math.min(window.devicePixelRatio || 1, 2);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(dpr);
renderer.outputColorSpace = THREE.SRGBColorSpace;

class Game3D extends Game {
  constructor(target) {
    super(target);
    this.dpr = dpr;
    this.view = new View3D(renderer);
    this.ui = null;
  }

  /** The 3D world comes from View3D; 2D is only the HUD or the menus. */
  draw() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.view.render(this);

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,245,225,${(200 * Math.min(1, this.flash)) / 255})`;
      ctx.fillRect(0, 0, C.WIDTH, C.HEIGHT);
    }

    const menu = this.ui;
    if (menu && menu.mode !== 'play') {
      menu.draw(ctx);
      return;
    }

    const hud = this.hud, world = this.world, look = world.look;
    if (look.rain) hud.rain(this);
    if (this.burst > 0.02) hud.burst(this);
    if (this.state === FLYING) {
      hud.compassTape(this);
      hud.sight(this);
      if (this.settings.helmetHud && this.settings.helmetHud !== "off") hud.helmetHud(this);
    }
    this.instruments.draw(ctx, this.plane, world.height(this.plane.x, this.plane.z), this.locked, this);
    hud.status(this);

    // Night vision / thermal visor (overlay on top of HUD)
    if (this.nightVision) {
      try {
        ctx.save();
        ctx.fillStyle = 'rgba(20, 255, 80, 0.08)';
        ctx.fillRect(0, 0, C.WIDTH, C.HEIGHT);
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        for (let y = 0; y < C.HEIGHT; y += 4) ctx.fillRect(0, y, C.WIDTH, 1);
        // Thermal signatures of targets
        for (const t of this.world.targets) {
          if (!t.alive) continue;
          const p = this.camera.project(t.x, t.y + t.height * 0.5, t.z);
          if (!p) continue;
          const sx = p[0], sy = p[1], depth = p[2];
          if (depth <= 0 || sx < -60 || sx > C.WIDTH + 60 || sy < -60 || sy > C.HEIGHT + 60) continue;
          const r = Math.max(10, Math.min(90, 1800 / Math.max(depth, 120)));
          const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
          grad.addColorStop(0, 'rgba(255,255,230,0.95)');
          grad.addColorStop(0.25, 'rgba(255,190,70,0.80)');
          grad.addColorStop(0.6, 'rgba(255,70,30,0.35)');
          grad.addColorStop(1, 'rgba(255,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } catch (_) { /* keep HUD visible */ }
    }
  }
}

function fit(game) {
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  C.WIDTH = Math.max(1, window.innerWidth);
  C.HEIGHT = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(scale);
  renderer.setSize(C.WIDTH, C.HEIGHT, false);
  hudCanvas.width = Math.round(C.WIDTH * scale);
  hudCanvas.height = Math.round(C.HEIGHT * scale);
  game.dpr = scale;
  game.view.dpr = scale;
  game.resize(C.WIDTH, C.HEIGHT);
}

function run() {
  C.WIDTH = Math.max(1, window.innerWidth);
  C.HEIGHT = Math.max(1, window.innerHeight);
  renderer.setSize(C.WIDTH, C.HEIGHT, false);

  const game = new Game3D(hudCanvas);
  fit(game);

  const keys = new Set();
  game.ui = new Menus(game, keys);
  game.ui.scenario = game.scenarioIndex;

  const numpadLookMap = {
    Numpad1: { yaw:  Math.PI * 0.75, pitch: 0 },
    Numpad2: { yaw:  Math.PI,        pitch: 0 },
    Numpad3: { yaw: -Math.PI * 0.75, pitch: 0 },
    Numpad4: { yaw:  Math.PI / 2,    pitch: 0 },
    Numpad5: { yaw: 0,               pitch: 0.75 }, // from above
    Numpad6: { yaw: -Math.PI / 2,    pitch: 0 },
    Numpad7: { yaw:  Math.PI * 0.25, pitch: 0 },
    Numpad8: { yaw: 0,               pitch: -0.15 }, // forward/behind chase
    Numpad9: { yaw: -Math.PI * 0.25, pitch: 0 },
  };
  let latchedLook = null;

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    game.sound.unlock();
    if (game.ui.mode !== 'play') {
      if (!e.repeat) game.ui.handleKey(e.code);
      return;
    }
    keys.add(e.code);
    if (e.repeat) return;
    if (numpadLookMap[e.code]) { latchedLook = numpadLookMap[e.code]; return; }
    if (e.code === 'Numpad0') { latchedLook = null; return; }
    if (e.code === 'KeyM') {
      game.mapOverlay = !game.mapOverlay;
      return;
    }
    if (e.code === 'Escape') {
      game.ui.openPause();
      return;
    }
    game.handleKey(e.code, e);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('resize', () => fit(game));
  document.addEventListener('fullscreenchange', () => {
    game.settings.fullscreen = Boolean(document.fullscreenElement);
  });

  const key = (code) => (keys.has(code) ? 1 : 0);
  let last = performance.now();
  let failed = false;
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, 0.05); // cap dt so a stall doesn't jump the plane
    last = now;
    try {
      // Numpad look-around (latched): 1-9 fija vista, 0 vuelve a vista normal
      game.lookAround = latchedLook;



      let axial = key("KeyD") - key("KeyA");
      let speedIn = 0;
      if (game.plane && game.plane.vehicleType === 'apache') {
        speedIn = key("KeyQ") - key("KeyE"); // Q acelera, E frena
      }
      game.update(dt, key("ArrowRight") - key("ArrowLeft"), key("ArrowUp") - key("ArrowDown"),
        key("KeyW") - key("KeyS"), keys.has("Space"), axial, speedIn);
      if (game.ui.mode === 'play' && game.state === CRASHED) game.ui.showResult();
      game.draw();
    } catch (err) {
      if (!failed) {
        failed = true;
        console.error(err);
      }
    }
    crtOverlay.style.display = game.settings.crt ? '' : 'none';
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.game = game; // handy from the browser console
}

run();
