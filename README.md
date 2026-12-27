# Robot Arm Controller (CET project)

A 16-bit custom processor in Verilog, firmware in its own assembly language, and a web interface.
Everything is simulated with Icarus Verilog.

## Tools

- Icarus Verilog 12 (`iverilog`, `vvp`), GTKWave (optional, for waveforms)
- Python 3.10+ and Flask (the web server)
- Optional, for the web page tests: Node.js 20+ and Google Chrome or Chromium

On Ubuntu: `sudo apt install iverilog gtkwave python3-venv`, then `pip install flask` in a virtual environment.
The test scripts also look for `iverilog` and `vvp` in `~/.local/bin`.

## Start the demo (one command)

    python3 run_demo.py

Then open http://127.0.0.1:5000. It uses Flask from `.venv` or `~/.local/venv-cet` if the system python has none.
Create the environment once: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`.

The page shows only the simulation: a conveyor on the right brings boxes, the arm moves them to the conveyor on the left, again and again.
The buttons **Processor** (inspector) and **Details** (summary, editor, settings, events) open drawers. Useful address options:
`/?details=1`, `/?inspector=1`, `/?scenario=table` (the older single-box demo), `/?t=16200` (jump to a cycle and pause), `/?events=start:2600,estop:8800`.

The 3D picture needs WebGL 2 (any current browser). Without it the page shows a simpler 2D drawing. In Details, Graphics, you can choose the quality
(automatic by default; it lowers itself when the computer is slow). three.js is included in `web/vendor/three/` (MIT license), no internet is needed.

## Run all tests (one command)

    python3 run_tests.py

Prints a one-page summary and writes `docs/instruction_coverage.md`. Exit code 0 means everything passed.

## Other tools

    python3 tools/report_stats.py                     measure the numbers for the report -> docs/report_data.md
    python3 tools/waveform.py --max-cycles 3000       waveform file build/wave.vcd, open it with: gtkwave build/wave.vcd

## Assemble a program

    python3 tools/assembler.py program.asm -o program.hex -l program.lst

## Layout

| Folder | Content |
|--------|---------|
| `rtl/` | Verilog design: alu, regfile, memory, sign_extend, control_unit, cpu, robot_system. `rtl/peripherals/` has the arm hardware |
| `tb/` | Testbenches. `tb/modules/` has one per module, `tb/run_program.v` and `tb/run_system.v` run test programs, `tb/main_tb.v` is the main testbench that writes the JSON trace |
| `tools/` | Assembler, `simulate.py` (runs a simulation and returns the trace), `scenario.py` (validates a scenario and builds the memory image) |
| `firmware/` | `arm.asm`, the robot arm firmware |
| `server/` | Flask server (`app.py`) |
| `web/` | The web page: `index.html`, `style.css`, `js/` (plain ES modules, no build step), `vendor/three/` (three.js with its license) |
| `tests/` | Assembler and trace tests, `tests/asm/` instruction tests, `tests/system/` programs on the real peripherals, `tests/examples/` the example programs of the report, `tests/js/` page logic tests (Node) |
| `docs/` | Requirements, architecture notes, `hardware_overview.md`, trace format, bug log, instruction coverage, `demo_script.md`, `report_draft.md`, `report_data.md`, `quiz_prep.md`, `cross_review.md`, screenshots in `img/` |
