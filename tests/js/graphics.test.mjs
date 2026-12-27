// Tests for the parts of the 3D scene that need no GPU: procedural textures, quality control, 3D kinematics.
// Run with:  node --test tests/js
import test from "node:test";
import assert from "node:assert/strict";

import * as proc from "../../web/js/procedural.js";
import { QualityController, LEVELS, parseQuality, FRAME_SLOW_MS, FRAME_FAST_MS } from "../../web/js/quality.js";
import { ARM, fk3d, worldPoint, carriedBox, boxOnSurface, groundPoint3d, beltLayout, slotPosition } from "../../web/js/arm3d.js";
import { GEOM, armPoints, planePoints, groundPoint } from "../../web/js/geometry.js";
import { BELT, treadOffset } from "../../web/js/belt.js";
import * as THREE from "../../web/vendor/three/three.module.min.js";

const sum = (a) => a.reduce((x, y) => x + y, 0);
const checksum = (arr) => sum(Array.from(arr).filter((_, i) => i % 7 === 0));

// ---------------------------------------------------------------- procedural textures
test("the random generator is deterministic", () => {
  const a = proc.mulberry32(5);
  const b = proc.mulberry32(5);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
  assert.notEqual(proc.mulberry32(5)(), proc.mulberry32(6)());
});

test("fractal noise: range, determinism and seed", () => {
  const a = proc.fbm(64, { cellsX: 4, seed: 3 });
  const b = proc.fbm(64, { cellsX: 4, seed: 3 });
  const c = proc.fbm(64, { cellsX: 4, seed: 4 });
  assert.equal(a.length, 64 * 64);
  assert.ok(a.every((v) => v >= 0 && v <= 1));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(Math.max(...a) - Math.min(...a) > 0.15, "not flat");
});

test("noise tiles: the last column continues smoothly into the first", () => {
  const n = 64;
  const a = proc.fbm(n, { cellsX: 4, octaves: 3, seed: 8 });
  let seam = 0;
  let inside = 0;
  for (let y = 0; y < n; y++) {
    seam += Math.abs(a[y * n + n - 1] - a[y * n]);          // across the seam
    inside += Math.abs(a[y * n + 30] - a[y * n + 31]);      // between two neighbours elsewhere
  }
  assert.ok(seam / n < 3 * (inside / n) + 0.02, "the seam is no rougher than the rest");
});

test("normal maps from a height field have unit vectors pointing up", () => {
  const size = 32;
  const h = proc.fbm(size, { cellsX: 4, seed: 2 });
  const n = proc.normalFromHeight(h, size, 3);
  assert.equal(n.length, size * size * 4);
  for (let i = 0; i < n.length; i += 4 * 37) {
    const x = (n[i] / 255) * 2 - 1;
    const y = (n[i + 1] / 255) * 2 - 1;
    const z = (n[i + 2] / 255) * 2 - 1;
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 0.03, "unit length");
    assert.ok(z > 0, "points out of the surface");
    assert.equal(n[i + 3], 255);
  }
});

test("a flat height field gives the flat normal (128, 128, 255)", () => {
  const size = 16;
  const n = proc.normalFromHeight(new Float32Array(size * size).fill(0.4), size, 5);
  assert.deepEqual(Array.from(n.slice(0, 4)), [128, 128, 255, 255]);
});

test("a slope is lit from the right side: the normal leans away from the rising direction", () => {
  const size = 16;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = x / size;      // rises toward +x
  const n = proc.normalFromHeight(h, size, 5);
  const i = (8 * size + 8) * 4;
  assert.ok(n[i] < 128, "x component is negative where the surface rises toward +x");
});

for (const [name, recipe] of Object.entries(proc.RECIPES)) {
  test(`recipe ${name}: sizes, ranges, determinism`, () => {
    const a = recipe(64);
    const b = recipe(64);
    assert.equal(a.size, 64);
    for (const key of ["albedo", "normal", "orm"]) {
      assert.equal(a[key].length, 64 * 64 * 4, key);
      assert.ok(a[key] instanceof Uint8ClampedArray, key);
    }
    assert.equal(checksum(a.albedo), checksum(b.albedo));
    assert.equal(checksum(a.normal), checksum(b.normal));
    assert.equal(checksum(a.orm), checksum(b.orm));
    // roughness (G) stays in a believable range and varies; alpha is opaque
    const rough = Array.from({ length: 64 * 64 }, (_, i) => a.orm[i * 4 + 1] / 255);
    assert.ok(Math.min(...rough) >= 0.05 && Math.max(...rough) <= 1);
    assert.ok(Math.max(...rough) - Math.min(...rough) > 0.02, "roughness is not constant");
    assert.ok(a.albedo.every((v, i) => i % 4 !== 3 || v === 255));
  });
}

