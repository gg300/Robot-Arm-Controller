"""Scenarios: what the browser sends to the server, and how it becomes a simulation run.

A scenario is a dictionary (JSON from the browser):

    {
      "name": "my run",
      "waypoints": [ {"base": 45, "shoulder": 60, "elbow": 90, "grip": 0, "pause": 5}, ... ],
      "loop": false,                      # run the table again after it ends
      "home": {"base": 90, "shoulder": 90, "elbow": 90, "grip": 0},     (optional)
      "motion_div": 4,                    # clock cycles per degree of joint motion (optional)
      "hw_range": [0, 180],               # hardware safe range written to the peripheral (optional)
      "sw_range": [0, 180],               # range the firmware checks before every move (optional)
      "box": {"base": 45, "shoulder": 100, "elbow": 60},     # where the box sits (optional, table demo)
      "conveyor": {"pick": {"base": 45, "shoulder": 100, "elbow": 60},     # conveyor demo (optional): the arm takes
                   "place": {"base": 135, "shoulder": 100, "elbow": 60}},  # boxes from the right belt to the left belt
      "target": {"base": 135, "shoulder": 100, "elbow": 60}, # target zone, only used to judge the result (optional)
      "events": [ {"cycle": 2000, "type": "start"}, {"cycle": 5000, "type": "estop"},
                  {"cycle": 6000, "type": "release"} ],
      "max_cycles": 200000
    }

Event types: "start" (button pressed for "duration" cycles, default 200),
             "estop" (emergency stop button pressed), "release" (emergency stop button released).

The server never computes arm positions. This module only checks the numbers, writes them into
the firmware's data area (memory image) and builds the event list for the testbench.
"""
import os

import assembler
import simulate

ROOT = simulate.ROOT
FIRMWARE = os.path.join(ROOT, "firmware", "arm.asm")

# memory addresses of the firmware data area (must match firmware/arm.asm)
ADDR_LOOP, ADDR_DIV = 256, 257
ADDR_HW_MIN, ADDR_HW_MAX, ADDR_SW_MIN, ADDR_SW_MAX = 258, 259, 260, 261
ADDR_HOME = 272
ADDR_TABLE = 280
ENTRY_WORDS = 5
END_MARKER = 0xFFFF
TABLE_LAST = 447                        # last word of the data area

MAX_WAYPOINTS = 32                      # 32 entries of 5 words + the marker end at word 440, inside the data area
assert ADDR_TABLE + MAX_WAYPOINTS * ENTRY_WORDS <= TABLE_LAST
ANGLE_LIMIT = 360                       # the firmware, not the server, rejects unsafe angles
MAX_PAUSE = 1000
MAX_EVENTS = 100
MAX_CYCLES_LIMIT = 500000
DEFAULT_START_PRESS = 200

DEFAULT_HOME = {"base": 90, "shoulder": 30, "elbow": 90, "grip": 0}
DEFAULT_BOX = {"base": 45, "shoulder": 100, "elbow": 60}
DEFAULT_TARGET = {"base": 135, "shoulder": 100, "elbow": 60}      # where the box should end up
CONVEYOR_PICK = {"base": 45, "shoulder": 100, "elbow": 60}        # end of the right belt
CONVEYOR_PLACE = {"base": 135, "shoulder": 100, "elbow": 60}      # start of the left belt
CONVEYOR_HOME = {"base": 90, "shoulder": 75, "elbow": 105, "grip": 0}   # park position of the conveyor demo
DEFAULT_WAYPOINTS = [
    {"base": 45,  "shoulder": 60,  "elbow": 90, "grip": 0,  "pause": 5},
    {"base": 45,  "shoulder": 100, "elbow": 60, "grip": 0,  "pause": 5},
    {"base": 45,  "shoulder": 100, "elbow": 60, "grip": 60, "pause": 10},
    {"base": 45,  "shoulder": 60,  "elbow": 90, "grip": 60, "pause": 5},
    {"base": 135, "shoulder": 60,  "elbow": 90, "grip": 60, "pause": 5},
    {"base": 135, "shoulder": 100, "elbow": 60, "grip": 60, "pause": 5},
    {"base": 135, "shoulder": 100, "elbow": 60, "grip": 0,  "pause": 10},
    {"base": 135, "shoulder": 60,  "elbow": 90, "grip": 0,  "pause": 5},
]


