// Reads a trace produced by the Verilog simulation. Everything the page shows comes from here.
// The page never computes a position: it asks "what was signal X at cycle N?".

// index of the last element of the sorted array `arr` that is <= x (-1 if there is none)
export function lastAtOrBefore(arr, x) {
  let lo = 0;
  let hi = arr.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= x) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export const SLOTS = 8;              // boxes the conveyor world can hold (same as tb/main_tb.v)

export class TraceView {
  // trace: the JSON from the server, scenario: the cleaned scenario, map: address map of the firmware
  constructor(trace, scenario, map) {
    this.trace = trace;
    this.scenario = scenario;
    this.total = trace.header.total_cycles;
    this.signals = {};                        // name -> {c: [cycles], v: [values]}
    for (const e of trace.events) {
      if (!this.signals[e.s]) this.signals[e.s] = { c: [], v: [] };
      this.signals[e.s].c.push(e.c);
      this.signals[e.s].v.push(e.v);
    }
    this.hasConveyor = !!this.signals.cv0_state;
    // cycles at which a box was put on the left belt (state 3), for the box counter
    this.placedCycles = [];
    for (let i = 0; i < SLOTS; i++) {
      const s = this.signals["cv" + i + "_state"];
      if (!s) continue;
      s.c.forEach((c, k) => { if (s.v[k] === 3) this.placedCycles.push(c); });
    }
    this.placedCycles.sort((a, b) => a - b);
    this.snaps = trace.snapshots;
    this.snapCycles = this.snaps.map((s) => s.c);
    this.lineOfAddress = {};                  // address -> {line, source}
    if (map && map.entries) {
      for (const e of map.entries) this.lineOfAddress[e.addr] = { line: e.line, source: e.source };
    }
  }

  // value of a signal at a cycle (0 before its first event)
  value(name, cycle) {
    const s = this.signals[name];
    if (!s) return 0;
    const i = lastAtOrBefore(s.c, cycle);
    return i < 0 ? 0 : s.v[i];
  }

  pose(cycle) {
    return {
      base: this.value("base", cycle),
      shoulder: this.value("shoulder", cycle),
      elbow: this.value("elbow", cycle),
      grip: this.value("grip", cycle),
    };
  }

  lights(cycle) {
    const v = (n) => this.value(n, cycle) === 1;
    return {
      run: v("led_run"), fault: v("led_fault"), buzzer: v("buzzer"), motors: v("motor_en"),
      moving: v("moving"), holding: v("holding"), estop: v("estop_latched"),
      limits: { base: v("limit_base"), shoulder: v("limit_shoulder"), elbow: v("limit_elbow"), grip: v("limit_grip") },
      startButton: v("start_btn"), estopButton: v("estop_btn"),
    };
  }

  box(cycle) {
    return {
      present: this.value("box_present", cycle) === 1,
      carried: this.value("box_carried", cycle) === 1,
      base: this.value("box_base", cycle),
      shoulder: this.value("box_shoulder", cycle),
      elbow: this.value("box_elbow", cycle),
    };
  }

  // the firmware reports 0 after reaching home and n after finishing waypoint n; null before the first report
  progress(cycle) {
    const s = this.signals.progress;
    if (!s) return null;
    const i = lastAtOrBefore(s.c, cycle);
    return i < 0 ? null : s.v[i];
  }

  // index of the last instruction finished at or before this cycle (-1 if none yet)
  snapshotIndex(cycle) {
    return lastAtOrBefore(this.snapCycles, cycle);
  }

  // The processor state at a cycle: registers after the last finished instruction, and the
  // instruction that is being executed right now (it finishes at the next snapshot).
  processor(cycle) {
    const i = this.snapshotIndex(cycle);
    const done = i >= 0 ? this.snaps[i] : null;
    const running = i + 1 < this.snaps.length ? this.snaps[i + 1] : null;
    return { done, running, finished: running === null };
  }

  // cycle of the next / previous instruction boundary (for the step buttons)
  nextInstructionCycle(cycle) {
    const i = this.snapshotIndex(cycle);
    return i + 1 < this.snaps.length ? this.snaps[i + 1].c : this.total;
  }

  previousInstructionCycle(cycle) {
    const i = lastAtOrBefore(this.snapCycles, cycle - 1);
    return i >= 0 ? this.snaps[i].c : 0;
  }

  // cycle of the last change of a signal at or before `cycle`
  changedAt(name, cycle) {
    const s = this.signals[name];
    if (!s) return 0;
    const i = lastAtOrBefore(s.c, cycle);
    return i < 0 ? 0 : s.c[i];
  }

  // The boxes of the conveyor world. state: 0 free, 1 on the right belt, 2 in the gripper,
  // 3 on the left belt, 4 on the floor. pos: distance along the belt. A box on the floor also gets
  // the pose of the arm at the moment it fell.
  conveyor(cycle) {
    if (!this.hasConveyor) return { enabled: false, slots: [] };
    const slots = [];
    for (let i = 0; i < SLOTS; i++) {
      const state = this.value("cv" + i + "_state", cycle);
      const pos = this.value("cv" + i + "_pos", cycle);
      const dropPose = state === 4 ? this.pose(this.changedAt("cv" + i + "_state", cycle)) : null;
      slots.push({ state, pos, dropPose });
    }
    return { enabled: true, slots };
  }

  // how many boxes have been put on the left belt up to this cycle
  placedCount(cycle) {
    return lastAtOrBefore(this.placedCycles, cycle) + 1;
  }

  // The page repeats one round of a conveyor run, so that it can run for ever although the simulation is short.
  // A round is the time between two "home reached" reports of the firmware. It is only a seamless loop when the
  // run is in its steady state: after the last button event, and (after an emergency stop) after the recovery.
  // Returns {start, end} in clock cycles, or null if the run must not be repeated.
  loopWindow() {
    const sc = this.scenario || {};
    if (this.trace.header.result !== "timeout" || !sc.loop || !sc.conveyor || !this.hasConveyor) return null;
    let last = 0;
    let disturbed = false;
    for (const e of sc.events || []) {
      last = Math.max(last, e.cycle + (e.type === "start" ? e.duration || 200 : 0));
      if (e.type !== "start") disturbed = true;
    }
    const s = this.signals.progress;
    if (!s) return null;
    const zeros = s.c.filter((c, k) => s.v[k] === 0 && c > last);
    const needed = disturbed ? 3 : 2;
    if (zeros.length < needed) return null;
    return { start: zeros[zeros.length - 2], end: zeros[zeros.length - 1] };
  }

  state(cycle) {
    return {
      cycle,
      pose: this.pose(cycle),
      lights: this.lights(cycle),
      box: this.box(cycle),
      progress: this.progress(cycle),
      conveyor: this.conveyor(cycle),
      processor: this.processor(cycle),
    };
  }
}