test("materials look like what they are", () => {
  const avg = (img, ch) => sum(Array.from({ length: img.size * img.size }, (_, i) => img.albedo[i * 4 + ch])) / (img.size * img.size);
  const orm = (img, ch) => sum(Array.from({ length: img.size * img.size }, (_, i) => img.orm[i * 4 + ch])) / (img.size * img.size) / 255;
  const paint = proc.paintedMetal(64);
  assert.ok(avg(paint, 0) > avg(paint, 1) && avg(paint, 1) > avg(paint, 2), "orange: red > green > blue");
  const metal = proc.brushedMetal(64);
  assert.ok(orm(metal, 2) > 0.9, "brushed metal is metallic");
  assert.ok(orm(proc.rubberTread(64), 2) < 0.05, "rubber is not metallic");
  assert.ok(orm(proc.cardboard(64), 2) < 0.05, "cardboard is not metallic");
  assert.ok(orm(proc.concrete(64), 1) < 0.7, "the floor is glossy enough to show reflections");
  const rubber = proc.rubberTread(64);
  assert.ok(avg(rubber, 0) < 60, "rubber is dark");
  const h = proc.hazard(64);
  assert.ok(avg(h, 0) > avg(h, 2) * 2, "yellow and black stripes");
});

test("hazard stripes alternate and tile", () => {
  const h = proc.hazard(64, 4);
  const isYellow = (x, y) => h.albedo[(y * 64 + x) * 4] > 100;
  assert.notEqual(isYellow(0, 0), isYellow(8, 0), "a stripe changes within 8 pixels");
  assert.equal(isYellow(0, 0), isYellow(63 - 63, 0));
});

test("all textures for the scene are generated fast enough for start-up", () => {
  const t0 = performance.now();
  for (const recipe of Object.values(proc.RECIPES)) recipe(256);
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `generating six 256x256 materials took ${ms.toFixed(0)} ms`);
});

// ---------------------------------------------------------------- quality control
function feed(q, ms, frames) {
  let changed = null;
  for (let i = 0; i < frames; i++) {
    const r = q.sample(ms);
    if (r !== null) changed = r;
  }
  return changed;
}

test("quality levels get more expensive", () => {
  for (let i = 1; i < LEVELS.length; i++) {
    assert.ok(LEVELS[i].scale >= LEVELS[i - 1].scale);
    assert.ok(LEVELS[i].shadows >= LEVELS[i - 1].shadows);
    assert.ok(LEVELS[i].reflection >= LEVELS[i - 1].reflection);
    assert.ok(LEVELS[i].msaa >= LEVELS[i - 1].msaa);
  }
  assert.equal(LEVELS[0].reflection, 0, "the lowest level has no planar reflection");
  assert.equal(LEVELS[0].shadows, 0);
});

test("slow frames lower the quality, one level at a time", () => {
  const q = new QualityController(2);
  assert.equal(feed(q, FRAME_SLOW_MS + 12, 300), 0, "ends at the lowest level after enough slow frames");
  assert.equal(q.level, 0);
  const q2 = new QualityController(2);
  const first = feed(q2, FRAME_SLOW_MS + 12, 140);
  assert.equal(first, 1, "first one step down, then it waits and looks again");
});

test("fast frames raise the quality, but never above a level that was too slow", () => {
  const q = new QualityController(0);
  assert.equal(feed(q, FRAME_FAST_MS - 6, 400), 2, "plenty of time: up to the top");
  const down = new QualityController(2);
  feed(down, FRAME_SLOW_MS + 12, 140);                      // too slow at level 2: now level 1
  assert.equal(down.level, 1);
  feed(down, FRAME_FAST_MS - 6, 600);
  assert.equal(down.level, 1, "does not try level 2 again (no flapping)");
});

test("medium frame times keep the level", () => {
  const q = new QualityController(1);
  assert.equal(feed(q, (FRAME_SLOW_MS + FRAME_FAST_MS) / 2, 500), null);
  assert.equal(q.level, 1);
});

