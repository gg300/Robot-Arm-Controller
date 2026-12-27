"""Run the Verilog simulation (tb/main_tb.v) for an assembled program and return the trace.

Used by the trace tests now and by the Flask server later. It only runs the simulator and
reads the file the simulator wrote. It never changes the trace.
"""
import json
import os
import subprocess

import toolchain

ROOT = toolchain.ROOT

# event codes understood by main_tb.v
EV_START = 1       # a0: 1 pressed, 0 released
EV_ESTOP = 2       # a0: 1 pressed, 0 released
EV_BOX = 3         # a0, a1, a2: base, shoulder, elbow angle of the box position
EV_CONVEYOR = 4    # a0, a1, a2: pick pose; switches the conveyor world on
EV_PLACE = 5       # a0, a1, a2: place pose (start of the left belt)


class SimulationError(Exception):
    """The simulation could not run or did not produce a trace. Message is for the user."""


class SimulationTimeout(SimulationError):
    """The simulator process ran longer than the allowed wall-clock time."""


def write_events(path, events):
    """events: list of (cycle, code, a0, a1, a2); shorter tuples are padded with zeros."""
    rows = []
    for ev in events:
        row = list(ev) + [0] * (5 - len(ev))
        if len(row) != 5 or any(not isinstance(v, int) for v in row):
            raise SimulationError("bad event %r" % (ev,))
        rows.append(row)
    rows.sort(key=lambda r: r[0])           # the testbench needs them in time order
    with open(path, "w") as f:
        for row in rows:
            f.write("%d %d %d %d %d\n" % tuple(row))


def run_simulation(hex_path, trace_path, events=None, name="program", max_cycles=200000,
                   max_snap=None, timeout=60, vcd_path=None):
    """Run main_tb on hex_path. Returns the trace as a dictionary (also written to trace_path)."""
    if not os.path.isfile(hex_path):
        raise SimulationError("program file not found: %s" % hex_path)
    try:
        exe = toolchain.compile_testbench("main_tb", os.path.join(ROOT, "tb", "main_tb.v"))
        vvp = toolchain.find_tool("vvp")
    except toolchain.ToolError as e:
        raise SimulationError(str(e))

    cmd = [vvp, exe, "+HEX=" + hex_path, "+TRACE=" + trace_path, "+NAME=" + name,
           "+MAXCYCLES=%d" % max_cycles]
    if max_snap is not None:
        cmd.append("+MAXSNAP=%d" % max_snap)
    if vcd_path:
        cmd.append("+VCD=" + vcd_path)
    if events:
        events_path = os.path.splitext(trace_path)[0] + ".events"
        write_events(events_path, events)
        cmd.append("+EVENTS=" + events_path)

    if os.path.exists(trace_path):
        os.remove(trace_path)               # never return a stale trace
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise SimulationTimeout("the simulation took longer than %s seconds and was stopped" % timeout)

    if r.returncode != 0 or not os.path.exists(trace_path):
        raise SimulationError("simulation failed:\n" + r.stdout + r.stderr)
    try:
        with open(trace_path) as f:
            return json.load(f)
    except ValueError as e:
        raise SimulationError("the simulator wrote an unreadable trace: %s" % e)
