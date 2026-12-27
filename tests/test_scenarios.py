#!/usr/bin/env python3
"""Scenario tests: complete runs of the real firmware on the simulated processor.

Every test builds a scenario (waypoints, buttons, box), runs the Verilog simulation, and checks
the outcome automatically. Where the firmware has no faults the golden model predicts the result.
"""
import copy
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
import scenario as sc          # noqa: E402
import golden_model            # noqa: E402

HOME = (90, 30, 90, 0)


def wp(base, shoulder, elbow, grip, pause=0):
    return {"base": base, "shoulder": shoulder, "elbow": elbow, "grip": grip, "pause": pause}


class ScenarioCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.dir.cleanup()

    # ---------- helpers ----------
    def run_scenario(self, scenario=None, **changes):
        s = copy.deepcopy(scenario or sc.default_scenario())
        s.update(changes)
        trace, _asm, clean = sc.run_scenario(s, self.dir.name)
        self.clean = clean
        return trace

    @staticmethod
    def series(trace, signal):
        return [(e["c"], e["v"]) for e in trace["events"] if e["s"] == signal]

    @classmethod
    def values(cls, trace, signal):
        return [v for _, v in cls.series(trace, signal)]

    @classmethod
    def progress(cls, trace):
        return cls.series(trace, "progress")

    @staticmethod
    def pose_at(trace, cycle):
        pose = {}
        for e in trace["events"]:
            if e["c"] > cycle:
                break
            if e["s"] in ("base", "shoulder", "elbow", "grip"):
                pose[e["s"]] = e["v"]
        return (pose["base"], pose["shoulder"], pose["elbow"], pose["grip"])

    @classmethod
    def value_at(cls, trace, signal, cycle):
        value = None
        for c, v in cls.series(trace, signal):
            if c > cycle:
                break
            value = v
        return value

    @classmethod
    def moving_interval_after(cls, trace, cycle):
        """(start, end) of the first period after `cycle` in which some joint is moving."""
        start = None
        for c, v in cls.series(trace, "moving"):
            if c <= cycle:
                continue
            if v == 1 and start is None:
                start = c
            elif v == 0 and start is not None:
                return start, c
        raise AssertionError("no movement after cycle %d" % cycle)

    @staticmethod
    def final_pose(trace):
        f = trace["summary"]["final"]
        return (f["base"], f["shoulder"], f["elbow"], f["grip"])

    def box_events_by_move(self, trace):
        """The box pick/place events of the trace, as (kind, move index) like the golden model."""
        prog_cycles = [c for c, _ in self.progress(trace)]
        out = []
        for c, v in self.series(trace, "box_carried")[1:]:      # skip the initial value at cycle 0
            move = sum(1 for pc in prog_cycles if pc < c)
            out.append(("pick" if v == 1 else "place", move))
        return out

    def assert_matches_golden(self, trace, clean):
        g = golden_model.predict(clean)
        self.assertEqual(trace["header"]["result"], g["result"])
        self.assertEqual([v for _, v in self.progress(trace)], g["progress"])
        # the arm stood at the predicted pose every time the firmware reported a finished move
        for (cycle, _), expected in zip(self.progress(trace), g["poses"]):
            self.assertEqual(self.pose_at(trace, cycle), expected, "pose at cycle %d" % cycle)
        self.assertEqual(self.final_pose(trace), g["final"])
        if g["box"] is not None:
            b = trace["summary"]["box"]
            self.assertEqual((b["base"], b["shoulder"], b["elbow"]), g["box"])
        self.assertEqual(self.box_events_by_move(trace), g["box_events"])
        return g


