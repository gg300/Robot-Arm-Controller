#!/usr/bin/env python3
"""Tests for the Flask server (server/app.py). Needs Flask: run with the project's virtual environment."""
import copy
import glob
import json
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "server"))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import app as server        # noqa: E402
import scenario as sc       # noqa: E402
import simulate             # noqa: E402


def temp_folders():
    return set(glob.glob(os.path.join(tempfile.gettempdir(), server.TEMP_PREFIX + "*")))


class ServerTestCase(unittest.TestCase):
    def setUp(self):
        self.app = server.create_app({"TESTING": True})
        self.client = self.app.test_client()

    def post(self, body, client=None):
        return (client or self.client).post("/api/run", data=json.dumps(body), content_type="application/json")

    def assert_error(self, resp, status, stage):
        self.assertEqual(resp.status_code, status, resp.get_data(as_text=True)[:300])
        err = resp.get_json()["error"]
        self.assertEqual(err["stage"], stage)
        self.assertTrue(err["messages"] and all(isinstance(m, str) and m for m in err["messages"]))
        return err["messages"]


class PageAndInfoTests(ServerTestCase):
    def test_index_page_is_served(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("text/html", r.content_type)

    def test_unknown_file_is_a_json_404(self):
        self.assert_error(self.client.get("/no_such_file.js"), 404, "server")

    def test_path_traversal_is_refused(self):
        r = self.client.get("/..%2fserver%2fapp.py")
        self.assertEqual(r.status_code, 404)
        self.assertNotIn(b"create_app", r.data)

    def test_unknown_api_address(self):
        self.assert_error(self.client.get("/api/nothing"), 404, "server")

    def test_wrong_method(self):
        self.assert_error(self.client.get("/api/run"), 405, "server")

    def test_health(self):
        self.assertEqual(self.client.get("/api/health").get_json(), {"ok": True})

    def test_default_scenario_is_the_conveyor_demo(self):
        data = self.client.get("/api/default").get_json()
        self.assertEqual(len(data["waypoints"]), 5)
        self.assertTrue(data["loop"])
        self.assertIsNotNone(data["conveyor"])
        sc.validate(data)

    def test_table_demo_is_still_available(self):
        data = self.client.get("/api/default?mode=table").get_json()
        self.assertEqual(len(data["waypoints"]), 8)
        self.assertIsNone(data["conveyor"])
        sc.validate(data)

    def test_the_conveyor_demo_runs_through_the_server(self):
        r = self.post(self.client.get("/api/default").get_json())
        self.assertEqual(r.status_code, 200)
        trace = r.get_json()["trace"]
        self.assertEqual(trace["summary"]["conveyor"]["enabled"], 1)
        self.assertGreaterEqual(trace["summary"]["conveyor"]["placed"], 2)

    def test_firmware_source_and_map(self):
        data = self.client.get("/api/firmware").get_json()
        self.assertIn("MOVE_TO", data["source"])
        self.assertEqual(data["symbols"]["MOVE_TO"] > 0, True)
        first = data["entries"][0]
        self.assertEqual((first["addr"], first["kind"]), (0, "code"))
        self.assertTrue(first["source"].startswith("BOOT") or "CALL" in first["source"])


class RunTests(ServerTestCase):
    def test_default_run(self):
        r = self.post(sc.default_scenario())
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertEqual(data["trace"]["header"]["result"], "completed")
        self.assertEqual(data["trace"]["summary"]["box"]["base"], 135)
        self.assertEqual(set(data), {"scenario", "trace", "map"})
        self.assertEqual(data["map"]["entries"][0]["addr"], 0)

    def test_the_trace_is_returned_unchanged(self):
        captured = {}
        real = simulate.run_simulation

        def spy(*args, **kwargs):
            captured["trace"] = real(*args, **kwargs)
            return captured["trace"]

        with mock.patch.object(simulate, "run_simulation", side_effect=spy):
            data = self.post(sc.default_scenario()).get_json()
        self.assertEqual(data["trace"], captured["trace"])

    def test_the_server_adds_no_arm_logic_to_the_trace(self):
        data = self.post(sc.default_scenario()).get_json()
        self.assertEqual(set(data["trace"]), {"header", "events", "snapshots", "summary"})

    def test_a_firmware_rejection_is_a_normal_result(self):
        s = sc.default_scenario()
        s["waypoints"][2]["shoulder"] = 200
        r = self.post(s)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["trace"]["header"]["result"], "rejected")

    def test_emergency_stop_events_reach_the_simulation(self):
        s = sc.default_scenario()
        s["events"] = [{"cycle": 2000, "type": "start"}, {"cycle": 3000, "type": "estop"}]
        trace = self.post(s).get_json()["trace"]
        self.assertEqual(trace["header"]["result"], "fault")
        self.assertEqual([e["c"] for e in trace["events"] if e["s"] == "estop_btn"][-1], 3000)

    def test_only_the_scenario_fields_matter(self):
        s = sc.default_scenario()
        s["__import__"] = "os"
        s["name"] = "../../etc/passwd"
        r = self.post(s)
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("/", r.get_json()["scenario"]["name"])

    def test_temporary_folders_are_removed(self):
        before = temp_folders()
        self.post(sc.default_scenario())
        bad = sc.default_scenario()
        bad["waypoints"][0]["base"] = 5000
        self.post(bad)
        self.assertEqual(temp_folders(), before)