# The conveyor demo: take a box from the right belt, put it on the left belt, again and again.
# Five waypoints. The firmware repeats them because "loop" is on.
CONVEYOR_WAYPOINTS = [
    {"base": 45,  "shoulder": 100, "elbow": 60, "grip": 0,  "pause": 0},    # above the box at the end of the right belt
    {"base": 45,  "shoulder": 100, "elbow": 60, "grip": 60, "pause": 4},    # close the gripper: the box is taken
    {"base": 135, "shoulder": 60,  "elbow": 90, "grip": 60, "pause": 0},    # lift and swing to the left
    {"base": 135, "shoulder": 100, "elbow": 60, "grip": 60, "pause": 0},    # lower to the left belt
    {"base": 135, "shoulder": 100, "elbow": 60, "grip": 0,  "pause": 4},    # open: the box lands on the left belt
]


class ScenarioError(Exception):
    """The scenario is not valid. .problems is a list of readable messages."""

    def __init__(self, problems):
        self.problems = list(problems)
        super().__init__("; ".join(self.problems))


def default_scenario():
    """The default pick-and-place scenario (the browser's reset button uses the same data)."""
    return {
        "name": "pick and place",
        "waypoints": [dict(w) for w in DEFAULT_WAYPOINTS],
        "loop": False,
        "home": dict(DEFAULT_HOME),
        "motion_div": 4,
        "hw_range": [0, 180],
        "sw_range": [0, 180],
        "box": dict(DEFAULT_BOX),
        "target": dict(DEFAULT_TARGET),
        "conveyor": None,
        "events": [{"cycle": 2000, "type": "start"}],
        "max_cycles": 100000,
    }