class NormalRunTests(ScenarioCase):
    def test_pick_and_place(self):
        t = self.run_scenario()
        g = self.assert_matches_golden(t, self.clean)
        self.assertEqual(t["header"]["result"], "completed")
        self.assertEqual(g["progress"], [0, 1, 2, 3, 4, 5, 6, 7, 8, 0])
        self.assertEqual(self.final_pose(t), HOME)
        # the box really moved from the pick position to the target zone
        self.assertEqual(t["summary"]["box"], {"present": 1, "carried": 0, "base": 135,
                                               "shoulder": 100, "elbow": 60})
        self.assertEqual(g["box_events"], [("pick", 3), ("place", 7)])
        # lights: run LED on during the run, no fault, no buzzer
        self.assertEqual(self.values(t, "led_run"), [0, 1, 0])
        self.assertEqual(self.values(t, "led_fault"), [0])
        self.assertEqual(self.values(t, "buzzer"), [0])
        # the object sensor was true exactly while the box was held
        self.assertEqual(self.values(t, "holding"), [0, 1, 0])

    def test_arm_waits_for_the_start_button(self):
        t = self.run_scenario(events=[], max_cycles=6000)
        self.assertEqual(t["header"]["result"], "timeout")
        self.assertEqual([v for _, v in self.progress(t)], [0])        # only the home move
        self.assertEqual(self.final_pose(t), HOME)
        self.assertEqual(t["summary"]["box"]["base"], 45)

    def test_start_pressed_twice(self):
        once = self.run_scenario()
        twice = self.run_scenario(events=[{"cycle": 2000, "type": "start"},
                                          {"cycle": 5000, "type": "start"}])
        self.assert_matches_golden(twice, self.clean)
        self.assertEqual([v for _, v in self.progress(twice)], [v for _, v in self.progress(once)])
        self.assertEqual(twice["summary"]["final"], once["summary"]["final"])
        self.assertEqual(twice["header"]["total_cycles"], once["header"]["total_cycles"])

    def test_empty_waypoint_table(self):
        t = self.run_scenario(waypoints=[])
        self.assert_matches_golden(t, self.clean)
        self.assertEqual([v for _, v in self.progress(t)], [0, 0])
        self.assertEqual(self.final_pose(t), HOME)

    def test_full_table_of_16_waypoints(self):
        wps = [wp(10 + 10 * i, 20 + 5 * i, 170 - 8 * i, (i % 2) * 30, i % 4) for i in range(16)]
        t = self.run_scenario(waypoints=wps, box=None, motion_div=1)
        self.assert_matches_golden(t, self.clean)
        self.assertEqual([v for _, v in self.progress(t)], list(range(0, 17)) + [0])

    def test_full_table_of_32_waypoints(self):
        wps = [wp((i * 17) % 181, (i * 29) % 181, (i * 41) % 181, 0, 0) for i in range(32)]
        t = self.run_scenario(waypoints=wps, box=None, motion_div=1, max_cycles=300000)
        self.assert_matches_golden(t, self.clean)
        self.assertEqual(len(self.progress(t)), 34)

    def test_boundary_angles_are_accepted(self):
        t = self.run_scenario(waypoints=[wp(0, 0, 0, 0), wp(180, 180, 180, 180)], box=None, motion_div=1)
        self.assert_matches_golden(t, self.clean)

    def test_loop_flag_runs_the_table_again(self):
        wps = [wp(30, 30, 30, 0, 0), wp(60, 60, 60, 0, 0)]
        t = self.run_scenario(waypoints=wps, loop=True, box=None, motion_div=1, max_cycles=20000)
        self.assertEqual(t["header"]["result"], "timeout")
        codes = [v for _, v in self.progress(t)]
        self.assertEqual(codes[:10], [0, 1, 2, 0, 1, 2, 0, 1, 2, 0])

    def test_slower_motion_divider_takes_longer(self):
        # time the base needs from 91 to 170 degrees: 79 steps of `motion_div` clock cycles each
        def travel(div):
            t = self.run_scenario(waypoints=[wp(170, 90, 90, 0)], box=None, motion_div=div)
            first = {}
            for c, v in self.series(t, "base"):
                first.setdefault(v, c)                                  # first cycle of each angle
            return first[170] - first[91]
        self.assertEqual(travel(2), 79 * 2)
        self.assertEqual(travel(8), 79 * 8)

    def test_pause_is_respected(self):
        short = self.run_scenario(waypoints=[wp(100, 90, 90, 0, 0)], box=None, motion_div=1)
        long_ = self.run_scenario(waypoints=[wp(100, 90, 90, 0, 100)], box=None, motion_div=1)
        extra = long_["header"]["total_cycles"] - short["header"]["total_cycles"]
        self.assertTrue(1500 <= extra <= 1900, extra)       # 100 pause units = 1600 clock cycles


