"""Flask server: connects the web page to the Verilog simulation.

It contains NO arm logic and never edits the trace. Its jobs:
  * serve the static page (web/)
  * POST /api/run     validate a scenario, run the simulation, return the trace
  * GET  /api/default the default pick-and-place scenario
  * GET  /api/firmware the firmware source and its address-to-line map (for the processor inspector)
  * turn every failure into a readable JSON error instead of crashing

Errors always look like  {"error": {"stage": "validation|assembly|simulation|server", "messages": [...]}}
  400 invalid input, 413 request too large, 500 assembler / simulator problem,
  503 server busy, 504 simulation took too long.

Every run works in its own temporary folder, which is deleted afterwards, so runs never interfere.
"""
import logging
import os
import sys
import tempfile
import threading

from flask import Flask, jsonify, request, send_from_directory

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import scenario as sc       # noqa: E402
import simulate             # noqa: E402

WEB_DIR = os.path.join(ROOT, "web")
TEMP_PREFIX = "robotarm_"

log = logging.getLogger("robotarm")


def error_response(status, stage, messages):
    if isinstance(messages, str):
        messages = [messages]
    return jsonify({"error": {"stage": stage, "messages": list(messages)}}), status


def create_app(config=None):
    app = Flask(__name__, static_folder=None)
    app.config.update(
        MAX_CONTENT_LENGTH=256 * 1024,      # a scenario is a few KB; refuse anything big
        SIM_TIMEOUT=30,                     # seconds of real time for one simulation
        MAX_PARALLEL=2,                     # simulations running at the same time
        BUSY_WAIT=2.0,                      # seconds a request waits for a free slot
    )
    if config:
        app.config.update(config)
    slots = threading.BoundedSemaphore(app.config["MAX_PARALLEL"])
    app.extensions["slots"] = slots

    # The firmware is assembled once and again only when the source file changes.
    firmware_cache = {"mtime": None, "asm": None}
    cache_lock = threading.Lock()

    def get_firmware():
        with cache_lock:
            mtime = os.path.getmtime(sc.FIRMWARE)
            if firmware_cache["mtime"] != mtime:
                firmware_cache["asm"] = sc.firmware_assembly()
                firmware_cache["mtime"] = mtime
            return firmware_cache["asm"]

    # ------------------------------------------------------------------ static page
    @app.route("/")
    def index():
        return send_from_directory(WEB_DIR, "index.html")

    @app.route("/<path:filename>")
    def static_files(filename):
        if filename == "api/run":                  # a GET to a POST-only address
            return error_response(405, "server", "method not allowed: use POST")
        if filename.startswith("api/"):
            return error_response(404, "server", "unknown address")
        return send_from_directory(WEB_DIR, filename)

    # ------------------------------------------------------------------ API
    @app.route("/api/health")
    def health():
        return jsonify({"ok": True})

    @app.route("/api/default")
    def default():
        # the page starts with the conveyor demo; ?mode=table gives the older single-box pick and place
        if request.args.get("mode") == "table":
            return jsonify(sc.default_scenario())
        return jsonify(sc.demo_scenario())

    @app.route("/api/firmware")
    def firmware():
        try:
            asm = get_firmware()
            with open(sc.FIRMWARE) as f:
                source = f.read()
        except sc.ScenarioError as e:
            return error_response(500, "assembly", e.problems)
        return jsonify({"source": source, **asm.json_map()})

    @app.route("/api/run", methods=["POST"])
    def run():
        data = request.get_json(silent=True)
        if data is None:
            return error_response(400, "validation", "the request body must be a JSON scenario")

        # 1. validate: reject bad input with all problems listed
        try:
            clean = sc.validate(data)
        except sc.ScenarioError as e:
            return error_response(400, "validation", e.problems)

        # 2. firmware (assembled again only if it changed)
        try:
            asm = get_firmware()
        except sc.ScenarioError as e:
            return error_response(500, "assembly", e.problems)

        # 3. simulate in a private temporary folder
        if not slots.acquire(timeout=app.config["BUSY_WAIT"]):
            return error_response(503, "server", "the server is busy with other simulations, try again")
        try:
            with tempfile.TemporaryDirectory(prefix=TEMP_PREFIX) as workdir:
                trace = sc.run_clean(clean, asm, workdir, timeout=app.config["SIM_TIMEOUT"])
        except simulate.SimulationTimeout as e:
            return error_response(504, "simulation", str(e))
        except simulate.SimulationError as e:
            return error_response(500, "simulation", str(e).splitlines() or ["simulation failed"])
        finally:
            slots.release()

        return jsonify({"scenario": clean, "trace": trace, "map": asm.json_map()})

    # ------------------------------------------------------------------ errors
    @app.errorhandler(413)
    def too_large(_e):
        return error_response(413, "validation", "the request is too large")

    @app.errorhandler(404)
    def not_found(_e):
        return error_response(404, "server", "not found")

    @app.errorhandler(405)
    def wrong_method(_e):
        return error_response(405, "server", "method not allowed")

    @app.errorhandler(Exception)
    def unexpected(e):
        log.exception("unexpected error")
        return error_response(500, "server", "internal server error")

    return app


def main():
    host = os.environ.get("ROBOTARM_HOST", "127.0.0.1")
    port = int(os.environ.get("ROBOTARM_PORT", "5000"))
    print("Robot arm server: http://%s:%d" % (host, port))
    create_app().run(host=host, port=port, threaded=True)


if __name__ == "__main__":
    main()
