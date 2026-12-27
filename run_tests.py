#!/usr/bin/env python3
"""Regression runner: one command that runs every test and prints a one-page summary.

    python3 run_tests.py            run everything
    python3 run_tests.py -v         also show the output of every step

Exit code 0 only if everything passed. Run it after every change.

Steps
  1. Verilog module testbenches   tb/modules/tb_*.v     (each prints "<NAME> TEST: N passed, M failed")
  2. Python unit tests            tests/test_assembler.py, test_trace.py, test_scenarios.py (full simulation runs)
  2b. Flask server, web page      tests/test_server.py, tests/test_web.py (need Flask; the page tests also use node and Chrome)
  3. Assembly tests               tests/asm/*.asm (bare processor), tests/system/*.asm (with peripherals)
"""
import glob
import os
import re
import subprocess
import sys
import time
import unittest

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(ROOT, "tests"))
import run_asm_tests as asmtests  # noqa: E402

BUILD = os.path.join(ROOT, "build")


def run_module_testbenches(verbose):
    """Compile and run every tb/modules/tb_*.v. Returns a list of (name, passed, failed, ok)."""
    rows = []
    os.makedirs(BUILD, exist_ok=True)
    for tb_path in sorted(glob.glob(os.path.join(ROOT, "tb", "modules", "tb_*.v"))):
        top = os.path.basename(tb_path)[:-2]
        exe = os.path.join(BUILD, top + ".vvp")
        cmd = [asmtests.find_tool("iverilog"), "-g2012", "-s", top, "-o", exe] + \
              asmtests.rtl_files() + [tb_path]
        c = subprocess.run(cmd, capture_output=True, text=True)
        if c.returncode != 0:
            rows.append((top, 0, 0, False))
            print(c.stdout + c.stderr)
            continue
        r = subprocess.run([asmtests.find_tool("vvp"), exe], capture_output=True, text=True, timeout=300)
        m = re.search(r"TEST: (\d+) passed, (\d+) failed", r.stdout)
        if not m:
            rows.append((top, 0, 0, False))
            print(r.stdout)
            continue
        passed, failed = int(m.group(1)), int(m.group(2))
        ok = failed == 0 and passed > 0
        rows.append((top, passed, failed, ok))
        if verbose or not ok:
            print("\n".join(l for l in r.stdout.splitlines() if "FAIL" in l or verbose))
    return rows


def run_unittest_module(module_name):
    sys.path.insert(0, os.path.join(ROOT, "tests"))
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    suite = unittest.defaultTestLoader.loadTestsFromName(module_name)
    result = unittest.TextTestRunner(stream=open(os.devnull, "w"), verbosity=0).run(suite)
    bad = len(result.failures) + len(result.errors)
    for test, trace in result.failures + result.errors:
        print("%s failed: %s\n%s" % (module_name, test, trace))
    return result.testsRun - bad, bad


def flask_python():
    """A python interpreter that can import flask: this one, or the project's virtual environment."""
    import importlib.util
    if importlib.util.find_spec("flask"):
        return sys.executable
    for candidate in (os.path.join(ROOT, ".venv", "bin", "python"),
                      os.path.expanduser("~/.local/venv-cet/bin/python")):
        if os.path.exists(candidate):
            return candidate
    return None


def run_flask_tests(filename):
    """Run a test file that needs flask with a python that has it. Returns (passed, failed, note)."""
    py = flask_python()
    if py is None:
        return 0, 1, "Flask is not installed (pip install -r requirements.txt)"
    r = subprocess.run([py, os.path.join(ROOT, "tests", filename)], capture_output=True, text=True)
    m = re.search(r"Ran (\d+) tests", r.stderr)
    total = int(m.group(1)) if m else 0
    ok = r.returncode == 0 and total > 0
    if not ok:
        print(r.stderr[-3000:])
    return (total, 0, "") if ok else (0, max(total, 1), "see output above")


def main():
    verbose = "-v" in sys.argv
    start = time.time()
    all_ok = True
    lines = []

    print("== 1. Verilog module testbenches")
    for name, passed, failed, ok in run_module_testbenches(verbose):
        lines.append(("%-28s" % name, "%d checks" % (passed + failed), ok))
        all_ok &= ok

    print("== 2. Python tests (assembler, trace, firmware scenarios, conveyor world)")
    for module_name in ("test_assembler", "test_trace", "test_scenarios", "test_conveyor"):
        passed, failed = run_unittest_module(module_name)
        ok = failed == 0 and passed > 0
        lines.append(("%-28s" % (module_name + ".py"), "%d tests" % (passed + failed), ok))
        all_ok &= ok

    print("== 2b. Flask server and web page tests")
    for filename in ("test_server.py", "test_web.py"):
        passed, failed, note = run_flask_tests(filename)
        ok = failed == 0 and passed > 0
        lines.append(("%-28s" % filename, "%d tests %s" % (passed + failed, note), ok))
        all_ok &= ok

    print("== 3. Instruction tests (assembly programs on the processor)")
    results, coverage = asmtests.run_all(verbose=True)
    for r in results:
        lines.append(("%-28s" % (r["suite"] + "/" + r["name"]), "%d checks" % r["checks"], r["ok"]))
        all_ok &= r["ok"]
    untested = [n for n, e in coverage.items() if not e]
    if untested:
        print("untested instructions: " + ", ".join(untested))
        all_ok = False
    asmtests.write_coverage_table(coverage, os.path.join(ROOT, "docs", "instruction_coverage.md"))

    print("\n" + "=" * 52)
    print(" REGRESSION SUMMARY")
    print("=" * 52)
    for name, detail, ok in lines:
        print(" %-4s %s %s" % ("PASS" if ok else "FAIL", name, detail))
    tested = len(coverage) - len(untested)
    print("-" * 52)
    print(" instructions tested: %d/%d" % (tested, len(coverage)))
    print(" time: %.1f s" % (time.time() - start))
    print(" RESULT: %s" % ("ALL PASSED" if all_ok else "FAILURES"))
    print("=" * 52)
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
