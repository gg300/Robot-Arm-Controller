// Tests for the page logic that needs no browser (web/js/*.js). Run with:  node --test tests/js
import test from "node:test";
import assert from "node:assert/strict";

import { lastAtOrBefore, TraceView } from "../../web/js/trace.js";
import { Clock, SPEEDS, scaleText, cyclesToMicroseconds } from "../../web/js/clock.js";
import * as model from "../../web/js/model.js";
import { describeRun, boxInTarget } from "../../web/js/summary.js";
import { GEOM, project, armPoints, fingerLines, groundPoint, carriedBoxCenter, restingBoxCenter } from "../../web/js/geometry.js";

// ---------------------------------------------------------------- a small hand-made trace
function makeTrace() {
  const ev = (c, s, v) => ({ c, s, v });
  return {
    header: { program: "t", clock_period_ns: 10, total_cycles: 100, result: "completed", instructions: 3 },
    events: [
      ev(0, "base", 0), ev(0, "shoulder", 0), ev(0, "elbow", 0), ev(0, "grip", 0),
      ev(0, "led_run", 0), ev(0, "led_fault", 0), ev(0, "box_present", 1), ev(0, "box_carried", 0),
      ev(0, "box_base", 45), ev(0, "box_shoulder", 100), ev(0, "box_elbow", 60),
      ev(10, "base", 1), ev(14, "base", 2), ev(18, "base", 3),
      ev(20, "progress", 0), ev(30, "led_run", 1), ev(40, "progress", 1), ev(50, "box_carried", 1),
      ev(60, "led_fault", 1), ev(60, "limit_elbow", 1),
    ],
    snapshots: [
      { c: 4, pc: 0, npc: 1, ir: "c001", op: "MOVI 1", a: 1, x: 0, y: 0, f: "----", sp: 1024 },
      { c: 8, pc: 1, npc: 2, ir: "8800", op: "MOVR X", a: 1, x: 1, y: 0, f: "----", sp: 1024 },
      { c: 11, pc: 2, npc: 3, ir: "1c00", op: "HALT", a: 1, x: 1, y: 0, f: "Z---", sp: 1024 },
    ],
    summary: { final: { limits: 4, estop_latched: 0 }, box: { present: 1, carried: 0, base: 135, shoulder: 100, elbow: 60 } },
  };
}

test("lastAtOrBefore finds the last element not after x", () => {
  const a = [0, 10, 14, 18];
  assert.equal(lastAtOrBefore(a, -1), -1);
  assert.equal(lastAtOrBefore(a, 0), 0);
  assert.equal(lastAtOrBefore(a, 9), 0);
  assert.equal(lastAtOrBefore(a, 10), 1);
  assert.equal(lastAtOrBefore(a, 17), 2);
  assert.equal(lastAtOrBefore(a, 1000), 3);
  assert.equal(lastAtOrBefore([], 5), -1);
});

test("signal values follow the events", () => {
  const t = new TraceView(makeTrace(), {}, null);
  assert.equal(t.value("base", 0), 0);
  assert.equal(t.value("base", 9), 0);
  assert.equal(t.value("base", 10), 1);
  assert.equal(t.value("base", 16), 2);
  assert.equal(t.value("base", 99), 3);
  assert.equal(t.value("no_such_signal", 5), 0);
  assert.deepEqual(t.pose(16), { base: 2, shoulder: 0, elbow: 0, grip: 0 });
});

test("lights and box state", () => {
  const t = new TraceView(makeTrace(), {}, null);
  assert.equal(t.lights(29).run, false);
  assert.equal(t.lights(30).run, true);
  assert.equal(t.lights(59).fault, false);
  assert.equal(t.lights(60).fault, true);
  assert.equal(t.lights(60).limits.elbow, true);
  assert.equal(t.lights(60).limits.base, false);
  assert.equal(t.box(49).carried, false);
  assert.equal(t.box(50).carried, true);
  assert.deepEqual(t.box(0), { present: true, carried: false, base: 45, shoulder: 100, elbow: 60 });
});