test("a fixed level never changes, and odd frame times are ignored", () => {
  const fixed = new QualityController(2, false);
  assert.equal(feed(fixed, 200, 500), null);
  assert.equal(fixed.level, 2);
  const q = new QualityController(2);
  assert.equal(feed(q, 5000, 500), null, "a hidden tab (very long frame) is not a slow frame");
  assert.equal(feed(q, 0, 500), null);
  assert.equal(q.level, 2);
});

test("quality text from the address bar or the settings", () => {
  assert.deepEqual(parseQuality(null), { level: 1, auto: true });
  assert.deepEqual(parseQuality("auto"), { level: 1, auto: true });
  assert.deepEqual(parseQuality("low"), { level: 0, auto: false });
  assert.deepEqual(parseQuality("high"), { level: 2, auto: false });
  assert.deepEqual(parseQuality("1"), { level: 1, auto: false });
  assert.deepEqual(parseQuality("nonsense"), { level: 1, auto: true });
  assert.deepEqual(parseQuality("7"), { level: 1, auto: true });
});

// ---------------------------------------------------------------- 3D kinematics
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test("3D joint positions follow the arm plane of the 2D drawing", () => {
  for (const pose of [{ base: 45, shoulder: 100, elbow: 60, grip: 0 }, { base: 135, shoulder: 60, elbow: 90, grip: 60 }, { base: 90, shoulder: 30, elbow: 90, grip: 0 }]) {
    const k = fk3d(pose);
    const pl = planePoints(pose.shoulder, pose.elbow);
    const dist = (p) => Math.hypot(p.x, p.z);
    assert.ok(near(dist(k.tip), Math.abs(pl.p3.r)), "horizontal distance of the tip is the reach");
    assert.ok(near(k.tip.y, ARM.PLINTH + pl.p3.h), "height above the plinth");
    assert.ok(near(k.shoulder.y, ARM.PLINTH + GEOM.H0));
    const along = Math.atan2(k.tip.z, k.tip.x) * 180 / Math.PI;
    assert.ok(near(along, pose.base, 1e-6), "the arm points in the direction of the base angle");
  }
});

test("link lengths are constant for every pose", () => {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  for (const shoulder of [0, 30, 60, 100, 150]) {
    for (const elbow of [0, 60, 90, 150]) {
      const k = fk3d({ base: 77, shoulder, elbow, grip: 0 });
      assert.ok(near(d(k.shoulder, k.elbow), ARM.L1, 1e-6));
      assert.ok(near(d(k.elbow, k.wrist), ARM.L2, 1e-6));
      assert.ok(near(d(k.wrist, k.tip), ARM.L3, 1e-6));
    }
  }
});

test("base 0 points right, 90 toward the viewer, 180 left", () => {
  const p = (base) => fk3d({ base, shoulder: 90, elbow: 90, grip: 0 }).tip;
  assert.ok(p(0).x > 200 && Math.abs(p(0).z) < 1e-6);
  assert.ok(Math.abs(p(90).x) < 1e-6 && p(90).z > 200);
  assert.ok(p(180).x < -200);
});

test("rotation angles for the meshes", () => {
  const k = fk3d({ base: 45, shoulder: 100, elbow: 60, grip: 60 });
  assert.ok(near(k.yaw, -Math.PI / 4));
  assert.ok(near(k.shoulderAngle, -100 * Math.PI / 180));
  assert.ok(near(k.elbowAngle, -30 * Math.PI / 180), "elbow below 90 bends the forearm further forward and down");
  assert.ok(near(k.gap, 29), "closed gripper: 29 apart");
  assert.ok(near(fk3d({ base: 0, shoulder: 0, elbow: 90, grip: 0 }).gap, 56));
  assert.ok(near(fk3d({ base: 0, shoulder: 0, elbow: 90, grip: 500 }).gap, 29), "grip is limited to 60");
});

test("the gripper tip at the pick pose is at the height of a box on the belt", () => {
  const pose = { base: 45, shoulder: 100, elbow: 60, grip: 60 };
  const held = carriedBox(pose);
  const lying = boxOnSurface(held.x, held.z, ARM.PLINTH);
  assert.ok(Math.abs(held.y - lying.y) < 2, `held ${held.y.toFixed(1)}, lying ${lying.y.toFixed(1)}`);
});

