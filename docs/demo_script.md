# Demonstration script

About 12 minutes of live demo inside the 20-minute presentation. Start the server with `python3 run_demo.py` and open
http://127.0.0.1:5000. The page starts the simulation by itself and shows only the simulation. Everything else is in two drawers
(**Processor** and **Details**), so the audience sees the machine, not a control panel.

Before the presentation: run `python3 run_tests.py` once (about 1 minute) so that nothing is built during the talk, open the page, and check the picture on the projector.

## 0. What is on the screen (1 min)

Say: "On the right, a conveyor belt brings boxes. The robot arm takes the box at the end of the belt and puts it on the conveyor on the left, which carries it away.
The arm is the only hardware of this system: a processor we designed in Verilog, and the arm's peripherals. The firmware that moves the arm
is a loop of five waypoints in the processor's own assembly language. The boxes and the belts are only part of the simulated world around the robot."

The picture is a real 3D scene: drag it to look around, scroll to zoom, double-click to reset. If the computer is slow, open **Details**, **Graphics**, and choose Low.

Point at: the **box counter** (top left), the **signal tower** on the machine (red = fault, amber = buzzer, green = running), and the **time scale** in the bottom bar
("1 s = 1,000 clock cycles": the processor runs about 100,000 times slower than real life so that we can watch it).

## 1. The regression suite (1 min)

Run `python3 run_tests.py` in a terminal.

Say: "One command runs everything: the Verilog module tests, the assembler tests, the 45 instruction tests, the firmware scenarios, the conveyor world, the server and the web page.
All green, or the change is not accepted." Show the summary and `docs/instruction_coverage.md`.

## 2. The loop (2 min)

Let the page run. Say what happens in one round (about 11 seconds at 2x):
1. the gripper opens above the box at the stop, 2. closes (the box is taken), 3. lifts and swings to the left, 4. lowers to the left belt, 5. opens (the box lands on the belt), and the firmware goes home and starts again.

About the "∞ repeating one round" note (be honest, the examiners will ask): "The simulation runs 28,000 clock cycles, about two full rounds after the first one. In every round the machine does exactly the same, so the page repeats one
complete round of the real simulation. It is a replay of the trace, not a live stream. The server is stateless and every run starts from reset, which makes every run reproducible and testable. A test checks that the
end of one round is the same as the start of the next."

## 3. Inside the processor (2 min)

Click **Processor**.

- The drawer shows the instruction being executed, A, X, Y, SP and the flags Z N C V, and the line of the firmware that is executing. Say: "Every instruction takes four clock cycles: fetch, decode, execute, write back."
- Open **Details**, pause, and use **Step ▶** a few times to see single instructions. Close **Details**, the **Processor** drawer stays in sync.
- Explain `docs/hardware_overview.md` in a few sentences: control unit state machine, ALU, register block, memory with address decoding, peripherals at addresses 448 to 511.
- Show one peripheral write: find `ST X, 448` in the listing: "this store goes to the peripheral bus and sets the target of the base joint. The servo then moves one degree per motion tick."

## 4. Emergency stop, live (3 min)

While the arm is swinging with a box, press **⛔ Emergency stop**.

Say what happens: "The page pauses, adds the button press at this exact clock cycle, runs the simulation again from reset, and continues at the same moment. The simulation is deterministic, so everything before the press is
unchanged." After about two seconds the arm freezes where it was, the screen flashes red, the signal tower shows red.

Say: "The freezing is done by hardware logic, in the same clock cycle as the press. It does not wait for the processor, and while the stop is latched the firmware cannot switch the motors on again."
(See `docs/hardware_overview.md` section 3.)

Then press **↻ Release and restart**. Say: "The operator releases the button and presses Start. The firmware clears the fault, goes home, and starts the loop again, never from the middle of a move. The box that was in the gripper
was dropped when the gripper opened, so it now lies on the floor. The firmware does not know about boxes, that is the world model." The counter continues and the loop goes on.

Fallback if the live press does not work: `http://127.0.0.1:5000/?t=9200&events=start:2600,estop:8800`.

## 5. Safety in software and in hardware (2 min)

Open **Details**, change waypoint 3 **shoulder** to 200 (the field turns red), press **Run simulation**.

Say: "Before the firmware writes any target it checks all four angles against the safe range. Nothing of that waypoint is sent. The fault light and buzzer come on and the run is reported as rejected."

Click **Reset**. Set the **hardware limit range** to 0 to 120, press **Run simulation**. Say: "The firmware's check passes, because the swing goes to 135 degrees, but the hardware limit switch is set to 120. It latches, the joint stops at 120, and the firmware reports a fault.
Two independent layers of protection."

## 6. Closing (1 min)

"Processor, assembler, firmware, simulation world, server and page: more than 750 automatic checks, one command to run them, and a bug log with every defect we found. The hardware is only what is in `rtl/`."

## If something goes wrong

| Problem | What to do |
|---|---|
| Page shows an error box (top of the screen) | Read it aloud, it names the stage (validation, assembly, simulation). Open Details, press **Reset**, then **Run simulation** |
| The page says "Starting the simulation…" for a long time | The server is not running: `python3 run_demo.py` |
| Chrome shows an old page | Hard reload (Ctrl+Shift+R) |
| Screenshots as a last resort | `docs/img/conveyor_carrying.png`, `conveyor_emergency_stop.png`, `conveyor_details_drawer.png`, `conveyor_processor_drawer.png` |
| Waveforms (optional) | `python3 tools/waveform.py --max-cycles 3000`, then `gtkwave build/wave.vcd` |
