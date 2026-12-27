// The 3D scene (three.js, WebGL2). Same job as scene.js (the 2D fallback): draw the state of the trace.
// Angles, boxes and lights come from the trace. The scene only adds visual smoothing and the moving belt texture.
//
// Techniques, all kept cheap so that an integrated GPU can run them:
//   * procedural PBR textures: albedo, normal, roughness and metalness maps made from numbers (procedural.js), 256 px
//   * instancing: bolts, ribs, rivets, belt legs, boxes, finger teeth are InstancedMesh (one draw call each)
//   * planar reflection: a mirrored second render of the scene into a small texture, shown on the glossy floor
//   * colour grading: one full-screen pass (filmic tone mapping, lift/gamma/gain, split toning, saturation, vignette)
//   * adaptive quality: render scale, reflection size, shadows and anti-aliasing step down when frames get slow
import * as THREE from "three";
import { Reflector } from "three/addons/Reflector.js";
import { RoundedBoxGeometry } from "three/addons/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/RoomEnvironment.js";
import * as proc from "./procedural.js";
import { QualityController, LEVELS, parseQuality } from "./quality.js";
import { ARM, fk3d, carriedBox, beltLayout, slotPosition, boxOnSurface } from "./arm3d.js";
import { BELT, treadOffset } from "./belt.js";
import { SLOTS } from "./trace.js";

const R = (deg) => (deg * Math.PI) / 180;
const UP = new THREE.Vector3(0, 1, 0);
const BG = 0x090e1c;
const BH_HALF = ARM.BOX_H / 2;
const BW_HALF = ARM.BOX_W / 2;

export function webglSupported() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch (e) {
    return false;
  }
}

// ------------------------------------------------------------------ colour grading shader
const GRADE_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const GRADE_FRAG = `
uniform sampler2D tDiffuse;
uniform float exposure, contrast, saturation, vignette, grain, faultTint, time;
uniform vec3 lift, gamma, gain, shadowTint, highlightTint;
uniform vec2 resolution;
varying vec2 vUv;

vec3 aces(vec3 x) {                       // filmic tone mapping (Narkowicz fit of the ACES curve)
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb * exposure;
  col = aces(col);
  col = pow(max(col * gain + lift, 0.0), 1.0 / gamma);                    // lift / gamma / gain
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, saturation);                                   // saturation
  col += shadowTint * (1.0 - smoothstep(0.0, 0.45, luma));                  // split toning: cool shadows ...
  col += highlightTint * smoothstep(0.35, 1.0, luma);                       // ... warm highlights
  col = mix(col, col * vec3(1.18, 0.78, 0.8), faultTint);                   // a fault turns the picture red
  col = toSRGB(clamp(col, 0.0, 1.0));
  col = (col - 0.5) * contrast + 0.5;                                       // contrast around mid grey
  float d = distance(vUv, vec2(0.5)) * 1.25;
  col *= 1.0 - vignette * smoothstep(0.35, 1.0, d);                         // vignette
  col += (hash(vUv * resolution + time) - 0.5) * grain;                     // fine film grain
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const GRADE = {
  exposure: 1.1, contrast: 1.07, saturation: 1.14, vignette: 0.42, grain: 0.012,
  lift: [0.0, 0.003, 0.008], gamma: [1.0, 1.0, 1.0], gain: [1.02, 1.0, 0.97],
  shadowTint: [0.0, 0.012, 0.024], highlightTint: [0.028, 0.014, 0.0],
};

// floor mirror: the reflection, dimmed, to be shown through a glossy floor layer
const MIRROR_SHADER = {
  name: "FloorMirror",
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    varying vec4 vUv;
    void main() {
      vec4 base = texture2DProj(tDiffuse, vUv);
      gl_FragColor = vec4(base.rgb * color, 1.0);
    }`,
};