class SoftwareSafetyTests(ScenarioCase):
    def check_rejected(self, bad_waypoint):
        wps = [wp(45, 60, 90, 0, 0), wp(60, 70, 80, 0, 0), bad_waypoint, wp(10, 10, 10, 0, 0)]
        t = self.run_scenario(waypoints=wps, box=None, motion_div=1)
        g = self.assert_matches_golden(t, self.clean)
        self.assertEqual(t["header"]["result"], "rejected")
        self.assertEqual(g["progress"], [0, 1, 2])
        self.assertEqual(self.final_pose(t), (60, 70, 80, 0), "the arm must stay at the last good pose")
        # after the last good move nothing moved any more
        last_ok = self.progress(t)[-1][0]
        moves_after = [e for e in t["events"] if e["c"] > last_ok and e["s"] in ("base", "shoulder", "elbow", "grip")]
        self.assertEqual(moves_after, [])
        # the fault is shown and the motors are off
        self.assertEqual(self.values(t, "led_fault")[-1], 1)
        self.assertEqual(self.values(t, "buzzer")[-1], 1)
        self.assertEqual(self.values(t, "motor_en")[-1], 0)

    def test_shoulder_above_range(self):
        self.check_rejected(wp(90, 200, 90, 0))

    def test_negative_angle(self):
        self.check_rejected(wp(-5, 90, 90, 0))

    def test_gripper_above_range(self):
        self.check_rejected(wp(90, 90, 90, 181))

    def test_elbow_far_out_of_range(self):
        self.check_rejected(wp(90, 90, 360, 0))

    def test_no_joint_of_a_rejected_waypoint_moves(self):
        # the bad angle is the LAST of the four: the first three must not have been sent either
        t = self.run_scenario(waypoints=[wp(150, 150, 150, 200)], box=None, motion_div=1)
        self.assertEqual(t["header"]["result"], "rejected")
        self.assertEqual(self.final_pose(t), HOME)

    def test_narrow_software_range_rejects_a_normal_angle(self):
        t = self.run_scenario(waypoints=[wp(50, 90, 90, 40), wp(120, 90, 90, 40)], sw_range=[40, 100],
                              home={"base": 90, "shoulder": 90, "elbow": 90, "grip": 40}, box=None, motion_div=1)
        self.assertEqual(t["header"]["result"], "rejected")
        self.assertEqual([v for _, v in self.progress(t)], [0, 1])


class HardwareFaultTests(ScenarioCase):
    def test_limit_switch_fault(self):
        # the firmware range allows 135, the hardware safe range does not
        t = self.run_scenario(hw_range=[0, 120])
        self.assertEqual(t["header"]["result"], "fault")
        self.assertEqual(self.values(t, "limit_base")[-1], 1)
        self.assertEqual(self.final_pose(t)[0], 120)
        self.assertEqual([v for _, v in self.progress(t)], [0, 1, 2, 3, 4])
        self.assertEqual(self.values(t, "led_fault")[-1], 1)
        self.assertEqual(self.values(t, "buzzer")[-1], 1)
        self.assertEqual(self.values(t, "motor_en")[-1], 0)
        # the other limit switches stayed off
        for s in ("limit_shoulder", "limit_elbow", "limit_grip"):
            self.assertEqual(self.values(t, s), [0])

    def test_limit_fault_recovers_when_the_operator_acknowledges(self):
        # a limit hit at the first waypoint, then the operator widens nothing: it faults again, but
        # the first acknowledgement must clear the latch, light and buzzer for a moment
        base = self.run_scenario(hw_range=[0, 120])
        t0 = self.series(base, "limit_base")[-1][0]
        t = self.run_scenario(hw_range=[0, 120], max_cycles=60000,
                              events=[{"cycle": 2000, "type": "start"}, {"cycle": t0 + 1000, "type": "start"}])
        self.assertGreaterEqual(self.values(t, "limit_base").count(1), 2, "latched again after the restart")
        self.assertIn(0, self.values(t, "limit_base")[1:], "the latch was cleared by the acknowledgement")
        self.assertIn(0, self.values(t, "buzzer")[1:])


