"use strict";
// Chase camera: turns world points into screen points.
// World axes: x east, y up, z north. Yaw 0 looks north and grows turning right.

const NEAR = 1.0; // m; anything closer to the camera is clipped

class Camera {
  constructor() {
    this.x = this.y = this.z = 0;
    this.yaw = this.pitch = this.roll = 0;
    this.resize(C.WIDTH, C.HEIGHT);
    this.prepare();
  }

  /** Fit the view to the window: the FOV spans the shorter side, the longer one sees more. */
  resize(width, height) {
    this.baseFocal = Math.min(width, height) / 2 / Math.tan(rad(C.FOV) / 2);
    this.focal = this.baseFocal;
    this.center = [width / 2, height / 2];
  }

  /** Cache the trig for this frame; call after moving the camera. */
  prepare() {
    this.sinYaw = Math.sin(this.yaw);
    this.cosYaw = Math.cos(this.yaw);
    this.sinPitch = Math.sin(this.pitch);
    this.cosPitch = Math.cos(this.pitch);
    this.sinRoll = Math.sin(this.roll);
    this.cosRoll = Math.cos(this.roll);
  }

  /** A world-space offset in camera space: x right, y up, z forward. */
  rotate(dx, dy, dz) {
    const x1 = dx * this.cosYaw - dz * this.sinYaw;
    const z1 = dx * this.sinYaw + dz * this.cosYaw;
    const y2 = dy * this.cosPitch - z1 * this.sinPitch;
    const z2 = dy * this.sinPitch + z1 * this.cosPitch;
    const x3 = x1 * this.cosRoll - y2 * this.sinRoll;
    const y3 = x1 * this.sinRoll + y2 * this.cosRoll;
    return [x3, y3, z2];
  }

  toCam(x, y, z) {
    return this.rotate(x - this.x, y - this.y, z - this.z);
  }

  toScreen(p) {
    return [this.center[0] + (this.focal * p[0]) / p[2], this.center[1] - (this.focal * p[1]) / p[2]];
  }

  /** [screen point, depth], or null when the point is behind the camera. */
  project(x, y, z) {
    const p = this.toCam(x, y, z);
    if (p[2] < NEAR) return null;
    return [this.toScreen(p), p[2]];
  }

  /** Screen point of a direction at infinity, `a` radians right of the camera's heading. */
  headingDirection(a, elevation = 0) {
    const x1 = Math.sin(a), y1 = elevation, z1 = Math.cos(a);
    const y2 = y1 * this.cosPitch - z1 * this.sinPitch;
    const z2 = y1 * this.sinPitch + z1 * this.cosPitch;
    if (z2 <= 0.01) return null;
    const x3 = x1 * this.cosRoll - y2 * this.sinRoll;
    const y3 = x1 * this.sinRoll + y2 * this.cosRoll;
    return this.toScreen([x3, y3, z2]);
  }

  /** Unit screen vector pointing from the horizon toward the ground. */
  groundDown() {
    return [this.sinRoll, this.cosRoll];
  }

  /** Clip a camera-space polygon against the near plane and project it. */
  clip(camPoints) {
    const out = [];
    const n = camPoints.length;
    for (let k = 0; k < n; k++) {
      const a = camPoints[k], b = camPoints[(k + 1) % n];
      const aIn = a[2] >= NEAR, bIn = b[2] >= NEAR;
      if (aIn) out.push(a);
      if (aIn !== bIn) {
        const t = (NEAR - a[2]) / (b[2] - a[2]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
      }
    }
    return out.map((p) => this.toScreen(p));
  }
}