class BadInputTests(ServerTestCase):
    def test_body_is_not_json(self):
        r = self.client.post("/api/run", data="this is not json", content_type="text/plain")
        self.assert_error(r, 400, "validation")

    def test_json_but_not_an_object(self):
        self.assert_error(self.post([1, 2, 3]), 400, "validation")
        self.assert_error(self.post("text"), 400, "validation")

    def test_angle_out_of_range(self):
        s = sc.default_scenario()
        s["waypoints"][1]["elbow"] = 1000
        msgs = self.assert_error(self.post(s), 400, "validation")
        self.assertTrue(any("waypoint 2 elbow" in m for m in msgs))

    def test_too_many_waypoints(self):
        s = sc.default_scenario()
        s["waypoints"] = s["waypoints"][:1] * 40
        msgs = self.assert_error(self.post(s), 400, "validation")
        self.assertTrue(any("too many" in m for m in msgs))

    def test_all_problems_are_listed_together(self):
        s = sc.default_scenario()
        s["waypoints"][0]["base"] = "ninety"
        s["waypoints"][1]["pause"] = 99999
        s["events"] = [{"cycle": -5, "type": "start"}, {"cycle": 10, "type": "fire"}]
        msgs = self.assert_error(self.post(s), 400, "validation")
        self.assertGreaterEqual(len(msgs), 4)

    def test_event_after_the_end_of_the_run(self):
        s = sc.default_scenario()
        s["events"] = [{"cycle": 900000, "type": "start"}]
        self.assert_error(self.post(s), 400, "validation")

    def test_request_too_large(self):
        s = sc.default_scenario()
        s["padding"] = "x" * 300000
        self.assert_error(self.post(s), 413, "validation")

    def test_empty_object_uses_defaults_for_missing_fields(self):
        r = self.post({"events": []})
        self.assertEqual(r.status_code, 200)       # default table, but nobody presses start
        self.assertEqual(r.get_json()["trace"]["header"]["result"], "timeout")


