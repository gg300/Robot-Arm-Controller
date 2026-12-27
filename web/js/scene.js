// Draws the arm scene (SVG). update() is called every animation frame with the state of the
// trace at the current cycle. All angles, the box and the fault state come from the trace.
// The only thing added here is visual smoothing: the drawn angle glides toward the traced angle.
import { GEOM, project, armPoints, fingerLines, groundPoint, carriedBoxCenter, restingBoxCenter, topViewPoint } from "./geometry.js";

const NS = "http://www.w3.org/2000/svg";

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

const TOP = { cx: 880, cy: 40, scale: 0.3, radius: 100 };   // the small top view in the corner

export class Scene {
  constructor(svg) {
    this.svg = svg;
    this.shown = null;                       // the pose that is drawn (glides toward the traced pose)
    this.build();
  }

  build() {
    const svg = this.svg;
    svg.innerHTML = "";
    const defs = el("defs", {}, svg);
    const grad = el("linearGradient", { id: "tableGrad", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el("stop", { offset: "0%", "stop-color": "#2a3a6b" }, grad);
    el("stop", { offset: "100%", "stop-color": "#17224a" }, grad);

    // table: the floor rectangle seen from the front and above
    const corner = (gx, gd) => `${GEOM.X0 + gx},${GEOM.Y0 + gd * GEOM.DEPTH}`;
    el("polygon", {
      points: [corner(-470, -110), corner(470, -110), corner(470, 330), corner(-470, 330)].join(" "),
      fill: "url(#tableGrad)", stroke: "#3d5190", "stroke-width": 2,
    }, svg);
    el("polygon", {
      points: [corner(-470, 330), corner(470, 330), `${GEOM.X0 + 470},${GEOM.Y0 + 330 * GEOM.DEPTH + 26}`, `${GEOM.X0 - 470},${GEOM.Y0 + 330 * GEOM.DEPTH + 26}`].join(" "),
      fill: "#0f1838",
    }, svg);

    this.zones = el("g", {}, svg);           // start and target markers, filled in by configure()

    // base: turntable with a pointer, and the column
    this.turntable = el("ellipse", { cx: GEOM.X0, cy: GEOM.Y0, rx: 74, ry: 28, fill: "#223363", stroke: "#4cc9f0", "stroke-width": 2 }, svg);
    this.pointer = el("line", { stroke: "#ffb703", "stroke-width": 5, "stroke-linecap": "round" }, svg);
    this.shadow = el("ellipse", { rx: 26, ry: 9, fill: "rgba(0,0,0,0.45)" }, svg);
    el("line", { x1: GEOM.X0, y1: GEOM.Y0, x2: GEOM.X0, y2: GEOM.Y0 - GEOM.H0, stroke: "#32457e", "stroke-width": 46, "stroke-linecap": "round" }, svg);
    el("line", { x1: GEOM.X0 - 10, y1: GEOM.Y0 - 8, x2: GEOM.X0 - 10, y2: GEOM.Y0 - GEOM.H0, stroke: "#4a62a8", "stroke-width": 10, "stroke-linecap": "round", opacity: 0.6 }, svg);

    // the box (drawn before the arm so that the fingers are in front of it)
    this.box = el("g", {}, svg);
    this.boxTop = el("rect", { x: -GEOM.BOX_W / 2, y: -GEOM.BOX_H / 2 - 7, width: GEOM.BOX_W, height: 12, rx: 3, fill: "#f4d58d" }, this.box);
    this.boxFront = el("rect", { x: -GEOM.BOX_W / 2, y: -GEOM.BOX_H / 2 + 3, width: GEOM.BOX_W, height: GEOM.BOX_H - 3, rx: 3, fill: "#c98f2e", stroke: "#fff3c4", "stroke-width": 2 }, this.box);
    el("line", { x1: -GEOM.BOX_W / 2, y1: -GEOM.BOX_H / 2 + 12, x2: GEOM.BOX_W / 2, y2: -GEOM.BOX_H / 2 + 12, stroke: "#8c5f14", "stroke-width": 2 }, this.box);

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

    // labels
    this.labelText = el("text", { x: 24, y: 40, fill: "#a9b8dc", "font-size": 22, "font-weight": 700 }, svg);

    // top view
    const tv = el("g", {}, svg);
    el("path", {
      d: `M ${TOP.cx - TOP.radius} ${TOP.cy} A ${TOP.radius} ${TOP.radius} 0 0 0 ${TOP.cx + TOP.radius} ${TOP.cy} Z`,
      fill: "rgba(20,32,70,0.9)", stroke: "#3d5190", "stroke-width": 2,
    }, tv);
    el("text", { x: TOP.cx, y: TOP.cy - 8, fill: "#a9b8dc", "font-size": 15, "text-anchor": "middle", "font-weight": 700 }, tv).textContent = "TOP VIEW";
    this.topArm = el("line", { x1: TOP.cx, y1: TOP.cy, stroke: "#4cc9f0", "stroke-width": 5, "stroke-linecap": "round" }, tv);
    this.topTarget = el("circle", { r: 11, fill: "none", stroke: "#3ddc84", "stroke-width": 3, "stroke-dasharray": "4 3" }, tv);
    this.topStart = el("circle", { r: 8, fill: "none", stroke: "#ffb703", "stroke-width": 2, "stroke-dasharray": "3 3" }, tv);
    this.topBox = el("rect", { width: 14, height: 14, rx: 2, fill: "#ffb703", stroke: "#fff", "stroke-width": 1.5 }, tv);
    this.topDot = el("circle", { cx: TOP.cx, cy: TOP.cy, r: 5, fill: "#fff" }, tv);
    this.tv = tv;
  }

  // draw the start position of the box and the target zone (from the scenario)
  configure(scenario) {
    this.zones.innerHTML = "";
    this.scenario = scenario;
    const mark = (pose, color, text, dy) => {
      const g = groundPoint({ ...pose, grip: 0 });
      el("ellipse", { cx: g.x, cy: g.y, rx: 46, ry: 17, fill: "none", stroke: color, "stroke-width": 3, "stroke-dasharray": "9 6" }, this.zones);
      const t = el("text", { x: g.x, y: g.y + dy, fill: color, "font-size": 17, "font-weight": 800, "text-anchor": "middle" }, this.zones);
      t.textContent = text;
    };
    if (scenario.target) mark(scenario.target, "#3ddc84", "TARGET", 36);
    if (scenario.box) mark(scenario.box, "#ffb703", "START", 36);

    const topPos = (pose) => topViewPoint({ ...pose, grip: 0 }, TOP.cx, TOP.cy, TOP.scale);
    const place = (node, pose, size) => {
      if (!pose) { node.setAttribute("display", "none"); return; }
      node.removeAttribute("display");
      const p = topPos(pose);
      if (node.tagName === "rect") { node.setAttribute("x", p.x - size); node.setAttribute("y", p.y - size); } else setCircle(node, p);
    };
    place(this.topTarget, scenario.target);
    place(this.topStart, scenario.box);
    this.shown = null;
  }

  setLabel(text) {
    this.labelText.textContent = text;
  }

  // state: TraceView.state(cycle). dt: seconds since the last frame. snap: draw the exact pose at once.
  update(state, dt, snap) {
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
    setCircle(this.shadow, { x: ground.x, y: ground.y });
    this.shadow.setAttribute("cx", ground.x.toFixed(1));
    this.shadow.setAttribute("cy", ground.y.toFixed(1));

    // box
    const box = state.box;
    if (!box.present) {
      this.box.setAttribute("display", "none");
    } else {
      this.box.removeAttribute("display");
      const c = box.carried ? carriedBoxCenter(pose)
                            : restingBoxCenter({ base: box.base, shoulder: box.shoulder, elbow: box.elbow });
      this.box.setAttribute("transform", `translate(${c.x.toFixed(1)} ${c.y.toFixed(1)})`);
    }

    // top view
    const tip = topViewPoint(pose, TOP.cx, TOP.cy, TOP.scale);
    this.topArm.setAttribute("x2", tip.x.toFixed(1));
    this.topArm.setAttribute("y2", tip.y.toFixed(1));
    if (box.present) {
      const bp = box.carried ? tip : topViewPoint({ ...box, grip: 0 }, TOP.cx, TOP.cy, TOP.scale);
      this.topBox.removeAttribute("display");
      this.topBox.setAttribute("x", (bp.x - 7).toFixed(1));
      this.topBox.setAttribute("y", (bp.y - 7).toFixed(1));
    } else {
      this.topBox.setAttribute("display", "none");
    }
  }
}
