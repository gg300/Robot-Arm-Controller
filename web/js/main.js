// Connects the pieces: model (what the user edits), server (runs the simulation), trace (what
// happened), clock (playback), scene and inspector (what is drawn).
import * as api from "./api.js";
import * as model from "./model.js";
import { TraceView } from "./trace.js";
import { Clock, SPEEDS, scaleText, cyclesToMicroseconds } from "./clock.js";
import { Scene } from "./scene.js";
import { Inspector } from "./inspector.js";
import { renderWaypoints, highlightWaypoints, renderEvents } from "./editor.js";
import { describeRun } from "./summary.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);     // ?autorun=1&t=7000 is used for screenshots

const state = {
  defaults: null,        // the default scenario from the server
  model: null,           // what the user edits
  view: null,            // TraceView of the last run (null before the first run)
  ran: false,
  dragging: false,
};
const clock = new Clock(0);
const scene = new Scene($("scene"));
const inspector = new Inspector();

// ------------------------------------------------------------------ status lights
const LIGHTS = [
  ["run", "Run LED", "green", (l) => l.run],
  ["fault", "Fault LED", "red", (l) => l.fault],
  ["buzzer", "Buzzer", "amber buzzer", (l) => l.buzzer],
  ["motors", "Motors on", "blue", (l) => l.motors],
  ["moving", "Moving", "blue", (l) => l.moving],
  ["holding", "Object held", "green", (l) => l.holding],
  ["estop", "E-stop latched", "red", (l) => l.estop],
  ["lim-base", "Limit: base", "red", (l) => l.limits.base],
  ["lim-shoulder", "Limit: shoulder", "red", (l) => l.limits.shoulder],
  ["lim-elbow", "Limit: elbow", "red", (l) => l.limits.elbow],
  ["lim-grip", "Limit: gripper", "red", (l) => l.limits.grip],
  ["btn-start", "Start button", "amber", (l) => l.startButton],
  ["btn-estop", "E-stop button", "red", (l) => l.estopButton],
];

function buildLights() {
  const box = $("lights");
  box.innerHTML = "";
  for (const [id, label, color] of LIGHTS) {
    const d = document.createElement("div");
    d.className = "light " + color;
    d.id = "light-" + id;
    d.innerHTML = '<span class="dot"></span><span></span>';
    d.lastChild.textContent = label;
    box.appendChild(d);
  }
}

function updateLights(lights) {
  for (const [id, , , get] of LIGHTS) $("light-" + id).classList.toggle("on", !!get(lights));
}

// ------------------------------------------------------------------ editing
function markChanged() {
  if (state.ran) $("dirty").hidden = false;
}

function rerenderWaypoints() {
  renderWaypoints($("wpBody"), state.model.waypoints, [state.model.sw_min, state.model.sw_max], {
    onEdit: (i, key, value) => { state.model.waypoints[i][key] = value; markChanged(); },
    onRemove: (i) => { state.model.waypoints = model.removeWaypoint(state.model.waypoints, i); rerenderWaypoints(); markChanged(); },
    onMove: (i, d) => { state.model.waypoints = model.moveWaypoint(state.model.waypoints, i, d); rerenderWaypoints(); markChanged(); },
  });
}

function rerenderEvents() {
  renderEvents($("evBody"), state.model.events, {
    onEdit: (i, cycle) => { state.model.events[i].cycle = cycle; markChanged(); },
    onRemove: (i) => { state.model.events = model.removeEvent(state.model.events, i); rerenderEvents(); markChanged(); },
  });
}

// settings inputs <-> model fields
const SETTINGS = [
  ["setLoop", (m) => m.loop, (m, v) => { m.loop = v; }, "checkbox"],
  ["setDiv", (m) => m.motion_div, (m, v) => { m.motion_div = v; }],
  ["setSwMin", (m) => m.sw_min, (m, v) => { m.sw_min = v; }],
  ["setSwMax", (m) => m.sw_max, (m, v) => { m.sw_max = v; }],
  ["setHwMin", (m) => m.hw_min, (m, v) => { m.hw_min = v; }],
  ["setHwMax", (m) => m.hw_max, (m, v) => { m.hw_max = v; }],
  ["setMax", (m) => m.max_cycles, (m, v) => { m.max_cycles = v; }],
  ["boxBase", (m) => m.box && m.box.base, (m, v) => { m.box = m.box || {}; m.box.base = v; }],
  ["boxShoulder", (m) => m.box && m.box.shoulder, (m, v) => { m.box = m.box || {}; m.box.shoulder = v; }],
  ["boxElbow", (m) => m.box && m.box.elbow, (m, v) => { m.box = m.box || {}; m.box.elbow = v; }],
  ["tgtBase", (m) => m.target && m.target.base, (m, v) => { m.target = m.target || {}; m.target.base = v; }],
  ["tgtShoulder", (m) => m.target && m.target.shoulder, (m, v) => { m.target = m.target || {}; m.target.shoulder = v; }],
  ["tgtElbow", (m) => m.target && m.target.elbow, (m, v) => { m.target = m.target || {}; m.target.elbow = v; }],
];

