// Conveyor numbers shared by the 2D and the 3D scene. They must be the same as in tb/main_tb.v (a test compares them).
export const BELT = { D_PICK: 260, EXIT: 260, R_DIV: 4, L_DIV: 16, PITCH: 20 };

// How far the tread of a belt has moved after `elapsed` clock cycles, as a texture offset (0 to 1 of one pitch).
// Boxes on both belts travel toward -x. The belt surface is a plane whose texture u axis points along +x, and a
// texture content moves toward -u when its offset grows, so the tread moves the same way as the boxes.
// (A test checks the u axis of the surface and the sign of this function.)
export function treadOffset(elapsed, cyclesPerUnit, pitch = BELT.PITCH) {
  return (elapsed / cyclesPerUnit / pitch) % 1;
}
