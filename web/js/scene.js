// Draws the scene (SVG). update() is called every animation frame with the state of the trace at the
// current cycle. Angles, boxes, lights and faults all come from the trace. The only thing added here is
// visual smoothing of the angles, and the moving stripes of the belts (the belts always run at a constant speed).
import { GEOM, project, armPoints, fingerLines, groundPoint, carriedBoxCenter, restingBoxCenter } from "./geometry.js";
import { SLOTS } from "./trace.js";

const NS = "http://www.w3.org/2000/svg";

// Conveyor numbers. They must be the same as in tb/main_tb.v (a test compares them).
export const BELT = { D_PICK: 260, EXIT: 260, R_DIV: 4, L_DIV: 16, PITCH: 20 };

function el(tag, attrs, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

function setLine(node, a, b) {
  node.setAttribute("x1", a.x.toFixed(1)); node.setAttribute("y1", a.y.toFixed(1));
  node.setAttribute("x2", b.x.toFixed(1)); node.setAttribute("y2", b.y.toFixed(1));
}

function setCircle(node, p) {
  node.setAttribute("cx", p.x.toFixed(1)); node.setAttribute("cy", p.y.toFixed(1));
}

function makeBox(parent) {
  const g = el("g", { display: "none" }, parent);
  el("rect", { x: -GEOM.BOX_W / 2, y: -GEOM.BOX_H / 2 - 7, width: GEOM.BOX_W, height: 12, rx: 3, fill: "#f4d58d" }, g);
  el("rect", { x: -GEOM.BOX_W / 2, y: -GEOM.BOX_H / 2 + 3, width: GEOM.BOX_W, height: GEOM.BOX_H - 3, rx: 3, fill: "#c98f2e", stroke: "#fff3c4", "stroke-width": 2 }, g);
  el("line", { x1: -GEOM.BOX_W / 2, y1: -GEOM.BOX_H / 2 + 12, x2: GEOM.BOX_W / 2, y2: -GEOM.BOX_H / 2 + 12, stroke: "#8c5f14", "stroke-width": 2 }, g);
  return g;
}

function place(node, p) {
  node.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
}

const BOX_LIFT = GEOM.BOX_H / 2;                                // a box on a belt: centre this far above the surface

export class Scene {
  constructor(svg) {
    this.svg = svg;
    this.shown = null;                       // the pose that is drawn (glides toward the traced pose)
    this.conveyor = null;                    // geometry of the belts when the scenario has them
    this.build();
  }

  build() {
    const svg = this.svg;
    svg.innerHTML = "";
    const defs = el("defs", {}, svg);
    const grad = el("linearGradient", { id: "tableGrad", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el("stop", { offset: "0%", "stop-color": "#2a3a6b" }, grad);
    el("stop", { offset: "100%", "stop-color": "#17224a" }, grad);
    const glow = el("filter", { id: "glow", x: "-100%", y: "-100%", width: "300%", height: "300%" }, defs);
    el("feGaussianBlur", { stdDeviation: 5, result: "b" }, glow);
    const merge = el("feMerge", {}, glow);
    el("feMergeNode", { in: "b" }, merge);
    el("feMergeNode", { in: "SourceGraphic" }, merge);
    // belt surface: stripes that move with the belt
    this.patterns = {};
    for (const side of ["R", "L"]) {
      const p = el("pattern", { id: "belt" + side, width: BELT.PITCH, height: 40, patternUnits: "userSpaceOnUse" }, defs);
      el("rect", { width: BELT.PITCH, height: 40, fill: "#1f2c57" }, p);
      el("rect", { x: 0, width: 5, height: 40, fill: "#2f4285" }, p);
      this.patterns[side] = p;
    }

    // table: the floor seen from the front and above
    const corner = (gx, gd) => `${GEOM.X0 + gx},${GEOM.Y0 + gd * GEOM.DEPTH}`;
    el("polygon", {
      points: [corner(-495, -110), corner(495, -110), corner(495, 330), corner(-495, 330)].join(" "),
      fill: "url(#tableGrad)", stroke: "#3d5190", "stroke-width": 2,
    }, svg);
    el("polygon", {
      points: [corner(-495, 330), corner(495, 330), `${GEOM.X0 + 495},${GEOM.Y0 + 330 * GEOM.DEPTH + 26}`, `${GEOM.X0 - 495},${GEOM.Y0 + 330 * GEOM.DEPTH + 26}`].join(" "),
      fill: "#0f1838",
    }, svg);

    this.belts = el("g", {}, svg);           // conveyor belts, filled in by configure()
    this.zones = el("g", {}, svg);           // start and target markers of the table demo

    // base: turntable with a pointer, and the column
    el("ellipse", { cx: GEOM.X0, cy: GEOM.Y0, rx: 74, ry: 28, fill: "#223363", stroke: "#4cc9f0", "stroke-width": 2 }, svg);
    this.pointer = el("line", { stroke: "#ffb703", "stroke-width": 5, "stroke-linecap": "round" }, svg);
    this.shadow = el("ellipse", { rx: 26, ry: 9, fill: "rgba(0,0,0,0.45)" }, svg);
    el("line", { x1: GEOM.X0, y1: GEOM.Y0, x2: GEOM.X0, y2: GEOM.Y0 - GEOM.H0, stroke: "#32457e", "stroke-width": 46, "stroke-linecap": "round" }, svg);
    el("line", { x1: GEOM.X0 - 10, y1: GEOM.Y0 - 8, x2: GEOM.X0 - 10, y2: GEOM.Y0 - GEOM.H0, stroke: "#4a62a8", "stroke-width": 10, "stroke-linecap": "round", opacity: 0.6 }, svg);

    // boxes: one drawing for every slot of the conveyor world, and one for the table demo
    this.boxLayer = el("g", {}, svg);
    this.slotBoxes = Array.from({ length: SLOTS }, () => makeBox(this.boxLayer));
    this.tableBox = makeBox(this.boxLayer);

    // the arm: upper arm, forearm, gripper body, two fingers, joint caps
    this.upper = el("line", { stroke: "#4cc9f0", "stroke-width": 28, "stroke-linecap": "round" }, svg);
    this.upperHi = el("line", { stroke: "#a8ecff", "stroke-width": 7, "stroke-linecap": "round", opacity: 0.55 }, svg);
    this.fore = el("line", { stroke: "#7b8cff", "stroke-width": 22, "stroke-linecap": "round" }, svg);
    this.foreHi = el("line", { stroke: "#c9d0ff", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.55 }, svg);
    this.fingers = [0, 1].map(() => el("line", { stroke: "#ffb703", "stroke-width": 9, "stroke-linecap": "round" }, svg));
    this.hand = el("line", { stroke: "#ffcf4d", "stroke-width": 15, "stroke-linecap": "round" }, svg);
    this.jShoulder = el("circle", { r: 17, fill: "#0b1226", stroke: "#4cc9f0", "stroke-width": 5 }, svg);
    this.jElbow = el("circle", { r: 14, fill: "#0b1226", stroke: "#7b8cff", "stroke-width": 5 }, svg);
    this.jWrist = el("circle", { r: 10, fill: "#0b1226", stroke: "#ffcf4d", "stroke-width": 4 }, svg);

    // signal tower on the machine: red = fault, amber = buzzer, green = running (the status lights of the requirements)
    const tx = GEOM.X0 - 128;
    const ty = GEOM.Y0 + 16;
    const tower = el("g", {}, svg);
    el("rect", { x: tx - 16, y: ty - 6, width: 32, height: 10, rx: 3, fill: "#2a3a6b" }, tower);
    el("rect", { x: tx - 4, y: ty - 110, width: 8, height: 106, fill: "#3d5190" }, tower);
    el("rect", { x: tx - 17, y: ty - 124, width: 34, height: 96, rx: 8, fill: "#10193a", stroke: "#3d5190", "stroke-width": 2 }, tower);
    this.lamps = {
      fault: el("circle", { cx: tx, cy: ty - 104, r: 11 }, tower),
      buzzer: el("circle", { cx: tx, cy: ty - 76, r: 11 }, tower),
      run: el("circle", { cx: tx, cy: ty - 48, r: 11 }, tower),
    };
    this.waves = [18, 28].map((r) => el("path", {
      d: `M ${tx + r} ${ty - 76 - r * 0.55} A ${r} ${r} 0 0 1 ${tx + r} ${ty - 76 + r * 0.55}`,
      fill: "none", stroke: "#ffb703", "stroke-width": 3, "stroke-linecap": "round", display: "none",
    }, tower));
  }

  // Draw the places of the scenario: the two belts of the conveyor demo, or the start and target markers of the table demo.
  configure(scenario) {
    this.belts.innerHTML = "";
    this.zones.innerHTML = "";
    this.scenario = scenario;
    this.conveyor = null;
    this.shown = null;

    if (scenario.conveyor) {
      const pick = groundPoint({ ...scenario.conveyor.pick, grip: 0 });
      const drop = groundPoint({ ...scenario.conveyor.place, grip: 0 });
      this.conveyor = { pick, drop };
      this.drawBelt(pick.x - 36, pick.x + BELT.D_PICK + 40, pick.y, "R", "BOXES IN", true);
      this.drawBelt(drop.x - BELT.EXIT - 40, drop.x + 36, drop.y, "L", "BOXES OUT", false);
      return;
    }

    const mark = (pose, color, text) => {
      const g = groundPoint({ ...pose, grip: 0 });
      el("ellipse", { cx: g.x, cy: g.y, rx: 46, ry: 17, fill: "none", stroke: color, "stroke-width": 3, "stroke-dasharray": "9 6" }, this.zones);
      el("text", { x: g.x, y: g.y + 36, fill: color, "font-size": 17, "font-weight": 800, "text-anchor": "middle" }, this.zones).textContent = text;
    };
    if (scenario.target) mark(scenario.target, "#3ddc84", "TARGET");
    if (scenario.box) mark(scenario.box, "#ffb703", "START");
  }

  // one conveyor belt: a flat strip lying on the table at the given ground point
  drawBelt(x0, x1, groundY, side, label, withStop) {
    const top = groundY - 30;
    const g = this.belts;
    el("rect", { x: x0 + 4, y: top + 8, width: x1 - x0, height: 46, rx: 12, fill: "rgba(0,0,0,0.35)" }, g);
    el("rect", { x: x0, y: top - 4, width: x1 - x0, height: 50, rx: 12, fill: "#0e1633", stroke: "#4b5f9e", "stroke-width": 2 }, g);
    el("rect", { x: x0 + 6, y: top, width: x1 - x0 - 12, height: 40, rx: 8, fill: "url(#belt" + side + ")" }, g);
    el("circle", { cx: x0 + 6, cy: top + 20, r: 6, fill: "#6d83c9" }, g);
    el("circle", { cx: x1 - 6, cy: top + 20, r: 6, fill: "#6d83c9" }, g);
    el("text", { x: (x0 + x1) / 2, y: top - 12, fill: "#a9b8dc", "font-size": 15, "font-weight": 800, "text-anchor": "middle", "letter-spacing": 2 }, g).textContent = label;
    if (withStop) {                           // the mechanical stop at the pickup end of the right belt
      el("rect", { x: x0 + 10, y: top - 8, width: 12, height: 56, rx: 3, fill: "#ffb703" }, g);
      el("rect", { x: x0 + 13, y: top - 5, width: 6, height: 50, fill: "#2b1d00", opacity: 0.55 }, g);
    }
  }

  // state: TraceView.state(cycle). dt: seconds since the last frame. snap: draw the exact pose at once.
  // elapsed: clock cycles since the start including repeats (moves the belt stripes smoothly)
  update(state, dt, snap, elapsed = 0) {
    const target = state.pose;
    if (!this.shown || snap) this.shown = { ...target };
    const k = 1 - Math.exp(-dt * 16);
    for (const key of ["base", "shoulder", "elbow", "grip"]) {
      const d = target[key] - this.shown[key];
      this.shown[key] = Math.abs(d) < 0.02 ? target[key] : this.shown[key] + d * k;
    }
    const pose = this.shown;
    const pts = armPoints(pose);

    setLine(this.upper, pts.shoulder, pts.elbow);
    setLine(this.upperHi, pts.shoulder, pts.elbow);
    setLine(this.fore, pts.elbow, pts.wrist);
    setLine(this.foreHi, pts.elbow, pts.wrist);
    setLine(this.hand, pts.wrist, pts.tip);
    const fl = fingerLines(pose);
    this.fingers.forEach((f, i) => setLine(f, fl[i].from, fl[i].to));
    setCircle(this.jShoulder, pts.shoulder);
    setCircle(this.jElbow, pts.elbow);
    setCircle(this.jWrist, pts.wrist);

    // turntable pointer: the direction of the base angle on the table
    setLine(this.pointer, project(0, pose.base, 0), project(64, pose.base, 0));
    const ground = groundPoint(pose);
    this.shadow.setAttribute("cx", ground.x.toFixed(1));
    this.shadow.setAttribute("cy", ground.y.toFixed(1));

    this.updateBoxes(state, pose, elapsed);
    this.updateTower(state.lights);
  }

  updateBoxes(state, pose, elapsed) {
    const conv = state.conveyor;
    if (this.conveyor && conv.enabled) {
      this.tableBox.setAttribute("display", "none");
      const { pick, drop } = this.conveyor;
      conv.slots.forEach((slot, i) => {
        const node = this.slotBoxes[i];
        if (slot.state === 0) { node.setAttribute("display", "none"); return; }
        node.removeAttribute("display");
        let c;
        if (slot.state === 1) c = { x: pick.x + (BELT.D_PICK - slot.pos), y: pick.y - BOX_LIFT };
        else if (slot.state === 2) c = carriedBoxCenter(pose);
        else if (slot.state === 3) c = { x: drop.x - slot.pos, y: drop.y - BOX_LIFT };
        else c = restingBoxCenter(slot.dropPose);              // fell to the floor where the gripper let go
        place(node, c);
      });
      // the belts always run: the stripes move one unit per belt step
      const right = (elapsed / BELT.R_DIV) % BELT.PITCH;
      const left = (elapsed / BELT.L_DIV) % BELT.PITCH;
      this.patterns.R.setAttribute("patternTransform", `translate(${(-right).toFixed(2)} 0)`);
      this.patterns.L.setAttribute("patternTransform", `translate(${(-left).toFixed(2)} 0)`);
      return;
    }
    this.slotBoxes.forEach((n) => n.setAttribute("display", "none"));
    const box = state.box;
    if (!box.present) {
      this.tableBox.setAttribute("display", "none");
      return;
    }
    this.tableBox.removeAttribute("display");
    const c = box.carried ? carriedBoxCenter(pose) : restingBoxCenter({ base: box.base, shoulder: box.shoulder, elbow: box.elbow });
    place(this.tableBox, c);
  }

  updateTower(lights) {
    const fault = lights.fault || lights.estop || Object.values(lights.limits).some(Boolean);
    const lamp = (node, on, color) => {
      node.setAttribute("fill", on ? color : "#2a3560");
      node.setAttribute("stroke", on ? "#ffffff" : "#3d5190");
      node.setAttribute("stroke-width", on ? 2 : 1);
      if (on) node.setAttribute("filter", "url(#glow)"); else node.removeAttribute("filter");
    };
    lamp(this.lamps.fault, fault, "#ff5470");
    lamp(this.lamps.buzzer, lights.buzzer, "#ffb703");
    lamp(this.lamps.run, lights.run, "#3ddc84");
    this.waves.forEach((w) => w.setAttribute("display", lights.buzzer ? "inline" : "none"));
  }
}
