// Connects the pieces: model (what the user edits), server (runs the simulation), trace (what
// happened), clock (playback), scene and inspector (what is drawn).
//
// By default the page shows only the simulation. The processor inspector and the details (summary,
// waypoints, settings, events, status lights) are in two drawers that the user can open.
import * as api from "./api.js";
import * as model from "./model.js";
import { TraceView } from "./trace.js";
import { Clock, scaleText, scaleShort, cyclesToMicroseconds } from "./clock.js";
import { Scene } from "./scene.js";                       // the 2D drawing: used when WebGL is not available
import { Inspector } from "./inspector.js";
import { renderWaypoints, highlightWaypoints, renderEvents } from "./editor.js";
import { describeRun } from "./summary.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);     // ?t=6500&details=1 ... used for screenshots and demos

const state = {
  defaults: null,        // the default scenario of the selected kind
  model: null,           // what the user edits
  view: null,            // TraceView of the last run (null before the first run)
  ran: false,
  busy: false,
  dragging: false,
};
const clock = new Clock(0);
let scene = null;                  // the 3D scene (WebGL) or, without WebGL, the 2D scene
const inspector = new Inspector();

// Try the 3D scene first. Without WebGL 2 (or if it fails) the page falls back to the 2D drawing.
async function createScene() {
  const container = $("scene");
  if (params.get("renderer") !== "svg") {
    try {
      const module = await import("./scene3d.js");
      if (module.webglSupported()) return new module.Scene3D(container, params.get("quality"));
      container.dataset.renderError = "WebGL 2 is not available";
    } catch (e) {
      container.dataset.renderError = String((e && e.message) || e).slice(0, 300);
      console.error(e);
      container.innerHTML = "";
    }
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1000 620");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  container.appendChild(svg);
  container.dataset.renderer = "svg";
  return new Scene(svg);
}

// ------------------------------------------------------------------ status lights (in the details drawer)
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

// ------------------------------------------------------------------ drawers
const drawers = { btnInspector: "inspectorDrawer", btnDetails: "detailsDrawer" };

function setDrawer(id, open) {
  for (const [button, drawer] of Object.entries(drawers)) {
    const isThis = drawer === id;
    $(drawer).classList.toggle("open", isThis && open);
    $(button).setAttribute("aria-expanded", String(isThis && open));
  }
  if (open && id === "inspectorDrawer" && state.view) draw(0, true);
}

function bindDrawers() {
  for (const [button, drawer] of Object.entries(drawers)) {
    $(button).addEventListener("click", () => setDrawer(drawer, !$(drawer).classList.contains("open")));
  }
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => setDrawer(b.dataset.close, false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setDrawer("", false); });
}

const inspectorOpen = () => $("inspectorDrawer").classList.contains("open");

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
  $("tableSettings").hidden = !!state.model.conveyor;     // box and target only exist in the table demo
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
  const note = $("snapNote");
  if (h.snapshots_dropped > 0) {
    note.hidden = false;
    note.textContent = `The inspector shows the first ${trace.snapshots.length.toLocaleString("en-US")} of ${h.instructions.toLocaleString("en-US")} instructions (file size limit).`;
  } else {
    note.hidden = true;
  }
}

