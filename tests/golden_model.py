"""Golden model: a short Python prediction of what the arm must do for a scenario.

It knows nothing about the processor. It only applies the rules from the firmware description:

  * the firmware first goes home and reports progress 0
  * for each waypoint it checks the four angles against the software safe range
    (an unsafe waypoint is rejected, nothing of it is sent) and reports progress n when done
  * at the end it goes home again and reports 0
  * the box is picked up when the gripper closes (60) with the arm at the box position (+-2 degrees)
    and dropped when the gripper opens

It is used for checking only (tests/test_scenarios.py). The demo never uses it.
It predicts fault-free runs and runs ended by the software safety check.
"""

GRIP_CLOSED = 60
BOX_TOLERANCE = 2


def pose(w):
    return (w["base"], w["shoulder"], w["elbow"], w["grip"])


def is_safe(w, sw_range):
    low, high = sw_range
    # negative angles are 16-bit two's complement numbers, so unsigned they are huge: unsafe
    return all(low <= (w[k] & 0xFFFF) <= high for k in ("base", "shoulder", "elbow", "grip"))


def predict(scenario):
    """scenario must be a validated scenario (tools/scenario.validate).

    Returns {"result", "progress": [codes], "poses": [pose after each progress], "final": pose,
             "box": (base, shoulder, elbow) or None, "box_events": [("pick"|"place", move index)]}.
    Only valid when the scenario has no emergency stop and no hardware limit fault."""
    home = pose(scenario["home"])
    moves = [("home", home)]
    result = "completed"
    for n, w in enumerate(scenario["waypoints"], start=1):
        if not is_safe(w, scenario["sw_range"]):
            result = "rejected"
            break
        moves.append((n, pose(w)))
    if result == "completed":
        moves.append(("home", home))

    progress = [0 if tag == "home" else tag for tag, _ in moves]
    poses = [p for _, p in moves]
    final = poses[-1]

    # box model, applied at the settled pose of every move
    box = None
    if scenario["box"]:
        b = scenario["box"]
        box = [b["base"], b["shoulder"], b["elbow"]]
    carried = False
    box_events = []
    for index, (_tag, p) in enumerate(moves):
        if box is None:
            break
        near = all(abs(p[i] - box[i]) <= BOX_TOLERANCE for i in range(3))
        if carried:
            box = list(p[:3])
            if p[3] < GRIP_CLOSED:
                carried = False
                box_events.append(("place", index))
        elif near and p[3] == GRIP_CLOSED:
            carried = True
            box_events.append(("pick", index))

    return {"result": result, "progress": progress, "poses": poses, "final": final,
            "box": tuple(box) if box else None, "box_events": box_events}