class EmergencyStopTests(ScenarioCase):
    def setUp(self):
        super().setUp()
        self.baseline = self.run_scenario()
        self.prog = self.progress(self.baseline)          # [(cycle, code)] of the undisturbed run

    def stop_and_recover(self, estop_cycle, release_after=500, start_after=1000):
        events = [{"cycle": 2000, "type": "start"},
                  {"cycle": estop_cycle, "type": "estop"},
                  {"cycle": estop_cycle + release_after, "type": "release"},
                  {"cycle": estop_cycle + start_after, "type": "start"}]
        return self.run_scenario(events=events, max_cycles=150000)

    def check_stop_behaviour(self, t, estop_cycle, release_after=500):
        # hardware: latch set, then cleared by the firmware after the release
        self.assertEqual(self.values(t, "estop_latched"), [0, 1, 0])
        self.assertEqual(self.values(t, "led_fault"), [0, 1, 0])
        self.assertEqual(self.values(t, "buzzer"), [0, 1, 0])
        self.assertEqual(self.values(t, "motor_en"), [0, 1, 0, 1, 0])   # last 0: switched off at the end
        # frozen from the press until the firmware cleared the fault
        cleared = [c for c, v in self.series(t, "estop_latched") if v == 0][-1]
        moved = [e for e in t["events"] if estop_cycle < e["c"] <= cleared and e["s"] in ("base", "shoulder", "elbow", "grip")]
        self.assertEqual(moved, [], "the arm must not move between the stop and the recovery")
        # recovery does not start before the operator released the button and pressed start
        self.assertGreater(cleared, estop_cycle + release_after)
        # after recovery the firmware first goes home and then starts the table from the beginning
        after = [(c, v) for c, v in self.progress(t) if c > cleared]
        self.assertEqual([v for _, v in after], [0, 1, 2, 3, 4, 5, 6, 7, 8, 0])
        self.assertEqual(self.final_pose(t), HOME)
        self.assertEqual(t["header"]["result"], "completed")

    def test_emergency_stop_during_a_move_then_recovery(self):
        # during the move to waypoint 2 (lowering to the box), before the box was picked up
        start, end = self.moving_interval_after(self.baseline, self.prog[1][0])
        estop = (start + end) // 2
        self.assertEqual(self.value_at(self.baseline, "moving", estop), 1, "test setup: arm must be moving")
        t = self.stop_and_recover(estop)
        self.check_stop_behaviour(t, estop)
        prefix = [v for c, v in self.progress(t) if c < estop]
        self.assertEqual(prefix, [0, 1])
        # the box was never touched before the stop, so the second pass picks and places it
        self.assertEqual(t["summary"]["box"]["base"], 135)

    def test_emergency_stop_during_a_pause_then_recovery(self):
        # the pause of waypoint 4 (5 units = 80 clock cycles) ends at its progress report
        estop = self.prog[4][0] - 40
        self.assertEqual(self.value_at(self.baseline, "moving", estop), 0, "test setup: arm must be paused")
        t = self.stop_and_recover(estop)
        self.check_stop_behaviour(t, estop)
        self.assertEqual([v for c, v in self.progress(t) if c < estop], [0, 1, 2, 3])

    def test_stop_while_carrying_drops_the_box(self):
        # during the swing (waypoint 5) the box is in the gripper; going home opens the gripper
        start, end = self.moving_interval_after(self.baseline, self.prog[4][0])
        estop = (start + end) // 2
        self.assertEqual(self.value_at(self.baseline, "box_carried", estop), 1)
        t = self.stop_and_recover(estop)
        self.assertEqual(self.values(t, "box_carried")[:3], [0, 1, 0])
        self.assertEqual(t["header"]["result"], "completed")
        box = t["summary"]["box"]
        self.assertNotEqual((box["base"], box["shoulder"], box["elbow"]), (135, 100, 60),
                            "a dropped box is not in the target zone")

    def test_no_recovery_without_release_and_start(self):
        start, end = self.moving_interval_after(self.baseline, self.prog[1][0])
        estop = (start + end) // 2
        # button never released: the run ends in the fault state
        t = self.run_scenario(events=[{"cycle": 2000, "type": "start"}, {"cycle": estop, "type": "estop"}])
        self.assertEqual(t["header"]["result"], "fault")
        self.assertEqual(self.values(t, "led_fault")[-1], 1)
        self.assertEqual(self.values(t, "buzzer")[-1], 1)
        # released but never acknowledged with start: still faulted
        t = self.run_scenario(events=[{"cycle": 2000, "type": "start"}, {"cycle": estop, "type": "estop"},
                                      {"cycle": estop + 500, "type": "release"}])
        self.assertEqual(t["header"]["result"], "fault")
        self.assertEqual(self.values(t, "estop_latched")[-1], 1)

    def test_start_while_estop_is_held_does_not_recover(self):
        start, end = self.moving_interval_after(self.baseline, self.prog[1][0])
        estop = (start + end) // 2
        t = self.run_scenario(events=[{"cycle": 2000, "type": "start"}, {"cycle": estop, "type": "estop"},
                                      {"cycle": estop + 500, "type": "start"}], max_cycles=30000)
        self.assertEqual(self.values(t, "estop_latched")[-1], 1)
        self.assertEqual(self.values(t, "motor_en")[-1], 0)


