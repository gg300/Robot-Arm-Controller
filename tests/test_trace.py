#!/usr/bin/env python3
"""Tests for the main testbench and the trace it writes (tb/main_tb.v).

Each test assembles a small program, runs it through the whole simulation with some
external events, and checks the trace: structure, timing, and the behaviour it records.
"""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import assembler  # noqa: E402
import simulate   # noqa: E402

HEADER = """
.equ TGT_BASE, 448
.equ TGT_SHOULDER, 449
.equ TGT_ELBOW, 450
.equ TGT_GRIP, 451
.equ STATUS, 456
.equ CONTROL, 457
.equ INPUT, 458
.equ TIMER_DIV, 460
.equ SIM_RESULT, 510
"""

# set divider = 1 (fast) and enable the motors
FAST_START = """
        MOVI 1
        MOVR X
        ST X, TIMER_DIV
        ST X, CONTROL
"""

WAIT_ROUTINE = """
WAITM:  LD Y, STATUS
        MOV Y
        ANDI 1
        BZ WRET
        BR WAITM
WRET:   RET
"""


class TraceTestCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.dir.cleanup()

    def run_program(self, source, events=None, name="t", **kw):
        asm = assembler.assemble_text(HEADER + source)
        self.assertEqual(asm.errors, [], asm.errors)
        hex_path = os.path.join(self.dir.name, name + ".hex")
        with open(hex_path, "w") as f:
            f.write(asm.hex_text())
        trace_path = os.path.join(self.dir.name, name + ".json")
        return simulate.run_simulation(hex_path, trace_path, events=events, name=name, **kw)

    @staticmethod
    def changes(trace, signal):
        return [(e["c"], e["v"]) for e in trace["events"] if e["s"] == signal]


class StructureTests(TraceTestCase):
    def setUp(self):
        super().setUp()
        self.t = self.run_program(FAST_START + """
        MOVI 30
        MOVR X
        ST X, TGT_BASE
        CALL WAITM
        HALT
""" + WAIT_ROUTINE, name="move30")

    def test_header(self):
        h = self.t["header"]
        self.assertEqual(h["program"], "move30")
        self.assertEqual(h["clock_period_ns"], 10)
        self.assertEqual(h["result"], "completed")
        self.assertEqual(h["total_cycles"], self.t["summary"]["total_cycles"])
        self.assertEqual(h["events_dropped"], 0)
        self.assertEqual(h["snapshots_dropped"], 0)

    def test_final_position(self):
        self.assertEqual(self.t["summary"]["final"]["base"], 30)

    def test_every_signal_has_an_initial_value_at_cycle_zero(self):
        first = {}
        for e in self.t["events"]:
            first.setdefault(e["s"], e["c"])
        for name in ("base", "shoulder", "elbow", "grip", "led_run", "led_fault", "buzzer",
                     "motor_en", "limit_base", "holding", "estop_latched", "moving", "box_present"):
            self.assertEqual(first.get(name), 0, name)

    def test_events_are_in_time_order(self):
        cycles = [e["c"] for e in self.t["events"]]
        self.assertEqual(cycles, sorted(cycles))

    def test_base_moves_one_degree_at_a_time(self):
        values = [v for _, v in self.changes(self.t, "base")]
        self.assertEqual(values, list(range(0, 31)))

    def test_one_snapshot_per_instruction(self):
        snaps = self.t["snapshots"]
        self.assertEqual(len(snaps), self.t["header"]["instructions"])
        # every normal instruction takes 4 cycles, so snapshots are 4 cycles apart (HALT after 3)
        gaps = {b["c"] - a["c"] for a, b in zip(snaps, snaps[1:-1])}
        self.assertEqual(gaps, {4})
        self.assertEqual(snaps[-1]["c"] - snaps[-2]["c"], 3)

    def test_snapshot_content(self):
        s = self.t["snapshots"]
        self.assertEqual(s[0]["pc"], 0)
        self.assertEqual(s[0]["op"], "MOVI 1")
        self.assertEqual(s[0]["a"], 1)
        self.assertEqual(s[0]["sp"], 1024)
        self.assertEqual(s[0]["f"], "----")
        self.assertEqual(s[1]["op"], "MOVR X")
        self.assertEqual(s[1]["x"], 1)
        self.assertEqual(s[-1]["op"], "HALT")
        # after a taken CALL the next pc is the subroutine and the stack pointer moved down
        call = next(x for x in s if x["op"].startswith("CALL"))
        self.assertEqual(call["sp"], 1023)
        self.assertNotEqual(call["npc"], call["pc"] + 1)

    def test_summary_instruction_count_matches(self):
        self.assertEqual(self.t["summary"]["instructions"], len(self.t["snapshots"]))


