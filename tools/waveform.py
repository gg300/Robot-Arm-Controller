#!/usr/bin/env python3
"""Run a scenario and write a waveform file for GTKWave.

    python3 tools/waveform.py                      default pick and place -> build/wave.vcd
    python3 tools/waveform.py --max-cycles 3000    only the first 3000 cycles (smaller file)
    gtkwave build/wave.vcd                          then add signals, e.g. core.state, core.pc, pos_base

Useful signals: dut.core.state (FETCH/DECODE/EXECUTE/WRITEBACK), dut.core.rf.pc, dut.core.rf.a,
dut.arm.pos_base, dut.arm.estop_latch.
"""
import argparse
import os
import sys
import tempfile

import scenario as sc
import simulate


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-o", "--output", default=os.path.join(simulate.ROOT, "build", "wave.vcd"))
    ap.add_argument("--max-cycles", type=int, default=None)
    args = ap.parse_args()

    scenario = sc.default_scenario()
    if args.max_cycles:
        scenario["max_cycles"] = max(1000, args.max_cycles)
    clean = sc.validate(scenario)
    asm = sc.firmware_assembly()
    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        image = sc.build_image(clean, asm.words)
        hex_path = os.path.join(d, "run.hex")
        with open(hex_path, "w") as f:
            f.write(sc.image_to_hex(image))
        trace = simulate.run_simulation(hex_path, os.path.join(d, "run.json"), events=sc.simulator_events(clean),
                                        name="wave", max_cycles=clean["max_cycles"], vcd_path=args.output)
    print("result %s after %d cycles" % (trace["header"]["result"], trace["header"]["total_cycles"]))
    print("waveform: %s (%.1f MB)" % (args.output, os.path.getsize(args.output) / 1e6))
    print("open with: gtkwave %s" % args.output)


if __name__ == "__main__":
    sys.exit(main())