function loadSettingsIntoForm() {
  for (const [id, get, , type] of SETTINGS) {
    const input = $(id);
    const value = get(state.model);
    if (type === "checkbox") input.checked = !!value;
    else input.value = value === undefined || value === null ? "" : value;
  }
}

function bindSettings() {
  for (const [id, , set, type] of SETTINGS) {
    $(id).addEventListener("input", (e) => {
      set(state.model, type === "checkbox" ? e.target.checked : (e.target.value === "" ? NaN : Number(e.target.value)));
      markChanged();
      if (id === "setSwMin" || id === "setSwMax") rerenderWaypoints();
    });
  }
}

function useModel(m) {
  state.model = m;
  loadSettingsIntoForm();
  rerenderWaypoints();
  rerenderEvents();
}

// ------------------------------------------------------------------ errors and summary
function showError(error) {
  const labels = { validation: "The scenario is not valid", assembly: "The firmware does not assemble",
                   simulation: "The simulation failed", network: "No connection", server: "Server problem" };
  $("errorTitle").textContent = labels[error.stage] || "Error";
  const list = $("errorList");
  list.innerHTML = "";
  for (const msg of error.messages) {
    const li = document.createElement("li");
    li.textContent = msg;            // textContent: messages are never interpreted as HTML
    list.appendChild(li);
  }
  $("errorBox").hidden = false;
}

function hideError() {
  $("errorBox").hidden = true;
}

function stat(label, value) {
  const d = document.createElement("div");
  d.className = "stat";
  const s = document.createElement("span");
  s.textContent = label;
  const b = document.createElement("b");
  b.textContent = value;
  d.append(s, b);
  return d;
}

