// Kinematics of the arm in 3D, and where things stand on the floor. Only draws the angles that the trace gives.
// It reuses planePoints() of geometry.js, so the 3D arm has exactly the same reach and angles as the 2D drawing.
//
// World axes: x to the right, y up, z toward the viewer. The arm points in the direction (cos base, 0, sin base):
// base 0 = to the right, 90 = toward the viewer, 180 = to the left.
import { GEOM, planePoints } from "./geometry.js";

export const ARM = {
  L1: GEOM.L1,                 // upper arm
  L2: GEOM.L2,                 // forearm
  L3: GEOM.L3,                 // gripper
  H0: GEOM.H0,                 // height of the shoulder axis above the top of the plinth
  PLINTH: 36,                  // height of the platform the arm stands on, which is also the top of the belts
  BOX_W: GEOM.BOX_W,
  BOX_H: GEOM.BOX_H,
};

const rad = (deg) => (deg * Math.PI) / 180;

// Point of the arm plane (reach r, height h above the plinth) as a world position
export function worldPoint(r, h, baseDeg) {
  const b = rad(baseDeg);
  return { x: r * Math.cos(b), y: ARM.PLINTH + h, z: r * Math.sin(b) };
}

// Everything the 3D arm needs for a pose {base, shoulder, elbow, grip}
export function fk3d(pose) {
  const pl = planePoints(pose.shoulder, pose.elbow);
  const grip = Math.max(0, Math.min(60, pose.grip));
  return {
    yaw: -rad(pose.base),                          // rotation about the y axis that turns +x toward the arm direction
    shoulderAngle: -rad(pose.shoulder),            // rotation about z of the upper arm (leans toward +x' = forward)
    elbowAngle: -rad(90 - pose.elbow),             // rotation of the forearm relative to the upper arm
    gap: 56 - 0.45 * grip,                         // distance between the gripper fingers (56 open, 29 closed)
    shoulder: worldPoint(pl.p0.r, pl.p0.h, pose.base),
    elbow: worldPoint(pl.p1.r, pl.p1.h, pose.base),
    wrist: worldPoint(pl.p2.r, pl.p2.h, pose.base),
    tip: worldPoint(pl.p3.r, pl.p3.h, pose.base),
    reach: pl.p3.r,
  };
}

// Centre of a box held by the gripper (the gripper tip, a little lower), and of a box that lies on a surface
export function carriedBox(pose) {
  const k = fk3d(pose);
  return { x: k.tip.x, y: k.tip.y + 12, z: k.tip.z };      // at the pick pose the tip is 2.7 above the belt, a box is 15 tall
}

export function boxOnSurface(x, z, surfaceY) {
  return { x, y: surfaceY + ARM.BOX_H / 2, z };
}

// Ground position (on the floor plan) of the gripper tip for a pose
export function groundPoint3d(pose) {
  const k = fk3d({ ...pose, grip: 0 });
  return { x: k.tip.x, z: k.tip.z };
}

// Where the two belts are. The right belt ends (stop) below the pick pose, the left belt starts below the place pose.
export function beltLayout(conveyor, dPick = 260, exitLength = 260) {
  const pick = groundPoint3d(conveyor.pick);
  const place = groundPoint3d(conveyor.place);
  return {
    pick, place, dPick, exitLength,
    right: { x0: pick.x - 40, x1: pick.x + dPick + 44, z: pick.z },       // boxes enter at the far right end
    left: { x0: place.x - exitLength - 44, x1: place.x + 40, z: place.z }, // boxes leave at the far left end
  };
}

// position along the belts of a box in a conveyor slot (state 1: right belt, 3: left belt), see tb/main_tb.v
export function slotPosition(layout, state, pos) {
  if (state === 1) return boxOnSurface(layout.pick.x + (layout.dPick - pos), layout.pick.z, ARM.PLINTH);
  return boxOnSurface(layout.place.x - pos, layout.place.z, ARM.PLINTH);
}
