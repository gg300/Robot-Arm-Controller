# Robot Arm Controller (CET project)

A 16-bit custom processor in Verilog, firmware in its own assembly language, and a web interface.
Everything is simulated with Icarus Verilog.

## Tools

- Icarus Verilog 12 (`iverilog`, `vvp`), GTKWave (optional, for waveforms)
- Python 3.10+ and Flask (later, for the web server)

On Ubuntu: `sudo apt install iverilog gtkwave python3-venv`, then `pip install flask` in a virtual environment.
The test scripts also look for `iverilog` and `vvp` in `~/.local/bin`.

## Run all tests (one command)

    python3 run_tests.py

Prints a one-page summary and writes `docs/instruction_coverage.md`. Exit code 0 means everything passed.

## Assemble a program

    python3 tools/assembler.py program.asm -o program.hex -l program.lst

## Layout

| Folder | Content |
|--------|---------|
| `rtl/` | Verilog design: alu, regfile, memory, sign_extend, control_unit, cpu |
| `tb/` | Testbenches. `tb/modules/` has one per module, `tb/run_program.v` is the generic program runner |
| `tools/` | Assembler |
| `tests/` | Assembler unit tests and `tests/asm/` instruction tests |
| `docs/` | Requirements, architecture notes, bug log, instruction coverage |