class FailureHandlingTests(ServerTestCase):
    def test_simulation_that_takes_too_long(self):
        app = server.create_app({"TESTING": True, "SIM_TIMEOUT": 0.05})
        s = sc.default_scenario()
        s["events"] = []
        s["max_cycles"] = 500000                    # a few seconds of real time without the limit
        msgs = self.assert_error(self.post(s, app.test_client()), 504, "simulation")
        self.assertIn("longer than", msgs[0])

    def test_simulator_failure_is_reported_not_raised(self):
        with mock.patch.object(simulate, "run_simulation",
                               side_effect=simulate.SimulationError("simulation failed:\nboom")):
            msgs = self.assert_error(self.post(sc.default_scenario()), 500, "simulation")
        self.assertIn("boom", " ".join(msgs))

    def test_missing_simulator_tool(self):
        with mock.patch.object(simulate.toolchain, "find_tool",
                               side_effect=simulate.toolchain.ToolError("'vvp' not found. Install Icarus Verilog")):
            msgs = self.assert_error(self.post(sc.default_scenario()), 500, "simulation")
        self.assertIn("Install Icarus Verilog", " ".join(msgs))

    def test_firmware_that_does_not_assemble(self):
        app = server.create_app({"TESTING": True})
        with mock.patch.object(sc, "firmware_assembly",
                               side_effect=sc.ScenarioError(["firmware does not assemble: line 7: unknown instruction 'FOO'"])):
            msgs = self.assert_error(self.post(sc.default_scenario(), app.test_client()), 500, "assembly")
        self.assertIn("unknown instruction", msgs[0])

    def test_unexpected_exception_does_not_leak_details(self):
        app = server.create_app({"TESTING": False, "PROPAGATE_EXCEPTIONS": False})
        with mock.patch.object(sc, "run_clean", side_effect=RuntimeError("secret /home/user/path")):
            with self.assertLogs("robotarm", level="ERROR"):        # the details go to the log only
                r = self.post(sc.default_scenario(), app.test_client())
        msgs = self.assert_error(r, 500, "server")
        self.assertNotIn("secret", " ".join(msgs))

    def test_busy_server_answers_503(self):
        app = server.create_app({"TESTING": True, "MAX_PARALLEL": 1, "BUSY_WAIT": 0.1})
        slots = app.extensions["slots"]
        self.assertTrue(slots.acquire(timeout=1))
        try:
            self.assert_error(self.post(sc.default_scenario(), app.test_client()), 503, "server")
        finally:
            slots.release()
        self.assertEqual(self.post(sc.default_scenario(), app.test_client()).status_code, 200)

    def test_a_slot_is_released_after_an_error(self):
        app = server.create_app({"TESTING": True, "MAX_PARALLEL": 1, "BUSY_WAIT": 0.1})
        client = app.test_client()
        with mock.patch.object(simulate, "run_simulation", side_effect=simulate.SimulationError("x")):
            self.post(sc.default_scenario(), client)
        self.assertEqual(self.post(sc.default_scenario(), client).status_code, 200)


class ConcurrencyTests(ServerTestCase):
    def test_parallel_runs_do_not_interfere(self):
        app = server.create_app({"TESTING": True, "MAX_PARALLEL": 2, "BUSY_WAIT": 60})
        results = {}

        def worker(index):
            s = copy.deepcopy(sc.default_scenario())
            s["name"] = "run %d" % index
            s["events"] = [{"cycle": 2000 + 500 * index, "type": "start"}]
            s["waypoints"] = s["waypoints"][:2 + index]            # a different table in every run
            s["box"] = None
            resp = app.test_client().post("/api/run", data=json.dumps(s), content_type="application/json")
            results[index] = (s, resp)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(results), 4)
        for index, (s, resp) in results.items():
            self.assertEqual(resp.status_code, 200)
            trace = resp.get_json()["trace"]
            self.assertEqual(trace["header"]["program"], "run_%d" % index)
            progress = [e["v"] for e in trace["events"] if e["s"] == "progress"]
            self.assertEqual(progress, list(range(0, 3 + index)) + [0], "run %d got the wrong table" % index)
            first_press = [e["c"] for e in trace["events"] if e["s"] == "start_btn" and e["v"] == 1][0]
            self.assertEqual(first_press, 2000 + 500 * index)


if __name__ == "__main__":
    unittest.main(verbosity=1)
