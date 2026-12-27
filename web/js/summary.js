// Turns the end of a trace into a message for the run summary (pass / fail / warning).
// It only compares values that the trace already contains.

const TOLERANCE = 2;      // degrees: how close the box must be to the target zone

function near(a, b) {
  return Math.abs(a - b) <= TOLERANCE;
}

export function boxInTarget(box, target) {
  return !!target && near(box.base, target.base) && near(box.shoulder, target.shoulder) && near(box.elbow, target.elbow);
}

// returns {status: "pass"|"fail"|"warn", title, details: [text]}
export function describeRun(trace, scenario) {
  const result = trace.header.result;
  const box = trace.summary.box;
  const final = trace.summary.final;
  const details = [];

  // the conveyor demo: it runs until the cycle limit, so "timeout" is the normal end
  if (scenario.conveyor && trace.summary.conveyor && trace.summary.conveyor.enabled) {
    const c = trace.summary.conveyor;
    if (result === "timeout") {
      if (c.dropped > 0) {
        return { status: "warn", title: `${c.placed} boxes moved, ${c.dropped} dropped on the floor`,
                 details: ["A box fell because the gripper opened away from the left belt (for example after an emergency stop)."] };
      }
      return { status: "pass", title: `Conveyor running: ${c.placed} boxes moved to the left belt`,
               details: ["The firmware repeats the same five moves. The page repeats one round of the simulation."] };
    }
  }

  if (result === "completed") {
    if (!box.present) {
      return { status: "pass", title: "Run completed", details: ["The firmware finished the table and returned home."] };
    }
    if (box.carried) {
      return { status: "fail", title: "Run completed but the box is still in the gripper", details };
    }
    if (boxInTarget(box, scenario.target)) {
      return { status: "pass", title: "Pick and place succeeded", details: ["The box is in the target zone."] };
    }
    const atStart = scenario.box && near(box.base, scenario.box.base);
    details.push(atStart ? "The box was not picked up. It is still where it started."
                         : "The box was dropped outside the target zone.");
    return { status: "fail", title: "Run completed but the box is not in the target zone", details };
  }
  if (result === "rejected") {
    return {
      status: "fail",
      title: "Firmware rejected an unsafe waypoint",
      details: ["No joint moved toward the rejected waypoint. The fault light and buzzer are on."],
    };
  }
  if (result === "fault") {
    const limits = ["base", "shoulder", "elbow", "grip"].filter((j, i) => (final.limits >> i) & 1);
    if (limits.length) details.push("Limit switch triggered: " + limits.join(", ") + ".");
    if (final.estop_latched) details.push("The emergency stop is latched.");
    details.push("To recover: release the emergency stop, press Start, and run again with those events.");
    return { status: "fail", title: "Stopped in a fault state", details };
  }
  if (result === "timeout") {
    return {
      status: "warn",
      title: "Cycle limit reached before the firmware finished",
      details: ["The firmware may be waiting for the Start button, or the run is looping."],
    };
  }
  if (result === "illegal") {
    return { status: "fail", title: "Processor stopped on an illegal instruction", details };
  }
  return { status: "warn", title: "Result: " + result, details };
}
