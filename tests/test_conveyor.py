#!/usr/bin/env python3
"""Tests for the conveyor demo: boxes arrive on the right belt, the arm moves each one to the left belt, forever.

The conveyors are part of the simulated outside world in tb/main_tb.v. They are not hardware of the processor:
the firmware is the same loop that is used for the table demo. These tests check the world model and the loop.
"""
import copy
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import scenario as sc          # noqa: E402

D_PICK, GAP, EXIT_V = 260, 60, 260           # same numbers as tb/main_tb.v
FREE, RIGHT, CARRIED, LEFT, FLOOR = 0, 1, 2, 3, 4


class ConveyorCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        s = sc.demo_scenario()
        s["max_cycles"] = 60000
        cls.base, _asm, cls.clean = sc.run_scenario(s, cls.dir.name, name="base")

    @classmethod
    def tearDownClass(cls):
        cls.dir.cleanup()

    def run_scenario(self, **changes):
        s = sc.demo_scenario()
        s.update(changes)
        trace, _asm, clean = sc.run_scenario(s, self.dir.name, name="t")
        return trace

    # ---------- helpers ----------
    @staticmethod
    def series(trace, name):
        return [(e["c"], e["v"]) for e in trace["events"] if e["s"] == name]

    @classmethod
    def value_at(cls, trace, name, cycle):
        v = 0
        for c, x in cls.series(trace, name):
            if c > cycle:
                break
            v = x
        return v

    @classmethod
    def slots_at(cls, trace, cycle):
        return [(cls.value_at(trace, "cv%d_state" % i, cycle), cls.value_at(trace, "cv%d_pos" % i, cycle)) for i in range(8)]

    @classmethod
    def zeros(cls, trace):
        return [c for c, v in cls.series(trace, "progress") if v == 0]

    @classmethod
    def transitions(cls, trace, state):
        """cycles at which any slot enters `state`"""
        out = []
        for i in range(8):
            for c, v in cls.series(trace, "cv%d_state" % i):
                if v == state:
                    out.append(c)
        return sorted(out)

    @classmethod
    def signature(cls, trace, cycle):
        """everything that is visible at a cycle, with the slot order removed. A box on the left belt is
        rounded to units of 2, because a round (10572 cycles) is not a multiple of the left belt step (16 cycles),
        so that belt may be one unit (one pixel) apart from one round to the next."""
        pose = tuple(cls.value_at(trace, n, cycle) for n in ("base", "shoulder", "elbow", "grip"))
        lights = tuple(cls.value_at(trace, n, cycle) for n in ("led_run", "led_fault", "buzzer", "motor_en", "holding"))
        boxes = tuple(sorted((st, pos // 2 * 2 if st == LEFT else pos) for st, pos in cls.slots_at(trace, cycle) if st != FREE))
        return pose, lights, boxes

    @classmethod
    def same_state(cls, trace, c1, c2):
        a, b = cls.slots_at(trace, c1), cls.slots_at(trace, c2)
        a = sorted(x for x in a if x[0] != FREE)
        b = sorted(x for x in b if x[0] != FREE)
        if [x[0] for x in a] != [x[0] for x in b]:
            return False
        return all(abs(x[1] - y[1]) <= 1 for x, y in zip(a, b)) and \
            cls.signature(trace, c1)[:2] == cls.signature(trace, c2)[:2]


class DemoRunTests(ConveyorCase):
    def test_boxes_are_taken_from_the_right_belt_and_put_on_the_left_belt(self):
        c = self.base["summary"]["conveyor"]
        self.assertEqual(c["enabled"], 1)
        self.assertGreaterEqual(c["placed"], 4)
        self.assertEqual(c["dropped"], 0)
        self.assertIn(c["picked"] - c["placed"], (0, 1), "at most the box in the gripper is not placed yet")
        self.assertEqual(self.base["header"]["result"], "timeout", "the firmware loops, so only the cycle limit ends the run")

    def test_pick_and_place_alternate_in_order(self):
        events = []
        for c in self.transitions(self.base, CARRIED):
            events.append((c, "pick"))
        for c in self.transitions(self.base, LEFT):
            events.append((c, "place"))
        events.sort()
        kinds = [k for _, k in events]
        self.assertEqual(kinds[:2], ["pick", "place"])
        self.assertEqual(kinds, ["pick", "place"] * (len(kinds) // 2) + (["pick"] if len(kinds) % 2 else []))
        self.assertEqual(self.transitions(self.base, FLOOR), [])

    def test_every_round_takes_the_same_time_within_the_timer_jitter(self):
        """The servo timer runs freely (12 cycles per degree). If a round is not a multiple of 12 the timer phase
        differs from round to round and the firmware, which polls the status register, may end a round up to one
        polling step (32 cycles) earlier or later. With the park pose of the demo the rounds are 10572 cycles each."""
        z = self.zeros(self.base)
        self.assertGreaterEqual(len(z), 5)
        gaps = [b - a for a, b in zip(z[1:], z[2:])]
        self.assertLessEqual(max(gaps) - min(gaps), 40, gaps)
        self.assertTrue(10450 <= min(gaps) and max(gaps) <= 10700, gaps)

    def test_the_end_of_every_round_looks_the_same_so_the_page_can_repeat_one(self):
        z = self.zeros(self.base)
        for later in z[2:]:
            self.assertTrue(self.same_state(self.base, z[1], later), "state at cycle %d" % later)
        # the right belt is exactly the same every round (10572 is a multiple of its 4 cycle step)
        right = lambda c: sorted(x for x in self.slots_at(self.base, c) if x[0] == RIGHT)
        for later in z[2:]:
            self.assertEqual(right(later), right(z[1]))

    def test_the_first_round_is_the_only_different_one(self):
        z = self.zeros(self.base)
        # the boot home move is not a round: the state before the first start differs from a round end
        self.assertNotEqual(self.signature(self.base, z[0]), self.signature(self.base, z[1]))

    def test_the_demo_trace_with_two_full_rounds_is_small_and_loopable(self):
        trace = self.run_scenario()                     # the demo's own cycle limit
        z = self.zeros(trace)
        self.assertGreaterEqual(len(z), 3, "needs two round ends after the boot home move")
        self.assertTrue(self.same_state(trace, z[1], z[2]))
        self.assertLess(len(trace["events"]), 4000)
        self.assertLess(trace["header"]["total_cycles"], 30000)
        self.assertEqual(trace["header"]["snapshots_dropped"], 0)


class WorldModelTests(ConveyorCase):
    def test_boxes_never_pass_the_stop_and_keep_their_distance(self):
        cycles = sorted({e["c"] for e in self.base["events"] if e["s"].startswith("cv")})
        for c in cycles[::3]:
            right = sorted(p for s, p in self.slots_at(self.base, c) if False) or \
                sorted(p for st, p in self.slots_at(self.base, c) if st == RIGHT)
            self.assertTrue(all(p <= D_PICK for p in right), (c, right))
            for a, b in zip(right, right[1:]):
                self.assertGreaterEqual(b - a, GAP, (c, right))

    def test_the_right_belt_always_has_a_box_waiting_at_the_stop_when_the_arm_comes(self):
        # every pick starts with the box exactly at the stop
        for c in self.transitions(self.base, CARRIED):
            before = [p for st, p in self.slots_at(self.base, c - 1) if st == RIGHT]
            self.assertIn(D_PICK, before, "pick at cycle %d" % c)

    def test_a_placed_box_travels_along_the_left_belt_and_falls_off_the_end(self):
        i = next(i for i in range(8) if any(v == LEFT for _, v in self.series(self.base, "cv%d_state" % i)))
        states = self.series(self.base, "cv%d_state" % i)
        placed = next(c for c, v in states if v == LEFT)
        removed = next(c for c, v in states if c > placed and v == FREE)
        positions = [p for c, p in self.series(self.base, "cv%d_pos" % i) if placed <= c < removed]
        self.assertEqual(positions[0], 1, "it starts at 0 (no event, the value did not change) and then moves")
        self.assertEqual(positions[-1], EXIT_V)
        self.assertEqual(positions, sorted(positions))
        self.assertTrue(abs((removed - placed) - (EXIT_V + 1) * 16) <= 16, "261 steps of 16 clock cycles")

    def test_the_object_sensor_is_on_exactly_while_the_gripper_holds_a_box(self):
        picks = self.transitions(self.base, CARRIED)
        places = self.transitions(self.base, LEFT)
        holding = self.series(self.base, "holding")
        for pick, place in list(zip(picks, places))[:3]:
            self.assertEqual(self.value_at(self.base, "holding", pick + 1), 1)
            self.assertEqual(self.value_at(self.base, "holding", place + 2), 0)
        self.assertGreater(len(holding), 4)

    def test_the_hardware_has_no_conveyor_registers(self):
        """The conveyors are not hardware of the processor: no belt or sensor signal exists in the peripherals."""
        for name in ("rtl/peripherals/arm_peripherals.v", "rtl/robot_system.v", "rtl/cpu.v"):
            with open(os.path.join(ROOT, name)) as f:
                text = f.read().lower()
            for word in ("belt", "conveyor", "pickup"):
                self.assertNotIn(word, text, "%s mentions %s" % (name, word))


class CollisionTests(ConveyorCase):
    """When the arm takes the box at the stop, the next box must not move into its place before the picked box has
    been lifted away (it used to pass right through it)."""

    LIFT = 8                  # same as LIFT_CLEAR in tb/main_tb.v

    @classmethod
    def arm(cls, trace, cycle):
        return tuple(cls.value_at(trace, n, cycle) for n in ("base", "shoulder", "elbow"))

    def pick_cycles(self):
        return self.transitions(self.base, CARRIED)

    def test_no_box_comes_closer_than_a_box_length_to_the_picked_box_that_is_still_down(self):
        pick_pose = (45, 100, 60)
        checked = 0
        cycles = sorted({e["c"] for e in self.base["events"] if e["s"].startswith("cv") or e["s"] in ("shoulder", "elbow", "base")})
        for c in cycles:
            slots = self.slots_at(self.base, c)
            if not any(st == CARRIED for st, _ in slots):
                continue
            b, s, e = self.arm(self.base, c)
            still_down = abs(s - pick_pose[1]) <= self.LIFT and abs(e - pick_pose[2]) <= self.LIFT and abs(b - pick_pose[0]) <= 20
            if not still_down:
                continue
            checked += 1
            right = [p for st, p in slots if st == RIGHT]
            # the picked box still occupies the stop: nothing may be closer than GAP to it
            self.assertTrue(all(p <= D_PICK - GAP for p in right), "cycle %d: right belt boxes at %s while the picked box is still at the stop" % (c, right))
        self.assertGreater(checked, 20, "the situation did occur many times in the run")

    def test_the_next_box_arrives_at_the_stop_only_after_the_picked_box_was_lifted(self):
        picks = self.pick_cycles()
        self.assertGreaterEqual(len(picks), 3)
        for pick in picks[:3]:
            arrivals = sorted(c for i in range(8) for c, v in self.series(self.base, "cv%d_pos" % i) if v == D_PICK and c > pick)
            lifted = next(c for c in range(pick, pick + 5000) if abs(self.arm(self.base, c)[1] - 100) > self.LIFT or abs(self.arm(self.base, c)[2] - 60) > self.LIFT)
            self.assertGreater(arrivals[0], lifted, "pick %d: next box at the stop at %d, arm lifted at %d" % (pick, arrivals[0], lifted))

    def test_the_next_box_starts_to_move_up_only_when_the_lift_has_begun(self):
        for pick in self.pick_cycles()[:3]:
            moves = sorted(c for i in range(8) for c, v in self.series(self.base, "cv%d_pos" % i) if c > pick and D_PICK - GAP < v <= D_PICK)
            b, s, e = self.arm(self.base, moves[0])
            self.assertTrue(abs(s - 100) >= self.LIFT or abs(e - 60) >= self.LIFT, "arm %s when the box moved into the last stretch" % ((b, s, e),))

    def test_boxes_never_overlap_on_the_right_belt_even_with_the_picked_one_counted_at_the_stop(self):
        cycles = sorted({e["c"] for e in self.base["events"] if e["s"].startswith("cv")})
        for c in cycles[::2]:
            slots = self.slots_at(self.base, c)
            positions = sorted(p for st, p in slots if st == RIGHT)
            if any(st == CARRIED for st, _ in slots):
                b, s, e = self.arm(self.base, c)
                if abs(s - 100) <= self.LIFT and abs(e - 60) <= self.LIFT and abs(b - 45) <= 20:
                    positions.append(D_PICK)                       # the picked box is still down at the stop
            positions.sort()
            for a, b in zip(positions, positions[1:]):
                self.assertGreaterEqual(b - a, GAP, "cycle %d: %s" % (c, positions))

    def test_the_round_is_still_the_same_every_time(self):
        z = self.zeros(self.base)
        for later in z[2:]:
            self.assertTrue(self.same_state(self.base, z[1], later))


class DisturbanceTests(ConveyorCase):
    def carried_interval(self, trace):
        pick = self.transitions(trace, CARRIED)[0]
        place = [c for c in self.transitions(trace, LEFT) if c > pick][0]
        return pick, place

    def test_a_closed_gripper_passing_the_belt_end_takes_the_box_even_by_accident(self):
        """The firmware writes the four targets one after the other, so at the start of the lift the base has
        already turned a little. With the belt end at base 60 the closed gripper sweeps through it."""
        s = sc.demo_scenario()
        s["conveyor"]["pick"]["base"] = 60
        s["motion_div"] = 4                                 # a fast arm turns 15 degrees before the shoulder starts
        s["events"] = [{"cycle": 1600, "type": "start"}]
        s["max_cycles"] = 12000
        trace, _a, _c = sc.run_scenario(s, self.dir.name, name="accident")
        self.assertGreaterEqual(trace["summary"]["conveyor"]["picked"], 1)

    def test_wrong_pick_pose_means_no_box_is_ever_taken(self):
        s = sc.demo_scenario()
        s["conveyor"]["pick"]["shoulder"] = 20            # a pose the arm never reaches with a closed gripper
        s["max_cycles"] = 20000
        trace, _a, _c = sc.run_scenario(s, self.dir.name, name="wrong")
        self.assertEqual(trace["summary"]["conveyor"]["picked"], 0)
        self.assertEqual(trace["summary"]["conveyor"]["placed"], 0)
        self.assertEqual(self.series(trace, "holding"), [(0, 0)], "the object sensor never saw a box")

    def test_emergency_stop_while_carrying_freezes_the_arm_with_the_box(self):
        pick, place = self.carried_interval(self.base)
        stop = (pick + place) // 2
        s = sc.demo_scenario()
        s["events"] += [{"cycle": stop, "type": "estop"}]
        s["max_cycles"] = 30000
        trace, _a, _c = sc.run_scenario(s, self.dir.name, name="stop")
        self.assertEqual(trace["header"]["result"], "fault")
        self.assertEqual(trace["summary"]["final"]["estop_latched"], 1)
        c = trace["summary"]["conveyor"]
        self.assertEqual((c["picked"], c["placed"], c["dropped"]), (1, 0, 0), "the box stays in the gripper")
        self.assertTrue(all(e["c"] <= stop for e in trace["events"] if e["s"] in ("base", "shoulder", "elbow", "grip")))

    def test_after_recovery_the_dropped_box_is_on_the_floor_and_the_loop_goes_on(self):
        pick, place = self.carried_interval(self.base)
        stop = (pick + place) // 2
        s = sc.demo_scenario()
        s["events"] += [{"cycle": stop, "type": "estop"}, {"cycle": stop + 800, "type": "release"},
                        {"cycle": stop + 1600, "type": "start"}]
        s["max_cycles"] = 45000
        trace, _a, _c = sc.run_scenario(s, self.dir.name, name="recover")
        c = trace["summary"]["conveyor"]
        self.assertEqual(c["dropped"], 1, "going home opens the gripper away from the left belt")
        self.assertGreaterEqual(c["placed"], 2, "later boxes are still moved to the left belt")
        self.assertEqual(self.transitions(trace, FLOOR) and len(self.transitions(trace, FLOOR)), 1)
        # the fault was shown and cleared
        self.assertEqual([v for _, v in self.series(trace, "estop_latched")], [0, 1, 0])
        self.assertEqual([v for _, v in self.series(trace, "buzzer")][:3], [0, 1, 0])

    def test_without_the_conveyor_field_the_world_is_off(self):
        s = sc.default_scenario()
        s["max_cycles"] = 3000
        trace, _a, _c = sc.run_scenario(s, self.dir.name, name="off")
        self.assertEqual(trace["summary"]["conveyor"], {"enabled": 0, "picked": 0, "placed": 0, "dropped": 0})
        self.assertFalse(any(e["s"].startswith("cv") for e in trace["events"]))


class ValidationTests(unittest.TestCase):
    def test_demo_scenario_is_valid(self):
        clean = sc.validate(sc.demo_scenario())
        self.assertEqual(clean["conveyor"]["pick"], {"base": 45, "shoulder": 100, "elbow": 60})
        self.assertEqual(len(clean["waypoints"]), 5)
        self.assertTrue(clean["loop"])

    def test_conveyor_poses_are_checked(self):
        s = sc.demo_scenario()
        s["conveyor"]["place"]["base"] = 999
        with self.assertRaises(sc.ScenarioError) as cm:
            sc.validate(s)
        self.assertTrue(any("conveyor place base" in p for p in cm.exception.problems))

    def test_conveyor_can_be_switched_off(self):
        s = sc.demo_scenario()
        s["conveyor"] = None
        self.assertIsNone(sc.validate(s)["conveyor"])

    def test_events_sent_to_the_simulator(self):
        events = sc.simulator_events(sc.validate(sc.demo_scenario()))
        self.assertEqual(events[0], (0, 4, 45, 100, 60))
        self.assertEqual(events[1], (0, 5, 135, 100, 60))


if __name__ == "__main__":
    unittest.main(verbosity=1)