class ExternalEventTests(TraceTestCase):
    def test_start_button_gates_the_firmware(self):
        src = """
WAITS:  LD X, INPUT
        MOV X
        ANDI 1
        BZ WAITS
""" + FAST_START + """
        MOVI 20
        MOVR X
        ST X, TGT_BASE
        CALL WAITM
        HALT
""" + WAIT_ROUTINE
        t = self.run_program(src, events=[(300, simulate.EV_START, 1)])
        start = [c for c, v in self.changes(t, "start_btn") if v == 1]
        self.assertEqual(start, [300])
        base = self.changes(t, "base")
        self.assertGreater(base[1][0], 300, "the base must not move before the start button")
        self.assertEqual(t["summary"]["final"]["base"], 20)

    def test_emergency_stop_freezes_the_arm_immediately(self):
        src = """
        MOVI 8
        MOVR X
        ST X, TIMER_DIV
        MOVI 1
        MOVR X
        ST X, CONTROL
        MOVI 100
        MOVR X
        ST X, TGT_BASE
        CALL WAITM
        HALT
""" + WAIT_ROUTINE
        t = self.run_program(src, events=[(300, simulate.EV_ESTOP, 1)])
        pressed = [c for c, v in self.changes(t, "estop_btn") if v == 1]
        self.assertEqual(pressed, [300])
        # no base movement after the press, and the arm stopped before the target
        self.assertTrue(all(c <= 300 for c, _ in self.changes(t, "base")))
        final = t["summary"]["final"]["base"]
        self.assertTrue(0 < final < 100, final)
        # the hardware latches the stop and switches the motors off by itself
        self.assertEqual(self.changes(t, "estop_latched")[-1][1], 1)
        motor = self.changes(t, "motor_en")
        self.assertEqual(motor[-1][1], 0)
        self.assertLessEqual(motor[-1][0], 302)

    def test_box_pick_and_place(self):
        src = FAST_START + """
        MOVI 40
        MOVR X
        ST X, TGT_BASE
        MOVI 50
        MOVR X
        ST X, TGT_SHOULDER
        MOVI 60
        MOVR X
        ST X, TGT_ELBOW
        CALL WAITM
        ST X, TGT_GRIP          ; X = 60 = gripper closed
        CALL WAITM
        LD Y, STATUS            ; Y bit 5 = holding the box
        MOVI 100
        MOVR X
        ST X, TGT_BASE
        CALL WAITM
        MOVI 0
        MOVR X
        ST X, TGT_GRIP          ; open: the box is dropped
        CALL WAITM
        HALT
""" + WAIT_ROUTINE
        t = self.run_program(src, events=[(0, simulate.EV_BOX, 40, 50, 60)])
        carried = self.changes(t, "box_carried")
        self.assertEqual([v for _, v in carried], [0, 1, 0])
        holding = self.changes(t, "holding")
        self.assertEqual([v for _, v in holding], [0, 1, 0])
        # the firmware really saw the object sensor in STATUS bit 5 (value 32)
        self.assertTrue(any(s["op"] == "LD Y, 456" and s["y"] & 32 for s in t["snapshots"]))
        self.assertEqual(t["summary"]["box"], {"present": 1, "carried": 0, "base": 100,
                                               "shoulder": 50, "elbow": 60})

    def test_box_missed_when_the_arm_is_in_the_wrong_place(self):
        src = FAST_START + """
        MOVI 60
        MOVR X
        ST X, TGT_ELBOW
        MOVI 40
        ST X, TGT_BASE          ; X is still 60 here, base goes to 60 (box is at 40)
        MOVI 50
        MOVR X
        ST X, TGT_SHOULDER
        CALL WAITM
        MOVI 60
        MOVR X
        ST X, TGT_GRIP
        CALL WAITM
        HALT
""" + WAIT_ROUTINE
        t = self.run_program(src, events=[(0, simulate.EV_BOX, 40, 50, 60)])
        self.assertEqual([v for _, v in self.changes(t, "box_carried")], [0])
        self.assertEqual([v for _, v in self.changes(t, "holding")], [0])
        self.assertEqual(t["summary"]["box"]["base"], 40)


class EndConditionTests(TraceTestCase):
    def test_timeout(self):
        t = self.run_program("LOOP: BR LOOP", max_cycles=500)
        self.assertEqual(t["header"]["result"], "timeout")
        self.assertEqual(t["header"]["total_cycles"], 500)

    def test_illegal_opcode(self):
        t = self.run_program(".word 0xFFFF")
        self.assertEqual(t["header"]["result"], "illegal")

    def test_firmware_result_port(self):
        t = self.run_program("""
        MOVI 2
        MOVR X
        ST X, SIM_RESULT
        LOOP: BR LOOP
""")
        self.assertEqual(t["header"]["result"], "rejected")
        self.assertLess(t["header"]["total_cycles"], 100)

    def test_fault_with_nothing_left_to_happen_ends_the_run(self):
        src = """
        MOVI 8
        MOVR X
        ST X, CONTROL           ; fault LED on
        LOOP: BR LOOP
"""
        t = self.run_program(src)
        self.assertEqual(t["header"]["result"], "fault")
        self.assertEqual(self.changes(t, "led_fault")[-1][1], 1)

    def test_fault_keeps_running_while_events_are_pending(self):
        src = """
        MOVI 8
        MOVR X
        ST X, CONTROL
        LOOP: BR LOOP
"""
        t = self.run_program(src, events=[(5000, simulate.EV_ESTOP, 0)], max_cycles=1000)
        self.assertEqual(t["header"]["result"], "timeout")

    def test_snapshot_cap_keeps_the_file_small(self):
        t = self.run_program("LOOP: BR LOOP", max_cycles=2000, max_snap=10)
        self.assertEqual(len(t["snapshots"]), 10)
        self.assertEqual(t["header"]["instructions"], 500)
        self.assertEqual(t["header"]["snapshots_dropped"], 490)

    def test_waveform_file_for_gtkwave(self):
        vcd = os.path.join(self.dir.name, "wave.vcd")
        self.run_program(FAST_START + "HALT", vcd_path=vcd)
        with open(vcd) as f:
            text = f.read()
        self.assertIn("$enddefinitions", text)
        for name in ("pos_base", "state", "estop_latch", "motor_en"):
            self.assertIn(name, text)

    def test_missing_hex_file_is_reported(self):
        with self.assertRaises(simulate.SimulationError):
            simulate.run_simulation(os.path.join(self.dir.name, "nope.hex"),
                                    os.path.join(self.dir.name, "x.json"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
