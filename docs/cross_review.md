# Cross-review plan

The requirements say that each student writes tests for the other student's work. Do it this way so that the
review finds real problems, not only more passing tests.

| | Student A (hardware focus) | Student B (software and web focus) |
|---|---|---|
| Wrote | ALU, registers, memory, control unit, CPU top level, instruction tests | assembler, firmware, peripherals, server, web page, scenario tests |
| Reviews and writes tests for | assembler, firmware, peripherals, server, web page | ALU, registers, memory, control unit, instruction behaviour |

Rules: do not read the existing tests of the part first. Read the specification (`docs/requirements.md` and `docs/architecture.md`) and write down what the
part must do. Then write your tests. Any disagreement between your reading and the code is a finding: record it in `docs/bug_log.md`
(columns: where, how found, cause, fix) even if it turns out that your reading was wrong, because then the specification was unclear.

Run `python3 run_tests.py` after every change.

## Student B reviews the hardware (ideas not yet covered)

1. **Random ALU test**: write a Verilog or Python-driven test that applies a few thousand random A, B pairs for every ALU operation and compares result and flags with a
   Python reference written from `docs/architecture.md` section 5 (not by reading `alu.v`). Check the flag rules for C and V in particular.
2. **Shift amounts** for every value 0 to 31 (the existing tests use 0, 1, 4, 16, 17, 20).
3. **Stack depth**: a program that calls 20 levels deep and returns. Check that SP returns to 1024.
4. **Memory boundaries**: store and load at 0, 255, 256, 447, 511 (direct) and 447, 448, 449, 512, 1023 (indirect). Which addresses reach the peripheral bus?
5. **Instruction sequences**: instructions that use the result of the previous one (for example `MOVR X` followed immediately by `LD`/`ST` with X as pointer).
6. **Reset in the middle of a program**: assert reset during EXECUTE. Is the machine in a clean state afterwards?
7. **Control unit**: does any opcode combination write two registers in one cycle? Check the signal table in `tb/modules/tb_control_unit.v` for unlisted opcodes (0x23 to 0x2F, 0x3B to 0x3E, 0x0F).
8. Question to answer in writing: is it a problem that CMPI and TSTI ignore the register bit? What does the assembler do with the bit?

## Student A reviews the software, peripherals and web

1. **Assembler**: feed it unusual input: very long lines, tabs, Windows line endings, a label on the same line as `.org`, `.word` with a negative label expression, and a program that is exactly 256 words long.
2. **Firmware**: a table with the same waypoint repeated, with pause 0 everywhere, with all angles at 0 or at 180, and a table of exactly 32 entries. Is the end marker always found?
3. **Firmware and the Start button**: press Start in the middle of a move. Press and hold Start for the whole run. Press the emergency stop twice. Release it before the firmware noticed it.
4. **Peripherals**: write the divider to 0 and 1 during a move. Change the safe range while a joint is moving. Hit two limit switches in the same cycle.
5. **Emergency stop timing**: press the stop in every one of the four instruction states (FETCH, DECODE, EXECUTE, WRITEBACK) of a CLEAR_FAULT write. What happens?
6. **Server**: send malformed JSON, nested lists instead of numbers, very large numbers, a negative cycle count, 100 events and 101 events. Does it always answer with a readable error?
7. **Web page**: open it with the server stopped, with the browser window very narrow, and press the buttons before the first run. Does anything throw an exception (open the browser console)?
8. Question to answer in writing: which behaviour of the firmware depends on timing that a different motion divider could break?

## Findings table (fill in during the review)

| # | Reviewer | Part | What was tried | Expected | Observed | Defect? | Logged as bug # |
|---|----------|------|----------------|----------|----------|---------|-----------------|
| 1 | | | | | | | |
| 2 | | | | | | | |
| 3 | | | | | | | |
