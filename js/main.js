// Three.js entry point for Alas Libres.
// The simulation, world and HUD come from the classic scripts loaded by index.html;
// this module adds the WebGL view, the X-wing style menus and the game loop.

import * as THREE from 'three';
import { View3D } from './view3d.js';
import { Menus } from './ui.js';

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
      hud.sight(this);
      hud.navigation(this);
      hud.approach(this);
    }
    this.instruments.draw(ctx, this.plane, world.height(this.plane.x, this.plane.z));
    if (this.instruments.visible) {
      this.minimap.draw(ctx, world, this.plane, this.nearby, this.locked);
      this.radar.draw(ctx, this.plane, this.nearby, this.locked, this.time, world.runway, this.defenses.missiles);
    }
    hud.status(this);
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
    if (e.code === 'KeyP' || e.code === 'Escape') game.ui.openPause();
    else game.handleKey(e.code);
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
      game.update(dt, key("ArrowRight") - key("ArrowLeft"), key("ArrowUp") - key("ArrowDown"),
        key("KeyW") - key("KeyS"), keys.has("Space"), key("KeyD") - key("KeyA"));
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