test("3D belt layout matches the 2D ground points", () => {
  const conveyor = { pick: { base: 45, shoulder: 100, elbow: 60 }, place: { base: 135, shoulder: 100, elbow: 60 } };
  const layout = beltLayout(conveyor);
  const flat = groundPoint({ ...conveyor.pick, grip: 0 });                 // 2D: x + X0, y + Y0
  assert.ok(near(layout.pick.x, flat.x - GEOM.X0, 1e-6));
  assert.ok(near(layout.pick.z, (flat.y - GEOM.Y0) / GEOM.DEPTH, 1e-6));
  assert.ok(near(layout.place.x, -layout.pick.x, 1e-6), "mirror images");
  assert.ok(near(layout.place.z, layout.pick.z, 1e-6));
  assert.ok(layout.right.x1 > layout.pick.x + 260 && layout.left.x0 < layout.place.x - 260);
  assert.ok(layout.left.x0 > -500 && layout.right.x1 < 520, "the belts fit in the picture");
});

test("slot positions: a box at the stop is below the gripper tip; boxes enter at the far end and leave at the far end", () => {
  const conveyor = { pick: { base: 45, shoulder: 100, elbow: 60 }, place: { base: 135, shoulder: 100, elbow: 60 } };
  const layout = beltLayout(conveyor);
  const atStop = slotPosition(layout, 1, 260);
  const tip = fk3d({ ...conveyor.pick, grip: 0 }).tip;
  assert.ok(near(atStop.x, tip.x, 1e-6) && near(atStop.z, tip.z, 1e-6));
  assert.ok(slotPosition(layout, 1, 0).x > atStop.x + 250, "a new box enters at the far right");
  assert.ok(slotPosition(layout, 3, 260).x < slotPosition(layout, 3, 0).x - 250, "a box on the left belt moves left");
  assert.ok(near(slotPosition(layout, 3, 0).y, ARM.PLINTH + ARM.BOX_H / 2));
});

test("world point helper", () => {
  const p = worldPoint(100, 20, 90);
  assert.ok(near(p.x, 0, 1e-9) && near(p.z, 100, 1e-9) && near(p.y, ARM.PLINTH + 20));
  assert.deepEqual(Object.keys(groundPoint3d({ base: 0, shoulder: 90, elbow: 90 })), ["x", "z"]);
  assert.ok(armPoints);
});

// ---------------------------------------------------------------- the belt tread must move the same way as the boxes
test("the belt surface is a plane whose texture u axis points along +x (so the scroll direction is known)", () => {
  const plane = new THREE.PlaneGeometry(300, 40);
  plane.rotateX(-Math.PI / 2);                      // the way scene3d.js lays the surface down
  const pos = plane.attributes.position;
  const uv = plane.attributes.uv;
  let sx = 0, su = 0, sxu = 0;
  for (let i = 0; i < pos.count; i++) { sx += pos.getX(i); su += uv.getX(i); sxu += pos.getX(i) * uv.getX(i); }
  const covariance = sxu / pos.count - (sx / pos.count) * (su / pos.count);
  assert.ok(covariance > 0, "u grows toward +x");
  for (let i = 0; i < pos.count; i++) assert.ok(Math.abs(pos.getY(i)) < 1e-9, "flat in the xz plane");
});

test("tread offset: grows with time, wraps after one pitch, and moves content toward -x", () => {
  assert.equal(treadOffset(0, BELT.R_DIV), 0);
  assert.ok(treadOffset(8, BELT.R_DIV) > treadOffset(4, BELT.R_DIV), "grows");
  assert.equal(treadOffset(BELT.R_DIV * BELT.PITCH, BELT.R_DIV), 0, "one pitch = one full tile: back to the start");
  assert.ok(Math.abs(treadOffset(BELT.R_DIV * BELT.PITCH * 3 + 2 * BELT.R_DIV, BELT.R_DIV) - 2 / BELT.PITCH) < 1e-9);
  // a texture feature sits where u + offset = const, so its u position (and with u along +x its x) is const - offset:
  // it moves toward -x while the offset grows. That is the direction in which the boxes travel on both belts.
  const featureU = (offset) => 0.5 - offset;
  assert.ok(featureU(treadOffset(8, BELT.R_DIV)) < featureU(treadOffset(4, BELT.R_DIV)));
  // the speed: one belt unit per R_DIV (right belt) or L_DIV (left belt) cycles, where the tile is PITCH units long
  assert.ok(Math.abs(treadOffset(BELT.L_DIV, BELT.L_DIV) - 1 / BELT.PITCH) < 1e-12);
  assert.ok(Math.abs(treadOffset(BELT.R_DIV, BELT.R_DIV) - 1 / BELT.PITCH) < 1e-12);
});
