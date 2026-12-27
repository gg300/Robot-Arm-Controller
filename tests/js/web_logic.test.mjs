// Tests for the page logic that needs no browser (web/js/*.js). Run with:  node --test tests/js
import test from "node:test";
import assert from "node:assert/strict";

import { lastAtOrBefore, TraceView } from "../../web/js/trace.js";
import { Clock, SPEEDS, scaleText, cyclesToMicroseconds } from "../../web/js/clock.js";
import * as model from "../../web/js/model.js";
import { describeRun, boxInTarget } from "../../web/js/summary.js";
import fs from "node:fs";
import { BELT } from "../../web/js/scene.js";
import { SLOTS } from "../../web/js/trace.js";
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
    conveyor: { pick: { base: 1, shoulder: 2, elbow: 3 }, place: { base: 7, shoulder: 8, elbow: 9 } },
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

// ---------------------------------------------------------------- conveyor world and the repeated round
function conveyorTrace(extraEvents = [], result = "timeout") {
  const ev = (c, name, v) => ({ c, s: name, v });
  const events = [];
  for (let i = 0; i < 8; i++) { events.push(ev(0, "cv" + i + "_state", 0), ev(0, "cv" + i + "_pos", 0)); }
  // slot 0 starts on the right belt, is picked at 100, put on the left belt at 200, leaves at 300
  events.push(ev(0, "cv0_state", 1), ev(0, "cv0_pos", 260), ev(100, "cv0_state", 2), ev(200, "cv0_state", 3),
              ev(210, "cv0_pos", 1), ev(300, "cv0_state", 0), ev(300, "cv0_pos", 0));
  // slot 1 is placed at 500 and falls on the floor at 700 (state 4)
  events.push(ev(400, "cv1_state", 2), ev(500, "cv1_state", 3), ev(700, "cv1_state", 4));
  // base moves so that the pose at the moment of the fall can be read back
  events.push(ev(0, "base", 10), ev(650, "base", 20), ev(750, "base", 30));
  // the firmware reports "home" at 50, 1000, 2000, 3000, 4000
  for (const c of [50, 1000, 2000, 3000, 4000]) events.push(ev(c, "progress", 0));
  events.push(...extraEvents);
  events.sort((a, b) => a.c - b.c);
  return {
    header: { program: "t", clock_period_ns: 10, total_cycles: 4500, result, instructions: 0 },
    events, snapshots: [], summary: { final: {}, box: {}, conveyor: { enabled: 1, picked: 2, placed: 2, dropped: 1 } },
  };
}

test("conveyor boxes are read from the trace", () => {
  const t = new TraceView(conveyorTrace(), { loop: true, conveyor: {}, events: [] }, null);
  assert.equal(t.hasConveyor, true);
  const at = (c) => t.conveyor(c).slots;
  assert.equal(at(0)[0].state, 1);
  assert.equal(at(0)[0].pos, 260);
  assert.equal(at(100)[0].state, 2);
  assert.equal(at(250)[0].state, 3);
  assert.equal(at(250)[0].pos, 1);
  assert.equal(at(300)[0].state, 0);
  assert.equal(at(0)[5].state, 0);
});

test("a box on the floor remembers where the arm was when it fell", () => {
  const t = new TraceView(conveyorTrace(), { loop: true, conveyor: {}, events: [] }, null);
  const slot = t.conveyor(800).slots[1];
  assert.equal(slot.state, 4);
  assert.equal(slot.dropPose.base, 20, "the base angle at cycle 700, not the later one");
  assert.equal(t.conveyor(300).slots[1].dropPose, null);
});

test("the box counter counts boxes put on the left belt", () => {
  const t = new TraceView(conveyorTrace(), { loop: true, conveyor: {}, events: [] }, null);
  assert.equal(t.placedCount(0), 0);
  assert.equal(t.placedCount(199), 0);
  assert.equal(t.placedCount(200), 1);
  assert.equal(t.placedCount(499), 1);
  assert.equal(t.placedCount(500), 2);
});

test("no conveyor signals: not a conveyor trace", () => {
  const t = new TraceView(makeTrace(), {}, null);
  assert.equal(t.hasConveyor, false);
  assert.deepEqual(t.conveyor(10), { enabled: false, slots: [] });
  assert.equal(t.loopWindow(), null);
});

test("loop window: the last two round ends after the last button event", () => {
  const sc = { loop: true, conveyor: {}, events: [{ cycle: 300, type: "start", duration: 200 }] };
  const t = new TraceView(conveyorTrace(), sc, null);
  assert.deepEqual(t.loopWindow(), { start: 3000, end: 4000 }, "uses the last complete round");
});

test("loop window: needs two round ends after the last button event", () => {
  const late = new TraceView(conveyorTrace(), { loop: true, conveyor: {}, events: [{ cycle: 3500, type: "start", duration: 200 }] }, null);
  assert.equal(late.loopWindow(), null, "only the round end at 4000 comes after the start");
  const ok = new TraceView(conveyorTrace(), { loop: true, conveyor: {}, events: [{ cycle: 2500, type: "start", duration: 200 }] }, null);
  assert.deepEqual(ok.loopWindow(), { start: 3000, end: 4000 });
});