def demo_scenario():
    """The conveyor demo shown by the web page: boxes arrive on the right belt, the arm moves each one to the
    left belt, forever (the firmware loops). The simulation runs a few rounds and the page repeats one round."""
    return {
        "name": "conveyor",
        "waypoints": [dict(w) for w in CONVEYOR_WAYPOINTS],
        "loop": True,
        "home": dict(CONVEYOR_HOME),   # a low park position: the arm points toward the viewer without towering over the scene
        "motion_div": 12,
        "hw_range": [0, 180],
        "sw_range": [0, 180],
        "box": None,
        "target": None,
        "conveyor": {"pick": dict(CONVEYOR_PICK), "place": dict(CONVEYOR_PLACE)},
        "events": [{"cycle": 2600, "type": "start"}],
        "max_cycles": 28000,
    }


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def validate(scenario):
    """Check the scenario and return a cleaned copy with all defaults filled in.
    Raises ScenarioError listing every problem found."""
    problems = []
    if not isinstance(scenario, dict):
        raise ScenarioError(["the scenario must be a JSON object"])
    d = default_scenario()

    def get_int(container, key, label, low, high, default):
        v = container.get(key, default)
        if not _is_int(v):
            problems.append("%s must be a whole number" % label)
            return default
        if not (low <= v <= high):
            problems.append("%s = %d is outside %d..%d" % (label, v, low, high))
        return v

    out = {"name": str(scenario.get("name", "scenario"))[:60]}
    out["name"] = "".join(ch for ch in out["name"] if ch.isalnum() or ch in " _-.") or "scenario"

    # ---- waypoints ----
    wps = scenario.get("waypoints", d["waypoints"])
    out["waypoints"] = []
    if not isinstance(wps, list):
        problems.append("waypoints must be a list")
        wps = []
    if len(wps) > MAX_WAYPOINTS:
        problems.append("%d waypoints is too many (maximum %d)" % (len(wps), MAX_WAYPOINTS))
    for i, w in enumerate(wps[:MAX_WAYPOINTS + 1], start=1):
        if not isinstance(w, dict):
            problems.append("waypoint %d must be an object" % i)
            continue
        row = {}
        for key in ("base", "shoulder", "elbow", "grip"):
            row[key] = get_int(w, key, "waypoint %d %s" % (i, key), -ANGLE_LIMIT, ANGLE_LIMIT, 0)
        row["pause"] = get_int(w, "pause", "waypoint %d pause" % i, 0, MAX_PAUSE, 0)
        out["waypoints"].append(row)

    # ---- single values ----
    out["loop"] = bool(scenario.get("loop", False))
    home = scenario.get("home", d["home"])
    out["home"] = {}
    for key in ("base", "shoulder", "elbow", "grip"):
        out["home"][key] = get_int(home if isinstance(home, dict) else {}, key, "home %s" % key,
                                   -ANGLE_LIMIT, ANGLE_LIMIT, DEFAULT_HOME[key])
    out["motion_div"] = get_int(scenario, "motion_div", "motion_div", 1, 1000, 4)
    out["max_cycles"] = get_int(scenario, "max_cycles", "max_cycles", 1000, MAX_CYCLES_LIMIT, 200000)

    for key in ("hw_range", "sw_range"):
        rng = scenario.get(key, d[key])
        if (not isinstance(rng, (list, tuple)) or len(rng) != 2 or not all(_is_int(v) for v in rng)
                or not (0 <= rng[0] <= rng[1] <= 255)):
            problems.append("%s must be [min, max] with 0 <= min <= max <= 255" % key)
            rng = d[key]
        out[key] = [int(rng[0]), int(rng[1])]

    # ---- box ----
    box = scenario.get("box", d["box"])
    if box is None:
        out["box"] = None
    else:
        out["box"] = {}
        for key in ("base", "shoulder", "elbow"):
            out["box"][key] = get_int(box if isinstance(box, dict) else {}, key, "box %s" % key, 0, 180,
                                      DEFAULT_BOX[key])

    # ---- conveyor world (the pick pose is the end of the right belt, the place pose the start of the left belt) ----
    conveyor = scenario.get("conveyor", None)
    if conveyor is None:
        out["conveyor"] = None
    else:
        out["conveyor"] = {}
        for part, defaults in (("pick", CONVEYOR_PICK), ("place", CONVEYOR_PLACE)):
            pose = conveyor.get(part, defaults) if isinstance(conveyor, dict) else defaults
            out["conveyor"][part] = {}
            for key in ("base", "shoulder", "elbow"):
                out["conveyor"][part][key] = get_int(pose if isinstance(pose, dict) else {}, key,
                                                     "conveyor %s %s" % (part, key), 0, 180, defaults[key])

    # ---- target zone (not used by the simulation, the page compares the final box position with it) ----
    target = scenario.get("target", d["target"])
    if target is None:
        out["target"] = None
    else:
        out["target"] = {}
        for key in ("base", "shoulder", "elbow"):
            out["target"][key] = get_int(target if isinstance(target, dict) else {}, key, "target %s" % key, 0, 180,
                                         DEFAULT_TARGET[key])

    # ---- events ----
    events = scenario.get("events", d["events"])
    out["events"] = []
    if not isinstance(events, list):
        problems.append("events must be a list")
        events = []
    if len(events) > MAX_EVENTS:
        problems.append("%d events is too many (maximum %d)" % (len(events), MAX_EVENTS))
    for i, ev in enumerate(events[:MAX_EVENTS], start=1):
        if not isinstance(ev, dict):
            problems.append("event %d must be an object" % i)
            continue
        kind = ev.get("type")
        if kind not in ("start", "estop", "release"):
            problems.append("event %d has an unknown type %r (use start, estop or release)" % (i, kind))
            continue
        cycle = get_int(ev, "cycle", "event %d cycle" % i, 0, out["max_cycles"], 0)
        row = {"cycle": cycle, "type": kind}
        if kind == "start":
            row["duration"] = get_int(ev, "duration", "event %d duration" % i, 1, 100000, DEFAULT_START_PRESS)
        out["events"].append(row)
    out["events"].sort(key=lambda e: e["cycle"])

    if problems:
        raise ScenarioError(problems)
    return out