export class Scene3D {
  constructor(container, qualityText = null) {
    this.root = container;
    this.canvas = document.createElement("canvas");
    this.canvas.style.cssText = "width:100%;height:100%;display:block;touch-action:none;";
    container.appendChild(this.canvas);

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false, powerPreference: "default" });
    if (!this.renderer.capabilities.isWebGL2) throw new Error("WebGL 2 is not available");
    this.renderer.setClearColor(BG);
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;       // updated once per frame, the mirror pass reuses it
    this.renderer.toneMapping = THREE.NoToneMapping;  // tone mapping is done in the grading pass

    const parsed = parseQuality(qualityText);
    this.quality = new QualityController(parsed.level, parsed.auto);
    this.shown = null;
    this.layout = null;
    this.signature = "";
    this.lastRender = 0;
    this.faultTint = 0;
    this.frames = 0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BG);
    this.scene.fog = new THREE.Fog(BG, 1700, 3800);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.buildMaterials();
    this.buildLights();
    this.buildFloor();
    this.buildArm();
    this.buildTower();
    this.buildBoxes();
    this.conveyorGroup = new THREE.Group();
    this.scene.add(this.conveyorGroup);
    this.markerGroup = new THREE.Group();
    this.scene.add(this.markerGroup);

    this.camera = new THREE.PerspectiveCamera(30, 1.6, 20, 7000);
    this.orbit = { azimuth: 0, elevation: 0.36, zoom: 1 };
    this.bindOrbit();
    this.buildGradePass();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.applyLevel();
    this.root.dataset.renderer = "webgl";
    this.renderer.info.autoReset = false;               // count the whole frame (scene, mirror and grading pass)
  }

  // ---------------------------------------------------------------- textures and materials
  texture(data, size, srgb, repeat) {
    const t = new THREE.DataTexture(new Uint8Array(data.buffer.slice(0)), size, size, THREE.RGBAFormat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    return t;
  }

  // A physically based material from a procedural recipe: albedo + normal + roughness/metalness maps
  pbr(img, { repeat = [1, 1], normal = 1, physical = false, ...extra } = {}) {
    const params = {
      map: this.texture(img.albedo, img.size, true, repeat),
      normalMap: this.texture(img.normal, img.size, false, repeat),
      normalScale: new THREE.Vector2(normal, normal),
      roughnessMap: this.texture(img.orm, img.size, false, repeat),
      metalness: 1, roughness: 1,
      ...extra,
    };
    params.metalnessMap = params.roughnessMap;
    return physical ? new THREE.MeshPhysicalMaterial(params) : new THREE.MeshStandardMaterial(params);
  }

  buildMaterials() {
    const size = 256;
    const m = (this.mat = {});
    m.paint = this.pbr(proc.paintedMetal(size, 7, [0.93, 0.36, 0.06]), { repeat: [2, 2], normal: 0.8, physical: true, clearcoat: 0.55, clearcoatRoughness: 0.22 });
    m.metal = this.pbr(proc.brushedMetal(size, 11, [0.3, 0.32, 0.36]), { repeat: [2, 2], normal: 0.9 });
    m.steel = this.pbr(proc.brushedMetal(size, 21, [0.62, 0.64, 0.68]), { repeat: [1, 1], normal: 0.6 });
    m.hazard = this.pbr(proc.hazard(size, 4), { repeat: [1, 1], normal: 0.6 });
    m.rubber = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.82, metalness: 0.0 });
    m.pad = new THREE.MeshStandardMaterial({ color: 0x0d0e11, roughness: 0.95, metalness: 0.0 });
    m.cardboard = this.pbr(proc.cardboard(size, 3), { repeat: [1, 1], normal: 1.0 });
    m.tape = new THREE.MeshStandardMaterial({ color: 0xd8c8a0, roughness: 0.3, metalness: 0.0 });
    m.label = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.6, metalness: 0.0 });
    m.beltTread = this.pbr(proc.rubberTread(size, 4), { repeat: [10, 1], normal: 1.2 });
    m.beltSide = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: 0.9, metalness: 0.0 });
    m.concrete = this.pbr(proc.concrete(size, 9), { repeat: [5, 5], normal: 0.2, transparent: true, opacity: 0.8, depthWrite: false });
    m.lampOff = new THREE.MeshStandardMaterial({ color: 0x222833, roughness: 0.25, metalness: 0.0, emissive: 0x000000 });
  }

  buildLights() {
    const key = new THREE.DirectionalLight(0xfff1de, 2.6);
    key.position.set(-420, 980, 640);
    key.target.position.set(0, 40, 100);
    key.castShadow = true;
    key.shadow.camera.left = -720; key.shadow.camera.right = 720;
    key.shadow.camera.top = 520; key.shadow.camera.bottom = -420;
    key.shadow.camera.near = 200; key.shadow.camera.far = 2400;
    key.shadow.bias = -0.0006; key.shadow.normalBias = 1.2; key.shadow.radius = 3;
    this.scene.add(key, key.target);
    this.key = key;
    const rim = new THREE.DirectionalLight(0x7fa6ff, 1.1);       // cool light from behind: edges of the arm stand out
    rim.position.set(520, 520, -700);
    this.scene.add(rim);
    this.scene.add(new THREE.HemisphereLight(0x8fa4d8, 0x1a1c28, 0.55));
    this.faultLight = new THREE.PointLight(0xff3050, 0, 900, 1.6);   // red glow while the machine is in a fault
    this.faultLight.position.set(0, 260, 140);
    this.scene.add(this.faultLight);
  }

  // ---------------------------------------------------------------- floor: mirror + glossy concrete layer
  buildFloor() {
    const geo = new THREE.PlaneGeometry(5200, 5200);
    this.mirror = new Reflector(geo, { color: new THREE.Color(0.62, 0.64, 0.7), textureWidth: 512, textureHeight: 512, clipBias: 0.003, multisample: 0, shader: MIRROR_SHADER });
    this.mirror.rotation.x = -Math.PI / 2;
    this.scene.add(this.mirror);
    this.floor = new THREE.Mesh(geo, this.mat.concrete);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = 0.4;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
  }

  // ---------------------------------------------------------------- small helpers
  add(parent, geo, mat, x = 0, y = 0, z = 0, cast = true, receive = true) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  }

  cylZ(r, len, seg = 32) {                    // cylinder whose axis is the z axis
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.rotateX(Math.PI / 2);
    return g;
  }

  // many copies of one geometry: matrices = [{x,y,z, rx, ry, rz, sx, sy, sz}]
  instances(parent, geo, mat, list, cast = true) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    const d = new THREE.Object3D();
    list.forEach((p, i) => {
      d.position.set(p.x || 0, p.y || 0, p.z || 0);
      d.rotation.set(p.rx || 0, p.ry || 0, p.rz || 0);
      d.scale.set(p.sx || 1, p.sy || 1, p.sz || 1);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // ring of bolts around a hub whose axis is z: instanced hexagonal bolt heads
  boltRing(parent, cx, cy, z, radius, count, side = 1) {
    const geo = this.cylZ(4.6, 4.5, 6);
    const list = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      list.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, z: z + side * 2, rz: a });
    }
    return this.instances(parent, geo, this.mat.steel, list);
  }

  // A link plate: a tapered bar with round ends (radius r0 at y = 0, r1 at y = length), holes, extruded
  plate(length, r0, r1, holes, thickness) {
    const s = new THREE.Shape();
    s.moveTo(r0, 0);
    s.lineTo(r1, length);
    s.absarc(0, length, r1, 0, Math.PI, false);
    s.lineTo(-r0, 0);
    s.absarc(0, 0, r0, Math.PI, Math.PI * 2, false);
    for (const h of holes) {
      const p = new THREE.Path();
      p.absarc(0, h.y, h.r, 0, Math.PI * 2, true);
      s.holes.push(p);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: true, bevelSize: 1.6, bevelThickness: 1.6, bevelSegments: 2, curveSegments: 14 });
    g.translate(0, 0, -thickness / 2);
    return g;
  }

  // ---------------------------------------------------------------- the arm
  buildArm() {
    const mat = this.mat;
    const root = new THREE.Group();
    root.position.y = ARM.PLINTH;
    this.scene.add(root);
    this.armRoot = root;

    // plinth and pedestal
    const plinth = new THREE.Group();
    this.scene.add(plinth);
    this.add(plinth, new THREE.CylinderGeometry(168, 176, ARM.PLINTH, 10), mat.metal, 0, ARM.PLINTH / 2, 0);
    this.add(plinth, new THREE.CylinderGeometry(172, 172, 7, 10, 1, true), mat.hazard, 0, ARM.PLINTH - 9, 0, false, true);
    this.instances(root, new THREE.CylinderGeometry(7, 7, 6, 6),  mat.steel,
      Array.from({ length: 10 }, (_, i) => ({ x: Math.cos((i / 10) * Math.PI * 2) * 128, y: 3, z: Math.sin((i / 10) * Math.PI * 2) * 128 })));
    const lathe = new THREE.LatheGeometry([[104, 0], [104, 10], [92, 18], [74, 26], [70, 34], [68, 66], [64, 70]].map(([x, y]) => new THREE.Vector2(x, y)), 48);
    this.add(root, lathe, mat.metal, 0, 0, 0);
    this.add(root, new THREE.TorusGeometry(70, 3.4, 12, 48).rotateX(Math.PI / 2), mat.steel, 0, 70, 0, false);

    // turntable (turns with the base angle)
    const turret = (this.turret = new THREE.Group());
    root.add(turret);
    this.add(turret, new THREE.CylinderGeometry(64, 68, 20, 48), mat.paint, 0, 78, 0);
    this.add(turret, new RoundedBoxGeometry(84, 104, 104, 5, 9), mat.paint, -8, 134, 0);
    this.add(turret, new RoundedBoxGeometry(56, 36, 112, 4, 6), mat.paint, -34, 98, 0);

    // shoulder hub: axle, end caps with bolts, side motor with cooling fins
    this.add(turret, this.cylZ(27, 128, 40), mat.steel, 0, ARM.H0, 0);
    for (const side of [-1, 1]) {
      this.add(turret, this.cylZ(34, 9, 40), mat.metal, 0, ARM.H0, side * 62);
      this.boltRing(turret, 0, ARM.H0, side * 64, 24, 6, side);
    }
    this.add(turret, this.cylZ(31, 34, 40), mat.metal, 0, ARM.H0, 82);
    this.instances(turret, new THREE.BoxGeometry(70, 3, 5), mat.steel,
      Array.from({ length: 6 }, (_, i) => ({ x: 0, y: ARM.H0 - 22 + i * 9, z: 100.5 })));
    this.add(turret, this.cylZ(16, 14, 24), mat.paint, 0, ARM.H0, 104);

    // shoulder pivot: the upper arm
    const sp = (this.shoulderPivot = new THREE.Group());
    sp.position.set(0, ARM.H0, 0);
    turret.add(sp);
    const upper = this.plate(ARM.L1, 30, 24, [{ y: 44, r: 11 }, { y: 92, r: 9 }], 12);
    for (const z of [-27, 27]) this.add(sp, upper, mat.paint, 0, 0, z);
    this.instances(sp, this.cylZ(5.5, 42, 12), mat.steel, [34, 70, 106].map((y) => ({ x: 0, y, z: 0 })));
    this.add(sp, new RoundedBoxGeometry(24, 46, 38, 3, 4), mat.metal, 0, 66, 0);
    // elbow hub (child of the shoulder pivot: it moves with the upper arm)
    this.add(sp, this.cylZ(24, 90, 36), mat.steel, 0, ARM.L1, 0);
    for (const side of [-1, 1]) {
      this.add(sp, this.cylZ(29, 8, 36), mat.metal, 0, ARM.L1, side * 49);
      this.boltRing(sp, 0, ARM.L1, side * 51, 20, 6, side);
    }
    this.add(sp, this.cylZ(26, 28, 36), mat.metal, 0, ARM.L1, 66);

    // elbow pivot: the forearm
    const ep = (this.elbowPivot = new THREE.Group());
    ep.position.set(0, ARM.L1, 0);
    sp.add(ep);
    const fore = this.plate(ARM.L2, 23, 17, [{ y: 40, r: 8 }, { y: 80, r: 7 }], 11);
    for (const z of [-21, 21]) this.add(ep, fore, mat.paint, 0, 0, z);
    this.instances(ep, this.cylZ(4.5, 32, 12), mat.steel, [30, 62, 92].map((y) => ({ x: 0, y, z: 0 })));
    // cable along the forearm
    const cable = new THREE.CatmullRomCurve3([new THREE.Vector3(8, 6, 36), new THREE.Vector3(17, 36, 41), new THREE.Vector3(15, 76, 40), new THREE.Vector3(6, ARM.L2 - 6, 33)]);
    this.add(ep, new THREE.TubeGeometry(cable, 24, 3.4, 8), mat.rubber, 0, 0, 0);
    // wrist hub
    this.wristHub = this.add(ep, this.cylZ(17, 56, 28), mat.steel, 0, ARM.L2, 0);
    for (const side of [-1, 1]) this.add(ep, this.cylZ(20, 7, 28), mat.metal, 0, ARM.L2, side * 30);

    // gas strut between the turntable and the upper arm, its length is set every frame
    const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 20);
    this.strut = {
      barrel: this.add(turret, unitCyl, mat.metal, 0, 0, 0),
      rod: this.add(turret, unitCyl, mat.steel, 0, 0, 0),
      a: this.add(turret, this.cylZ(8, 26, 16), mat.steel, -44, 74, 48),
      b: this.add(sp, this.cylZ(8, 26, 16), mat.steel, -16, 50, 48),
      collar: this.add(turret, unitCyl, mat.paint, 0, 0, 0),
    };
    this.strutA = new THREE.Vector3(-44, 74, 48);
    this.strutB = new THREE.Vector2(-16, 50);

    // the tool: stays upright and lined up with the belts (a wrist that turns against the base), hangs from the wrist
    const tool = (this.tool = new THREE.Group());
    this.scene.add(tool);
    this.add(tool, new RoundedBoxGeometry(38, 30, 78, 4, 6), mat.metal, 0, 46, 0);
    this.add(tool, new THREE.CylinderGeometry(11, 11, 22, 20), mat.steel, 0, 70, 0);
    this.add(tool, this.cylZ(7, 90, 16), mat.steel, 0, 46, 0);                   // guide rail the fingers slide on
    this.toolLed = this.add(tool, new THREE.SphereGeometry(3.2, 12, 8), this.mat.lampOff.clone(), 17, 52, 38, false, false);
    this.fingers = [-1, 1].map((side) => {
      const g = new THREE.Group();
      tool.add(g);
      this.add(g, new RoundedBoxGeometry(18, 40, 7, 3, 2.5), mat.paint, 0, 20, 0);
      this.add(g, new THREE.BoxGeometry(14, 28, 2.5), mat.pad, 0, 14, -side * 4.2, false, false);        // rubber pad, inner face
      this.instances(g, new THREE.BoxGeometry(12, 2, 2), mat.steel,
        Array.from({ length: 4 }, (_, i) => ({ x: 0, y: 4 + i * 6.5, z: -side * 5.6 })), false);
      g.userData.side = side;
      return g;
    });
    this.wristRod = this.add(this.scene, new THREE.CylinderGeometry(1, 1, 1, 16), mat.steel, 0, 0, 0);
    this.wristBall = this.add(this.scene, new THREE.SphereGeometry(13, 20, 14), mat.metal, 0, 0, 0);
  }

  // ---------------------------------------------------------------- signal tower: fault / buzzer / running
  buildTower() {
    const g = (this.tower = new THREE.Group());
    g.position.set(-210, 0, 40);
    this.scene.add(g);
    this.add(g, new THREE.CylinderGeometry(24, 28, 10, 24), this.mat.metal, 0, 5, 0);
    this.add(g, new THREE.CylinderGeometry(4, 4, 96, 12), this.mat.steel, 0, 58, 0);
    const colours = { fault: 0xff3a55, buzzer: 0xffb21e, run: 0x38e07f };
    this.lamps = {};
    ["fault", "buzzer", "run"].forEach((name, i) => {
      const mat = this.mat.lampOff.clone();
      const y = 118 + i * 26;
      this.add(g, new THREE.CylinderGeometry(13, 13, 22, 24), mat, 0, y, 0, false, false);
      this.add(g, new THREE.CylinderGeometry(15, 15, 3, 24), this.mat.metal, 0, y + 12, 0, false, false);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture(), color: colours[name], blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      glow.scale.set(110, 110, 1);
      glow.position.set(0, y, 0);
      g.add(glow);
      this.lamps[name] = { mat, glow, colour: new THREE.Color(colours[name]) };
    });
    this.add(g, new THREE.CylinderGeometry(9, 14, 8, 24), this.mat.metal, 0, 196, 0, false, false);
  }

  glowTexture() {
    if (this.glowTex) return this.glowTex;
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d");
    const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.3, "rgba(255,255,255,0.35)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = grad;
    x.fillRect(0, 0, 64, 64);
    this.glowTex = new THREE.CanvasTexture(c);
    this.glowTex.colorSpace = THREE.SRGBColorSpace;
    return this.glowTex;
  }

  // ---------------------------------------------------------------- boxes: three instanced meshes for all boxes
  buildBoxes() {
    const bw = ARM.BOX_W;
    const bh = ARM.BOX_H;
    this.boxBody = new THREE.InstancedMesh(new RoundedBoxGeometry(bw, bh, bw, 3, 2.5), this.mat.cardboard, SLOTS);
    this.boxTape = new THREE.InstancedMesh(new THREE.BoxGeometry(bw + 0.8, 1.2, 8), this.mat.tape, SLOTS);
    this.boxLabel = new THREE.InstancedMesh(new THREE.BoxGeometry(15, 10, 0.8), this.mat.label, SLOTS);
    for (const m of [this.boxBody, this.boxTape, this.boxLabel]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.scene.add(m);
    }
    this.boxYaw = new Array(SLOTS).fill(0);
    this.dummy = new THREE.Object3D();
    this.local = new THREE.Matrix4();
  }

  setBox(i, x, y, z, yaw) {
    const d = this.dummy;
    d.position.set(x, y, z);
    d.rotation.set(0, yaw, 0);
    d.scale.set(1, 1, 1);
    d.updateMatrix();
    this.boxBody.setMatrixAt(i, d.matrix);
    this.local.makeTranslation(0, BH_HALF + 0.5, 0);
    this.boxTape.setMatrixAt(i, d.matrix.clone().multiply(this.local));
    this.local.makeTranslation(0, 1, BW_HALF + 0.3);
    this.boxLabel.setMatrixAt(i, d.matrix.clone().multiply(this.local));
  }

  hideBox(i) {
    const d = this.dummy;
    d.position.set(0, -500, 0);
    d.scale.set(0.0001, 0.0001, 0.0001);
    d.updateMatrix();
    for (const m of [this.boxBody, this.boxTape, this.boxLabel]) m.setMatrixAt(i, d.matrix);
  }

  // ---------------------------------------------------------------- scenario: belts or markers
  configure(scenario) {
    for (const group of [this.conveyorGroup, this.markerGroup]) {
      while (group.children.length) {
        const child = group.children.pop();
        child.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); });
      }
    }
    this.scenario = scenario;
    this.layout = null;
    this.belts = null;
    this.shown = null;
    this.signature = "";

    if (scenario.conveyor) {
      this.layout = beltLayout(scenario.conveyor, BELT.D_PICK, BELT.EXIT);
      this.belts = {
        right: this.buildBelt(this.layout.right, "right"),
        left: this.buildBelt(this.layout.left, "left"),
      };
      this.buildStop();
    } else {
      // the table demo: a table at the height of the plinth, with the start and target zones on it
      const slab = new THREE.Group();
      this.markerGroup.add(slab);
      this.add(slab, new RoundedBoxGeometry(980, ARM.PLINTH, 440, 3, 6), this.mat.metal, 0, ARM.PLINTH / 2 - 0.5, 150);
      this.markZone(scenario.target, 0x3ddc84);
      this.markZone(scenario.box, 0xffb703);
    }
    this.resize(true);
  }

  markZone(pose, colour) {
    if (!pose) return;
    const k = fk3d({ ...pose, grip: 0 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(26, 31, 48), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(k.tip.x, ARM.PLINTH + 0.8, k.tip.z);
    this.markerGroup.add(ring);
  }

  // One conveyor belt. part = {x0, x1, z}. The belt surface is at the height of the plinth.
  buildBelt(part, name) {
    const g = new THREE.Group();
    this.conveyorGroup.add(g);
    const L = part.x1 - part.x0;
    const W = 64;
    const cx = (part.x0 + part.x1) / 2;
    g.position.set(cx, 0, part.z);
    const top = ARM.PLINTH;
    // belt surface with the tread texture (the texture moves, see update)
    const tread = this.mat.beltTread.clone();
    for (const key of ["map", "normalMap", "roughnessMap"]) {
      tread[key] = this.mat.beltTread[key].clone();
      tread[key].needsUpdate = true;
    }
    tread.metalnessMap = tread.roughnessMap;
    const belt = new THREE.Mesh(new RoundedBoxGeometry(L - 12, 6, W - 14, 2, 1.2), this.mat.beltSide);
    belt.position.set(0, top - 3, 0);
    belt.receiveShadow = true;
    g.add(belt);
    // The tread is a flat plane on top. Its texture u axis points along +x (PlaneGeometry, only turned about x),
    // so that scrolling the offset moves the tread along the belt in a known direction.
    const surfaceLength = L - 20;
    const surfaceGeo = new THREE.PlaneGeometry(surfaceLength, W - 20);
    surfaceGeo.rotateX(-Math.PI / 2);
    for (const key of ["map", "normalMap", "roughnessMap"]) tread[key].repeat.set(surfaceLength / BELT.PITCH, 1);
    const surface = new THREE.Mesh(surfaceGeo, tread);
    surface.position.set(0, top + 0.06, 0);
    surface.receiveShadow = true;
    g.add(surface);
    g.userData.tread = tread;
    // end drums
    for (const sx of [-1, 1]) this.add(g, this.cylZ(7.5, W - 14, 20), this.mat.beltSide, sx * (L / 2 - 8), top - 6.5, 0, true, true);
    // side rails
    for (const sz of [-1, 1]) {
      this.add(g, new RoundedBoxGeometry(L, 15, 8, 3, 2), this.mat.metal, 0, top - 2, sz * (W / 2 - 1));
    }
    // rivets along the rails, cross bars and legs: instanced
    const rivets = [];
    for (let x = -L / 2 + 14; x < L / 2 - 8; x += 22) for (const sz of [-1, 1]) rivets.push({ x, y: top + 2, z: sz * (W / 2 + 3.2), rx: Math.PI / 2 });
    this.instances(g, new THREE.CylinderGeometry(2.4, 2.4, 1.6, 10), this.mat.steel, rivets, false);
    const bars = [];
    for (let x = -L / 2 + 40; x < L / 2 - 20; x += 64) bars.push({ x, y: top - 14, z: 0 });
    this.instances(g, new RoundedBoxGeometry(7, 6, W + 6, 2, 1.5), this.mat.metal, bars);
    const legs = [];
    for (const x of [-L / 2 + 36, 0, L / 2 - 36]) for (const sz of [-1, 1]) legs.push({ x, y: (top - 8) / 2 - 2, z: sz * (W / 2 + 2) });
    this.instances(g, new RoundedBoxGeometry(11, top - 8, 11, 2, 1.8), this.mat.metal, legs);
    const feet = legs.map((p) => ({ x: p.x, y: 2, z: p.z }));
    this.instances(g, new THREE.CylinderGeometry(9, 9, 4, 14), this.mat.steel, feet);
    g.name = name;
    return g;
  }

  scrollTread(belt, offset) {
    const t = belt.userData.tread;
    t.map.offset.x = offset;
    t.normalMap.offset.x = offset;
    t.roughnessMap.offset.x = offset;
  }

  // the mechanical stop at the end of the right belt: hazard coloured block
  buildStop() {
    const p = this.layout.pick;
    const g = new THREE.Group();
    this.conveyorGroup.add(g);
    const block = this.add(g, new RoundedBoxGeometry(12, 30, 58, 2, 2), this.mat.hazard, p.x - ARM.BOX_W / 2 - 8, ARM.PLINTH + 15, p.z);
    block.material = this.mat.hazard;
  }

  // ---------------------------------------------------------------- camera: fit to the picture, drag to look around
  bindOrbit() {
    let drag = null;
    const el = this.canvas;
    el.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, a: this.orbit.azimuth, e: this.orbit.elevation }; el.setPointerCapture(e.pointerId); });
    el.addEventListener("pointermove", (e) => {
      if (!drag) return;
      this.orbit.azimuth = Math.max(-0.75, Math.min(0.75, drag.a - (e.clientX - drag.x) * 0.005));
      this.orbit.elevation = Math.max(0.12, Math.min(0.85, drag.e + (e.clientY - drag.y) * 0.004));
      this.signature = "";
    });
    const end = () => { drag = null; };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.orbit.zoom = Math.max(0.6, Math.min(1.35, this.orbit.zoom * (1 + Math.sign(e.deltaY) * 0.06)));
      this.signature = "";
    }, { passive: false });
    el.addEventListener("dblclick", () => { this.orbit = { azimuth: 0, elevation: 0.36, zoom: 1 }; this.signature = ""; });
  }

  placeCamera() {
    const aspect = this.camera.aspect;
    const tanV = Math.tan(R(this.camera.fov) / 2);
    const needW = 540;                                  // half width of the scene, in world units
    const needH = 305;                                  // half height: the arm at its home pose reaches up to about 440
    const dist = Math.max(needW / (tanV * aspect), needH / tanV) * 1.04 * this.orbit.zoom;
    const target = new THREE.Vector3(0, 150, 110);
    const { azimuth: a, elevation: e } = this.orbit;
    this.camera.position.set(
      target.x + Math.sin(a) * Math.cos(e) * dist,
      target.y + Math.sin(e) * dist,
      target.z + Math.cos(a) * Math.cos(e) * dist,
    );
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- render pipeline: scene -> grading pass -> screen
  buildGradePass() {
    this.gradeScene = new THREE.Scene();
    this.gradeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const u = {
      tDiffuse: { value: null }, resolution: { value: new THREE.Vector2(1, 1) }, time: { value: 0 }, faultTint: { value: 0 },
      exposure: { value: GRADE.exposure }, contrast: { value: GRADE.contrast }, saturation: { value: GRADE.saturation },
      vignette: { value: GRADE.vignette }, grain: { value: GRADE.grain },
      lift: { value: new THREE.Vector3(...GRADE.lift) }, gamma: { value: new THREE.Vector3(...GRADE.gamma) }, gain: { value: new THREE.Vector3(...GRADE.gain) },
      shadowTint: { value: new THREE.Vector3(...GRADE.shadowTint) }, highlightTint: { value: new THREE.Vector3(...GRADE.highlightTint) },
    };
    this.gradeMaterial = new THREE.ShaderMaterial({ uniforms: u, vertexShader: GRADE_VERT, fragmentShader: GRADE_FRAG, depthTest: false, depthWrite: false, toneMapped: false });
    this.gradeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gradeMaterial));
    const ext = this.renderer.extensions;
    this.hdr = ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
    this.target = null;
  }

  makeTarget(w, h, samples) {
    if (this.target) this.target.dispose();
    this.target = new THREE.WebGLRenderTarget(w, h, { type: this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples, depthBuffer: true });
    this.target.texture.generateMipmaps = false;
  }

  applyLevel() {
    this.level = this.quality.settings;
    this.signature = "";
    this.renderer.shadowMap.enabled = this.level.shadows > 0;
    this.key.castShadow = this.level.shadows > 0;
    if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
    this.key.shadow.mapSize.set(this.level.shadows || 512, this.level.shadows || 512);
    for (const m of Object.values(this.mat)) m.needsUpdate = true;               // shaders change with shadows on/off
    this.resize(true);
    this.root.dataset.quality = this.level.name;
  }

  resize(force = false) {
    const box = this.root.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(box.width * dpr * this.level.scale));
    const h = Math.max(2, Math.round(box.height * dpr * this.level.scale));
    if (!force && w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.makeTarget(w, h, this.level.msaa);
    this.gradeMaterial.uniforms.resolution.value.set(w, h);
    this.camera.aspect = box.width / Math.max(1, box.height);
    this.camera.updateProjectionMatrix();
    const f = this.level.reflection;
    this.mirror.visible = f > 0;
    this.concreteOpacity = f > 0 ? 0.78 : 1.0;
    this.mat.concrete.opacity = this.concreteOpacity;
    this.mat.concrete.transparent = f > 0;
    this.mat.concrete.depthWrite = f === 0;
    this.mat.concrete.needsUpdate = true;
    if (f > 0) this.mirror.getRenderTarget().setSize(Math.max(64, Math.round(w * f)), Math.max(64, Math.round(h * f)));
    this.signature = "";
  }

  setQuality(text) {
    const q = parseQuality(text);
    this.quality.auto = q.auto;
    this.quality.setLevel(q.level);
    this.applyLevel();
  }

  // ---------------------------------------------------------------- one frame
  // state: TraceView.state(cycle). dt: seconds since the last frame. snap: show the exact pose at once.
  // elapsed: clock cycles since the start including repeats (moves the belts)
  update(state, dt, snap, elapsed = 0) {
    const target = state.pose;
    if (!this.shown || snap) this.shown = { ...target };
    const k = 1 - Math.exp(-dt * 16);
    for (const key of ["base", "shoulder", "elbow", "grip"]) {
      const d = target[key] - this.shown[key];
      this.shown[key] = Math.abs(d) < 0.02 ? target[key] : this.shown[key] + d * k;
    }
    const lights = state.lights;
    const fault = lights.fault || lights.estop || Object.values(lights.limits).some(Boolean);
    this.faultTint += ((fault ? 1 : 0) - this.faultTint) * Math.min(1, dt * 6);

    // skip drawing when nothing changed (paused): saves the GPU and the battery
    const p = this.shown;
    const conv = state.conveyor;
    const slots = conv.enabled ? conv.slots.map((s) => s.state + ":" + s.pos).join(",") : `${state.box.present}${state.box.carried}${state.box.base}`;
    const sig = [p.base.toFixed(2), p.shoulder.toFixed(2), p.elbow.toFixed(2), p.grip.toFixed(2), slots,
      lights.run, lights.fault, lights.buzzer, lights.estop, this.faultTint.toFixed(2),
      Math.floor(elapsed / BELT.R_DIV), Math.floor(elapsed / BELT.L_DIV), this.orbit.azimuth, this.orbit.elevation, this.orbit.zoom, this.level.name].join("|");
    const now = performance.now();
    if (sig === this.signature) return;
    this.signature = sig;

    this.pose(p);
    this.boxes(state, p, dt);
    this.lampState(lights);
    if (this.belts) {
      this.scrollTread(this.belts.right, treadOffset(elapsed, BELT.R_DIV));
      this.scrollTread(this.belts.left, treadOffset(elapsed, BELT.L_DIV));
    }
    this.faultLight.intensity = this.faultTint * 90000;
    this.gradeMaterial.uniforms.faultTint.value = this.faultTint * 0.55;
    this.gradeMaterial.uniforms.time.value = (this.frames % 997) * 0.37;

    this.render();

    // adaptive quality: only the time between two frames that were both drawn counts
    if (this.lastRender && now - this.lastRender < 100) {
      const level = this.quality.sample(now - this.lastRender);
      if (level !== null) this.applyLevel();
    }
    this.lastRender = now;
  }

  render() {
    this.placeCamera();
    this.renderer.info.reset();
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.gradeMaterial.uniforms.tDiffuse.value = this.target.texture;
    this.renderer.render(this.gradeScene, this.gradeCamera);
    this.frames++;
    const info = this.renderer.info;
    this.root.dataset.draws = String(info.render.calls);
    this.root.dataset.triangles = String(info.render.triangles);
    this.root.dataset.frames = String(this.frames);
  }

  // joint angles of the arm
  pose(p) {
    const k = fk3d(p);
    this.turret.rotation.y = k.yaw;
    this.shoulderPivot.rotation.z = k.shoulderAngle;
    this.elbowPivot.rotation.z = k.elbowAngle;

    // gripper tool: upright, hanging from the wrist, fingers pinch along z
    this.tool.position.set(k.tip.x, k.tip.y, k.tip.z);
    const half = k.gap / 2 + 3 + 3.5;
    this.fingers.forEach((f) => { f.position.z = f.userData.side * half; });
    const mount = new THREE.Vector3(k.tip.x, k.tip.y + 70, k.tip.z);
    const wrist = new THREE.Vector3(k.wrist.x, k.wrist.y, k.wrist.z);
    this.wristBall.position.copy(wrist);
    this.stretch(this.wristRod, wrist, mount, 9);

    // gas strut: from the fixed point on the turntable to the point on the upper arm
    const phi = k.shoulderAngle;
    const bx = this.strutB.x * Math.cos(phi) - this.strutB.y * Math.sin(phi);
    const by = ARM.H0 + this.strutB.x * Math.sin(phi) + this.strutB.y * Math.cos(phi);
    const a = this.strutA;
    const b = new THREE.Vector3(bx, by, 48);
    this.strut.b.position.set(this.strutB.x, this.strutB.y, 48);
    const dir = b.clone().sub(a);
    const D = dir.length();
    dir.normalize();
    const barrel = Math.min(D * 0.62, 130);
    this.stretchLocal(this.strut.barrel, a, a.clone().addScaledVector(dir, barrel), 9.5);
    this.stretchLocal(this.strut.collar, a.clone().addScaledVector(dir, barrel - 12), a.clone().addScaledVector(dir, barrel), 12);
    this.stretchLocal(this.strut.rod, a.clone().addScaledVector(dir, barrel - 8), b, 5.2);
  }

  stretch(mesh, from, to, radius) {              // a cylinder from one world point to another
    const d = to.clone().sub(from);
    const len = d.length();
    mesh.position.copy(from).addScaledVector(d, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, d.normalize());
    mesh.scale.set(radius, len, radius);
  }

  stretchLocal(mesh, from, to, radius) {         // the same, in the local space of the turntable
    this.stretch(mesh, from, to, radius);
  }

  // boxes: on the belts, in the gripper, on the floor
  boxes(state, p, dt) {
    const conv = state.conveyor;
    const ease = 1 - Math.exp(-dt * 14);
    if (this.layout && conv.enabled) {
      conv.slots.forEach((slot, i) => {
        if (slot.state === 0) { this.hideBox(i); return; }
        let c;
        let yaw = 0;
        if (slot.state === 1 || slot.state === 3) c = slotPosition(this.layout, slot.state, slot.pos);
        else if (slot.state === 2) c = carriedBox(p);
        else c = boxOnSurface(fk3d(slot.dropPose).tip.x, fk3d(slot.dropPose).tip.z, 0);
        this.boxYaw[i] += (yaw - this.boxYaw[i]) * ease;
        this.setBox(i, c.x, c.y, c.z, this.boxYaw[i]);
      });
    } else {
      for (let i = 1; i < SLOTS; i++) this.hideBox(i);
      const box = state.box;
      if (!box.present) this.hideBox(0);
      else {
        const c = box.carried ? carriedBox(p) : boxOnSurface(fk3d({ ...box, grip: 0 }).tip.x, fk3d({ ...box, grip: 0 }).tip.z, ARM.PLINTH);
        this.setBox(0, c.x, c.y, c.z, 0);
      }
    }
    for (const m of [this.boxBody, this.boxTape, this.boxLabel]) m.instanceMatrix.needsUpdate = true;
  }

  lampState(lights) {
    const fault = lights.fault || lights.estop || Object.values(lights.limits).some(Boolean);
    const on = { fault, buzzer: lights.buzzer, run: lights.run };
    for (const [name, lamp] of Object.entries(this.lamps)) {
      const lit = !!on[name];
      lamp.mat.emissive.copy(lit ? lamp.colour : new THREE.Color(0x000000));
      lamp.mat.emissiveIntensity = lit ? 2.4 : 0;
      lamp.mat.color.copy(lit ? lamp.colour : new THREE.Color(0x222833));
      lamp.glow.material.opacity = lit ? 0.9 : 0;
    }
    this.toolLed.material.emissive.set(lights.holding ? 0x38e07f : 0x000000);
    this.toolLed.material.emissiveIntensity = lights.holding ? 2.4 : 0;
  }

  info() {
    return { quality: this.level.name, auto: this.quality.auto, triangles: this.renderer.info.render.triangles, draws: this.renderer.info.render.calls, hdr: this.hdr };
  }
}

export { LEVELS };
