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
        # follow the imports from main.js (also the one that is loaded only when WebGL works)
        pending, seen = ["main.js"], set()
        while pending:
            name = pending.pop()
            if name in seen:
                continue
            seen.add(name)
            path = os.path.join(ROOT, "web", "js", name)
            self.assertTrue(os.path.exists(path), name)
            with open(path) as f:
                text = f.read()
            pending += re.findall(r'from "\./([\w.]+)"', text)
            pending += re.findall(r'import\("\./([\w.]+)"\)', text)
        self.assertGreaterEqual(len(seen), 12)
        self.assertIn("scene3d.js", seen)

    def test_the_import_map_points_to_files_that_exist(self):
        """three.js is part of the project, so the page works without internet."""
        with open(os.path.join(ROOT, "web", "index.html")) as f:
            html = f.read()
        imports = json.loads(re.search(r'<script type="importmap">(.*?)</script>', html, re.S).group(1))["imports"]
        self.assertIn(html.index("importmap"), range(0, html.index('type="module"')), "the import map comes before the first module")
        self.assertTrue(os.path.exists(os.path.join(ROOT, "web", imports["three"])))
        folder = os.path.join(ROOT, "web", imports["three/addons/"])
        for name in ("Reflector.js", "RoundedBoxGeometry.js", "RoomEnvironment.js"):
            self.assertTrue(os.path.exists(os.path.join(folder, name)), name)
        self.assertTrue(os.path.exists(os.path.join(ROOT, "web", "vendor", "three", "LICENSE")))
        # every file the 3D scene imports through the bare name "three/addons/..." exists
        with open(os.path.join(ROOT, "web", "js", "scene3d.js")) as f:
            for name in re.findall(r'from "three/addons/([\w.]+)"', f.read()):
                self.assertTrue(os.path.exists(os.path.join(folder, name)), name)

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