def simulator_events(scenario):
    """Convert a validated scenario to the (cycle, code, a0, a1, a2) tuples of the testbench."""
    evs = []
    if scenario.get("conveyor"):
        p, q = scenario["conveyor"]["pick"], scenario["conveyor"]["place"]
        evs.append((0, simulate.EV_CONVEYOR, p["base"], p["shoulder"], p["elbow"]))
        evs.append((0, simulate.EV_PLACE, q["base"], q["shoulder"], q["elbow"]))
    if scenario["box"] is not None:
        b = scenario["box"]
        evs.append((0, simulate.EV_BOX, b["base"], b["shoulder"], b["elbow"]))
    for e in scenario["events"]:
        if e["type"] == "start":
            evs.append((e["cycle"], simulate.EV_START, 1))
            evs.append((e["cycle"] + e["duration"], simulate.EV_START, 0))
        elif e["type"] == "estop":
            evs.append((e["cycle"], simulate.EV_ESTOP, 1))
        else:
            evs.append((e["cycle"], simulate.EV_ESTOP, 0))
    return evs


def _word(value):
    return value & 0xFFFF               # negative angles become 16-bit two's complement


def firmware_assembly():
    """Assemble the firmware. Returns the Assembler object (words, listing, map)."""
    with open(FIRMWARE) as f:
        asm = assembler.assemble_text(f.read())
    if asm.errors:
        raise ScenarioError(["firmware does not assemble: line %d: %s" % e for e in asm.errors[:3]])
    return asm


def build_image(scenario, firmware_words):
    """Return the memory image: the firmware plus this scenario's data. Input must be validated."""
    words = dict(firmware_words)
    for addr in range(ADDR_TABLE, TABLE_LAST + 1):
        words[addr] = 0
    words[ADDR_LOOP] = 1 if scenario["loop"] else 0
    words[ADDR_DIV] = scenario["motion_div"]
    words[ADDR_HW_MIN], words[ADDR_HW_MAX] = scenario["hw_range"]
    words[ADDR_SW_MIN], words[ADDR_SW_MAX] = scenario["sw_range"]
    h = scenario["home"]
    for i, key in enumerate(("base", "shoulder", "elbow", "grip")):
        words[ADDR_HOME + i] = _word(h[key])
    words[ADDR_HOME + 4] = 0
    addr = ADDR_TABLE
    for w in scenario["waypoints"]:
        for key in ("base", "shoulder", "elbow", "grip", "pause"):
            words[addr] = _word(w[key])
            addr += 1
    words[addr] = END_MARKER
    return words


def image_to_hex(words):
    top = max(words)
    return "".join("%04X\n" % words.get(a, 0) for a in range(top + 1))


def run_clean(clean, asm, workdir, name=None, timeout=60):
    """Run a validated scenario with an assembled firmware. Returns the trace."""
    image = build_image(clean, asm.words)
    base = name or "run"
    hex_path = os.path.join(workdir, base + ".hex")
    with open(hex_path, "w") as f:
        f.write(image_to_hex(image))
    return simulate.run_simulation(hex_path, os.path.join(workdir, base + ".json"),
                                   events=simulator_events(clean), name=clean["name"].replace(" ", "_"),
                                   max_cycles=clean["max_cycles"], timeout=timeout)


def run_scenario(scenario, workdir, name=None, timeout=60):
    """Validate, build the image, run the simulation. Returns (trace, assembler, clean_scenario)."""
    clean = validate(scenario)
    asm = firmware_assembly()
    return run_clean(clean, asm, workdir, name, timeout), asm, clean
