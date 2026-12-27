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

  state(cycle) {
    return {
      cycle,
      pose: this.pose(cycle),
      lights: this.lights(cycle),
      box: this.box(cycle),
      progress: this.progress(cycle),
      processor: this.processor(cycle),
    };
  }
}
