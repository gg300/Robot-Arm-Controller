// The scenario the user edits: waypoints, settings and button events.
// Only plain data and small functions here (no HTML), so they can be tested without a browser.

export const MAX_WAYPOINTS = 32;
export const JOINTS = ["base", "shoulder", "elbow", "grip"];

export function copyWaypoint(w) {
  return { base: w.base, shoulder: w.shoulder, elbow: w.elbow, grip: w.grip, pause: w.pause };
}

// a new row starts as a copy of the last one (or a neutral pose if the table is empty)
export function addWaypoint(list) {
  if (list.length >= MAX_WAYPOINTS) return list;
  const base = list.length ? copyWaypoint(list[list.length - 1]) : { base: 90, shoulder: 60, elbow: 90, grip: 0, pause: 5 };
  return [...list, base];
}

export function removeWaypoint(list, index) {
  return list.filter((_, i) => i !== index);
}

// move row `index` up (delta -1) or down (delta +1)
export function moveWaypoint(list, index, delta) {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const out = list.slice();
  [out[index], out[target]] = [out[target], out[index]];
  return out;
}

export function addEvent(events, type, cycle) {
  const c = Math.max(0, Math.round(cycle));
  const out = [...events, { cycle: c, type }];
  out.sort((a, b) => a.cycle - b.cycle);
  return out;
}

export function removeEvent(events, index) {
  return events.filter((_, i) => i !== index);
}

// Is an angle outside what the firmware accepts by default? (used only to colour the input)
export function isUnsafeAngle(value, low = 0, high = 180) {
  return !(Number.isInteger(value) && value >= low && value <= high);
}

// Build the request body for the server from the model. Inputs that are not whole numbers
// are sent as they are, so that the server can report them.
export function toRequest(model) {
  return {
    name: model.name,
    waypoints: model.waypoints.map(copyWaypoint),
    loop: !!model.loop,
    motion_div: model.motion_div,
    hw_range: [model.hw_min, model.hw_max],
    sw_range: [model.sw_min, model.sw_max],
    home: { ...model.home },
    box: model.box ? { ...model.box } : null,
    target: model.target ? { ...model.target } : null,
    conveyor: model.conveyor ? { pick: { ...model.conveyor.pick }, place: { ...model.conveyor.place } } : null,
    events: model.events.map((e) => ({ ...e })),
    max_cycles: model.max_cycles,
  };
}

// the other direction: server scenario (default or cleaned) -> editable model
export function fromScenario(s) {
  return {
    name: s.name,
    waypoints: s.waypoints.map(copyWaypoint),
    loop: !!s.loop,
    motion_div: s.motion_div,
    hw_min: s.hw_range[0],
    hw_max: s.hw_range[1],
    sw_min: s.sw_range[0],
    sw_max: s.sw_range[1],
    home: { ...s.home },
    box: s.box ? { ...s.box } : null,
    target: s.target ? { ...s.target } : null,
    conveyor: s.conveyor ? { pick: { ...s.conveyor.pick }, place: { ...s.conveyor.place } } : null,
    events: s.events.map((e) => ({ ...e })),
    max_cycles: s.max_cycles,
  };
}