GL_FLAGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]   # software WebGL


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

    def dom(self, query, budget=12000, flags=("--disable-gpu",)):
        url = "http://127.0.0.1:%d/?%s" % (self.server.port, query)
        profile = tempfile.mkdtemp()
        try:
            r = subprocess.run([CHROME, "--headless=new", "--no-sandbox", *flags, "--user-data-dir=" + profile,
                                "--window-size=1700,1000", "--virtual-time-budget=%d" % budget, "--dump-dom", url],
                               capture_output=True, text=True, timeout=240)
        finally:
            shutil.rmtree(profile, ignore_errors=True)
        self.assertEqual(r.returncode, 0, r.stderr[-500:])
        return r.stdout

    def dom_gl(self, query, budget=25000):
        """The same, with software WebGL switched on (the default headless Chrome has no WebGL)."""
        return self.dom(query, budget, flags=GL_FLAGS)

    def test_the_page_starts_by_itself_and_shows_only_the_simulation(self):
        dom = self.dom("t=16200")
        self.assertRegex(dom, r'id="countNum">\d+<')                       # the box counter is running
        self.assertIn('id="counter" class="counter">', dom)                  # counter is visible (not hidden)
        self.assertNotIn('id="sceneEmpty" class="scene-empty">', dom)        # the "starting" cover is gone
        # both drawers exist but are closed
        self.assertRegex(dom, r'<aside id="inspectorDrawer" class="drawer right"')
        self.assertRegex(dom, r'<aside id="detailsDrawer" class="drawer left"')
        self.assertNotRegex(dom, r'class="drawer (left|right) open"')
        self.assertIn('id="errorBox" class="error-box" hidden=""', dom)

    def test_the_conveyor_demo_runs_and_is_summarised(self):
        dom = self.dom("t=16200&details=1")
        self.assertIn("Conveyor running:", dom)
        self.assertIn(">PASS<", dom)
        self.assertRegex(dom, r'class="drawer left open"')
        self.assertRegex(dom, r'id="timeText" class="time">cycle 16,200 / 28,000')
        self.assertRegex(dom, r'<tr class="active">')                       # the waypoint the arm works on
        self.assertIn('id="loopChip" class="chip"', dom)                    # the round is repeated

    def test_the_round_is_repeated_for_ever(self):
        """Start playing just before the end of the repeated round (the round ends at about cycle 24,600 in the
        28,000 cycle simulation) at the highest speed. The clock must jump back into the round and go on,
        and the box counter must keep counting. Without the repeat it would stop at the end of the trace."""
        dom = self.dom("t=24500&play=1&speed=8")
        cycle = int(re.search(r'data-cycle="(\d+)"', dom).group(1))
        self.assertTrue(13000 <= cycle < 24500, "the clock jumped back into the repeated round: %d" % cycle)
        self.assertIn("⏸ Pause", dom)                                         # still playing, it did not stop at the end
        self.assertIn('id="loopChip" class="chip"', dom)
        # two boxes were moved before the end of the round. After the jump back the counter must go on from 2
        # (the box counted in the round plus the box counted before it), it must not fall back to 1.
        boxes = int(re.search(r'id="countNum">(\d+)<', dom).group(1))
        self.assertGreaterEqual(boxes, 2)

    def test_emergency_stop_shows_the_fault_and_the_release_button(self):
        dom = self.dom("t=9200&events=start:2600,estop:8800")
        self.assertIn("EMERGENCY STOP", dom)
        self.assertRegex(dom, r'id="sceneWrap" class="stage fault')
        self.assertRegex(dom, r'<button id="btnRelease" class="release"[^>]*>')
        self.assertNotRegex(dom, r'<button id="btnRelease" class="release"[^>]*hidden')
        self.assertRegex(dom, r'<button id="btnEstop" class="estop"[^>]*hidden')
        self.assertNotIn('id="loopChip" class="chip">', dom, "a run that ended in a fault is not repeated")

    def test_the_emergency_stop_button_stops_the_arm_at_that_moment(self):
        """The button pauses at the current cycle, adds the stop at that cycle, runs the simulation again and
        continues there. ?autopress presses it once after the first run. Only facts that come from the trace are
        checked here (event list, summary, loop chip): which lamp is lit depends on the frame that happens to be
        drawn when the page is read, and that is tested with a fixed cycle in test_emergency_stop_shows_the_fault."""
        dom = self.dom("t=9000&autopress=btnEstop", budget=30000)
        self.assertRegex(dom, r'<td class="evtype estop">Emergency stop</td><td><input type="number" step="1" value="9000">')
        self.assertIn("Stopped in a fault state", dom)
        self.assertIn(">FAIL<", dom)
        self.assertNotIn('id="loopChip" class="chip">', dom)               # a run that ended in a fault is not repeated

    def test_release_and_restart_recovers_and_the_loop_goes_on(self):
        dom = self.dom("t=9500&events=start:2600,estop:8800&autopress=btnRelease&speed=8", budget=40000)
        # the release is added at the playback cycle + 200, the start press 800 cycles after it. (The cycle is where
        # the fault trace ends if that is before 9500, so only the relation between the two events is fixed.)
        release = int(re.search(r'<td class="evtype release">Release</td><td><input type="number" step="1" value="(\d+)">', dom).group(1))
        start = int(re.search(r'<td class="evtype start">Start</td><td><input type="number" step="1" value="(\d+)">[^S]*?<td class="evtype start">Start</td><td><input type="number" step="1" value="(\d+)">', dom, re.S).group(2))
        self.assertGreaterEqual(release, 9000)
        self.assertEqual(start - release, 800)
        self.assertIn("dropped on the floor", dom, "the box that was in the gripper fell when the recovery opened the gripper")
        self.assertIn('id="loopChip" class="chip"', dom, "after the recovery the rounds are repeated again")

    def test_server_error_is_displayed_to_the_user(self):
        dom = self.dom("events=explode:100")
        self.assertRegex(dom, r'<div id="errorBox" class="error-box" role="alert">')
        self.assertIn("The scenario is not valid", dom)
        self.assertIn("unknown type", dom)

    def test_the_inspector_shows_the_firmware_and_the_executing_line(self):
        dom = self.dom("t=16200&inspector=1")
        self.assertRegex(dom, r'class="drawer right open"')
        self.assertIn("MOVE_TO", dom)
        self.assertRegex(dom, r'class="ln active"')
        self.assertRegex(dom, r'id="curInstr">\d+: [A-Z]+')

    def test_the_table_demo_is_still_there(self):
        dom = self.dom("scenario=table&t=6500&details=1")
        self.assertIn("Pick and place succeeded", dom)
        self.assertIn('class="light green on" id="light-holding"', dom)      # the box is held at cycle 6500
        self.assertNotIn('id="counter" class="counter">', dom)               # no conveyor counter in the table demo


