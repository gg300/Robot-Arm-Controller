// HTML for the waypoint table and the event list. The data lives in model.js.
import { JOINTS, isUnsafeAngle } from "./model.js";

function button(text, title, onClick, disabled = false) {
  const b = document.createElement("button");
  b.className = "row-btn";
  b.textContent = text;
  b.title = title;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function numberInput(value, onInput) {
  const input = document.createElement("input");
  input.type = "number";
  input.step = "1";
  input.value = value === null || Number.isNaN(value) ? "" : String(value);
  input.defaultValue = input.value;           // also as an attribute: visible when the page is saved or inspected
  input.addEventListener("input", () => onInput(input.value === "" ? NaN : Number(input.value), input));
  return input;
}

// Rebuilds the waypoint table. handlers: {onEdit(i, key, value), onRemove(i), onMove(i, delta)}
export function renderWaypoints(tbody, waypoints, range, handlers) {
  tbody.innerHTML = "";
  waypoints.forEach((w, i) => {
    const tr = document.createElement("tr");
    const idx = document.createElement("td");
    idx.className = "idx";
    idx.textContent = String(i + 1);
    tr.appendChild(idx);

    for (const key of [...JOINTS, "pause"]) {
      const td = document.createElement("td");
      const input = numberInput(w[key], (value, node) => {
        handlers.onEdit(i, key, value);
        if (key !== "pause") node.classList.toggle("unsafe", isUnsafeAngle(value, range[0], range[1]));
      });
      if (key !== "pause") input.classList.toggle("unsafe", isUnsafeAngle(w[key], range[0], range[1]));
      td.appendChild(input);
      tr.appendChild(td);
    }

    const actions = document.createElement("td");
    actions.style.whiteSpace = "nowrap";
    actions.appendChild(button("▲", "Move up", () => handlers.onMove(i, -1), i === 0));
    actions.appendChild(button("▼", "Move down", () => handlers.onMove(i, 1), i === waypoints.length - 1));
    actions.appendChild(button("✕", "Remove", () => handlers.onRemove(i)));
    tr.appendChild(actions);
    tbody.appendChild(tr);
  });
}

// Marks the row the arm is working on and the rows that are finished (from the trace's progress reports).
// progress: null (nothing reported), 0 (home reached), n (waypoint n finished)
export function highlightWaypoints(tbody, progress, running) {
  [...tbody.children].forEach((tr, i) => {
    const n = i + 1;
    const done = progress !== null && progress >= n;
    const active = running && progress !== null && progress + 1 === n;
    tr.classList.toggle("done", done);
    tr.classList.toggle("active", active);
  });
}

const EVENT_NAMES = { start: "Start", estop: "Emergency stop", release: "Release" };

// handlers: {onEdit(i, cycle), onRemove(i)}
export function renderEvents(tbody, events, handlers) {
  tbody.innerHTML = "";
  if (events.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.className = "muted";
    td.textContent = "No button events.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  events.forEach((e, i) => {
    const tr = document.createElement("tr");
    const kind = document.createElement("td");
    kind.className = "evtype " + e.type;
    kind.textContent = EVENT_NAMES[e.type] || e.type;
    const cycle = document.createElement("td");
    cycle.appendChild(numberInput(e.cycle, (value) => handlers.onEdit(i, value)));
    const unit = document.createElement("td");
    unit.className = "muted";
    unit.textContent = "cycle";
    const del = document.createElement("td");
    del.appendChild(button("✕", "Remove", () => handlers.onRemove(i)));
    tr.append(kind, cycle, unit, del);
    tbody.appendChild(tr);
  });
}