test("progress is null before the first report", () => {
  const t = new TraceView(makeTrace(), {}, null);
  assert.equal(t.progress(19), null);
  assert.equal(t.progress(20), 0);
  assert.equal(t.progress(39), 0);
  assert.equal(t.progress(40), 1);
});

test("processor state: finished and running instruction", () => {
  const t = new TraceView(makeTrace(), {}, null);
  let p = t.processor(0);
  assert.equal(p.done, null);
  assert.equal(p.running.op, "MOVI 1");
  p = t.processor(4);
  assert.equal(p.done.op, "MOVI 1");
  assert.equal(p.running.op, "MOVR X");
  p = t.processor(7);
  assert.equal(p.done.op, "MOVI 1");
  p = t.processor(11);
  assert.equal(p.done.op, "HALT");
  assert.equal(p.running, null);
  assert.equal(p.finished, true);
});

test("instruction stepping", () => {
  const t = new TraceView(makeTrace(), {}, null);
  assert.equal(t.nextInstructionCycle(0), 4);
  assert.equal(t.nextInstructionCycle(4), 8);
  assert.equal(t.nextInstructionCycle(8), 11);
  assert.equal(t.nextInstructionCycle(11), 100);        // after the last one: end of the trace
  assert.equal(t.previousInstructionCycle(8), 4);
  assert.equal(t.previousInstructionCycle(5), 4);
  assert.equal(t.previousInstructionCycle(4), 0);
  assert.equal(t.previousInstructionCycle(0), 0);
});

test("address map gives source lines", () => {
  const map = { entries: [{ addr: 0, line: 12, source: "BOOT: CALL SETUP" }, { addr: 1, line: 13, source: "CALL GOHOME" }] };
  const t = new TraceView(makeTrace(), {}, map);
  assert.equal(t.lineOfAddress[1].line, 13);
});

// ---------------------------------------------------------------- clock
test("clock: scale, play, pause and end", () => {
  const c = new Clock(1000);
  assert.equal(c.speed, 2);
  assert.equal(c.cyclesPerSecond, 1000);               // 500 cycles per second at 1x, so 1000 at 2x
  c.advance(1);
  assert.equal(c.cycle, 0, "paused clock does not move");
  c.play();
  c.advance(0.5);
  assert.equal(c.cycle, 500);
  c.pause();
  c.advance(10);
  assert.equal(c.cycle, 500);
  c.play();
  c.advance(10);
  assert.equal(c.cycle, 1000);
  assert.equal(c.playing, false, "stops at the end");
  c.play();                                              // play after the end starts again
  assert.equal(c.cycle, 0);
  assert.equal(c.playing, true);
});

test("clock: speed, seek and restart", () => {
  const c = new Clock(100);
  c.setSpeedIndex(3);
  assert.equal(c.speed, 1);
  c.setSpeedIndex(99);
  assert.equal(c.speed, SPEEDS[SPEEDS.length - 1]);
  c.setSpeedIndex(-5);
  assert.equal(c.speed, SPEEDS[0]);
  c.seek(500);
  assert.equal(c.cycle, 100);
  c.seek(-4);
  assert.equal(c.cycle, 0);
  c.seek(50);
  c.restart();
  assert.equal(c.cycle, 0);
});

test("the time scale text names cycles and real time", () => {
  assert.match(scaleText(1), /1 s on screen = 500 clock cycles = 5 µs/);
  assert.match(scaleText(100), /50,000 clock cycles = 500 µs/);
  assert.equal(cyclesToMicroseconds(14403), 144.03);
});

// ---------------------------------------------------------------- model
const wp = (base) => ({ base, shoulder: 10, elbow: 20, grip: 0, pause: 1 });