@unittest.skipUnless(CHROME, "Chrome is not installed")
class Scene3DTests(unittest.TestCase):
    """The 3D scene in a real browser with software WebGL, and the fallback when there is no WebGL."""

    @classmethod
    def setUpClass(cls):
        cls.server = ServerThread().__enter__()
        cls.gl = cls.has_webgl()

    @classmethod
    def tearDownClass(cls):
        cls.server.__exit__()

    @classmethod
    def chrome(cls, args, flags):
        profile = tempfile.mkdtemp()
        try:
            return subprocess.run([CHROME, "--headless=new", "--no-sandbox", *flags, "--user-data-dir=" + profile,
                                   "--window-size=1600,900", "--virtual-time-budget=25000", *args],
                                  capture_output=True, text=True, timeout=240)
        finally:
            shutil.rmtree(profile, ignore_errors=True)

    @classmethod
    def has_webgl(cls):
        page = os.path.join(tempfile.mkdtemp(), "gl.html")
        with open(page, "w") as f:
            f.write("<title></title><script>document.title = document.createElement('canvas').getContext('webgl2') ? 'yes' : 'no'</script>")
        r = cls.chrome(["--dump-dom", "file://" + page], GL_FLAGS)
        return "<title>yes</title>" in r.stdout

    def url(self, query):
        return "http://127.0.0.1:%d/?%s" % (self.server.port, query)

    def dom(self, query, flags=GL_FLAGS, wait_for_frame=True):
        """Software WebGL needs a few seconds to compile the shaders. If the page is read before the first frame
        is drawn there are no frame statistics yet: then read it again (at most three times)."""
        for _attempt in range(3):
            r = self.chrome(["--dump-dom", self.url(query)], flags)
            self.assertEqual(r.returncode, 0, r.stderr[-300:])
            if not wait_for_frame or 'data-draws="' in r.stdout:
                break
        return r.stdout

    def stat(self, dom, name):
        return int(re.search(r'data-%s="(\d+)"' % name, dom).group(1))

    def test_the_3d_scene_is_used_and_stays_cheap(self):
        if not self.gl:
            self.skipTest("this Chrome has no software WebGL")
        dom = self.dom("t=16200&quality=high")
        self.assertIn('data-renderer="webgl"', dom)
        self.assertNotIn("data-render-error", dom)
        draws, triangles = self.stat(dom, "draws"), self.stat(dom, "triangles")
        # a whole frame: shadow map, mirror pass, main pass, grading pass. Instancing keeps the number of draw calls low.
        self.assertTrue(60 <= draws <= 600, draws)
        self.assertTrue(30000 <= triangles <= 400000, triangles)
        self.assertRegex(dom, r'<section id="gfxRow">')                      # the graphics settings are available
        self.assertIn("triangles", re.search(r'id="gfxInfo"[^>]*>([^<]*)<', dom).group(1))

    def test_lower_quality_does_less_work(self):
        if not self.gl:
            self.skipTest("this Chrome has no software WebGL")
        high = self.dom("t=16200&quality=high")
        low = self.dom("t=16200&quality=low")
        self.assertIn('data-quality="low"', low)
        self.assertLess(self.stat(low, "triangles"), self.stat(high, "triangles") * 0.6, "no mirror pass and no shadows")
        self.assertLess(self.stat(low, "draws"), self.stat(high, "draws") * 0.6)

    def test_the_picture_is_a_real_3d_scene(self):
        """Take a screenshot and look at the pixels: the orange arm must be there, the floor must show a reflection."""
        if not self.gl:
            self.skipTest("this Chrome has no software WebGL")
        from png_util import read_png, count_pixels
        orange = lambda r, g, b: r > 190 and 60 < g < 140 and b < 60
        shots = {}
        for q in ("high", "low"):
            for _attempt in range(3):                        # software WebGL may need a moment to draw the first frame
                path = os.path.join(tempfile.mkdtemp(), q + ".png")
                r = self.chrome(["--screenshot=" + path, self.url("t=16200&quality=" + q)], GL_FLAGS)
                self.assertEqual(r.returncode, 0, r.stderr[-300:])
                shots[q] = read_png(path)
                if count_pixels(shots[q], orange) > 400:
                    break
        w, h, _c, rows = shots["high"]
        self.assertGreater(count_pixels(shots["high"], orange), 400, "the orange arm is drawn")
        # the picture is not flat: many different colours and a wide brightness range
        sample = {rows[y][x * 4 // 4 * 1: x * 1 + 3] for y in range(0, h, 40) for x in range(0, w * (4 if _c == 4 else 3) - 4, 48)}
        self.assertGreater(len(sample), 120)
        # the reflection: below the plinth the floor shows the orange of the arm again (dimmer than the arm itself)
        reflected = lambda r, g, b: r > 110 and r > g * 1.6 and r > b * 2.0
        top = count_pixels((w, h // 2, _c, rows[: h // 2]), reflected)
        bottom = count_pixels((w, h - h // 2, _c, rows[h // 2:]), reflected)
        self.assertGreater(bottom, 40, "the arm is mirrored in the floor")
        low_bottom = count_pixels((w, h - h // 2, shots["low"][2], shots["low"][3][h // 2:]), reflected)
        self.assertLess(low_bottom, bottom, "the lowest quality has no mirror")
        self.assertGreater(top, 0)

    def shot(self, query):
        """A screenshot of the 3D page as a decoded PNG. Software WebGL sometimes needs a second try for the first frame."""
        from png_util import read_png, count_pixels
        for _attempt in range(3):
            path = os.path.join(tempfile.mkdtemp(), "shot.png")
            r = self.chrome(["--screenshot=" + path, self.url(query)], GL_FLAGS)
            self.assertEqual(r.returncode, 0, r.stderr[-300:])
            png = read_png(path)
            if count_pixels(png, lambda r_, g, b: r_ > 190 and 60 < g < 140 and b < 60) > 400:      # the arm is in the picture
                return png
        self.fail("the 3D scene was not drawn")

    @staticmethod
    def best_shift(a, b, x0, x1, y0=573, y1=591, reach=3):
        """How many pixels the picture b has moved to the right compared with a (negative: to the left), in a strip."""
        _w, _h, c, rows_a = a
        rows_b = b[3]
        lum = lambda rows, y, x: rows[y][x * c] * 0.3 + rows[y][x * c + 1] * 0.59 + rows[y][x * c + 2] * 0.11
        best = {}
        for shift in range(-reach, reach + 1):
            total = 0
            for y in range(y0, y1):
                for x in range(x0, x1):
                    total += abs(lum(rows_a, y, x) - lum(rows_b, y, x + shift))
            best[shift] = total / ((y1 - y0) * (x1 - x0))
        return min(best, key=best.get), best

    def test_the_belt_tread_moves_the_same_way_as_the_boxes_on_it(self):
        """The boxes on both belts travel to the left. The stripes of the belts must travel to the left as well:
        the screenshot one belt step later shows the same stripes about one pixel further left."""
        if not self.gl:
            self.skipTest("this Chrome has no software WebGL")
        t0 = self.shot("t=2000&quality=high")
        right_step = self.shot("t=2004&quality=high")        # the right belt moves one unit in 4 clock cycles
        left_step = self.shot("t=2016&quality=high")         # the left belt moves one unit in 16 clock cycles
        # strips on the belt surfaces where no box stands at that time (the free end of the right belt, most of the left belt)
        shift_r, sad_r = self.best_shift(t0, right_step, 1345, 1445)
        shift_l, sad_l = self.shift_left = self.best_shift(t0, left_step, 200, 520)
        self.assertLess(shift_r, 0, "right belt: stripes moved to the right (%s)" % sad_r)
        self.assertLess(shift_l, 0, "left belt: stripes moved to the right (%s)" % sad_l)
        self.assertLess(sad_r[-1], sad_r[1], "right belt: a move of one pixel to the left explains the picture better than one to the right")
        self.assertLess(sad_l[-1], sad_l[1], "left belt: the same")

    def test_without_webgl_the_page_falls_back_to_the_2d_scene(self):
        dom = self.dom("t=16200", flags=["--disable-gpu"], wait_for_frame=False)
        self.assertIn('data-renderer="svg"', dom)
        self.assertIn("data-render-error", dom)
        self.assertRegex(dom, r'<section id="gfxRow" hidden')                 # no graphics settings in the 2D scene
        self.assertRegex(dom, r'<svg [^>]*viewBox="0 0 1000 620"')
        self.assertRegex(dom, r'id="countNum">\d+<')                         # the simulation still runs

    def test_the_2d_scene_can_be_chosen_on_purpose(self):
        if not self.gl:
            self.skipTest("this Chrome has no software WebGL")
        dom = self.dom("t=16200&renderer=svg", wait_for_frame=False)
        self.assertIn('data-renderer="svg"', dom)
        self.assertNotIn("data-render-error", dom)


if __name__ == "__main__":
    unittest.main(verbosity=1)
