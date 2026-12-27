// How the arm is DRAWN. This file turns joint angles (which come from the trace) into screen points.
// It does not decide where the arm is. It only draws the angles the Verilog simulation reported.
//
// View: we look at the arm from the front, slightly from above.
//   * base angle  (0..180): the direction the arm points in on the table.
//                           0 = to the right, 90 = toward the viewer, 180 = to the left
//   * shoulder    (0..180): angle of the upper arm measured from straight up, leaning forward
//   * elbow       (0..180): 90 = forearm continues straight, smaller = bent forward and down
//   * grip        (0..60) : 0 = open, 60 = closed
//
// A point in the arm plane has a reach r (distance from the base column) and a height h.
// project(r, base, h) turns it into x and y on the screen.

export const GEOM = {
  L1: 140,        // upper arm length
  L2: 120,        // forearm length
  L3: 48,         // gripper length
  H0: 135,        // height of the shoulder joint above the table
  X0: 500,        // screen position of the base column on the table
  Y0: 400,
  DEPTH: 0.38,    // how much a step toward the viewer moves a point down the screen
  BOX_W: 34,
  BOX_H: 30,
};

const rad = (deg) => (deg * Math.PI) / 180;

export function project(r, base, h) {
  const b = rad(base);
  return {
    x: GEOM.X0 + r * Math.cos(b),
    y: GEOM.Y0 - h + r * Math.sin(b) * GEOM.DEPTH,
  };
}

// Joint positions in the arm plane as {r, h}.
export function planePoints(shoulder, elbow) {
  const t1 = rad(shoulder);
  const t2 = rad(shoulder + 90 - elbow);        // direction of the forearm and the gripper
  const p0 = { r: 0, h: GEOM.H0 };
  const p1 = { r: p0.r + GEOM.L1 * Math.sin(t1), h: p0.h + GEOM.L1 * Math.cos(t1) };
  const p2 = { r: p1.r + GEOM.L2 * Math.sin(t2), h: p1.h + GEOM.L2 * Math.cos(t2) };
  const p3 = { r: p2.r + GEOM.L3 * Math.sin(t2), h: p2.h + GEOM.L3 * Math.cos(t2) };
  return { p0, p1, p2, p3, t2 };
}

// Screen points of every joint for a pose {base, shoulder, elbow, grip}.
export function armPoints(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  const pt = (p) => project(p.r, pose.base, p.h);
  return { shoulder: pt(pl.p0), elbow: pt(pl.p1), wrist: pt(pl.p2), tip: pt(pl.p3), plane: pl };
}

// Two gripper fingers. They sit on both sides of the arm plane. The gap is wide when the
// gripper is open (grip 0) and just wider than the box when it is closed (grip 60).
export function fingerLines(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  const gap = 56 - 0.45 * Math.max(0, Math.min(60, pose.grip));     // 56 open, 29 closed
  const b = rad(pose.base);
  const side = (sign) => {
    // the sideways direction on the table is perpendicular to the arm direction
    const dx = -Math.sin(b) * (gap / 2) * sign;
    const dy = Math.cos(b) * (gap / 2) * sign * GEOM.DEPTH;
    const from = project(pl.p2.r, pose.base, pl.p2.h);
    const to = project(pl.p3.r, pose.base, pl.p3.h);
    return { from: { x: from.x + dx, y: from.y + dy }, to: { x: to.x + dx, y: to.y + dy } };
  };
  return [side(1), side(-1)];
}

// The point on the table directly below the gripper tip for a pose (where a box dropped there lands).
export function groundPoint(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  return project(pl.p3.r, pose.base, 0);
}

// Centre of the box when the gripper carries it (the gripper tip, a little lower).
export function carriedBoxCenter(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  return project(pl.p3.r, pose.base, pl.p3.h + 10);
}

// Centre of a box lying on the table below a pose.
export function restingBoxCenter(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  return project(pl.p3.r, pose.base, GEOM.BOX_H / 2);
}

// Top view (small map in the corner): a point of the table seen from above.
export function topViewPoint(pose, cx, cy, scale) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  const b = rad(pose.base);
  return { x: cx + pl.p3.r * Math.cos(b) * scale, y: cy + pl.p3.r * Math.sin(b) * scale };
}
