# Report draft: Robot Arm Controller

> **This is a draft, not the report.** The text and numbers match the project as it stands today, but you have to read it, rewrite
> it in your own words, add your own figures, and make sure you can explain every sentence in the quiz. Where a table is already
> in `docs/`, paste it into Word instead of retyping it. Numbers marked (measured) come from `python3 tools/report_stats.py`
> (`docs/report_data.md`); rerun it after any change. Required: at least 8 pages, A4, 11 pt.

## Suggested structure and page budget

| Section | Pages | Source in the project |
|---|---|---|
| 1. Introduction and goals | 0.5 | this draft |
| 2. System overview | 1 | section 2 below, a block diagram you draw |
| 3. Processor architecture | 2 | `docs/architecture.md` sections 1 to 7 |
| 4. Peripherals | 1 | `docs/architecture.md` section 6 |
| 5. Assembler | 0.5 | `docs/architecture.md` section 9 |
| 6. Firmware and the three example programs | 2 | section 6 below, `tests/examples/`, `firmware/arm.asm` |
| 7. Simulation, server and web page | 1 | `docs/trace_format.md`, `docs/architecture.md` sections 12 and 13 |
| 8. Testing | 1.5 | section 8 below, `docs/instruction_coverage.md`, `docs/bug_log.md` |
| 9. Results (cycle counts) | 0.5 | `docs/report_data.md` |
| 10. Conclusion and future work | 0.5 | section 10 below |

## 1. Introduction

The project is a simulated robot arm controller with three layers. The demonstration is a conveyor cell: boxes arrive on a belt on the right, the arm moves each one to a belt on the left, again and again.
The belts and boxes are part of the simulated world, not of the hardware (`docs/hardware_overview.md`). A custom 16-bit processor with memory-mapped peripherals is written in Verilog
and simulated with Icarus Verilog. Firmware written in the processor's own assembly language, assembled by our own assembler, picks up a box and puts it down
somewhere else, and reacts to an emergency stop and to limit switch faults. A web page shows an animated arm, a waypoint editor and an inspector of the processor.
Nothing runs on real hardware.

The rule that shapes the whole design: **all real computation happens inside the simulated processor.** The server and the web page only send inputs and display
what the simulation reported in its trace file.

## 2. System overview

Draw a block diagram with these boxes and arrows (this is the data flow of section 4 of the requirements):

    Browser (scenario: waypoints, button events)
       -> Flask server: validate, write memory image and event file
       -> assembler (firmware, only when it changed)
       -> Icarus Verilog: main testbench + processor + arm peripherals
       -> trace file (JSON): signal changes and one snapshot per instruction
       -> Flask server -> Browser: replay as animation, inspector, summary

The server is stateless: every run starts from reset, so a run can be repeated exactly. This is also what makes the tests reproducible.

## 3. Processor architecture

State the decisions, with the reason. Material for the table of registers, memory map, formats and opcodes: `docs/architecture.md` sections 1 to 5.

- **Registers**: accumulator A, general registers X and Y, PC, SP (starts at 1024) and flags Z N C V.
- **Memory**: one unified memory of 1024 words. 0 to 255 code, 256 to 447 data, 448 to 511 peripherals, 512 to 1023 stack. The split follows from the instruction
  formats: load and store have a 9-bit address and reach only 512 words, branches have 10 bits. The stack can be above 512 because it is only reached through
  PUSH, POP, CALL and RET.
- **Instruction formats**: memory (6-bit opcode, register bit, 9-bit address), branch (6-bit opcode, 10-bit address), ALU (6-bit opcode, register bit, 9-bit immediate).
- **Extensions beyond the course specification** and why: LDI and STI (indirect through X or Y, needed to walk the waypoint table without self-modifying code), PUSH and POP of A
  (parameters and results on the stack), MOVR (the specification has no way to move a value from A to X or Y), HALT, and additional immediate forms (XORI, TSTI, MULI).
  Separate opcodes for the register and immediate forms keep the one-bit register selector from doing two jobs.
- **Flag rules**: see `docs/architecture.md` section 5. Subtract and compare use carry as a borrow. Logic instructions clear C and V. Division by zero gives 0 and sets V.
- **Internal modules**, each with its own self-checking testbench: ALU (combinational, result and next flags), register block, memory with address decoding, sign extend unit,
  control unit, CPU top level.
- **Control unit**: hardwired state machine FETCH, DECODE, EXECUTE, WRITEBACK (plus HALT). Draw the state diagram and a table of what each state does (section 7 of `architecture.md`).
  Every instruction takes exactly 4 cycles. Discuss the trade-off: simple and easy to test, but a NOP or a branch also costs 4 cycles. (measured: 4.00 cycles per instruction.)
- **Sign extend unit**: exists as a module and is tested, but the control unit always selects zero extension. Say why.

## 4. Peripherals

Table of registers: `docs/architecture.md` section 6. Explain the behaviours the quiz will ask about:

- The servo moves one degree per motion tick; the tick comes from a timer with a configurable divider.
- The limit switch latches when the next step would leave 0 to 180 or the configurable safe range, stops the joint and stays latched until the fault is cleared.
- **Emergency stop**: combinational path from the button to the servo enable, so the joints freeze in the same clock cycle. The motors-enable bit is cleared and a latch is set one clock later.
  While the latch is set the firmware cannot enable the motors. This is independent of the firmware and is the safety-critical behaviour.