class ValidationTests(unittest.TestCase):
    def problems(self, **changes):
        s = sc.default_scenario()
        s.update(changes)
        with self.assertRaises(sc.ScenarioError) as cm:
            sc.validate(s)
        return cm.exception.problems

    def test_default_scenario_is_valid(self):
        clean = sc.validate(sc.default_scenario())
        self.assertEqual(len(clean["waypoints"]), 8)

    def test_too_many_waypoints(self):
        self.assertIn("33 waypoints is too many (maximum 32)",
                      self.problems(waypoints=[wp(0, 0, 0, 0)] * 33))

    def test_angle_far_out_of_range(self):
        self.assertTrue(any("outside" in p for p in self.problems(waypoints=[wp(1000, 0, 0, 0)])))

    def test_pause_out_of_range(self):
        self.assertTrue(any("pause" in p for p in self.problems(waypoints=[wp(0, 0, 0, 0, 5000)])))

    def test_not_a_number(self):
        self.assertTrue(any("whole number" in p for p in self.problems(waypoints=[wp("a", 0, 0, 0)])))

    def test_bad_event(self):
        self.assertTrue(any("unknown type" in p for p in self.problems(events=[{"cycle": 5, "type": "explode"}])))
        self.assertTrue(any("cycle" in p for p in self.problems(events=[{"cycle": -1, "type": "start"}])))
        self.assertTrue(any("cycle" in p for p in self.problems(events=[{"cycle": 10 ** 9, "type": "start"}])))

    def test_all_problems_are_reported_together(self):
        problems = self.problems(waypoints=[wp(1000, 0, 0, 0), wp(0, 2000, 0, 0)], motion_div=0)
        self.assertGreaterEqual(len(problems), 3)

    def test_target_zone(self):
        self.assertTrue(any("target base" in p for p in self.problems(target={"base": 500, "shoulder": 1, "elbow": 1})))
        clean = sc.validate({"target": None})
        self.assertIsNone(clean["target"])
        self.assertEqual(sc.validate({})["target"], {"base": 135, "shoulder": 100, "elbow": 60})

    def test_max_cycles_limit(self):
        self.assertTrue(any("max_cycles" in p for p in self.problems(max_cycles=10 ** 7)))

    def test_memory_image(self):
        clean = sc.validate({"waypoints": [wp(1, 2, 3, 4, 5), wp(-2, 6, 7, 8, 9)], "loop": True,
                             "motion_div": 7, "hw_range": [1, 170], "sw_range": [2, 160]})
        words = sc.build_image(clean, sc.firmware_assembly().words)
        rows = lambda start, n: [words[a] for a in range(start, start + n)]
        self.assertEqual(rows(280, 5), [1, 2, 3, 4, 5])                 # entry 1
        self.assertEqual(rows(285, 5), [0xFFFE, 6, 7, 8, 9])            # entry 2, -2 as 16-bit
        self.assertEqual(words[290], 0xFFFF)                            # end marker right after
        self.assertEqual(rows(291, 3), [0, 0, 0])                       # default entries erased
        self.assertEqual(words[447], 0)
        self.assertEqual(rows(256, 6), [1, 7, 1, 170, 2, 160])          # loop, div, hw range, sw range
        self.assertEqual(rows(272, 5), [90, 30, 90, 0, 0])              # home
        self.assertNotIn(0xFFFF, rows(280, 10))                         # no marker inside the table


if __name__ == "__main__":
    unittest.main(verbosity=1)
