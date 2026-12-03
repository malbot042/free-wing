"use strict";
// An old monitor look laid over the finished frame: scanlines, phosphor stripes, dark corners and glow.
// The darkening is a single multiply mask, built once per window size. The glow is the picture
// shrunk, enlarged again (which blurs it) and added back faintly.

class CRT {
  constructor(line = 3.0, glow = 70) {
    this.line = line; // px between scanlines on screen
    this.glow = glow; // 0..255: how much of the blurred picture is added back
    this.size = null;
    this.mask = null;
    this.small = makeCanvas(1, 1);
  }

  build(w, h, line) {
    const mask = makeCanvas(w, h);
    const m = mask.getContext("2d");
    m.fillStyle = "#fff";
    m.fillRect(0, 0, w, h);
    if (line >= 3) { // phosphor stripes only when there is room for them
      const tints = ["rgb(255,232,232)", "rgb(232,255,232)", "rgb(232,232,255)"];
      for (let x = 0; x < w; x++) {
        m.fillStyle = tints[x % 3];
        m.fillRect(x, 0, 1, h);
      }
    }
    m.globalCompositeOperation = "multiply";
    m.fillStyle = "rgb(155,155,155)";
    const dark = Math.max(1, Math.round(line * 0.35));
    for (let y = line; y <= h + line; y += line) m.fillRect(0, Math.trunc(y) - dark, w, dark);
    const vignette = makeCanvas(64, 40);
    const vg = vignette.getContext("2d");
    const img = vg.createImageData(64, 40);
    for (let vy = 0; vy < 40; vy++) {
      for (let vx = 0; vx < 64; vx++) {
        const dx = (vx - 31.5) / 32, dy = (vy - 19.5) / 20;
        const d = Math.sqrt(dx * dx * 0.8 + dy * dy);
        const v = Math.trunc(255 * clamp(1.15 - 0.55 * d ** 2.4, 0.35, 1));
        const k = (vy * 64 + vx) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
        img.data[k + 3] = 255;
      }
    }
    vg.putImageData(img, 0, 0);
    m.imageSmoothingEnabled = true;
    m.drawImage(vignette, 0, 0, w, h);
    m.globalCompositeOperation = "source-over";
    this.mask = mask;
    this.size = `${w}x${h}x${line}`;
  }

  /** Darken and glow the canvas in place. */
  apply(canvas, ctx) {
    const w = canvas.width, h = canvas.height;
    if (this.size !== `${w}x${h}x${this.line}`) this.build(w, h, this.line);
    const sw = Math.max(1, w >> 3), sh = Math.max(1, h >> 3);
    if (this.small.width !== sw || this.small.height !== sh) {
      this.small.width = sw;
      this.small.height = sh;
    }
    const s = this.small.getContext("2d");
    s.globalCompositeOperation = "source-over";
    s.imageSmoothingEnabled = true;
    s.drawImage(canvas, 0, 0, sw, sh);
    s.globalCompositeOperation = "multiply"; // dim it while it is small
    s.fillStyle = `rgb(${this.glow},${this.glow},${this.glow})`;
    s.fillRect(0, 0, sw, sh);
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(this.mask, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.small, 0, 0, w, h);
    ctx.restore();
  }
}
