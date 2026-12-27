// Reads a REAL trace (written by the Verilog simulation) through the page logic and compares it with
// what the golden model predicted. Called by tests/test_web.py:
//     node real_trace.check.mjs <response.json> <expected.json>
import fs from "node:fs";
import assert from "node:assert/strict";
import { TraceView } from "../../web/js/trace.js";
import { armPoints, fingerLines, groundPoint, carriedBoxCenter, restingBoxCenter } from "../../web/js/geometry.js";
import { describeRun } from "../../web/js/summary.js";

const response = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const expected = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const view = new TraceView(response.trace, response.scenario, response.map);

// 1. at every progress report the page reads the pose the golden model predicted
const progress = response.trace.events.filter((e) => e.s === "progress");
assert.deepEqual(progress.map((e) => e.v), expected.progress);
progress.forEach((e, i) => {
  const p = view.pose(e.c);
  assert.deepEqual([p.base, p.shoulder, p.elbow, p.grip], expected.poses[i], `pose at progress ${i}`);
  assert.equal(view.progress(e.c), e.v);
});

// 2. every drawn value is a finite number for EVERY cycle of the run (sampled), so nothing breaks while playing
const step = Math.max(1, Math.floor(view.total / 400));
for (let c = 0; c <= view.total; c += step) {
  const s = view.state(c);
  const pts = armPoints(s.pose);
  for (const pt of [pts.shoulder, pts.elbow, pts.wrist, pts.tip, groundPoint(s.pose), carriedBoxCenter(s.pose), restingBoxCenter(s.pose)]) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `finite point at cycle ${c}`);
  }
  for (const f of fingerLines(s.pose)) assert.ok(Number.isFinite(f.from.x) && Number.isFinite(f.to.y));
  assert.ok(s.pose.base >= 0 && s.pose.base <= 180 && s.pose.grip <= 60, `angles in range at cycle ${c}`);
}

// 3. the box is carried between the pick and the place reported by the golden model
const carried = response.trace.events.filter((e) => e.s === "box_carried").map((e) => e.v);
assert.equal(carried.join(","), expected.carried.join(","));

// 4. the run summary text agrees with the golden model's verdict
assert.equal(describeRun(response.trace, response.scenario).status, expected.status);

// 5. the processor inspector can look up a source line for every instruction that was executed
for (const snap of response.trace.snapshots) {
  assert.ok(view.lineOfAddress[snap.pc], `source line for address ${snap.pc}`);
}

// 6. stepping reaches every instruction exactly once
let cycle = 0;
let count = 0;
while (view.nextInstructionCycle(cycle) < view.total && count <= response.trace.snapshots.length + 1) {
  const next = view.nextInstructionCycle(cycle);
  assert.ok(next > cycle);
  cycle = next;
  count += 1;
}
assert.equal(count, response.trace.snapshots.length - 0 > 0 ? response.trace.snapshots.length : 0);
console.log("real trace OK: %d progress reports, %d instructions", progress.length, count);
