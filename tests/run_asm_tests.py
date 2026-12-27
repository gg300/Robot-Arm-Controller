#!/usr/bin/env python3
"""Runs every tests/asm/*.asm program on the Verilog processor and checks the results.

How a test file works
---------------------
Plain assembly plus comment lines that this script reads:

    ; COVERS ADD, SUB          instructions this file tests (used for the coverage table)
    ; EXPECT CP: A=7 FLAGS=Z   expected values at the next checkpoint (the Nth "EXPECT CP:"
                               line belongs to the Nth write to the test port, address 511)
    ; EXPECT: X=15 HALTED=1    expected values when the program has stopped

Keys: A X Y SP PC  FLAGS (letters from ZNCV, or 0 for none)  CYCLES HALTED ILLEGAL  MEM[addr]
Values: decimal or 0x hex.
"""
import glob
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import assembler  # noqa: E402

BUILD = os.path.join(ROOT, "build")
# (folder, testbench top, executable). tests/asm run on the bare processor with a fake peripheral,
# tests/system run on the processor connected to the real arm peripherals.
SUITES = [("asm", "run_program"), ("system", "run_system")]


def sim_exe(top):
    return os.path.join(BUILD, top + ".vvp")


def find_tool(name):
    """Find iverilog/vvp, also in ~/.local/bin where the project installs them."""
    path = os.environ.get("PATH", "") + os.pathsep + os.path.expanduser("~/.local/bin")
    found = shutil.which(name, path=path)
    if not found:
        sys.exit("error: '%s' not found. Install Icarus Verilog (see README)." % name)
    return found


def rtl_files():
    return sorted(glob.glob(os.path.join(ROOT, "rtl", "*.v"))) + \
           sorted(glob.glob(os.path.join(ROOT, "rtl", "peripherals", "*.v")))


def compile_simulators():
    os.makedirs(BUILD, exist_ok=True)
    for _folder, top in SUITES:
        cmd = [find_tool("iverilog"), "-g2012", "-s", top, "-o", sim_exe(top)] + rtl_files() + \
              [os.path.join(ROOT, "tb", top + ".v")]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit("compile failed:\n" + r.stdout + r.stderr)


# ---------------------------------------------------------------------------
def parse_value(text):
    return int(text, 0)


def parse_flags(text):
    """'ZC' -> 'ZC', '0' -> '' (letters kept in Z N C V order)."""
    if text == "0":
        return ""
    return "".join(ch for ch in "ZNCV" if ch in text.upper())


def read_expectations(source):
    """Return (covers, checkpoint_expectations, final_expectations)."""
    covers, checkpoints, final = [], [], {}
    for line in source.splitlines():
        s = line.strip()
        m = re.match(r";\s*COVERS\s+(.*)$", s)
        if m:
            covers += [c.strip().upper() for c in m.group(1).split(",") if c.strip()]
            continue
        m = re.match(r";\s*EXPECT(\s+CP)?\s*:\s*(.*)$", s)
        if m:
            pairs = dict(re.findall(r"([A-Za-z]+(?:\[\d+\])?)=(\S+)", m.group(2)))
            if m.group(1):
                checkpoints.append(pairs)
            else:
                final.update(pairs)
    return covers, checkpoints, final


def parse_sim_output(text):
    """Turn the simulator printout into checkpoints, final state and memory."""
    cps, final, mem, timeout = [], {}, {}, False
    for line in text.splitlines():
        if line.startswith("CP "):
            f = dict(re.findall(r"(\w+)=(\w+)", line))
            cps.append({"A": int(f["A"], 16), "X": int(f["X"], 16), "Y": int(f["Y"], 16),
                        "SP": int(f["SP"], 16), "FLAGS": f["FLAGS"]})
        elif line.startswith("FINAL "):
            f = dict(re.findall(r"(\w+)=(\w+)", line))
            final = {k: int(f[k], 16) for k in ("A", "X", "Y", "SP", "PC")}
            final["FLAGS"] = f["FLAGS"]
            final["HALTED"] = int(f["HALTED"])
            final["ILLEGAL"] = int(f["ILLEGAL"])
            final["CYCLES"] = int(f["CYCLES"])
        elif line.startswith("MEM "):
            _, addr, val = line.split()
            mem[int(addr)] = int(val, 16)
        elif line.startswith("TIMEOUT"):
            timeout = True
    return cps, final, mem, timeout


def flags_from_bits(bits):
    return "".join(ch for bit, ch in zip(bits, "ZNCV") if bit == "1")


def compare(expected, actual, memory, label, problems):
    """Compare one dictionary of expectations with the actual values."""
    checks = 0
    for key, text in expected.items():
        checks += 1
        key_u = key.upper()
        if key_u == "FLAGS":
            want, got = parse_flags(text), actual_flags(actual)
            if want != got:
                problems.append("%s FLAGS: expected %s, got %s" % (label, want or "none", got or "none"))
            continue
        m = re.match(r"MEM\[(\d+)\]$", key_u)
        if m:
            addr = int(m.group(1))
            got = memory.get(addr, 0)
            want = parse_value(text)
            if want != got:
                problems.append("%s MEM[%d]: expected 0x%04X, got 0x%04X" % (label, addr, want, got))
            continue
        if key_u not in actual:
            problems.append("%s: unknown key %s" % (label, key))
            continue
        want, got = parse_value(text), actual[key_u]
        if want != got:
            problems.append("%s %s: expected 0x%X (%d), got 0x%X (%d)" % (label, key_u, want, want, got, got))
    return checks


