# Bug log

Every defect found, how it was found, the cause and the fix. Goes into the report.

| # | Where | How found | Cause | Fix |
|---|-------|-----------|-------|-----|
| 1 | tb_alu.v (test) | tb_alu reported 1 failure: "rol by 4" | Wrong expected value in the test. Rotating 0x1234 left by 4 moves a 1 into bit 0, so carry is 1, not 0. The ALU was right | Corrected the expected flags to `0010` |
| 2 | tb_regfile.v (test) | iverilog syntax error on first compile | `expect` is a reserved word in SystemVerilog (`-g2012`) and was used as a task name | Renamed the task to `check_regs` |
| 3 | architecture.md (design) | Review while writing the ALU | The opcode table listed AND/OR/XOR/NOT/TST as changing only Z and N, while the flag rules said they clear C and V | Table changed to match the flag rules (ZNCV, C and V cleared) |
| 4 | illegal_opcode.asm (test) | The runner's COVERS check | The test claimed to cover HALT but never used it | Removed the wrong COVERS line |
| 5 | tb_servo.v (test) | tb_servo failed "disabled: not moving" | The test checked a combinational output in the same instant it changed `enable`, before the logic had settled | Added `#1` after the change |
| 6 | docs (design) | Writing the peripheral tests | The requirement says the processor writes CONTROL, but the emergency stop must also be able to turn the motors off. A plain register would let the firmware re-enable them | MOTOR_EN is forced to 0 while the stop is active or latched, and clearing the fault and re-enabling the motors need two separate writes |
| 7 | tools/simulate.py | test_trace `test_missing_hex_file_is_reported` failed | With a missing hex file the simulator only prints a warning and runs on an empty memory (all NOP), so the user would get a long, meaningless "timeout" trace | `run_simulation` checks that the program file exists and raises a clear error |
| 8 | tests/test_trace.py (test) | the assembler rejected the test program | The constant name `DIV` is also the DIV instruction, so the assembler correctly refused it | Renamed the constant to `TIMER_DIV` |
| 9 | firmware/arm.asm | the assembler's "address already used" error | `.space 11` for the variable block overlapped the HOME entry at word 272 (variables are 262..271, ten words) | `.space 10` |
| 10 | firmware / scenario test | first full run: the firmware stayed at home | The test pressed start at cycle 200 while the arm was still homing (home takes about 1450 cycles). The firmware reads the start button as a level and only after homing | Documented: press start after the arm is home. Tests press at cycle 2000 |
| 11 | tests/test_scenarios.py (test) | emergency stop test setup assertion "arm must be moving" | The test took the middle between two progress reports as "moving", but most of that time the processor is busy checking and sending angles and the arm stands still | The tests read the moving interval from the baseline trace |
| 12 | tests/test_scenarios.py (test) | divider test | Comparing total run times hides the speed difference, because the base is already moving while the processor sends the other targets | The test measures the base travel time from the trace (79 steps x divider) |
| 13 | tb/main_tb.v | scenario tests took 34 s | The testbench looped over 22 signals in every clock cycle | Compare one packed vector and loop only when it changed (100000 cycles: 6.8 s to 2.4 s) |
| 14 | tools/scenario.py | test_too_many_waypoints did not raise | My formula allowed 33 entries, while the documented limit is 32 | The limit is fixed at 32 and asserted to fit in the data area |
| 15 | server/app.py | test_server `test_wrong_method` | The catch-all route for static files matched `GET /api/run` first, so the answer was 404 instead of 405 | The static route answers 405 for the POST-only address |
| 16 | tools/toolchain.py | design review before the server | Two requests could compile the testbench at the same moment and one simulation could load a half-written file | Compile under a lock into a temporary name, then rename |
| 17 | web/js/inspector.js | screenshot: the source listing showed the top of the file, not the executing line | The "at most 8 scrolls per second" throttle started at time 0, so the first scroll (right after a jump in time) was skipped | The first scroll after a jump is always done |
| 18 | web/style.css | screenshot: a white strip under the page | The dark background was only set on `body`, which is shorter than the window | The background is set on `html` too |
| 19 | tests/test_web.py (test) | two browser tests failed | Chrome's DOM dump writes `hidden=""` and keeps an extra `shake` class, which my patterns did not allow | Patterns changed to match the serialised DOM |
| 20 | design | choosing the camera | Looking straight from the front, the arm points at the viewer when the base angle is 90 and the old home pose (90, 90, 90) looked like a stub | Home pose changed to (90, 30, 90), the view is slightly from above so depth shows |
| 21 | tests/examples/expression.asm (test) | the first run of the new example | I counted 18 instructions by hand but the program has 19, so the expected cycle count (71) was wrong. The simulator was right: 19 instructions = 18 x 4 + 3 = 75 cycles | Expected value corrected after recounting, and the formula 4N - 1 checked against the trace's instruction count |
| 22 | tests/examples/subroutine.asm (test) | the assembler | `RET` was used as the name of a variable, but it is the return instruction | Renamed to `RETADDR` |
| 23 | tb/main_tb.v (conveyor world) | the first conveyor run took 6.5 s to simulate | The testbench recorded a belt phase counter every few clock cycles (15,000 events in 60,000 cycles) and looped over all box slots in every cycle | The belts always run at a constant speed, so the page draws the stripes from the cycle number and the phases are not recorded. The model keeps the box at the stop and the box in the gripper in variables. 60,000 cycles: 6.5 s to 3.6 s, events 27,742 to 8,990 |
| 24 | tests/test_conveyor.py (test) | test "wrong pick pose means no box is taken" failed (2 boxes picked) | The firmware writes the four targets one after the other, so at the start of the lift the base had turned about 13 degrees while shoulder and elbow still had their pick values. A closed gripper swept through the position I had chosen as the belt end. The model was right | Test now uses a pose the arm never reaches with a closed gripper, and a second test documents the accidental pick |
| 25 | tests/test_conveyor.py (test) | state at the end of a round was not equal to the previous one (left belt box at 107 and 108) | A round is not a multiple of the left belt step (16 cycles), so that belt drifts by one unit per round | Tests allow one unit (one pixel) on the left belt. The right belt is checked exactly |
| 26 | tests/test_conveyor.py (test) | round times were 10988 and 11020 alternately | The servo timer runs freely and a round is not a multiple of 12 cycles, so the firmware's polling loops see a move end up to 32 cycles earlier or later | Test checks that the spread is at most 40 cycles |
| 27 | web/style.css | screenshot: the control bar wrapped into two rows | An absolutely positioned element with `left: 50%` can only be half as wide as its container | `width: max-content` |
| 28 | web/style.css | screenshot: the box counter and the buttons showed through the drawers | The drawer background was 97 % opaque | Opaque background |
| 29 | web (design) | the first conveyor page had a top view inset that collided with the buttons | One element too many | Removed. The turntable pointer and the swing of the arm show the base angle |
| 30 | tests/test_web.py (test) | the repeat test read the clock after only a few frames | The headless browser's virtual time does not play as many frames as real time | The test starts playing just before the end of the repeated round and checks that the clock jumped back |
| 31 | tests/test_web.py (test) | the two button tests failed in about one run in three | They read the lamp and button states of the page at a moment that depends on how many frames had been drawn. The stop latch appears one clock cycle after the press, so right at the press cycle the page shows no fault yet | The button tests check only what comes from the trace (event rows, summary, loop chip). The lamp and banner states are tested at a fixed cycle. Six runs in a row passed |
| 32 | web/js/quality.js | review while writing its tests | The rule for going back up (`level < ceiling - 1`) could never be true, not even at the start, so the quality could only ever go down | A `maxLevel` that is only lowered after a step down. Tests: steps up to the top when frames are fast, and never above a level that was too slow |
| 33 | web/js/arm3d.js | test `the gripper tip at the pick pose is at the height of a box on the belt` | I had added 10 to the tip height for a held box, but at the pick pose the tip is only 2.7 above the belt, so the held box was 2.3 lower than a box on the belt | The offset is 12 |
| 34 | web/js/procedural.js | test `roughness is not constant` | The cardboard recipe had a constant roughness of 0.88 | Roughness follows the fibre noise |
| 35 | web/js/procedural.js | first 3D screenshot | The polished concrete looked like rippling water: the fine noise was in the normal map with a strength that made the reflection wobble | The height field is mostly large gentle undulations, normal strength 0.5 in the texture and 0.2 in the material |
| 36 | web (3D) | screenshot at the home pose | The camera was framed for the belts, but at the home pose (arm straight up and toward the viewer) the arm was cut off at the top. The demo now has its own low park pose, and the camera frames the full arm height | `CONVEYOR_HOME` in tools/scenario.py, camera target and half height changed |
| 37 | tests/test_web.py (test) | the picture test failed once in about five runs (47 orange pixels instead of 400) | Software WebGL needs a few seconds to compile the shaders, and the page was sometimes read before its first frame | The tests read again (at most three times) until the frame statistics exist |
| 38 | tests/test_web.py (test) | the recovery test failed | The test assumed that the trace of the first run lasted until cycle 9,500, but with the new park pose the emergency stop ends it earlier | The test checks the relation between the release and the start event (800 cycles apart) |
| 39 | web (page) | screenshot | The 3D picture stopped above the control bar and left a visible seam | The 3D canvas fills the whole window |

## Mutation checks

Day 6: the trace lookup in the page (`lastAtOrBefore`) was changed from `<=` to `<`. Four tests failed (Node unit tests and the three real-trace checks). Reverted.

Day 5: the firmware's unsafe-angle result was changed to "safe". Six tests in SoftwareSafetyTests failed. Reverted.


Day 4: the emergency stop path was changed to ignore the live button (latch only). `tb_arm_peripherals` reported 7 failures ("moving drops at once", "frozen at the next edge" and others). Reverted, all passing.

## Mutation check (Day 3)

To prove the instruction tests can fail, the ALU subtract carry was temporarily inverted. `alu_arith.asm` and `flags_preserved.asm` failed as expected. The change was reverted and all tests passed again.