function renderSummary(trace, scenario) {
  const d = describeRun(trace, scenario);
  const box = $("summary");
  box.className = "summary";
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "headline";
  const badge = document.createElement("span");
  badge.className = "badge " + d.status;
  badge.textContent = { pass: "PASS", fail: "FAIL", warn: "NOTE" }[d.status];
  head.append(badge, document.createTextNode(d.title));
  box.appendChild(head);
  if (d.details.length) {
    const ul = document.createElement("ul");
    for (const t of d.details) {
      const li = document.createElement("li");
      li.textContent = t;
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
  const h = trace.header;
  const f = trace.summary.final;
  const stats = document.createElement("div");
  stats.className = "stats";
  stats.append(
    stat("Clock cycles", h.total_cycles.toLocaleString("en-US")),
    stat("Instructions executed", h.instructions.toLocaleString("en-US")),
    stat("Processor time", cyclesToMicroseconds(h.total_cycles).toLocaleString("en-US", { maximumFractionDigits: 1 }) + " µs"),
    stat("Cycles per instruction", (h.total_cycles / Math.max(1, h.instructions)).toFixed(2)),
    stat("Result", h.result),
    stat("Final pose", `${f.base}, ${f.shoulder}, ${f.elbow}, ${f.grip}`),
  );
  box.appendChild(stats);
  if (h.snapshots_dropped > 0) {
    const note = $("snapNote");
    note.hidden = false;
    note.textContent = `The inspector shows the first ${trace.snapshots.length.toLocaleString("en-US")} of ${h.instructions.toLocaleString("en-US")} instructions (file size limit).`;
  } else {
    $("snapNote").hidden = true;
  }
}

// ------------------------------------------------------------------ running a scenario
async function run() {
  const button = $("runBtn");
  button.disabled = true;
  button.textContent = "Simulating…";
  const result = await api.runScenario(model.toRequest(state.model));
  button.disabled = false;
  button.textContent = "Run simulation";

  if (!result.ok) {
    showError(result.error);
    return;
  }
  hideError();
  const { trace, scenario, map } = result.data;
  state.view = new TraceView(trace, scenario, map);
  state.ran = true;
  $("dirty").hidden = true;
  $("sceneEmpty").hidden = true;
  scene.configure(scenario);
  clock.load(state.view.total);
  $("timeline").max = String(state.view.total);
  renderSummary(trace, scenario);
  lastFault = false;
  draw(0, true);
  if (params.has("t")) {                 // used by screenshots: jump to a cycle and stay there
    clock.seek(Number(params.get("t")));
    draw(0, true);
  } else {
    clock.play();
  }
  updatePlayButton();
}

// ------------------------------------------------------------------ drawing every frame
let lastFault = false;
let lastInspector = 0;

function draw(dt, snap) {
  if (!state.view) return;
  const view = state.view;
  const cycle = Math.floor(clock.cycle);
  const s = view.state(cycle);

  scene.update(s, dt, snap);
  updateLights(s.lights);

  // fault look: red glow while a fault is shown, and one shake when it starts
  const fault = s.lights.fault || s.lights.estop || Object.values(s.lights.limits).some(Boolean);
  const wrap = $("sceneWrap");
  wrap.classList.toggle("fault", fault);
  $("faultBanner").hidden = !fault;
  if (fault) {
    const limit = Object.values(s.lights.limits).some(Boolean);
    $("faultBanner").textContent = s.lights.estop ? "EMERGENCY STOP" : limit ? "LIMIT SWITCH" : "FAULT";
  }
  if (fault && !lastFault) {
    wrap.classList.remove("shake");
    void wrap.offsetWidth;                // restart the animation
    wrap.classList.add("shake");
  }
  lastFault = fault;

  // progress through the waypoint table, from the firmware's progress reports
  highlightWaypoints($("wpBody"), s.progress, cycle < view.total);

  // time display and timeline
  const us = cyclesToMicroseconds(cycle).toLocaleString("en-US", { maximumFractionDigits: 1 });
  $("timeText").textContent = `cycle ${cycle.toLocaleString("en-US")} / ${view.total.toLocaleString("en-US")}  (${us} µs)`;
  $("nowCycle").textContent = `cycle ${cycle.toLocaleString("en-US")}`;
  if (!state.dragging) $("timeline").value = String(cycle);

  // the inspector changes many times a second at high speed, so it is refreshed at most every 50 ms
  const now = performance.now();
  if (snap || now - lastInspector > 50) {
    inspector.update(s.processor, view, now, snap);
    lastInspector = now;
  }
}

let lastTime = null;
function frame(ts) {
  const dt = lastTime === null ? 0 : Math.min(0.1, (ts - lastTime) / 1000);
  lastTime = ts;
  const wasPlaying = clock.playing;
  clock.advance(dt);
  draw(dt, false);
  if (wasPlaying && !clock.playing) updatePlayButton();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ playback buttons
function updatePlayButton() {
  $("playBtn").textContent = clock.playing ? "⏸ Pause" : "▶ Play";
}

function updateSpeedText() {
  $("speedText").textContent = clock.speed + "×";
  $("scaleText").textContent = scaleText(clock.speed);
}

function bindPlayback() {
  $("playBtn").addEventListener("click", () => {
    if (!state.view) return;
    if (clock.playing) clock.pause(); else clock.play();
    updatePlayButton();
  });
  $("restartBtn").addEventListener("click", () => {
    if (!state.view) return;
    clock.restart();
    draw(0, true);
  });
  $("stepBtn").addEventListener("click", () => {
    if (!state.view) return;
    clock.pause();
    clock.seek(state.view.nextInstructionCycle(Math.floor(clock.cycle)));
    updatePlayButton();
    draw(0, true);
  });
  $("stepBackBtn").addEventListener("click", () => {
    if (!state.view) return;
    clock.pause();
    clock.seek(state.view.previousInstructionCycle(Math.floor(clock.cycle)));
    updatePlayButton();
    draw(0, true);
  });
  const timeline = $("timeline");
  timeline.addEventListener("pointerdown", () => { state.dragging = true; });
  timeline.addEventListener("pointerup", () => { state.dragging = false; });
  timeline.addEventListener("input", () => {
    clock.seek(Number(timeline.value));
    draw(0, true);
  });
  $("speed").addEventListener("input", (e) => {
    clock.setSpeedIndex(Number(e.target.value));
    updateSpeedText();
  });
}

// ------------------------------------------------------------------ buttons and events
function bindEvents() {
  const add = (type) => () => {
    state.model.events = model.addEvent(state.model.events, type, clock.cycle);
    rerenderEvents();
    markChanged();
  };
  $("evStart").addEventListener("click", add("start"));
  $("evEstop").addEventListener("click", add("estop"));
  $("evRelease").addEventListener("click", add("release"));
  $("addWp").addEventListener("click", () => {
    state.model.waypoints = model.addWaypoint(state.model.waypoints);
    rerenderWaypoints();
    markChanged();
  });
  $("resetBtn").addEventListener("click", () => {
    useModel(model.fromScenario(state.defaults));
    markChanged();
  });
  $("runBtn").addEventListener("click", run);
}

// ------------------------------------------------------------------ start
async function init() {
  buildLights();
  clock.setSpeedIndex(params.has("speed") ? Number(params.get("speed")) : clock.speedIndex);
  $("speed").value = String(clock.speedIndex);
  updateSpeedText();
  bindPlayback();
  bindEvents();
  bindSettings();

  const [def, fw] = await Promise.all([api.getDefault(), api.getFirmware()]);
  if (!def.ok) { showError(def.error); return; }
  state.defaults = def.data;
  useModel(model.fromScenario(def.data));
  if (params.has("events")) {                // e.g. ?events=start:2000,estop:3800,release:5000  (demo shortcut)
    state.model.events = params.get("events").split(",").filter(Boolean)
      .map((item) => { const [type, cycle] = item.split(":"); return { type, cycle: Number(cycle) }; });
    rerenderEvents();
  }
  scene.configure(def.data);
  if (fw.ok) inspector.setSource(fw.data.source); else showError(fw.error);
  inspector.clear();

  requestAnimationFrame(frame);
  if (params.has("autorun")) run();
}

init();
