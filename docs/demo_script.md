# Demonstration script

Total time: about 12 minutes of live demo inside the 20-minute presentation. Every URL below works after
`python3 run_demo.py` (server at http://127.0.0.1:5000). The cycle numbers were measured with the default
scenario and are repeatable, because every run starts from reset.

Before the presentation: run `python3 run_tests.py` once (about 30 s) so that nothing is rebuilt during the talk,
open the page, and set the browser zoom so that the arm scene and the waypoint table are both visible.

## 0. Opening (1 min): what the audience sees

Say: "This is a processor we designed ourselves. The arm on the screen is not an animation. Every angle,
light and buzzer comes from a Verilog simulation of the processor running its own firmware. The web page only
draws what the simulation reports."

Point at the **time scale line** under the playback controls: "1 second on screen is 500 clock cycles, so the
processor runs a million times slower than in real life."

## 1. The regression suite (1 min)

Run `python3 run_tests.py` in a terminal.

Say: "One command runs everything: the Verilog module tests, the assembler tests, the 45 instruction tests, the
firmware scenarios, the server and the web page. All green or the change is not accepted."
Show the summary and `docs/instruction_coverage.md` (every instruction has a test).

## 2. Normal pick and place (3 min)

Open `http://127.0.0.1:5000/?autorun=1` (or press **Run simulation**).

1. The arm goes **home**, waits, and starts when the Start event at cycle 2000 happens. Say: "The firmware waits
   for the start button. That press is the event in the list on the right."
2. Watch the waypoint table: the highlighted row is the waypoint the firmware is working on. These highlights come
   from the firmware's own progress reports in the trace.
3. At waypoint 3 the gripper closes: **Object held** lights up. Say: "The object sensor is true only when the
   gripper is closed at the position where the box sits."
4. The arm swings the box to the green TARGET and releases it. Show the top view in the corner.
5. The summary says **PASS**: 14,403 cycles, 3,600 instructions, 4.00 cycles per instruction.

Say about the numbers: "The arm is moving for only 19 % of the run. The rest is the processor checking the
angles and sending targets. That is why a faster instruction set would matter" (see `docs/report_data.md`).

## 3. Inside the processor (2 min)

Click **Restart**, pause, then use **Step ▶** a few times.

- The right panel shows the instruction being executed, A, X, Y, SP and the flags Z N C V, and the firmware line is
  highlighted. Say: "Each step is one instruction. Every instruction takes four clock cycles: fetch, decode, execute,
  write back."
- Drag the timeline to about cycle 2,090 (just after the Start press) and step until the firmware executes
  `CALL MOVE_TO` for waypoint 1 (cycle 2,096; the very first call, for the home move, is at cycle 72). Say: "The waypoint address is pushed on the stack, the subroutine pops its parameter, and returns the result on
  the stack. That is the call convention we implemented."
- Optional backup: `python3 tools/waveform.py --max-cycles 3000` then `gtkwave build/wave.vcd` to show the state machine
  and the program counter as waveforms.

## 4. Emergency stop in the middle of a move, then recovery (2 min)

Open `http://127.0.0.1:5000/?autorun=1&events=start:2000,estop:4247`

- At cycle 4247 the arm is lowering toward the box. The scene flashes red and the arm freezes **at the same
  clock cycle**. Say: "The freezing is done by hardware logic, it does not wait for the processor. Even if the firmware
  was broken the motors would stop and could not be switched on again."
- The firmware shows the fault LED and the buzzer. The summary says FAIL: stopped in a fault state.

Then show the recovery: open
`http://127.0.0.1:5000/?autorun=1&events=start:2000,estop:4247,release:5247,start:6247`
and say: "The operator releases the button and presses Start to acknowledge. The firmware clears the fault,
goes home, and runs the table again from the beginning, never from the middle of a move." Result: PASS.

You can also create these events live with the **Emergency stop**, **Release** and **Start** buttons: they are recorded at the
current playback cycle and used by the next run.

## 5. The firmware refuses an unsafe waypoint (1 min)

Reset to default, change waypoint 4 shoulder to **200** (the field turns red), press **Run**.

Say: "Before the firmware writes any target it checks all four angles against the safe range. Nothing of that waypoint is
sent. The arm stays at the last good pose and the fault light and buzzer come on." Result: FAIL, "Firmware rejected
an unsafe waypoint".

## 6. A limit switch fault (1 min)

Reset to default. Open **Settings** and set the hardware limit range to 0 to **120**. Run.

Say: "This time the firmware's own check passes, because waypoint 5 is at 135 degrees, but the hardware limit switch is
set to 120. The switch latches, the joint stops at 120, and the firmware reports a fault. Two independent layers of
protection: software and hardware."

## 7. Quick extra cases if time allows (1 min)

- **Empty table**: remove all rows, Run: the arm goes home, waits for Start, finishes.
- **Sixteen waypoints**: the tests run a 16 and a 32 waypoint table (`tests/test_scenarios.py`).
- **Loop**: tick *Loop after the last waypoint* in Settings and Run: the table repeats until the cycle limit.

## 8. Closing (1 min)

Say: "Hardware, assembler, firmware, simulation tools, server and page: more than 700 automatic checks, one
command to run them, and a bug log with every defect we found."

## If something goes wrong

| Problem | What to do |
|---|---|
| Page shows an error box | Read it aloud, it names the stage (validation, assembly, simulation). Press **Reset to default** and Run again |
| The server is not running | `python3 run_demo.py` in the project folder |
| Chrome shows an old page | Hard reload (Ctrl+Shift+R) |
| Screenshots as a last resort | `docs/img/page_carrying_box.png`, `docs/img/page_emergency_stop.png` |
