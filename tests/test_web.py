#!/usr/bin/env python3
"""Tests for the web page (web/). Needs Flask (server thread) and, for the browser test, Chrome.

1. the page logic unit tests (node --test)
2. a real trace from the Verilog simulation read through the page logic (node)
3. a smoke test: the real page in headless Chrome talks to the real server and shows the result
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "server"))
sys.path.insert(0, os.path.join(ROOT, "tools"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
import app as server           # noqa: E402
import scenario as sc          # noqa: E402
import golden_model            # noqa: E402

NODE = shutil.which("node") or shutil.which("nodejs") or os.path.expanduser("~/.nvm/versions/node/*/bin/node")
if NODE and "*" in NODE:
    import glob
    found = sorted(glob.glob(NODE))
    NODE = found[-1] if found else None
CHROME = shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")


class PageFilesTests(unittest.TestCase):
    def test_every_module_the_page_loads_exists(self):
        with open(os.path.join(ROOT, "web", "index.html")) as f:
            html = f.read()
        self.assertIn('href="style.css"', html)
        self.assertTrue(os.path.exists(os.path.join(ROOT, "web", "style.css")))
        self.assertIn('src="js/main.js"', html)
        # follow the imports from main.js
        pending, seen = ["main.js"], set()
        while pending:
            name = pending.pop()
            if name in seen:
                continue
            seen.add(name)
            path = os.path.join(ROOT, "web", "js", name)
            self.assertTrue(os.path.exists(path), name)
            with open(path) as f:
                pending += re.findall(r'from "\./([\w.]+)"', f.read())
        self.assertGreaterEqual(len(seen), 8)

    def test_every_element_id_used_by_the_script_exists_in_the_page(self):
        with open(os.path.join(ROOT, "web", "index.html")) as f:
            html = f.read()
        ids = set(re.findall(r'id="([\w-]+)"', html))
        used = set()
        for name in os.listdir(os.path.join(ROOT, "web", "js")):
            with open(os.path.join(ROOT, "web", "js", name)) as f:
                used |= set(re.findall(r'\$\("([\w-]+)"\)', f.read()))
        generated = {"light-" + x for x in ("run", "fault", "buzzer", "motors", "moving", "holding", "estop",
                                            "lim-base", "lim-shoulder", "lim-elbow", "lim-grip", "btn-start", "btn-estop")}
        missing = used - ids - generated
        self.assertEqual(missing, set(), "ids used by the script but missing in index.html")

    def test_no_external_resources(self):
        """The page must work offline at the presentation: no CDN scripts, fonts or images."""
        for name in ["index.html", "style.css"] + ["js/" + n for n in os.listdir(os.path.join(ROOT, "web", "js"))]:
            with open(os.path.join(ROOT, "web", name)) as f:
                text = f.read()
            self.assertEqual(re.findall(r"(?:src|href)=\"https?://", text), [], name)
            self.assertNotIn("@import", text)
            self.assertNotIn("url(http", text)


@unittest.skipUnless(NODE, "node is not installed")
class NodeTests(unittest.TestCase):
    def test_page_logic_unit_tests(self):
        files = [os.path.join(ROOT, "tests", "js", n) for n in sorted(os.listdir(os.path.join(ROOT, "tests", "js")))
                 if n.endswith(".test.mjs")]
        r = subprocess.run([NODE, "--test"] + files, capture_output=True, text=True, cwd=ROOT)
        self.assertEqual(r.returncode, 0, r.stdout[-3000:] + r.stderr[-2000:])
        self.assertRegex(r.stdout, r"# fail 0|ℹ fail 0")

    def check_real_trace(self, scenario, status):
        app = server.create_app({"TESTING": True})
        resp = app.test_client().post("/api/run", data=json.dumps(scenario), content_type="application/json")
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        g = golden_model.predict(data["scenario"])
        carried = [0] + [1 if kind == "pick" else 0 for kind, _ in g["box_events"]]
        # the box_carried series: 0, then 1 at the pick, 0 at the place (duplicates cannot occur)
        series = [0]
        for kind, _ in g["box_events"]:
            series.append(1 if kind == "pick" else 0)
        expected = {"progress": g["progress"], "poses": [list(p) for p in g["poses"]], "carried": series, "status": status}
        with tempfile.TemporaryDirectory() as d:
            a, b = os.path.join(d, "resp.json"), os.path.join(d, "exp.json")
            with open(a, "w") as f:
                json.dump(data, f)
            with open(b, "w") as f:
                json.dump(expected, f)
            r = subprocess.run([NODE, os.path.join(ROOT, "tests", "js", "real_trace.check.mjs"), a, b],
                               capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("real trace OK", r.stdout)

    def test_default_run_read_through_the_page_logic(self):
        self.check_real_trace(sc.default_scenario(), "pass")

    def test_run_without_a_box(self):
        s = sc.default_scenario()
        s["box"] = None
        s["waypoints"] = s["waypoints"][:3]
        self.check_real_trace(s, "pass")

    def test_rejected_run_read_through_the_page_logic(self):
        s = sc.default_scenario()
        s["waypoints"][3]["shoulder"] = 200
        self.check_real_trace(s, "fail")


class ServerThread:
    """Runs the Flask app on a free port in a background thread (for the browser test)."""

    def __enter__(self):
        from werkzeug.serving import make_server
        self.srv = make_server("127.0.0.1", 0, server.create_app({"MAX_PARALLEL": 2, "BUSY_WAIT": 30}), threaded=True)
        self.port = self.srv.server_port
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.srv.shutdown()
        self.thread.join(5)


@unittest.skipUnless(CHROME, "Chrome is not installed")
class BrowserSmokeTests(unittest.TestCase):
    """Loads the real page in headless Chrome. The page runs a scenario on the real server and draws it."""

    @classmethod
    def setUpClass(cls):
        cls.server = ServerThread().__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.server.__exit__()

    def dom(self, query, budget=9000):
        url = "http://127.0.0.1:%d/?%s" % (self.server.port, query)
        profile = tempfile.mkdtemp()
        try:
            r = subprocess.run([CHROME, "--headless=new", "--no-sandbox", "--disable-gpu", "--user-data-dir=" + profile,
                                "--window-size=1700,1200", "--virtual-time-budget=%d" % budget, "--dump-dom", url],
                               capture_output=True, text=True, timeout=120)
        finally:
            shutil.rmtree(profile, ignore_errors=True)
        self.assertEqual(r.returncode, 0, r.stderr[-500:])
        return r.stdout

    def test_page_runs_the_default_scenario_and_shows_the_result(self):
        dom = self.dom("autorun=1&t=6500")
        self.assertIn("Pick and place succeeded", dom)
        self.assertIn(">PASS<", dom)
        self.assertIn("14,403", dom)                          # clock cycles of the run
        self.assertRegex(dom, r'id="timeText">cycle 6,500 / 14,403')
        self.assertIn('class="light green on" id="light-holding"', dom)     # the box is held at cycle 6500
        self.assertRegex(dom, r'<tr class="active">')                        # a waypoint row is highlighted
        self.assertIn('id="errorBox" class="error-box" hidden=""', dom)         # no error box on a good run

    def test_emergency_stop_events_show_the_fault(self):
        dom = self.dom("autorun=1&t=4400&events=start:2000,estop:3800")
        self.assertIn("EMERGENCY STOP", dom)
        self.assertIn("Stopped in a fault state", dom)
        self.assertIn(">FAIL<", dom)
        self.assertIn('id="light-estop"', dom)
        self.assertRegex(dom, r'class="light red on" id="light-estop"')
        self.assertRegex(dom, r'class="card scene-card fault')           # red glow (and the shake class)

    def test_server_error_is_displayed_to_the_user(self):
        dom = self.dom("autorun=1&events=explode:100")
        self.assertRegex(dom, r'<div id="errorBox" class="error-box" role="alert">')
        self.assertIn("The scenario is not valid", dom)
        self.assertIn("unknown type", dom)

    def test_the_inspector_shows_the_firmware_and_the_executing_line(self):
        dom = self.dom("autorun=1&t=3000")
        self.assertIn("MOVE_TO", dom)                         # the firmware source is listed
        self.assertRegex(dom, r'class="ln active"')           # one line is highlighted
        self.assertRegex(dom, r'id="curInstr">\d+: [A-Z]+')


if __name__ == "__main__":
    unittest.main(verbosity=1)
