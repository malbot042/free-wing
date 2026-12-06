// Three.js view of the Albas Libres simulation.
// The flight model, world generation, weapons and HUD stay in the classic scripts;
// this module only turns their state into a 3D scene, and keeps the 2D HUD camera
// in sync so every existing screen element keeps pointing at the right place.

import * as THREE from 'three';

const Y_UP = new THREE.Vector3(0, 1, 0);

/** An sRGB [r, g, b] (0..255) as a three.js colour in the renderer's working space. */
function col(rgb) {
  return new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
}

function skyColor(rgb) {
  return new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
}

function celestialTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, inner);
  grad.addColorStop(0.7, outer);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function tinted(color, look) {
  const t = look.tint;
  if (!t) return color;
  return [color[0] * t[0], color[1] * t[1], color[2] * t[2]];
}

// --- Simple triangle-soup builder, for the scenery drawn in one draw call ---

class Soup {
  constructor() {
    this.pos = [];
    this.col = [];
  }

  tri(a, b, c, color) {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let k = 0; k < 3; k++) this.col.push(color.r, color.g, color.b);
  }

  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /** Axis-aligned box standing on y0; hx, hy, hz are half extents. */
  box(cx, y0, cz, hx, hy, hz, color) {
    const x0 = cx - hx, x1 = cx + hx, x2 = cz - hz, x3 = cz + hz, y1 = y0 + 2 * hy;
    // top / bottom
    this.quad([x0, y1, x2], [x0, y1, x3], [x1, y1, x3], [x1, y1, x2], color);
    this.quad([x0, y0, x2], [x1, y0, x2], [x1, y0, x3], [x0, y0, x3], color);
    // sides
    this.quad([x0, y0, x2], [x0, y1, x2], [x1, y1, x2], [x1, y0, x2], color);
    this.quad([x1, y0, x3], [x1, y1, x3], [x0, y1, x3], [x0, y0, x3], color);
    this.quad([x0, y0, x3], [x0, y1, x3], [x0, y1, x2], [x0, y0, x2], color);
    this.quad([x1, y0, x2], [x1, y1, x2], [x1, y1, x3], [x1, y0, x3], color);
  }

  /** Pyramid roof sitting on y0. */
  pyramid(cx, y0, cz, radius, height, color) {
    const apex = [cx, y0 + height, cz];
    const corners = [[cx - radius, cz - radius], [cx + radius, cz - radius],
      [cx + radius, cz + radius], [cx - radius, cz + radius]];
    for (let k = 0; k < 4; k++) {
      const a = corners[k], b = corners[(k + 1) % 4];
      this.tri([a[0], y0, a[1]], [b[0], y0, b[1]], apex, color);
    }
  }

  /** A cone with `sides` faces, from y0 up to y0 + height. */
  cone(cx, y0, cz, radius, height, color, sides = 6) {
    const apex = [cx, y0 + height, cz];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, b = ((k + 1) / sides) * Math.PI * 2;
      this.tri([cx + Math.cos(a) * radius, y0, cz + Math.sin(a) * radius],
        [cx + Math.cos(b) * radius, y0, cz + Math.sin(b) * radius], apex, color);
    }
  }

  geometry() {
    // Free-wing's world has x east, y up, z north, which is left-handed in three.js.
    // Mirroring z into the scene keeps every distance and angle and gives three.js a
    // right-handed world, so camera and models can use ordinary three.js maths.
    for (let k = 2; k < this.pos.length; k += 3) this.pos[k] = -this.pos[k];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

// --- Soft round sprite used by every particle ---

function softTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A pool of camera-facing points; colour and opacity are per particle. */
class Particles {
  constructor(capacity, additive) {
    this.capacity = capacity;
    this.count = 0;
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.geometry = geo;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: softTexture() },
        uScale: { value: 800 },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 color;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = max(1.0, aSize * uScale / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.02) discard;
          gl_FragColor = vec4(vColor * tex.rgb, tex.a * vAlpha);
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  begin() {
    this.count = 0;
  }

  add(x, y, z, size, color, alpha) {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;
    this.colors[i * 3] = color.r;
    this.colors[i * 3 + 1] = color.g;
    this.colors[i * 3 + 2] = color.b;
    this.sizes[i] = size;
    this.alphas[i] = alpha;
  }

  end() {
    this.geometry.setDrawRange(0, this.count);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }
}

// --- The view itself ---

export class View3D {
  constructor(renderer) {
    this.renderer = renderer;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(47, 1, 0.5, 60000);
    this.camera.rotation.order = 'YXZ';
    this.world = null;
    this.look = null;
    this.targets = null;
    this.origin = [NaN, NaN];
    this.decorOrigin = [NaN, NaN];

    this.buildLights();
    this.buildSky();
    this.buildTerrain();
    this.buildDecor();
    this.buildRunway();
    this.buildTargets();
    this.buildPlane();
    this.buildProjectiles();
    this.buildParticles();
  }

  // --- Setup ---

  buildLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 2.0);
    this.sun.position.set(0.45, 1, 0.35);
    this.hemi = new THREE.HemisphereLight(0x9fbfe8, 0x40483c, 1.1);
    this.scene.add(this.sun, this.hemi);
  }

  buildSky() {
    const geo = new THREE.SphereGeometry(26000, 48, 24);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.skyMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
    });
    this.sky = new THREE.Mesh(geo, this.skyMaterial);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.skyGroup = new THREE.Group();
    this.skyGroup.add(this.sky);

    // Stars, only on a clear night
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0xdfe8ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.9,
      depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMaterial);
    this.stars.frustumCulled = false;
    this.skyGroup.add(this.stars);

    const sunMat = new THREE.SpriteMaterial({ map: celestialTexture('rgba(255,252,235,1)', 'rgba(255,220,120,0.25)'), transparent: true, fog: false, depthWrite: false, depthTest: false });
    this.sunSprite = new THREE.Sprite(sunMat);
    this.sunSprite.scale.set(2200, 2200, 1);
    this.sunSprite.renderOrder = -5;
    this.skyGroup.add(this.sunSprite);

    const moonMat = new THREE.SpriteMaterial({ map: celestialTexture('rgba(245,248,255,1)', 'rgba(180,200,255,0.18)'), transparent: true, fog: false, depthWrite: false, depthTest: false });
    this.moonSprite = new THREE.Sprite(moonMat);
    this.moonSprite.scale.set(1400, 1400, 1);
    this.moonSprite.renderOrder = -5;
    this.skyGroup.add(this.moonSprite);

    this.scene.add(this.skyGroup);
  }

  buildTerrain() {
    this.terrainGeometry = new THREE.BufferGeometry();
    this.terrainMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true, side: THREE.DoubleSide,
    });
    this.terrain = new THREE.Mesh(this.terrainGeometry, this.terrainMaterial);
    this.terrain.frustumCulled = false;
    this.terrain.renderOrder = -1;
    this.scene.add(this.terrain);
  }

  buildDecor() {
    this.decorGeometry = new THREE.BufferGeometry();
    this.decorMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true, side: THREE.DoubleSide,
    });
    this.decor = new THREE.Mesh(this.decorGeometry, this.decorMaterial);
    this.decor.frustumCulled = false;
    this.scene.add(this.decor);

    this.cloudMaterial = new THREE.PointsMaterial({
      map: softTexture(), color: 0xffffff, size: 120, sizeAttenuation: true,
      transparent: true, opacity: 0.75, depthWrite: false, fog: false,
    });
    this.clouds = new THREE.Points(new THREE.BufferGeometry(), this.cloudMaterial);
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);
  }

  buildRunway() {
    this.runwayGroup = new THREE.Group();
    this.runwayGroup.visible = false;
    this.scene.add(this.runwayGroup);
  }

  buildTargets() {
    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
    this.allyGroup = new THREE.Group();
    this.scene.add(this.allyGroup);
  }

  buildPlane(vehicleType = 'a10') {
    if (this.plane) this.scene.remove(this.plane);
    const g = new THREE.Group();
    const mat = (color) => new THREE.MeshLambertMaterial({ color });
    this.storeMeshes = [];
    this.navLights = [];
    this.rotorParts = [];
    this.gearMeshes = [];
    this.afterburnerMeshes = [];
    this.wingSweepParts = [];

    if (vehicleType === 'apache') {
      const body = col([88, 102, 78]);
      const dark = col([45, 50, 42]);
      const glass = col([60, 80, 90]);
      // Fuselage
      const fus = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.0, 9.5), mat(body));
      fus.position.set(0, 0.4, 0.2);
      g.add(fus);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 10), mat(body));
      nose.position.set(0, 0.1, -4.8);
      nose.scale.set(1, 0.75, 1.4);
      g.add(nose);
      // Cockpit (tandem)
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.1, 3.2), mat(glass));
      canopy.position.set(0, 1.25, -2.2);
      g.add(canopy);
      // Wing stubs
      const stub = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 1.8), mat(body));
      stub.position.set(0, -0.2, 0.2);
      g.add(stub);
      // Engine pods
      for (const side of [-1, 1]) {
        const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.6, 3.2, 10), mat(dark));
        eng.rotation.x = Math.PI / 2;
        eng.position.set(side * 1.3, 1.2, 1.0);
        g.add(eng);
        const gear = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.4, 0.6), mat(dark));
        gear.position.set(side * 1.4, -1.2, -1.0);
        g.add(gear);
        const gear2 = gear.clone();
        gear2.position.z = 2.0;
        g.add(gear2);
      }
      // Tail boom
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 6.5, 8), mat(body));
      tail.rotation.x = Math.PI / 2;
      tail.position.set(0, 0.7, 6.8);
      g.add(tail);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.2, 1.4), mat(body));
      fin.position.set(0, 1.8, 9.2);
      g.add(fin);
      const ttail = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 1.0), mat(dark));
      ttail.position.set(0, 1.2, 9.8);
      g.add(ttail);
      // Main rotor
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 1.2, 8), mat(dark));
      mast.position.set(0, 2.0, 0.2);
      g.add(mast);
      const rotorHub = new THREE.Group();
      rotorHub.position.set(0, 2.65, 0.2);
      for (let i = 0; i < 4; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 7.2), mat(dark));
        blade.position.z = -3.6;
        const bGroup = new THREE.Group();
        bGroup.rotation.y = (i * Math.PI) / 2;
        bGroup.add(blade);
        rotorHub.add(bGroup);
      }
      g.add(rotorHub);
      this.rotorParts.push({ mesh: rotorHub, speed: 14 });
      // Tail rotor
      const tr = new THREE.Group();
      tr.position.set(0.45, 1.8, 9.6);
      for (let i = 0; i < 2; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.8, 0.08), mat(dark));
        const bg = new THREE.Group();
        bg.rotation.x = (i * Math.PI) / 2;
        bg.add(blade);
        tr.add(bg);
      }
      g.add(tr);
      this.rotorParts.push({ mesh: tr, speed: 28, axis: 'x' });
      // Chain gun
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.4, 8), mat(dark));
      gun.rotation.x = Math.PI / 2;
      gun.position.set(0, -0.8, -4.2);
      g.add(gun);
      // Stores
      const storeSpots = [[-2.2, 0.2], [-3.1, 0.2], [2.2, 0.2], [3.1, 0.2], [-3.9, 0.2], [3.9, 0.2]];
      for (const [x, z] of storeSpots) {
        const store = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.0, 7), mat(dark));
        store.rotation.x = Math.PI / 2;
        store.position.set(x, -0.6, z);
        g.add(store);
        this.storeMeshes.push(store);
      }
      // Nav lights
      for (const [side, color] of [[-1, 0xff3c32], [1, 0x3cff6e]]) {
        const light = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 5), new THREE.MeshBasicMaterial({ color }));
        light.position.set(side * 3.5, -0.1, 0.2);
        g.add(light);
        this.navLights.push(light);
      }

    } else if (vehicleType === 'f14') {
      // F-14 Tomcat: long fuselage, variable-sweep wings (swept), twin engines, twin tall tails
      const body = col([150, 152, 156]);
      const dark = col([70, 74, 80]);
      const glass = col([45, 70, 95]);

      const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.0, 14.5, 12), mat(body));
      fuselage.rotation.x = Math.PI / 2;
      g.add(fuselage);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.0, 14, 10), mat(body));
      nose.position.z = -7.1;
      nose.scale.set(0.85, 0.8, 2.2);
      g.add(nose);
      // glove / fixed wing root
      const glove = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.45, 5.2), mat(body));
      glove.position.set(0, 0.1, 0.2);
      g.add(glove);
      // variable-sweep wings (F-14): open at low speed, swept at high/supersonic
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 2.1, 0.05, 1.0); // wing root pivot
        const wing = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.35, 2.2), mat(body));
        wing.position.set(side * 2.7, 0, 1.2);
        pivot.add(wing);
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.8, 1.4), mat(dark));
        tip.position.set(side * 5.1, 0.05, 2.4);
        pivot.add(tip);
        pivot.rotation.y = side * -0.15; // initial (will be animated)
        g.add(pivot);
        this.wingSweepParts.push({ pivot, side });
      }
      // twin engine nacelles
      for (const side of [-1, 1]) {
        const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.75, 6.8, 10), mat(body));
        engine.rotation.x = Math.PI / 2;
        engine.position.set(side * 1.35, -0.15, 2.4);
        g.add(engine);
        const intake = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.9, 2.4), mat(dark));
        intake.position.set(side * 1.5, -0.45, -1.2);
        g.add(intake);
        const glowOuter = new THREE.Mesh(new THREE.ConeGeometry(0.55, 2.4, 10), new THREE.MeshBasicMaterial({ color: 0xff4a1a, transparent: true, opacity: 0.85 }));
        glowOuter.rotation.x = -Math.PI / 2;
        glowOuter.position.set(side * 1.35, -0.15, 6.6);
        glowOuter.visible = false;
        g.add(glowOuter);
        const glowInner = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.5, 10), new THREE.MeshBasicMaterial({ color: 0x5cc0ff, transparent: true, opacity: 0.95 }));
        glowInner.rotation.x = -Math.PI / 2;
        glowInner.position.set(side * 1.35, -0.15, 6.1);
        glowInner.visible = false;
        g.add(glowInner);
        this.afterburnerMeshes.push(glowOuter, glowInner);
      }
      // tailplanes
      const tailPlane = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.3, 2.0), mat(body));
      tailPlane.position.set(0, 0.1, 6.0);
      g.add(tailPlane);
      // twin vertical tails
      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.8, 2.0), mat(body));
        fin.position.set(side * 1.5, 1.4, 5.8);
        g.add(fin);
        // distinctive tail marking
        const mark1 = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.5, 1.2), mat([180, 40, 40]));
        mark1.position.set(side * 1.5, 2.1, 5.9); g.add(mark1);
        const mark2 = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.2, 1.2), mat([240, 240, 235]));
        mark2.position.set(side * 1.5, 1.75, 5.9); g.add(mark2);
      }
      // cockpit
      const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.8, 10, 8), mat(glass));
      cockpit.position.set(0, 0.85, -4.0);
      cockpit.scale.set(1, 0.75, 2.1);
      g.add(cockpit);
      // nose gear
      const noseLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 6), mat(dark));
      noseLeg.position.set(0, -1.1, -4.8);
      g.add(noseLeg);
      const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 10), mat(col([28, 28, 30])));
      noseWheel.rotation.z = Math.PI / 2;
      noseWheel.position.set(0, -1.65, -4.8);
      g.add(noseWheel);
      this.gearMeshes.push(noseLeg, noseWheel);
      for (const side of [-1, 1]) {
        const gearLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.2, 6), mat(dark));
        gearLeg.position.set(side * 1.8, -1.0, 1.2);
        g.add(gearLeg);
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.26, 10), mat(col([28, 28, 30])));
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 1.8, -1.6, 1.2);
        g.add(wheel);
        this.gearMeshes.push(gearLeg, wheel);
      }
      // missiles (air combat)
      const storeSpots = [[-2.2, -0.2], [-3.0, 0.2], [2.2, -0.2], [3.0, 0.2], [-4.0, 1.8], [4.0, 1.8]];
      for (const [x, z] of storeSpots) {
        const store = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.8, 7), mat(dark));
        store.rotation.x = Math.PI / 2;
        store.position.set(x, -0.6, z);
        g.add(store);
        this.storeMeshes.push(store);
      }
      for (const [side, color] of [[-1, 0xff3c32], [1, 0x3cff6e]]) {
        const light = new THREE.Mesh(new THREE.SphereGeometry(0.25, 6, 5), new THREE.MeshBasicMaterial({ color }));
        light.position.set(side * 7.4, 0.2, 3.8);
        g.add(light);
        this.navLights.push(light);
      }
    } else if (vehicleType === 'f18') {
      // F/A-18 Hornet: compact, LEX, twin canted tails, two close engines
      const body = col([130, 140, 155]);
      const dark = col([60, 66, 74]);
      const glass = col([45, 70, 95]);

      const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.9, 11.5, 12), mat(body));
      fuselage.rotation.x = Math.PI / 2;
      g.add(fuselage);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.0, 14, 10), mat(body));
      nose.position.z = -5.7;
      nose.scale.set(0.85, 0.8, 1.8);
      g.add(nose);
      // LEX (leading edge extensions)
      for (const side of [-1, 1]) {
        const lex = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 4.0), mat(body));
        lex.position.set(side * 2.0, 0.15, -1.0);
        lex.rotation.y = side * 0.35;
        g.add(lex);
      }
      // main wings
      const wing = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.35, 2.8), mat(body));
      wing.position.set(0, 0.1, 1.3);
      g.add(wing);
      // tailplanes
      const tailPlane = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.25, 1.8), mat(body));
      tailPlane.position.set(0, 0.0, 4.8);
      g.add(tailPlane);
      // twin canted vertical tails
      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.2, 1.8), mat(body));
        fin.position.set(side * 1.1, 1.1, 4.8);
        fin.rotation.z = side * 0.35;
        g.add(fin);
        // distinctive marking
        const m1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.45, 1.0), mat([240, 200, 40]));
        m1.position.set(side * 1.25, 1.8, 4.9); g.add(m1);
        const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.0), mat([30, 45, 90]));
        m2.position.set(side * 1.2, 1.5, 4.9); g.add(m2);
      }
      // engines close together
      for (const side of [-1, 1]) {
        const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.62, 4.8, 10), mat(body));
        engine.rotation.x = Math.PI / 2;
        engine.position.set(side * 0.8, -0.1, 2.8);
        g.add(engine);
        const intake = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.8, 2.0), mat(dark));
        intake.position.set(side * 1.4, -0.55, -0.8);
        g.add(intake);
        const glowOuter = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.9, 10), new THREE.MeshBasicMaterial({ color: 0xff4a1a, transparent: true, opacity: 0.85 }));
        glowOuter.rotation.x = -Math.PI / 2;
        glowOuter.position.set(side * 0.8, -0.1, 5.9);
        glowOuter.visible = false;
        g.add(glowOuter);
        const glowInner = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.2, 10), new THREE.MeshBasicMaterial({ color: 0x6ad0ff, transparent: true, opacity: 0.95 }));
        glowInner.rotation.x = -Math.PI / 2;
        glowInner.position.set(side * 0.8, -0.1, 5.5);
        glowInner.visible = false;
        g.add(glowInner);
        this.afterburnerMeshes.push(glowOuter, glowInner);
      }
      // cockpit
      const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.82, 10, 8), mat(glass));
      cockpit.position.set(0, 0.95, -3.4);
      cockpit.scale.set(1, 0.78, 1.8);
      g.add(cockpit);
      // gear
      const noseLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 6), mat(dark));
      noseLeg.position.set(0, -1.1, -3.8);
      g.add(noseLeg);
      const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 10), mat(col([28, 28, 30])));
      noseWheel.rotation.z = Math.PI / 2;
      noseWheel.position.set(0, -1.65, -3.8);
      g.add(noseWheel);
      this.gearMeshes.push(noseLeg, noseWheel);
      for (const side of [-1, 1]) {
        const gearLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.2, 6), mat(dark));
        gearLeg.position.set(side * 1.6, -1.0, 0.8);
        g.add(gearLeg);
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.26, 10), mat(col([28, 28, 30])));
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 1.6, -1.6, 0.8);
        g.add(wheel);
        this.gearMeshes.push(gearLeg, wheel);
      }
      // air-to-air missiles / stores
      const storeSpots = [[-2.2, 0.8], [-3.8, 1.0], [-5.4, 1.2], [2.2, 0.8], [3.8, 1.0], [5.4, 1.2]];
      for (const [x, z] of storeSpots) {
        const store = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.6, 7), mat(dark));
        store.rotation.x = Math.PI / 2;
        store.position.set(x, -0.5, z);
        g.add(store);
        this.storeMeshes.push(store);
      }
      for (const [side, color] of [[-1, 0xff3c32], [1, 0x3cff6e]]) {
        const light = new THREE.Mesh(new THREE.SphereGeometry(0.25, 6, 5), new THREE.MeshBasicMaterial({ color }));
        light.position.set(side * 5.8, 0.2, 1.3);
        g.add(light);
        this.navLights.push(light);
      }
    } else {
      // A-10 Thunderbolt II
      const body = col([138, 145, 148]);
      const dark = col([74, 80, 82]);
      const glass = col([40, 62, 78]);

      const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.05, 11, 12), mat(body));
      fuselage.rotation.x = Math.PI / 2;
      g.add(fuselage);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.15, 14, 10), mat(body));
      nose.position.z = -5.4;
      nose.scale.set(1, 0.95, 1.35);
      g.add(nose);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.55, 3.6), mat(body));
      wing.position.set(0, 0.35, 0.5);
      g.add(wing);
      const wingtipL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, 3.0), mat(dark));
      wingtipL.position.set(-8.6, -0.05, 0.5);
      g.add(wingtipL);
      const wingtipR = wingtipL.clone();
      wingtipR.position.x = 8.6;
      g.add(wingtipR);
      const tailPlane = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.45, 1.9), mat(body));
      tailPlane.position.set(0, 1.0, 5.0);
      g.add(tailPlane);
      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.6, 1.9), mat(body));
        fin.position.set(side * 3.5, 2.1, 5.0);
        fin.rotation.z = side * 0.18;
        g.add(fin);
        const engine = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.95, 4.4, 10), mat(body));
        engine.rotation.x = Math.PI / 2;
        engine.position.set(side * 2.55, 1.25, 1.8);
        g.add(engine);
        const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.4, 10), mat(dark));
        intake.rotation.x = Math.PI / 2;
        intake.position.set(side * 2.55, 1.25, -0.55);
        g.add(intake);
        const glowOuter = new THREE.Mesh(new THREE.ConeGeometry(0.62, 2.0, 10), new THREE.MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.85 }));
        glowOuter.rotation.x = -Math.PI / 2;
        glowOuter.position.set(side * 2.55, 1.25, 4.9);
        glowOuter.visible = false;
        g.add(glowOuter);
        const glowInner = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.4, 10), new THREE.MeshBasicMaterial({ color: 0x4ab0ff, transparent: true, opacity: 0.95 }));
        glowInner.rotation.x = -Math.PI / 2;
        glowInner.position.set(side * 2.55, 1.25, 4.5);
        glowInner.visible = false;
        g.add(glowInner);
        this.afterburnerMeshes.push(glowOuter, glowInner);
        const gearLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.2, 6), mat(dark));
        gearLeg.position.set(side * 2.0, -1.0, -0.6);
        g.add(gearLeg);
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.28, 10), mat(col([28, 28, 30])));
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 2.0, -1.6, -0.6);
        g.add(wheel);
        this.gearMeshes.push(gearLeg, wheel);
      }
      // Nose gear
      const noseLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 6), mat(dark));
      noseLeg.position.set(0, -1.1, -3.8);
      g.add(noseLeg);
      const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10), mat(col([28, 28, 30])));
      noseWheel.rotation.z = Math.PI / 2;
      noseWheel.position.set(0, -1.65, -3.8);
      g.add(noseWheel);
      this.gearMeshes.push(noseLeg, noseWheel);

      const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), mat(glass));
      cockpit.position.set(0, 1.05, -3.3);
      cockpit.scale.set(1, 0.8, 1.9);
      g.add(cockpit);
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 3.4, 7), mat(dark));
      gun.rotation.x = Math.PI / 2;
      gun.position.set(0, -0.75, -6.0);
      g.add(gun);
      const storeSpots = [[-2.6, 0.5], [-4.2, 0.5], [-5.8, 0.5], [2.6, 0.5], [4.2, 0.5], [5.8, 0.5]];
      for (const [x, z] of storeSpots) {
        const isBomb = Math.abs(x) > 5.2;
        const store = new THREE.Mesh(
          isBomb ? new THREE.SphereGeometry(0.55, 8, 6) : new THREE.CylinderGeometry(0.28, 0.28, 2.6, 7),
          mat(dark));
        store.rotation.x = Math.PI / 2;
        store.position.set(x, -0.45, z);
        g.add(store);
        this.storeMeshes.push(store);
      }
      for (const [side, color] of [[-1, 0xff3c32], [1, 0x3cff6e]]) {
        const light = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 5), new THREE.MeshBasicMaterial({ color }));
        light.position.set(side * 8.8, 0.55, 0.5);
        g.add(light);
        this.navLights.push(light);
      }
    }

    this.plane = g;
    this.vehicleType = vehicleType;
    this.scene.add(g);
  }

  buildProjectiles() {
    this.projectileGroup = new THREE.Group();
    this.scene.add(this.projectileGroup);
    this.projectilePool = [];
    const geo = new THREE.CylinderGeometry(0.22, 0.22, 3.0, 6);
    const mat = new THREE.MeshLambertMaterial({ color: 0xd8d2c4 });
    const bombMat = new THREE.MeshLambertMaterial({ color: 0x4c5044 });
    const bombGeo = new THREE.SphereGeometry(0.6, 8, 6);
    for (let k = 0; k < 64; k++) {
      const mesh = new THREE.Mesh(k % 3 === 0 ? bombGeo : geo, k % 3 === 0 ? bombMat : mat);
      mesh.visible = false;
      this.projectileGroup.add(mesh);
      this.projectilePool.push(mesh);
    }
  }

  buildParticles() {
    this.smoke = new Particles(2600, false);
    this.fire = new Particles(1800, true);
    this.scene.add(this.smoke.points, this.fire.points);
  }

  // --- Per-world state ---

  /** Point everything at the game's current world and look. */
  reset(game) {
    this.world = game.world;
    this.look = game.world.look;
    this.origin = [NaN, NaN];
    this.decorOrigin = [NaN, NaN];
    this.originRadius = 0;
    this.decorRadius = 0;
    this.targets = null;
    this.applyLook(this.look);
    this.buildRunwayMesh(game.world);
  }

  applyLook(look) {
    const haze = skyColor(look.haze);
    const skyTop = skyColor(look.skyTop);
    // Sky dome: a vertical gradient from the horizon haze to the zenith colour
    const geo = this.sky.geometry;
    const pos = geo.attributes.position;
    const colors = geo.attributes.color;
    const c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      const y = pos.getY(k) / 26000;
      const t = Math.pow(THREE.MathUtils.clamp(y * 1.35 + 0.06, 0, 1), 0.55);
      c.copy(haze).lerp(skyTop, t);
      colors.setXYZ(k, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;

    this.scene.fog = new THREE.Fog(haze.getHex(), look.fogStart, look.far);

    const tint = look.tint ? look.tint.map((v) => Math.min(255, 255 * v)) : null;
    const sunColor = tint ? tint : [255, 252, 235];
    this.sun.color.copy(skyColor(sunColor));
    this.sun.intensity = look.night ? 0.55 : (look.rain ? 1.1 : 2.3);
    this.hemi.color.copy(skyTop);
    this.hemi.groundColor.copy(haze);
    this.hemi.intensity = look.night ? 0.75 : (look.rain ? 0.9 : 1.35);
    this.cloudMaterial.opacity = look.night ? 0.18 : (look.rain ? 0.55 : 0.75);

    // Sun / moon
    const sunDir = new THREE.Vector3(0.45, 1, 0.35).normalize();
    this.sunSprite.position.copy(sunDir).multiplyScalar(22000);
    this.sunSprite.visible = !look.night;
    this.sunSprite.material.opacity = look.rain ? 0.25 : (look.weather === 'niebla' ? 0.15 : 0.95);
    const moonDir = new THREE.Vector3(-0.35, 0.85, -0.45).normalize();
    this.moonSprite.position.copy(moonDir).multiplyScalar(22000);
    this.moonSprite.visible = !!look.night;
    this.moonSprite.material.opacity = (look.rain || look.weather === 'niebla') ? 0.15 : 0.95;

    // Stars
    if (look.stars && look.stars.length) {
      const positions = new Float32Array(look.stars.length * 3);
      look.stars.forEach(([az, slope, brightness], k) => {
        const el = Math.atan(slope);
        const r = 24000;
        positions[k * 3] = Math.sin(az) * Math.cos(el) * r;
        positions[k * 3 + 1] = Math.sin(el) * r;
        positions[k * 3 + 2] = Math.cos(az) * Math.cos(el) * r;
      });
      this.stars.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      this.stars.visible = true;
    } else {
      this.stars.visible = false;
    }
  }

  buildRunwayMesh(world) {
    const seen = new Set();
    while (this.runwayGroup.children.length) {
      const child = this.runwayGroup.children.pop();
      if (child.geometry && !seen.has(child.geometry)) { seen.add(child.geometry); child.geometry.dispose(); }
      if (child.material && !seen.has(child.material)) { seen.add(child.material); child.material.dispose(); }
    }
    const rw = world.runway;
    const asphalt = new THREE.MeshLambertMaterial({ color: 0x3b3d40 });
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(rw.width, rw.length), asphalt);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(rw.x, rw.y + 0.35, -rw.z);
    this.runwayGroup.add(strip);

    const lineMat = new THREE.MeshBasicMaterial({ color: 0xd9d7cc });
    for (let k = 0; k < 18; k++) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 34), lineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(rw.x, rw.y + 0.5, -(rw.z - rw.length / 2 + 60 + k * 75));
      this.runwayGroup.add(line);
    }
    // threshold bars at each end
    for (const end of [-1, 1]) {
      for (let k = -4; k <= 4; k++) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 22), lineMat);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(rw.x + k * 4.6, rw.y + 0.5, -(rw.z + end * (rw.length / 2 - 34)));
        this.runwayGroup.add(bar);
      }
    }

    // Runway lights (edge + threshold)
    const lightGeo = new THREE.SphereGeometry(0.45, 6, 5);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0 });
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x40ff70 });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xff5050 });
    for (let k = 0; k <= 20; k++) {
      const z = rw.z - rw.length / 2 + 20 + k * ((rw.length - 40) / 20);
      for (const side of [-1, 1]) {
        const m = new THREE.Mesh(lightGeo, edgeMat);
        m.position.set(rw.x + side * (rw.width / 2 + 1.2), rw.y + 1.2, -z);
        this.runwayGroup.add(m);
      }
    }
    for (let k = -4; k <= 4; k++) {
      const g = new THREE.Mesh(lightGeo, greenMat);
      g.position.set(rw.x + k * 4.6, rw.y + 1.2, -(rw.z - rw.length / 2 + 8));
      this.runwayGroup.add(g);
      const r = new THREE.Mesh(lightGeo, redMat);
      r.position.set(rw.x + k * 4.6, rw.y + 1.2, -(rw.z + rw.length / 2 - 8));
      this.runwayGroup.add(r);
    }

    // Helipad
    const hp = world.helipad;
    if (hp) {
      const padMat = new THREE.MeshLambertMaterial({ color: 0x4a4d52 });
      const pad = new THREE.Mesh(new THREE.CircleGeometry(hp.radius, 24), padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(hp.x, hp.y + 0.35, -hp.z);
      this.runwayGroup.add(pad);
      const ring = new THREE.Mesh(new THREE.RingGeometry(hp.radius - 1.2, hp.radius - 0.4, 28), lineMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(hp.x, hp.y + 0.5, -hp.z);
      this.runwayGroup.add(ring);
      // H mark
      for (const side of [-1, 1]) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 10), lineMat);
        v.rotation.x = -Math.PI / 2;
        v.position.set(hp.x + side * 2.2, hp.y + 0.52, -hp.z);
        this.runwayGroup.add(v);
      }
      const hbar = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.2), lineMat);
      hbar.rotation.x = -Math.PI / 2;
      hbar.position.set(hp.x, hp.y + 0.52, -hp.z);
      this.runwayGroup.add(hbar);
      // Helipad lights
      const hpLightGeo = new THREE.SphereGeometry(0.4, 6, 5);
      const hpLightMat = new THREE.MeshBasicMaterial({ color: 0x7dff9a });
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const m = new THREE.Mesh(hpLightGeo, hpLightMat);
        m.position.set(hp.x + Math.cos(a) * (hp.radius - 0.6), hp.y + 1.0, -(hp.z + Math.sin(a) * (hp.radius - 0.6)));
        this.runwayGroup.add(m);
      }
    }
    this.runwayGroup.visible = true;
  }

  // --- Terrain and scenery, rebuilt when the plane crosses a tile ---

  updateTerrain(world, look, cam) {
    const size = world.size;
    const radius = look.radius;
    const oi = Math.floor(cam.x / size) - radius;
    const oj = Math.floor(cam.z / size) - radius;
    if (oi === this.origin[0] && oj === this.origin[1] && radius === this.originRadius) return;
    this.origin = [oi, oj];
    this.originRadius = radius;

    const n = radius * 2 + 1;
    const vertexCount = n * n * 6;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    let v = 0;
    const put = (x, y, z, c) => {
      positions[v * 3] = x;
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = -z; // mirror z: free-wing is left-handed, three.js is right-handed
      colors[v * 3] = c.r;
      colors[v * 3 + 1] = c.g;
      colors[v * 3 + 2] = c.b;
      v++;
    };

    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        const i = oi + a, j = oj + b;
        const tile = world.tile(i, j);
        const base = tile.kind === 'water' ? world.sc.water : tile.color;
        const c = col(tinted(base, look));
        const x0 = i * size, x1 = x0 + size;
        const z0 = j * size, z1 = z0 + size;
        const h00 = world.corner(i, j), h10 = world.corner(i + 1, j);
        const h01 = world.corner(i, j + 1), h11 = world.corner(i + 1, j + 1);
        put(x0, h00, z0, c); put(x0, h01, z1, c); put(x1, h10, z0, c);
        put(x1, h10, z0, c); put(x0, h01, z1, c); put(x1, h11, z1, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.terrain.geometry.dispose();
    this.terrain.geometry = geo;
  }

  updateDecor(world, look, cam) {
    const size = world.size;
    const radius = Math.min(look.radius, 9);
    const oi = Math.floor(cam.x / size) - radius;
    const oj = Math.floor(cam.z / size) - radius;
    if (oi === this.decorOrigin[0] && oj === this.decorOrigin[1] && radius === this.decorRadius && !game._decorDirty) return;
    this.decorOrigin = [oi, oj];
    game._decorDirty = false;
    this.decorRadius = radius;

    const soup = new Soup();
    const cloudPositions = [];
    const trunk = col(tinted([86, 66, 46], look));
    const n = radius * 2 + 1;
    let budget = 2600;

    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        const tile = world.tile(oi + a, oj + b);
        for (const obj of tile.objects) {
          if (obj.kind === 'cloud') {
            if (obj.x * obj.x + obj.z * obj.z < 42000 * 42000) {
              for (const [px, py, pz] of obj.puffs) {
                cloudPositions.push(obj.x + px, obj.y + py, -(obj.z + pz));
              }
            }
            continue;
          }
          if (budget <= 0) continue;
          budget--;
          if (obj.kind === 'tree') {
            if (!obj.alive) {
              // burned stump + scorch mark
              soup.box(obj.x, obj.y, obj.z, 0.35, Math.max(0.3, obj.height * 0.08), 0.35, col([45, 35, 28]));
              soup.cylinder(obj.x, obj.y + 0.02, obj.z, obj.radius * 0.9, 0.06, col([28, 24, 20]), 8);
              continue;
            }
            const c = col(tinted(obj.color, look));
            soup.box(obj.x, obj.y, obj.z, 0.4, obj.height * 0.22, 0.4, trunk);
            if (obj.pine) {
              soup.cone(obj.x, obj.y + obj.height * 0.22, obj.z, obj.radius, obj.height * 0.82, c, 7);
            } else {
              soup.cone(obj.x, obj.y + obj.height * 0.3, obj.z, obj.radius, obj.height * 0.55, c, 7);
              soup.cone(obj.x, obj.y + obj.height * 0.6, obj.z, obj.radius * 0.65, obj.height * 0.45, c, 7);
            }
          } else if (obj.kind === 'house') {
            if (!obj.alive) {
              // ruined house + scorch mark
              const hx = (obj.alongX ? obj.halfLen : obj.halfWid) * 0.7;
              const hz = (obj.alongX ? obj.halfWid : obj.halfLen) * 0.7;
              soup.box(obj.x, obj.y, obj.z, hx, Math.max(0.5, obj.height * 0.18), hz, col(tinted([70,60,55], look)));
              soup.box(obj.x, obj.y + 0.02, obj.z, hx * 1.3, 0.05, hz * 1.3, col([35, 30, 26]));
              continue;
            }
            const hx = obj.alongX ? obj.halfLen : obj.halfWid;
            const hz = obj.alongX ? obj.halfWid : obj.halfLen;
            soup.box(obj.x, obj.y, obj.z, hx, obj.height / 2, hz, col(tinted(obj.wallColor, look)));
            soup.pyramid(obj.x, obj.y + obj.height, obj.z, Math.hypot(hx, hz) * 1.12,
              obj.roof, col(tinted(obj.roofColor, look)));
          }
        }
      }
    }

    this.decor.geometry.dispose();
    this.decor.geometry = soup.geometry();

    if (cloudPositions.length === 0 && look.weather !== 'niebla') {
      const rng = new RNG(77 + oi * 131 + oj * 53);
      const count = look.weather === 'lluvia' ? 90 : 160;
      for (let k = 0; k < count; k++) {
        const cx = (oi + rng.uniform(0, n)) * size;
        const cz = (oj + rng.uniform(0, n)) * size;
        const cy = rng.uniform(700, 1500);
        const puffs = rng.randint(8, 16);
        for (let p = 0; p < puffs; p++) {
          cloudPositions.push(cx + rng.uniform(-260, 260), cy + rng.uniform(-40, 40), -(cz + rng.uniform(-180, 180)));
        }
      }
    }

    const cloudGeo = new THREE.BufferGeometry();
    cloudGeo.setAttribute('position', new THREE.Float32BufferAttribute(cloudPositions, 3));
    this.clouds.geometry.dispose();
    this.clouds.geometry = cloudGeo;
  }

  // --- Targets and the runway ---

  updateAllies(game) {
    const allies = (game && game.allies) || [];
    if (!this.allyGroup) { this.allyGroup = new THREE.Group(); this.scene.add(this.allyGroup); this._allyCount = -1; }
    if (this._allyCount !== allies.length) {
      while (this.allyGroup.children.length) {
        const c = this.allyGroup.children.pop();
        c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      }
      this._allyCount = allies.length;
      for (const a of allies) {
        const g = new THREE.Group();
        const bodyMat = new THREE.MeshLambertMaterial({ color: a.role === 'cap' ? 0x4a8fd8 : 0x6fa86a });
        const dark = new THREE.MeshLambertMaterial({ color: 0x334455 });
        const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.6, 9, 8), bodyMat); fus.rotation.x = Math.PI/2; g.add(fus);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.6, 2.2, 8), bodyMat); nose.rotation.x = Math.PI/2; nose.position.set(0,-0.05,-5.2); g.add(nose);
        const wing = new THREE.Mesh(new THREE.BoxGeometry(8, 0.15, 2.2), dark); wing.position.set(0,0,0.2); g.add(wing);
        const tail = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 1.2), dark); tail.position.set(0,0.15,4.2); g.add(tail);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.8, 1.4), dark); fin.position.set(0,0.9,4.2); g.add(fin);
        g.userData.ally = a;
        this.allyGroup.add(g);
      }
    }
    for (const g of this.allyGroup.children) {
      const a = g.userData.ally; if (!a) continue;
      g.visible = !!a.alive;
      if (a.alive) { g.position.set(a.x, a.y, -a.z); g.rotation.y = -(a.yaw || 0); }
    }
  }

  updateTargets(game) {
    const world = game.world;
    if (this.targets === world.targets) {
      const darken = (obj) => {
        if (obj.material && obj.material.color) obj.material.color.setHex(0x2a2622);
        for (const child of obj.children) darken(child);
      };
      for (const entry of this.targetGroup.children) {
        const target = entry.userData.target;
        entry.visible = true;
        if (target.alive && target.moveSpeed > 0) {
          entry.position.set(target.x, target.y, -target.z);
          entry.rotation.y = -(target.aimYaw || 0);
        }
        if (!target.alive && !entry.userData.wrecked) {
          entry.userData.wrecked = true;
          darken(entry);
          const isAir = ['bandit','mig21','mig29','su27'].includes(target.kind);
          if (isAir) {
            // crash to ground: wreck + scorch on terrain
            const gy = (game.world && game.world.height(target.x, target.z)) || 0;
            entry.position.set(target.x, gy + 0.4, -target.z);
            entry.scale.set(1, 0.35, 1);
            entry.rotation.x = 0.25;
            entry.rotation.z = 0.35;
            const scorch = new THREE.Mesh(
              new THREE.CircleGeometry(5.5, 16),
              new THREE.MeshBasicMaterial({ color: 0x1a1714 })
            );
            scorch.rotation.x = -Math.PI / 2;
            scorch.position.set(0, 0.06, 0);
            entry.add(scorch);
            const fire = new THREE.Mesh(
              new THREE.SphereGeometry(1.6, 8, 6),
              new THREE.MeshBasicMaterial({ color: 0xff6622 })
            );
            fire.position.set(0, 1.0, 0);
            fire.scale.set(1.4, 0.7, 1.2);
            entry.add(fire);
          } else {
            entry.scale.y = 0.25;
            entry.rotation.x += 0.18;
            entry.rotation.z += 0.10;
            // burned mark / scorch on ground
            const scorch = new THREE.Mesh(
              new THREE.CircleGeometry(Math.max(2.5, (target.radius || 3) * 1.8), 14),
              new THREE.MeshBasicMaterial({ color: 0x1a1714 })
            );
            scorch.rotation.x = -Math.PI / 2;
            scorch.position.set(0, 0.06, 0);
            entry.add(scorch);
          }
        }
      }
      return;
    }
    this.targets = world.targets;
    const disposeObj = (obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
      for (const c of obj.children || []) disposeObj(c);
    };
    while (this.targetGroup.children.length) {
      const child = this.targetGroup.children.pop();
      disposeObj(child);
    }
    const look = world.look;
    for (const target of world.targets) {
      const mesh = this.targetMesh(target, look);
      mesh.userData.target = target;
      this.targetGroup.add(mesh);
    }
  }

  targetMesh(t, look) {
    const tint = (rgb) => col(tinted(rgb, look));
    const mat = (rgb, opts = {}) => new THREE.MeshLambertMaterial({ color: tint(rgb), ...opts });
    const baseMat = mat(t.color);
    const metal = mat([150, 154, 160]);
    const dark = mat([45, 48, 54]);
    const olive = mat([88, 96, 72]);
    const sand = mat([150, 136, 110]);
    const danger = mat([200, 70, 50]);
    const r = t.radius, h = t.height;
    const g = new THREE.Group();
    const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
      g.add(mesh);
      return mesh;
    };

    switch (t.kind) {
      case 'storage':
      case 'depot': {
        // Fuel/crude tank: cylinder, dome, bands, ladder, pipes
        const body = mat(t.kind === 'storage' ? [190, 194, 198] : [98, 106, 82]);
        const band = mat(t.kind === 'storage' ? [170, 174, 178] : [78, 86, 64]);
        add(new THREE.CylinderGeometry(r, r * 1.02, h * 0.82, 16), body, 0, h * 0.41, 0);
        add(new THREE.CylinderGeometry(r * 0.98, r, h * 0.1, 16), band, 0, h * 0.87, 0);
        add(new THREE.SphereGeometry(r * 0.98, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), body, 0, h * 0.82, 0);
        add(new THREE.TorusGeometry(r * 0.82, 0.25, 6, 16), dark, 0, h * 0.55, 0, Math.PI / 2, 0, 0);
        add(new THREE.TorusGeometry(r * 0.82, 0.25, 6, 16), dark, 0, h * 0.28, 0, Math.PI / 2, 0, 0);
        add(new THREE.BoxGeometry(0.4, h * 0.8, 0.4), metal, r * 0.92, h * 0.4, 0);
        add(new THREE.CylinderGeometry(0.35, 0.35, r * 0.8, 6), metal, r * 0.65, h * 0.25, r * 0.2, 0, 0, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.5, 0.5, 1.8, 8), danger, -r * 0.35, h * 0.95, r * 0.35);
        break;
      }
      case 'column': {
        // Distillation column: tall cylinder, rings, pipes, cap
        add(new THREE.CylinderGeometry(r * 0.55, r * 0.75, h, 12), mat([175, 178, 172]), 0, h / 2, 0);
        for (const fy of [0.2, 0.35, 0.5, 0.65, 0.8]) {
          add(new THREE.TorusGeometry(r * (0.58 + fy * 0.08), 0.35, 6, 14), metal, 0, h * fy, 0, Math.PI / 2, 0, 0);
        }
        add(new THREE.CylinderGeometry(r * 0.7, r * 0.55, h * 0.08, 12), metal, 0, h * 0.96, 0);
        add(new THREE.CylinderGeometry(0.35, 0.35, h * 0.45, 6), dark, r * 0.8, h * 0.35, 0);
        add(new THREE.CylinderGeometry(0.35, 0.35, r * 1.4, 6), dark, r * 0.45, h * 0.55, 0, 0, Math.PI / 2);
        add(new THREE.BoxGeometry(r * 1.8, h * 0.12, r * 1.8), mat([120, 124, 128]), 0, h * 0.06, 0);
        break;
      }
      case 'flare': {
        // Flare stack: pipe, platform, tip
        add(new THREE.CylinderGeometry(r * 0.35, r * 0.55, h * 0.92, 8), mat([140, 142, 145]), 0, h * 0.46, 0);
        add(new THREE.CylinderGeometry(r * 0.7, r * 0.7, h * 0.04, 10), metal, 0, h * 0.75, 0);
        add(new THREE.CylinderGeometry(r * 0.5, r * 0.35, h * 0.08, 8), dark, 0, h * 0.96, 0);
        add(new THREE.CylinderGeometry(r * 0.18, r * 0.3, h * 0.05, 8), mat([255, 140, 40]), 0, h * 1.0, 0);
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          add(new THREE.BoxGeometry(0.3, h * 0.5, 0.3), metal, Math.cos(a) * r * 0.45, h * 0.25, Math.sin(a) * r * 0.45);
        }
        break;
      }
      case 'tower': {
        // Radio tower: tapered lattice frame with platforms and antenna
        const leg = mat([75, 70, 64]);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          add(new THREE.BoxGeometry(0.45, h, 0.45), leg, sx * 1.8, h / 2, sz * 1.8);
        }
        for (let i = 0; i < 6; i++) {
          const fy = (i + 1) / 7;
          const w = 1.8 * (1 - fy * 0.35);
          add(new THREE.BoxGeometry(w * 2.2, 0.25, 0.25), metal, 0, h * fy, w);
          add(new THREE.BoxGeometry(w * 2.2, 0.25, 0.25), metal, 0, h * fy, -w);
          add(new THREE.BoxGeometry(0.25, 0.25, w * 2.2), metal, w, h * fy, 0);
          add(new THREE.BoxGeometry(0.25, 0.25, w * 2.2), metal, -w, h * fy, 0);
        }
        add(new THREE.BoxGeometry(3.2, 0.5, 3.2), metal, 0, h * 0.7, 0);
        add(new THREE.CylinderGeometry(0.18, 0.18, h * 0.35, 6), mat([220, 60, 50]), 0, h * 1.12, 0);
        add(new THREE.SphereGeometry(0.45, 8, 8), danger, 0, h * 1.3, 0);
        break;
      }
      case 'derrick': {
        // Oil derrick: A-frame, crossbeams, pump base
        const beam = mat([85, 72, 58]);
        for (const sx of [-1, 1]) {
          add(new THREE.BoxGeometry(0.5, h * 1.05, 0.5), beam, sx * 2.2, h * 0.5, -1.8, 0.18, 0, sx * -0.08);
          add(new THREE.BoxGeometry(0.5, h * 1.05, 0.5), beam, sx * 2.2, h * 0.5, 1.8, -0.18, 0, sx * -0.08);
        }
        for (const fy of [0.25, 0.45, 0.65, 0.82]) {
          const w = 2.2 * (1 - fy * 0.45);
          add(new THREE.BoxGeometry(w * 2, 0.3, 0.3), metal, 0, h * fy, 1.6 * (1 - fy * 0.3));
          add(new THREE.BoxGeometry(w * 2, 0.3, 0.3), metal, 0, h * fy, -1.6 * (1 - fy * 0.3));
          add(new THREE.BoxGeometry(0.3, 0.3, 3.2 * (1 - fy * 0.3)), metal, w, h * fy, 0);
          add(new THREE.BoxGeometry(0.3, 0.3, 3.2 * (1 - fy * 0.3)), metal, -w, h * fy, 0);
        }
        add(new THREE.BoxGeometry(5.5, 1.2, 4.0), mat([70, 74, 80]), 0, 0.6, 0);
        add(new THREE.BoxGeometry(2.2, 0.8, 1.2), mat([110, 80, 50]), 1.2, 1.6, 0);
        add(new THREE.CylinderGeometry(0.3, 0.3, h * 0.25, 6), metal, 0, h * 0.92, 0);
        break;
      }
      case 'radar': {
        const base = mat([185, 188, 182]);
        add(new THREE.CylinderGeometry(2.8, 3.4, 2.2, 10), base, 0, 1.1, 0);
        add(new THREE.CylinderGeometry(1.4, 1.8, h * 0.45, 10), base, 0, h * 0.35, 0);
        add(new THREE.BoxGeometry(5.2, 1.0, 5.2), metal, 0, h * 0.58, 0);
        // Dish
        add(new THREE.SphereGeometry(3.2, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat([210, 214, 218]), 0, h * 0.72, 0, -Math.PI / 2.5, 0, 0);
        add(new THREE.CylinderGeometry(0.25, 0.25, 3.2, 6), dark, 0, h * 0.72, 1.2, Math.PI / 2.5, 0, 0);
        add(new THREE.SphereGeometry(0.5, 8, 8), danger, 0, h * 0.92, -1.8);
        add(new THREE.CylinderGeometry(0.18, 0.18, 2.5, 6), metal, 1.8, h * 0.72, -0.8, 0, 0, 0.3);
        break;
      }
      case 'aaa': {
        // Anti-aircraft gun: sandbag/platform base, turret, twin barrels
        add(new THREE.CylinderGeometry(r * 1.1, r * 1.3, 1.0, 12), mat([110, 100, 75]), 0, 0.5, 0);
        add(new THREE.BoxGeometry(r * 2.2, 0.8, r * 2.2), olive, 0, 1.2, 0);
        add(new THREE.CylinderGeometry(r * 0.7, r * 0.85, 1.4, 10), mat([78, 86, 64]), 0, 2.1, 0);
        add(new THREE.SphereGeometry(r * 0.55, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat([72, 80, 58]), 0, 2.8, 0);
        // Twin barrels
        for (const sx of [-0.45, 0.45]) {
          add(new THREE.CylinderGeometry(0.22, 0.28, 4.8, 8), dark, sx, 3.5, 1.8, Math.PI / 2.4, 0, 0);
          add(new THREE.CylinderGeometry(0.32, 0.32, 0.5, 8), metal, sx, 3.05, 0.35, Math.PI / 2.4, 0, 0);
        }
        add(new THREE.BoxGeometry(1.4, 0.5, 1.6), dark, 0, 2.9, -0.2);
        break;
      }
      case 'sam': {
        // SAM launcher: vehicle body, launcher rails, missiles, radar
        const bodyColor = mat(t.color);
        add(new THREE.BoxGeometry(r * 1.8, 1.2, r * 2.8), bodyColor, 0, 1.1, 0);
        add(new THREE.BoxGeometry(r * 1.6, 0.8, r * 1.2), dark, 0, 2.0, -r * 0.5);
        // Wheels/tracks
        for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
          add(new THREE.CylinderGeometry(0.55, 0.55, 0.5, 8), dark, sx * r * 0.95, 0.55, -r + i * r, 0, 0, Math.PI / 2);
        }
        // Launcher pack
        add(new THREE.BoxGeometry(r * 1.6, 0.6, r * 2.0), metal, 0, 2.7, r * 0.2, -0.45, 0, 0);
        for (const sx of [-0.55, 0.55]) for (const sz of [-0.35, 0.35]) {
          add(new THREE.CylinderGeometry(0.22, 0.22, 3.8, 8), mat([210, 214, 218]), sx * 1.2, 3.3, r * 0.2 + sz * 1.2, -0.45 + Math.PI / 2, 0, 0);
          add(new THREE.CylinderGeometry(0.24, 0.18, 0.35, 8), danger, sx * 1.2, 4.55, r * 0.2 + sz * 1.2 - 1.15, -0.45 + Math.PI / 2, 0, 0);
        }
        // Sensor
        add(new THREE.CylinderGeometry(0.15, 0.15, 1.6, 6), metal, -r * 0.5, 3.2, -r * 0.8);
        add(new THREE.BoxGeometry(1.2, 0.7, 0.15), mat([200, 204, 208]), -r * 0.5, 4.0, -r * 0.8, 0.2, 0, 0);
        break;
      }
      case 'ship': {
        // Ship: hull, deck, bridge, mast
        const hull = mat(t.color);
        const deck = mat([140, 130, 110]);
        add(new THREE.BoxGeometry(r * 4.2, 2.2, r * 1.4), hull, 0, 0.8, 0);
        add(new THREE.BoxGeometry(r * 3.8, 0.4, r * 1.2), deck, 0, 2.0, 0);
        add(new THREE.BoxGeometry(r * 1.2, 1.8, r * 0.8), mat([160, 160, 155]), -r * 0.4, 2.9, 0);
        add(new THREE.BoxGeometry(r * 0.7, 0.8, r * 0.5), mat([120, 150, 170]), -r * 0.4, 4.0, 0); // bridge windows
        add(new THREE.CylinderGeometry(0.25, 0.35, 5.5, 6), metal, r * 1.1, 4.2, 0);
        add(new THREE.CylinderGeometry(0.18, 0.18, 2.2, 6), dark, r * 0.3, 3.0, r * 0.35);
        // bow
        add(new THREE.BoxGeometry(r * 0.8, 1.6, r * 1.0), hull, r * 2.2, 0.9, 0);
        break;
      }
      case 'vehicle': {
        // Tank: hull, tracks, turret, barrel
        const bodyColor = mat(t.color);
        const track = dark;
        add(new THREE.BoxGeometry(r * 2.1, 1.3, r * 1.5), bodyColor, 0, 1.15, 0); // hull
        add(new THREE.BoxGeometry(r * 2.3, 0.7, r * 0.35), track, 0, 0.55, -r * 0.62); // left track
        add(new THREE.BoxGeometry(r * 2.3, 0.7, r * 0.35), track, 0, 0.55, r * 0.62); // right track
        for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
          add(new THREE.CylinderGeometry(0.38, 0.38, 0.4, 8), mat([60, 62, 66]), -r * 0.75 + i * r * 0.5, 0.45, sx * r * 0.62, 0, 0, Math.PI / 2);
        }
        add(new THREE.CylinderGeometry(r * 0.62, r * 0.72, 0.9, 10), mat([Math.max(0, t.color[0] - 15), Math.max(0, t.color[1] - 15), Math.max(0, t.color[2] - 15)]), -r * 0.05, 2.15, 0);
        add(new THREE.BoxGeometry(r * 0.5, 0.35, r * 0.4), dark, -r * 0.3, 2.55, 0); // hatch
        add(new THREE.CylinderGeometry(0.2, 0.24, r * 2.6, 8), metal, r * 1.1, 2.2, 0, 0, 0, Math.PI / 2); // barrel
        add(new THREE.CylinderGeometry(0.32, 0.32, 0.5, 8), dark, r * 0.25, 2.2, 0, 0, 0, Math.PI / 2); // mantlet
        break;
      }
      case 'bandit':
      case 'mig21':
      case 'mig29':
      case 'su27': {
        const body = mat(t.kind === 'mig21' ? [150, 150, 160] : t.kind === 'su27' ? [120, 145, 170] : [135, 145, 155]);
        const darkB = mat([65, 75, 90]);
        const redB = mat([170, 55, 55]);
        const glassB = mat([90, 150, 200]);
        if (t.kind === 'mig21') {
          // MiG-21 Fishbed: slim fuselage, nose intake, delta wing, single tail
          add(new THREE.CylinderGeometry(0.65, 0.6, 11.2, 10), body, 0, 0, 0, Math.PI / 2, 0, 0);
          // nose (radome/intake lip, no cone)
          const nose = new THREE.Mesh(new THREE.SphereGeometry(0.62, 10, 8), body);
          nose.scale.set(1, 0.9, 1.8); nose.position.set(0, -0.02, -5.9); g.add(nose);
          // cockpit
          add(new THREE.SphereGeometry(0.55, 10, 8), glassB, 0, 0.65, -2.6);
          // true delta wing (two swept panels forming triangle)
          for (const side of [-1,1]) {
            const w = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.14, 4.8), darkB);
            w.position.set(side*2.4, -0.05, 1.0);
            w.rotation.y = side * -0.55;
            w.scale.z = 0.9;
            g.add(w);
          }
          // wing root fill
          add(new THREE.BoxGeometry(2.2, 0.16, 4.2), darkB, 0, -0.05, 1.0);
          // horizontal tailplanes (rear)
          for (const side of [-1,1]) {
            const h = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 1.2), darkB);
            h.position.set(side*1.7, 0.05, 4.9); h.rotation.y = side * -0.25; g.add(h);
          }
          // single vertical tail
          add(new THREE.BoxGeometry(0.14, 2.2, 2.2), darkB, 0, 1.15, 4.8);
          // dorsal spine
          add(new THREE.BoxGeometry(0.5, 0.35, 3.2), body, 0, 0.45, 2.2);
          // exhaust
          const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.58, 1.0, 8), darkB);
          ex.rotation.x = Math.PI/2; ex.position.set(0,-0.02,5.9); g.add(ex);
          // missiles on wingtips
          for (const side of [-1,1]) {
            const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.09,2.0,6), redB);
            msl.rotation.x = Math.PI/2; msl.position.set(side*4.2,-0.15,1.8); g.add(msl);
          }
        } else if (t.kind === 'su27') {
          // Su-27 Flanker: large fuselage, blended LERX, twin engines, twin canted tails
          add(new THREE.CylinderGeometry(0.85, 0.75, 13.0, 10), body, 0, 0.15, 0, Math.PI / 2, 0, 0);
          const nose = new THREE.Mesh(new THREE.SphereGeometry(0.78, 10, 8), body);
          nose.scale.set(1, 0.85, 2.0); nose.position.set(0, 0.05, -6.8); g.add(nose);
          add(new THREE.SphereGeometry(0.72, 10, 8), glassB, 0, 0.95, -3.4);
          // blended LERX/body
          for (const side of [-1,1]) {
            const lerx = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.28, 4.8), body);
            lerx.position.set(side*1.6, -0.05, -0.6); lerx.rotation.y = side * -0.45; g.add(lerx);
          }
          add(new THREE.BoxGeometry(2.0, 0.35, 5.2), body, 0, -0.05, 0.2);
          // wings
          for (const side of [-1,1]) {
            const w = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.16, 3.2), darkB);
            w.position.set(side*4.2, -0.05, 1.2); w.rotation.y = side * -0.38; g.add(w);
          }
          // tailplanes (all-moving)
          for (const side of [-1,1]) {
            const st = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 1.8), darkB);
            st.position.set(side*2.2, 0.1, 5.4); st.rotation.y = side * -0.12; g.add(st);
          }
          // twin vertical tails (canted outward)
          for (const side of [-1,1]) {
            const v = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.6, 2.2), darkB);
            v.position.set(side*1.25, 1.35, 5.2); v.rotation.z = side * -0.22; v.rotation.y = side * -0.05; g.add(v);
          }
          // twin engine nacelles separated
          for (const side of [-1,1]) {
            add(new THREE.CylinderGeometry(0.55, 0.62, 5.0, 8), darkB, side*1.05, -0.35, 3.8, Math.PI/2, 0, 0);
            const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 1.0, 8), mat([50,55,65]));
            ex.rotation.x = Math.PI/2; ex.position.set(side*1.05,-0.35,6.6); g.add(ex);
          }
          // air intake ramps
          for (const side of [-1,1]) {
            add(new THREE.BoxGeometry(0.9, 0.55, 2.2), darkB, side*1.05, -0.45, 0.2);
          }
          // stinger / center boom between engines
          add(new THREE.BoxGeometry(0.9, 0.45, 4.8), body, 0, 0.1, 3.4);
          for (const side of [-1,1]) {
            const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.12,0.12,2.8,6), redB);
            msl.rotation.x = Math.PI/2; msl.position.set(side*4.6,-0.5,1.2); g.add(msl);
          }
        } else {
          // MiG-29 Fulcrum / generic bandit: compact, LERX, twin tails, twin engines close
          add(new THREE.CylinderGeometry(0.8, 0.72, 11.6, 10), body, 0, 0.05, 0, Math.PI / 2, 0, 0);
          const nose = new THREE.Mesh(new THREE.SphereGeometry(0.74, 10, 8), body);
          nose.scale.set(1, 0.85, 1.9); nose.position.set(0, 0.0, -6.2); g.add(nose);
          add(new THREE.SphereGeometry(0.65, 10, 8), glassB, 0, 0.82, -2.9);
          // LERX
          for (const side of [-1,1]) {
            const lerx = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.24, 3.2), body);
            lerx.position.set(side*1.3, -0.08, -1.0); lerx.rotation.y = side * -0.5; g.add(lerx);
          }
          // swept wings
          for (const side of [-1,1]) {
            const w = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 2.8), darkB);
            w.position.set(side*3.3, -0.06, 0.8); w.rotation.y = side * -0.32; g.add(w);
          }
          // tailplanes
          for (const side of [-1,1]) {
            const st = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.6), darkB);
            st.position.set(side*1.8, 0.12, 4.9); st.rotation.y = side * -0.1; g.add(st);
          }
          // twin vertical tails
          for (const side of [-1,1]) {
            add(new THREE.BoxGeometry(0.14, 2.0, 1.9), darkB, side*0.85, 1.1, 4.8);
          }
          // twin engine nacelles
          for (const side of [-1,1]) {
            add(new THREE.CylinderGeometry(0.45, 0.52, 4.0, 8), darkB, side*0.82, -0.32, 3.6, Math.PI/2, 0, 0);
            const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 0.8, 8), mat([55,60,70]));
            ex.rotation.x = Math.PI/2; ex.position.set(side*0.82,-0.32,5.8); g.add(ex);
          }
          // underslung intake area
          for (const side of [-1,1]) {
            add(new THREE.BoxGeometry(0.8, 0.45, 1.8), darkB, side*0.82, -0.5, 0.4);
          }
          for (const side of [-1,1]) {
            const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.11,0.11,2.2,6), redB);
            msl.rotation.x = Math.PI/2; msl.position.set(side*3.4,-0.45,0.8); g.add(msl);
          }
        }
        break;
      }
      default: {
        add(new THREE.BoxGeometry(r * 2, h, r * (t.alongX ? 2 : 1.2)), baseMat, 0, h / 2, 0);
      }
    }

    g.position.set(t.x, t.y, -t.z);
    if (t.alongX === false) g.rotation.y = Math.PI / 2;
    return g;
  }

  // --- The plane, its stores and the weapons in flight ---

  syncPlane(game) {
    const p = game.plane;
    const vt = p.vehicleType || 'a10';
    if (this.vehicleType !== vt) this.buildPlane(vt);
    this.plane.visible = game.state !== 'crashed';
    this.plane.position.set(p.x, p.y, -p.z);
    this.bodyQuaternion(this.plane.quaternion, p.yaw, p.pitch, p.roll);

    const stores = game.stores ? game.stores() : [];
    this.storeMeshes.forEach((mesh, k) => { mesh.visible = !!stores[k]; });
    for (const gm of (this.gearMeshes || [])) gm.visible = !!p.gearDown;
    const afterburner = (p.vehicleType !== 'apache') && p.throttle > 0.9 && p.fuel > 0;
    for (const m of (this.afterburnerMeshes || [])) m.visible = afterburner;
    // F-14 variable-sweep wings: open at low speed, swept at sonic/supersonic
    if (this.wingSweepParts && this.wingSweepParts.length) {
      const t = (p.vehicleType === 'f14') ? clamp((p.speed - 150) / (343 - 150), 0, 1) : 0;
      const sweep = 0.05 + t * 0.72;
      for (const w of this.wingSweepParts) w.pivot.rotation.y = w.side * -sweep;
    }

    const night = this.look && this.look.night;
    for (const light of this.navLights) light.visible = Boolean(night);
    if (this.rotorParts) {
      for (const r of this.rotorParts) {
        const ax = r.axis || 'y';
        r.mesh.rotation[ax] += r.speed * 0.016;
      }
    }
  }

  /** Orientation in the mirrored world for anything modelled nose-first along -Z. */
  bodyQuaternion(target, yaw, pitch, roll) {
    const cp = Math.cos(pitch);
    const forward = new THREE.Vector3(Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
    const right0 = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const up0 = new THREE.Vector3().crossVectors(right0, forward).normalize();
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const right = right0.clone().multiplyScalar(cr).addScaledVector(up0, -sr);
    const up = right0.clone().multiplyScalar(sr).addScaledVector(up0, cr);
    const back = forward.clone().negate();
    return target.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
  }

  syncProjectiles(game) {
    const list = game.launcher.missiles.concat(game.bombs.bombs, game.rockets.rockets,
      game.defenses.missiles, game.defenses.flares);
    let used = 0;
    for (const item of list) {
      if (used >= this.projectilePool.length) break;
      const mesh = this.projectilePool[used++];
      mesh.visible = true;
      mesh.position.set(item.pos[0], item.pos[1], -item.pos[2]);
      const v = new THREE.Vector3(item.vel[0], item.vel[1], -item.vel[2]);
      if (v.lengthSq() > 0.001) {
        mesh.quaternion.setFromUnitVectors(Y_UP, v.normalize());
      }
    }
    for (let k = used; k < this.projectilePool.length; k++) this.projectilePool[k].visible = false;
  }

  syncParticles(game) {
    const effects = game.effects;
    const look = this.look;
    const tint = look && look.tint ? look.tint : [1, 1, 1];
    const haze = look ? look.haze : [180, 190, 200];
    const fogStart = look ? look.fogStart : 350;
    const far = look ? look.far : 1200;
    const fogMix = (x, z) => {
      const d = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
      return THREE.MathUtils.clamp((d - fogStart) / Math.max(1, far - fogStart), 0, 0.85);
    };
    const smoke = this.smoke, fire = this.fire;
    smoke.begin();
    fire.begin();

    for (const s of effects.smoke) {
      const t = s[4] / s[5];
      if (t >= 1) continue;
      const f = fogMix(s[0], -s[2]);
      const c = col([s[7][0] * tint[0] * (1 - f) + haze[0] * f,
        s[7][1] * tint[1] * (1 - f) + haze[1] * f,
        s[7][2] * tint[2] * (1 - f) + haze[2] * f]);
      smoke.add(s[0], s[1], -s[2], s[6] * 2 * (0.55 + t), c, 0.5 * (1 - t));
    }

    for (const f of effects.fire) {
      const t = f[3] / f[4];
      if (t >= 1) continue;
      const outer = [255 - 65 * t, 150 - 90 * t, 40 - 10 * t];
      const c = col(outer);
      fire.add(f[0], f[1], -f[2], f[5] * 2 * (0.5 + 0.9 * t), c, 0.85 * (1 - t));
      if (f[4] > 0.3) { // explosion flame: a hot core
        fire.add(f[0], f[1], -f[2], f[5] * 1.1 * (0.4 + t), col([255, 246, 190]), 0.7 * (1 - t));
      }
    }

    for (const d of effects.debris) {
      const t = d[6] / d[7];
      if (t >= 1) continue;
      const c = t < 0.4 ? col([255, 170, 60]) : col([40, 38, 36]);
      smoke.add(d[0], d[1], -d[2], Math.max(0.6, d[8] * 2), c, 1 - t);
    }

    // GAU-8 tracers
    for (const b of game.gun.bullets) {
      if (b[6] > C.GUN_LIFE) continue;
      fire.add(b[0], b[1], -b[2], 1.6, col([255, 228, 150]), 0.85);
    }

    // Flak from the air defences
    for (const shell of game.defenses.shells) {
      fire.add(shell[0], shell[1], -shell[2], 1.4, col([255, 190, 90]), 0.8);
    }

    smoke.end();
    fire.end();
  }

  // --- Camera ---

  syncCamera(cam) {
    this.camera.position.set(cam.x, cam.y, -cam.z);
    this.bodyQuaternion(this.camera.quaternion, cam.yaw, cam.pitch, cam.roll);

    const height = C.HEIGHT;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan((height / 2) / cam.focal));
    this.camera.aspect = C.WIDTH / C.HEIGHT;
    this.camera.updateProjectionMatrix();

    const scale = cam.focal * this.dpr;
    this.smoke.material.uniforms.uScale.value = scale;
    this.fire.material.uniforms.uScale.value = scale;
  }

  // --- Frame ---

  render(game) {
    if (game.world !== this.world || game.world.look !== this.look) this.reset(game);
    const menu = game.ui && game.ui.mode !== 'play';
    if (menu) {
      this.renderShowcase(game);
      return;
    }
    if (this._showcase) {
      this._showcase = false;
      this.scene.background = null;
      this.scene.fog = null;
      this.camera.near = 0.5;
      this.camera.far = 60000;
      this.sky.visible = true;
      if (this.look) this.applyLook(this.look);
    }
    this.skyGroup.visible = true;
    this.sky.visible = true;
    this.terrain.visible = true;
    this.decor.visible = true;
    this.clouds.visible = true;
    this.runwayGroup.visible = true;
    this.targetGroup.visible = true;
    this.smoke.points.visible = true;
    this.fire.points.visible = true;
    this.syncCamera(game.camera);
    this.skyGroup.position.copy(this.camera.position);

    // Night vision / thermal visor
    if (game.nightVision) {
      this.sun.color.setRGB(0.35, 1.0, 0.45);
      this.sun.intensity = 1.8;
      this.hemi.color.setRGB(0.25, 0.9, 0.35);
      this.hemi.groundColor.setRGB(0.1, 0.35, 0.15);
      this.hemi.intensity = 1.4;
      if (this.scene.fog) this.scene.fog.color.setRGB(0.05, 0.18, 0.08);
      this.scene.background = null;
    } else if (this._nightVisionApplied) {
      if (this.look) this.applyLook(this.look);
    }
    this._nightVisionApplied = !!game.nightVision;

    const cam = game.camera;
    this.updateTerrain(game.world, this.look, cam);
    this.updateDecor(game.world, this.look, cam);
    this.updateTargets(game);
    this.updateAllies(game);
    this.syncPlane(game);
    this.syncProjectiles(game);
    this.syncParticles(game);
    this.renderer.render(this.scene, this.camera);
  }

  renderShowcase(game) {
    this._showcase = true;
    const look = this.look;
    const night = look && look.night;
    const dusk = look && look.timeOfDay === 'atardecer';
    this.scene.background = new THREE.Color(night ? 0x0b1326 : (dusk ? 0x7a5a6a : 0x6faee8));
    this.scene.fog = null;
    this.skyGroup.visible = true;
    this.sky.visible = false;
    this.stars.visible = false;
    if (this.sunSprite) this.sunSprite.visible = !night;
    if (this.moonSprite) this.moonSprite.visible = !!night;
    this.terrain.visible = false;
    this.decor.visible = false;
    this.clouds.visible = false;
    this.runwayGroup.visible = false;
    this.targetGroup.visible = false;
    this.smoke.points.visible = false;
    this.fire.points.visible = false;
    for (const m of this.projectilePool) m.visible = false;

    const p = game.plane;
    const vt = p.vehicleType || 'a10';
    if (this.vehicleType !== vt) this.buildPlane(vt);
    const t = performance.now() / 1000;
    const yaw = t * 0.45;
    const pitch = Math.sin(t * 0.7) * 0.08;
    const roll = Math.sin(t * 0.5) * 0.12;
    this.plane.position.set(0, vt === 'apache' ? 1.5 : 0.5, 0);
    this.bodyQuaternion(this.plane.quaternion, yaw, pitch, roll);
    this.plane.visible = true;

    const dist = vt === 'apache' ? 28 : 34;
    const camY = vt === 'apache' ? 8 : 6;
    this.camera.position.set(Math.sin(t * 0.25) * dist, camY, Math.cos(t * 0.25) * dist);
    this.camera.lookAt(0, 1.5, 0);
    this.camera.fov = 42;
    this.camera.aspect = C.WIDTH / C.HEIGHT;
    this.camera.near = 0.5;
    this.camera.far = 500;
    this.camera.updateProjectionMatrix();
    this.skyGroup.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  resize(width, height) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
  }
}