// ------------------------------------------------------------------ running a scenario
// resumeAt: after the run, continue the playback at this cycle (used by the emergency stop button:
// a run always starts from reset and is deterministic, so everything before the new event is unchanged).
async function run({ resumeAt = null } = {}) {
  if (state.busy) return;
  state.busy = true;
  const button = $("runBtn");
  button.disabled = true;
  button.textContent = "Simulating…";
  $("btnEstop").disabled = true;
  $("btnRelease").disabled = true;
  $("sceneEmpty").textContent = "Simulating…";
  $("sceneEmpty").hidden = false;
  const result = await api.runScenario(model.toRequest(state.model));
  state.busy = false;
  button.disabled = false;
  button.textContent = "Run simulation";
  $("btnEstop").disabled = false;
  $("btnRelease").disabled = false;

  if (!result.ok) {
    $("sceneEmpty").hidden = !!state.view;
    $("sceneEmpty").textContent = "The simulation could not run";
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
  const loop = state.view.loopWindow();
  clock.load(state.view.total, loop);
  $("timeline").max = String(state.view.total);
  $("counter").hidden = !state.view.hasConveyor;
  $("loopChip").hidden = !loop;
  $("loopNote").hidden = !loop;
  renderSummary(trace, scenario);
  lastFault = false;
  draw(0, true);
  if (resumeAt !== null) {
    clock.seek(Math.min(resumeAt, state.view.total));
    clock.play();
  } else if (params.has("t")) {           // used by screenshots and tests: jump to a cycle (and play on with &play=1)
    clock.seek(Number(params.get("t")));
    if (params.get("play") === "1") clock.play();
  } else {
    clock.play();
  }
  draw(0, true);
  updatePlayButton();
  // used by the browser tests: press one button of the page once, after the first run (?autopress=btnEstop)
  if (params.has("autopress") && !state.pressed) {
    state.pressed = true;
    setTimeout(() => $(params.get("autopress")).click(), 50);
  }
}

// ------------------------------------------------------------------ drawing every frame
let lastFault = false;
let lastSlow = 0;

function draw(dt, snap) {
  if (!state.view || !scene) return;
  const view = state.view;
  const cycle = Math.floor(clock.cycle);
  const s = view.state(cycle);

  scene.update(s, dt, snap, clock.elapsed());
  $("scene").dataset.cycle = String(cycle);

  // box counter: counts across the repeats too
  if (view.hasConveyor) {
    let placed = view.placedCount(cycle);
    if (clock.loop) placed += clock.loops * (view.placedCount(clock.loop.end) - view.placedCount(clock.loop.start));
    $("countNum").textContent = String(placed);
  }

  // fault look: red glow, banner and one shake when a fault starts. The emergency stop button turns into "release".
  const lim = Object.values(s.lights.limits).some(Boolean);
  const fault = s.lights.fault || s.lights.estop || lim;
  const wrap = $("sceneWrap");
  wrap.classList.toggle("fault", fault);
  $("faultBanner").hidden = !fault;
  if (fault) $("faultBanner").textContent = s.lights.estop ? "EMERGENCY STOP" : lim ? "LIMIT SWITCH" : "FAULT";
  if (fault && !lastFault) {
    wrap.classList.remove("shake");
    void wrap.offsetWidth;                // restart the animation
    wrap.classList.add("shake");
  }
  lastFault = fault;
  $("btnEstop").hidden = fault;
  $("btnRelease").hidden = !fault;

  // the rest is only needed when a drawer is open, and is refreshed at most every 50 ms
  const now = performance.now();
  if (!(snap || now - lastSlow > 50)) return;
  lastSlow = now;
  $("timeText").textContent = `cycle ${cycle.toLocaleString("en-US")} / ${view.total.toLocaleString("en-US")}  (${cyclesToMicroseconds(cycle).toLocaleString("en-US", { maximumFractionDigits: 1 })} µs)`;
  $("nowCycle").textContent = `cycle ${cycle.toLocaleString("en-US")}`;
  if (!state.dragging) $("timeline").value = String(cycle);
  updateLights(s.lights);
  if (scene.info) $("gfxInfo").textContent = (({ quality, triangles, draws }) => `Now: ${quality}, ${triangles.toLocaleString("en-US")} triangles, ${draws} draw calls`)(scene.info());
  highlightWaypoints($("wpBody"), s.progress, cycle < view.total);
  if (inspectorOpen()) inspector.update(s.processor, view, now, snap);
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

// ------------------------------------------------------------------ playback
function updatePlayButton() {
  $("playBtn").textContent = clock.playing ? "⏸ Pause" : "▶ Play";
}

function updateSpeedText() {
  $("speedText").textContent = clock.speed + "×";
  $("scaleText").textContent = scaleShort(clock.speed);
  $("scaleFull").textContent = scaleText(clock.speed);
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
// A run needs room after the last event: at least two more rounds so that a round can be repeated.
const ROOM_AFTER_EVENT = 36000;

function addButtonEvent(type, cycle) {
  state.model.events = model.addEvent(state.model.events, type, cycle);
  rerenderEvents();
}

async function pressEmergencyStop() {
  if (!state.view || state.busy) return;
  const cycle = Math.floor(clock.cycle);
  clock.pause();
  updatePlayButton();
  addButtonEvent("estop", cycle);
  state.model.max_cycles = Math.max(state.model.max_cycles, cycle + 4000);
  await run({ resumeAt: cycle });
}

async function releaseAndRestart() {
  if (!state.view || state.busy) return;
  const cycle = Math.floor(clock.cycle);
  clock.pause();
  updatePlayButton();
  addButtonEvent("release", cycle + 200);
  addButtonEvent("start", cycle + 1000);
  state.model.max_cycles = Math.min(500000, Math.max(state.model.max_cycles, cycle + 1000 + ROOM_AFTER_EVENT));
  await run({ resumeAt: cycle });
}

async function loadKind(kind) {
  const result = await api.getDefault(kind);
  if (!result.ok) { showError(result.error); return false; }
  state.defaults = result.data;
  useModel(model.fromScenario(result.data));
  $("scenarioKind").value = kind;
  return true;
}

function bindButtons() {
  const add = (type) => () => { addButtonEvent(type, clock.cycle); markChanged(); };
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
  $("scenarioKind").addEventListener("change", async (e) => {
    if (await loadKind(e.target.value)) run();
  });
  $("runBtn").addEventListener("click", () => run());
  $("btnEstop").addEventListener("click", pressEmergencyStop);
  $("btnRelease").addEventListener("click", releaseAndRestart);
  $("errorClose").addEventListener("click", hideError);
}

// ------------------------------------------------------------------ start
async function init() {
  buildLights();
  clock.setSpeedIndex(params.has("speed") ? Number(params.get("speed")) : clock.speedIndex);
  $("speed").value = String(clock.speedIndex);
  updateSpeedText();
  scene = await createScene();
  $("sceneWrap").classList.toggle("full", $("scene").dataset.renderer === "webgl");   // the 3D picture fills the whole window
  $("gfxRow").hidden = !scene.setQuality;                 // only the 3D scene has quality settings
  if (scene.setQuality) {
    $("gfxQuality").value = params.get("quality") || "auto";
    $("gfxQuality").addEventListener("change", (e) => scene.setQuality(e.target.value));
  }
  bindDrawers();
  bindPlayback();
  bindButtons();
  bindSettings();

  const kind = params.get("scenario") === "table" ? "table" : "conveyor";
  const [ok, fw] = await Promise.all([loadKind(kind), api.getFirmware()]);
  if (!ok) { $("sceneEmpty").textContent = "The simulation could not start"; return; }
  if (params.has("events")) {                // e.g. ?events=start:2600,estop:6000   (demo shortcut)
    state.model.events = params.get("events").split(",").filter(Boolean)
      .map((item) => { const [type, cycle] = item.split(":"); return { type, cycle: Number(cycle) }; });
    rerenderEvents();
  }
  scene.configure(state.defaults);
  if (fw.ok) inspector.setSource(fw.data.source); else showError(fw.error);
  inspector.clear();
  if (params.get("inspector") === "1") setDrawer("inspectorDrawer", true);
  if (params.get("details") === "1") setDrawer("detailsDrawer", true);

  requestAnimationFrame(frame);
  if (params.get("autorun") !== "0") run();      // the simulation starts by itself
}

init();