test("adding, removing and moving waypoints", () => {
  let list = [wp(1), wp(2), wp(3)];
  list = model.addWaypoint(list);
  assert.equal(list.length, 4);
  assert.deepEqual(list[3], list[2]);
  assert.notEqual(list[3], list[2], "the new row is a copy, not the same object");
  list = model.removeWaypoint(list, 0);
  assert.deepEqual(list.map((w) => w.base), [2, 3, 3]);
  list = model.moveWaypoint(list, 0, 1);
  assert.deepEqual(list.map((w) => w.base), [3, 2, 3]);
  list = model.moveWaypoint(list, 0, -1);
  assert.deepEqual(list.map((w) => w.base), [3, 2, 3], "cannot move the first row up");
  list = model.moveWaypoint(list, 2, 1);
  assert.deepEqual(list.map((w) => w.base), [3, 2, 3], "cannot move the last row down");
  assert.deepEqual(model.addWaypoint([]).length, 1);
});

test("the table stops growing at the maximum", () => {
  let list = [];
  for (let i = 0; i < 40; i++) list = model.addWaypoint(list);
  assert.equal(list.length, model.MAX_WAYPOINTS);
});

test("events are kept in time order", () => {
  let ev = [];
  ev = model.addEvent(ev, "start", 2000);
  ev = model.addEvent(ev, "estop", 700.6);
  ev = model.addEvent(ev, "release", 1500);
  assert.deepEqual(ev.map((e) => [e.cycle, e.type]), [[701, "estop"], [1500, "release"], [2000, "start"]]);
  ev = model.removeEvent(ev, 1);
  assert.deepEqual(ev.map((e) => e.type), ["estop", "start"]);
});

test("unsafe angles are flagged", () => {
  assert.equal(model.isUnsafeAngle(0), false);
  assert.equal(model.isUnsafeAngle(180), false);
  assert.equal(model.isUnsafeAngle(181), true);
  assert.equal(model.isUnsafeAngle(-1), true);
  assert.equal(model.isUnsafeAngle(NaN), true);
  assert.equal(model.isUnsafeAngle(12.5), true);
  assert.equal(model.isUnsafeAngle(100, 0, 90), true);
});

test("model <-> server scenario round trip", () => {
  const s = {
    name: "x", waypoints: [wp(5)], loop: true, motion_div: 3, hw_range: [1, 170], sw_range: [2, 160],
    home: { base: 90, shoulder: 30, elbow: 90, grip: 0 }, box: { base: 1, shoulder: 2, elbow: 3 },
    target: { base: 4, shoulder: 5, elbow: 6 }, events: [{ cycle: 5, type: "start" }], max_cycles: 5000,
  };
  const m = model.fromScenario(s);
  assert.equal(m.hw_max, 170);
  assert.deepEqual(model.toRequest(m), s);
  m.waypoints[0].base = 99;
  assert.equal(s.waypoints[0].base, 5, "editing the model must not change the original");
});

// ---------------------------------------------------------------- summary
const finishedTrace = (result, box, final = { limits: 0, estop_latched: 0 }) => ({
  header: { result }, summary: { box, final },
});
const scenario = { box: { base: 45, shoulder: 100, elbow: 60 }, target: { base: 135, shoulder: 100, elbow: 60 } };

test("summary: successful pick and place", () => {
  const d = describeRun(finishedTrace("completed", { present: 1, carried: 0, base: 135, shoulder: 100, elbow: 60 }), scenario);
  assert.equal(d.status, "pass");
});

test("summary: box not moved, box dropped, box still carried", () => {
  let d = describeRun(finishedTrace("completed", { present: 1, carried: 0, base: 45, shoulder: 100, elbow: 60 }), scenario);
  assert.equal(d.status, "fail");
  assert.match(d.details[0], /not picked up/);
  d = describeRun(finishedTrace("completed", { present: 1, carried: 0, base: 90, shoulder: 100, elbow: 60 }), scenario);
  assert.match(d.details[0], /dropped/);
  d = describeRun(finishedTrace("completed", { present: 1, carried: 1, base: 90, shoulder: 100, elbow: 60 }), scenario);
  assert.equal(d.status, "fail");
});