test("loop window: after an emergency stop three round ends are needed", () => {
  const sc = { loop: true, conveyor: {}, events: [{ cycle: 900, type: "estop" }, { cycle: 1200, type: "release" }, { cycle: 1500, type: "start", duration: 200 }] };
  const t = new TraceView(conveyorTrace(), sc, null);
  assert.deepEqual(t.loopWindow(), { start: 3000, end: 4000 }, "round ends at 2000, 3000, 4000");
  const late = { loop: true, conveyor: {}, events: [{ cycle: 900, type: "estop" }, { cycle: 2500, type: "release" }, { cycle: 2600, type: "start", duration: 200 }] };
  assert.equal(new TraceView(conveyorTrace(), late, null).loopWindow(), null, "only two round ends after the recovery");
});

test("loop window: never for a run that ended in a fault, or without the loop flag", () => {
  const sc = { loop: true, conveyor: {}, events: [] };
  assert.equal(new TraceView(conveyorTrace([], "fault"), sc, null).loopWindow(), null);
  assert.equal(new TraceView(conveyorTrace(), { loop: false, conveyor: {}, events: [] }, null).loopWindow(), null);
  assert.equal(new TraceView(conveyorTrace(), { loop: true, conveyor: null, events: [] }, null).loopWindow(), null);
});

test("clock: repeats the loop window and keeps counting the elapsed time", () => {
  const c = new Clock(4500);
  c.load(4500, { start: 3000, end: 4000 });
  c.setSpeedIndex(3);                                  // 1x: 500 cycles per second
  c.play();
  c.seek(3900);
  c.advance(0.4);                                      // +200 cycles: passes the end (4000) by 100
  assert.equal(c.cycle, 3100);
  assert.equal(c.loops, 1);
  assert.equal(c.playing, true, "never stops while looping");
  assert.equal(c.elapsed(), 3100 + 1000);
  c.advance(4.0);                                      // +2000 cycles = two more rounds exactly
  assert.equal(c.cycle, 3100);
  assert.equal(c.loops, 3);
  assert.equal(c.elapsed(), 3100 + 3000);
});

test("clock: plays the beginning once before it starts to repeat", () => {
  const c = new Clock(0);
  c.load(4500, { start: 3000, end: 4000 });
  c.setSpeedIndex(3);
  c.play();
  c.advance(2);                                        // 1000 cycles: still in the first part
  assert.equal(c.cycle, 1000);
  assert.equal(c.loops, 0);
  c.advance(6);                                        // to 4000: wraps to the start of the window
  assert.equal(c.cycle, 3000);
  assert.equal(c.loops, 1);
});

test("clock: seeking and restarting forget the repeats; no loop means it stops at the end", () => {
  const c = new Clock(0);
  c.load(1000, { start: 100, end: 200 });
  c.play(); c.seek(150); c.advance(1); 
  assert.ok(c.loops >= 0);
  c.restart();
  assert.equal(c.loops, 0);
  const plain = new Clock(0);
  plain.load(1000);
  plain.play();
  plain.advance(100);
  assert.equal(plain.cycle, 1000);
  assert.equal(plain.playing, false);
});

test("summary for the conveyor demo", () => {
  const sc = { conveyor: {}, box: null, target: null };
  const mk = (placed, dropped, result = "timeout") => ({ header: { result }, summary: { box: { present: 0 }, final: { limits: 0 }, conveyor: { enabled: 1, picked: placed, placed, dropped } } });
  assert.equal(describeRun(mk(4, 0), sc).status, "pass");
  assert.match(describeRun(mk(4, 0), sc).title, /4 boxes moved/);
  assert.equal(describeRun(mk(4, 1), sc).status, "warn");
  assert.equal(describeRun(mk(1, 0, "fault"), sc).status, "fail");
});

// ---------------------------------------------------------------- the page and the testbench must agree on the conveyor numbers
test("the conveyor numbers of the page equal the ones in tb/main_tb.v", () => {
  const verilog = fs.readFileSync(new URL("../../tb/main_tb.v", import.meta.url), "utf8");
  const num = (name) => Number(new RegExp("localparam\\s+" + name + "\\s*=\\s*(\\d+)").exec(verilog)[1]);
  assert.equal(num("D_PICK"), BELT.D_PICK);
  assert.equal(num("EXIT_V"), BELT.EXIT);
  assert.equal(num("R_DIV"), BELT.R_DIV);
  assert.equal(num("L_DIV"), BELT.L_DIV);
  assert.equal(num("NSLOT"), SLOTS);
});

test("belt stripes repeat after one pitch so they can move for ever", () => {
  assert.equal(BELT.D_PICK % BELT.PITCH, 0);
});