def actual_flags(actual):
    return flags_from_bits(actual["FLAGS"]) if isinstance(actual["FLAGS"], str) and \
        set(actual["FLAGS"]) <= set("01") else actual["FLAGS"]


def run_one(path, top="run_program"):
    """Assemble and simulate one test file. Returns a result dictionary."""
    name = os.path.basename(path)
    with open(path) as f:
        source = f.read()
    result = {"name": name, "suite": os.path.basename(os.path.dirname(path)), "ok": False, "checks": 0, "problems": [], "covers": []}

    covers, cp_expect, final_expect = read_expectations(source)
    result["covers"] = covers

    asm = assembler.assemble_text(source)
    if asm.errors:
        for line_no, msg in asm.errors:
            result["problems"].append("assembler line %d: %s" % (line_no, msg))
        return result

    # every instruction named in COVERS must really appear in the program
    used = {m.upper() for m in re.findall(r"^\s*(?:\w+:\s*)?([A-Za-z]+)\b", source, re.MULTILINE)}
    for c in covers:
        if c not in used:
            result["problems"].append("COVERS lists %s but the program never uses it" % c)

    folder = os.path.basename(os.path.dirname(path))
    os.makedirs(os.path.join(BUILD, folder), exist_ok=True)
    hex_path = os.path.join(BUILD, folder, name.replace(".asm", ".hex"))
    with open(hex_path, "w") as f:
        f.write(asm.hex_text())
    with open(hex_path.replace(".hex", ".lst"), "w") as f:
        f.write(asm.listing_text())

    r = subprocess.run([find_tool("vvp"), sim_exe(top), "+HEX=" + hex_path, "+MAXCYCLES=20000"],
                       capture_output=True, text=True, timeout=60)
    cps, final, mem, timeout = parse_sim_output(r.stdout)
    if timeout or not final:
        result["problems"].append("simulation did not finish (timeout)")
        return result

    if len(cps) != len(cp_expect):
        result["problems"].append("program reached %d checkpoints but the file has %d EXPECT CP lines"
                                  % (len(cps), len(cp_expect)))
    for i, exp in enumerate(cp_expect[:len(cps)]):
        label = "checkpoint %d" % (i + 1)
        actual = dict(cps[i])
        actual["FLAGS"] = cps[i]["FLAGS"]
        result["checks"] += compare(exp, actual, {}, label, result["problems"])

    final_actual = dict(final)
    result["checks"] += compare(final_expect, final_actual, mem, "final", result["problems"])

    result["ok"] = not result["problems"] and result["checks"] > 0
    if result["checks"] == 0:
        result["problems"].append("file has no EXPECT lines")
    return result


def run_all(verbose=True):
    """Run every file. Returns (results, coverage) where coverage maps mnemonic -> [(file, ok)]."""
    compile_simulators()
    results = []
    for folder, top in SUITES:
        for path in sorted(glob.glob(os.path.join(ROOT, "tests", folder, "*.asm"))):
            res = run_one(path, top)
            results.append(res)
            if verbose:
                print("  %-4s %-8s %-24s %3d checks" % ("PASS" if res["ok"] else "FAIL", folder,
                                                         res["name"], res["checks"]))
                for p in res["problems"]:
                    print("         - " + p)

    coverage = {name: [] for name in assembler.OPCODES}
    for res in results:
        for c in res["covers"]:
            if c in coverage:
                coverage[c].append((res["name"], res["ok"]))
    return results, coverage


def write_coverage_table(coverage, path):
    lines = ["# Instruction test coverage", "",
             "Generated by `python3 run_tests.py`. Do not edit by hand.", "",
             "| Instruction | Opcode | Test file(s) | Result |", "|---|---|---|---|"]
    for name, (code, _fmt) in sorted(assembler.OPCODES.items(), key=lambda kv: kv[1][0]):
        entries = coverage[name]
        files = ", ".join(sorted({f for f, _ in entries})) or "-"
        if not entries:
            outcome = "NOT TESTED"
        else:
            outcome = "PASS" if all(ok for _, ok in entries) else "FAIL"
        lines.append("| %s | 0x%02X | %s | %s |" % (name, code, files, outcome))
    with open(path, "w") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    res, cov = run_all()
    write_coverage_table(cov, os.path.join(ROOT, "docs", "instruction_coverage.md"))
    bad = [r for r in res if not r["ok"]]
    untested = [n for n, e in cov.items() if not e]
    print("%d/%d files passed; untested instructions: %s" % (len(res) - len(bad), len(res), untested or "none"))
    sys.exit(1 if bad or untested else 0)