test("summary: no box means the run only has to complete", () => {
  const d = describeRun(finishedTrace("completed", { present: 0, carried: 0, base: 0, shoulder: 0, elbow: 0 }), scenario);
  assert.equal(d.status, "pass");
});

test("summary: rejected, fault with limit, timeout, illegal", () => {
  const box = { present: 1, carried: 0, base: 45, shoulder: 100, elbow: 60 };
  assert.equal(describeRun(finishedTrace("rejected", box), scenario).status, "fail");
  const fault = describeRun(finishedTrace("fault", box, { limits: 0b0101, estop_latched: 1 }), scenario);
  assert.equal(fault.status, "fail");
  assert.match(fault.details[0], /base, elbow/);
  assert.match(fault.details[1], /emergency stop/);
  assert.equal(describeRun(finishedTrace("timeout", box), scenario).status, "warn");
  assert.equal(describeRun(finishedTrace("illegal", box), scenario).status, "fail");
});

test("box in target uses a tolerance of 2 degrees", () => {
  const t = { base: 135, shoulder: 100, elbow: 60 };
  assert.equal(boxInTarget({ base: 137, shoulder: 98, elbow: 60 }, t), true);
  assert.equal(boxInTarget({ base: 138, shoulder: 100, elbow: 60 }, t), false);
  assert.equal(boxInTarget({ base: 135, shoulder: 100, elbow: 60 }, null), false);
});

// ---------------------------------------------------------------- geometry (drawing)
test("geometry: base column and a straight-up arm", () => {
  const p = armPoints({ base: 90, shoulder: 0, elbow: 90, grip: 0 });
  assert.equal(Math.round(p.shoulder.x), GEOM.X0);
  assert.equal(Math.round(p.shoulder.y), GEOM.Y0 - GEOM.H0);
  // shoulder 0 and elbow 90: everything points straight up
  assert.equal(Math.round(p.elbow.x), GEOM.X0);
  assert.equal(Math.round(p.elbow.y), GEOM.Y0 - GEOM.H0 - GEOM.L1);
  assert.equal(Math.round(p.tip.y), GEOM.Y0 - GEOM.H0 - GEOM.L1 - GEOM.L2 - GEOM.L3);
});

test("geometry: base 0 points right, base 180 points left, same height", () => {
  const right = armPoints({ base: 0, shoulder: 90, elbow: 90, grip: 0 });
  const left = armPoints({ base: 180, shoulder: 90, elbow: 90, grip: 0 });
  assert.ok(right.tip.x > GEOM.X0 + 250);
  assert.ok(left.tip.x < GEOM.X0 - 250);
  assert.equal(Math.round(right.tip.y), Math.round(left.tip.y));
  assert.ok(Math.abs(right.tip.x - GEOM.X0 + (left.tip.x - GEOM.X0)) < 1e-6, "mirror images");
});

test("geometry: reaching toward the viewer moves points down the screen", () => {
  const front = project(200, 90, 50);
  const side = project(200, 0, 50);
  assert.ok(front.y > side.y);
});

test("geometry: the pick pose puts the gripper tip at table level", () => {
  const pose = { base: 45, shoulder: 100, elbow: 60, grip: 0 };
  const g = groundPoint(pose);
  const box = restingBoxCenter(pose);
  const carried = carriedBoxCenter({ ...pose, grip: 60 });
  assert.ok(Math.abs(carried.x - box.x) < 1e-6);
  assert.ok(Math.abs(carried.y - box.y) < 8, "a carried box at the pick pose is where the resting box is");
  assert.ok(g.y > GEOM.Y0 - 30, "the ground point is on the table");
});

test("geometry: gripper fingers close when grip goes from 0 to 60", () => {
  const gap = (grip) => {
    const [a, b] = fingerLines({ base: 90, shoulder: 100, elbow: 60, grip });
    return Math.abs(a.to.x - b.to.x);
  };
  assert.ok(gap(0) > gap(30));
  assert.ok(gap(30) > gap(60));
  assert.ok(gap(60) > 20, "closed fingers still leave room for the box");
});