- Object sensor: gripper closed (60) and the testbench's box model says the box is there.
- Free-running tick counter, used by the firmware for the pauses.

## 5. Assembler

Two passes (labels first, then encoding). Features: labels, comments, `.equ`, `.org`, `.word`, `.space`, expressions with + and -, listing, address map for the web page, errors with line numbers.
Show one listing (generate it with `python3 tools/assembler.py tests/examples/expression.asm -o build/e.hex -l build/e.lst`). Say how it is tested: 39 unit tests against hand-calculated machine code, and a test that
compares the assembler's opcode table with the constants in `control_unit.v`.

## 6. Firmware and the required example programs

### 6.1 Example 1: simple expression, no calls (`tests/examples/expression.asm`)

`result = (a + b) * c - d / e` with a=7, b=5, c=3, d=20, e=4 gives 31. Because there is only one accumulator, each step loads the operands, executes one ALU instruction and keeps the partial result
in memory. Paste the listing. (measured: 19 instructions, 75 cycles to HALT, 0.75 microseconds at 100 MHz.)

### 6.2 Example 2: subroutine with parameters on the stack (`tests/examples/subroutine.asm`)

`MAX(a, b)` called twice. The caller pushes a and b, calls, and pops the result. The subroutine has to pop the return address first (there is no instruction that reads relative to SP), save it, pop its two parameters,
compare, push the result and push the return address back. Draw the stack at four moments: before the call, after the call, after the subroutine popped its parameters, before RET.
(measured: 58 instructions executed, 231 cycles.)

### 6.3 Example 3 (complex): the pick and place firmware (`firmware/arm.asm`)

Describe the flow (setup, go home, wait for Start, walk the table with MOVE_TO, go home, loop or stop, fault handling). Explain the data layout (`architecture.md` section 10) and the MOVE_TO convention. Include the
listing of MOVE_TO. Include the screenshot `docs/img/page_carrying_box.png`.
(measured: 221 words of code of the 256 available, 3,600 instructions and 14,403 cycles for the default run.)

The conveyor demo (the default of the web page) is the same firmware with a loop flag and five waypoints, see `docs/architecture.md` section 14. Use its numbers from `docs/report_data.md` (round length, arm moving share, boxes per run).

Things to discuss: safety check before any target is written; the two protection layers (software range, hardware limit); recovery from a fault always starts from home; the pause unit (16 clock cycles);
why the arm moves for only 19 % of the run (the processor spends about 1,000 cycles per waypoint checking angles and sending targets).

## 7. Simulation, server and web page

- The main testbench generates clock and reset, loads the program, reads the event file, models the box, runs until HALT, a firmware result, a fault with nothing left to happen, or the cycle limit (so a broken program can
  never hang a run), and writes the trace. Describe the trace format (`docs/trace_format.md`).
- The server validates, builds the memory image, runs the simulation with a time limit, and answers errors in a structured way (400, 413, 500, 503, 504).
- The web page: scene, playback with the time scale (1 s = 500 cycles at 1x), waypoint editor, event buttons, status lights, processor inspector, summary, error display. State that every shown value comes from the trace.

## 8. Testing

Use these numbers (rerun `python3 run_tests.py` for the current values, it prints a one-page summary):

| Level | What | Count |
|---|---|---|
| Module tests | ALU, register block, memory and decoding, control unit, CPU, timer, servo, peripherals | 320 checks |
| Assembler | hand-calculated machine code and error cases | 39 tests |
| Instruction tests | one assembly program per group of instructions, flag edge cases, coverage table | 45 of 45 instructions |
| Examples | the two example programs | 13 checks |
| Peripheral behaviour | servo speed, limit latching, emergency stop, object sensor, tick counter | in the module tests |
| Scenario tests | normal run, rejected waypoint, stop in a move, stop in a pause, limit fault, start twice, empty table, 16 and 32 waypoints, loop | 33 tests |
| Golden model | Python prediction compared with the Verilog result | used by the scenario tests |
| Server | validation, errors, timeouts, concurrency | 31 tests |
| Web page | page logic (Node), a real trace through the page logic, headless Chrome | 11 test functions, 25 Node tests inside |

Explain: a regression runner (`python3 run_tests.py`), the coverage table (`docs/instruction_coverage.md`), the test port used by assembly tests, the golden model (checking only, never in the demo),
mutation checks (breaking the design on purpose to see the tests fail), and the cross-review (`docs/cross_review.md`). Paste the bug log (`docs/bug_log.md`) and discuss two or three bugs in detail.

## 9. Results

Paste the tables of `docs/report_data.md`: cycles of the examples, firmware size, the default run, and the time of each move. Comment on them.

## 10. Conclusion and future work

What worked, what was hard, what you would change. Future work (out of scope for this project, as the requirements say): FPGA implementation, pipelining, caches, interrupts instead of polling,
floating point, multi-user accounts, saving scenarios, mobile layout. A concrete idea backed by the measurements: the processor, not the arm, limits the run time, so an application-specific instruction for the
range check or a faster control unit would help (see the optional extension in section 15 of the requirements).

## Appendix ideas

- Full opcode table, memory map, peripheral register map (copy from `architecture.md`).
- Instruction coverage table.
- A waveform screenshot from GTKWave (`python3 tools/waveform.py --max-cycles 3000`, then `gtkwave build/wave.vcd`).
- Division of work between the two students.
