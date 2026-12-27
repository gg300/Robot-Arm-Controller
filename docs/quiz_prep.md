# Quiz preparation

Both of you will be asked about every part of the design. These are the questions an examiner is most likely to ask,
with short answers taken from the actual design. Read the answer, then open the file and find the lines yourself.
Do not memorise the answers: if you cannot find it in the code, you do not know it yet.

## Processor basics

**Which registers does the processor have?**
A (accumulator), X, Y, program counter, stack pointer and a 4-bit flag register Z N C V. All 16 bits wide except the flags. Files: `rtl/regfile.v`.

**Why is there a MOVR instruction? It is not in the course specification.**
`MOV r` copies X or Y into A, but the specification has no way to put a value from A into X or Y. Without it a loop counter or a pointer
can never be set from a result. MOVR copies A to a register and changes no flags.

**How many bits are in an instruction? What are the formats?**
16 bits. Memory format: 6-bit opcode, 1-bit register (X or Y), 9-bit address. Branch format: 6-bit opcode, 10-bit address.
ALU format: 6-bit opcode, 1-bit register, 9-bit immediate. Table: `docs/architecture.md` section 3 and 4.

**Why can LD and ST reach only 512 words, while branches reach 1024?**
They have a 9-bit address field, branches have 10 bits. That is why the stack is above 512: it is only accessed through PUSH, POP, CALL and RET.

**Where are code, data, peripherals and the stack?**
0 to 255 code, 256 to 447 data (waypoint table), 448 to 511 peripheral registers, 512 to 1023 stack. SP starts at 1024; a push first
decrements it, so the first item is written at word 1023.

**What are the extensions to the specification and why?**
LDI and STI (indirect load and store through X or Y) so the firmware can walk the table without self-modifying code. PUSH and POP for the
accumulator so parameters and results can pass on the stack. MOVR. HALT. Extra immediate forms.

**How are the flags defined?**
Z when the result is 0, N is bit 15. For add C is the carry out. For subtract and compare C is a borrow (A < B unsigned). V is signed overflow.
Logic instructions clear C and V. Shifts set C to the last bit shifted out. Division by zero gives result 0 and V = 1. Only the ALU instructions
change flags; loads, stores, branches, stack operations and MOVR do not. This is tested in `tests/asm/flags_preserved.asm`.

**What does compare do? What does test do?**
CMP does A - B and sets the flags, but does not store the result. TST does A and B, flags only. In hardware both use the ALU with the register write disabled.

**What happens on division by zero?**
The result is 0 and the overflow flag is set. No trap, the processor keeps running.

## Control unit and timing

**Describe the control unit.**
A hardwired finite state machine (`rtl/control_unit.v`) with states FETCH, DECODE, EXECUTE, WRITEBACK and HALT. FETCH reads the instruction and increments
PC. DECODE reads the memory operand into the memory data register. EXECUTE does memory writes and PC changes. WRITEBACK writes A, X, Y, SP and the flags.

**How many cycles does an instruction take?**
Always 4. HALT stops after 3. A program of N executed instructions needs 4N - 1 cycles to reach HALT. The test `tests/asm/halt_cycles.asm` checks it.

**Why not make simple instructions faster?**
Simplicity: one state machine, easy to test. The cost is that NOP and branches waste cycles. A faster design would skip states without work.
In the default run the processor needs 3,600 instructions for 14,403 cycles.

**How does CALL work? What does RET do?**
In FETCH the PC is already incremented, so CALL pushes PC (the return address) and loads the target. RET pops the address into PC.

**Why does the firmware pop the return address first?**
There is no instruction that reads relative to SP. So the subroutine pops the return address, saves it, pops its parameter, computes, pushes the result and
pushes the return address back. See the MAX example in `tests/examples/subroutine.asm`.

**What happens with an undefined opcode?**
The processor stops in HALT and raises the `illegal` output. Tested in `tests/asm/illegal_opcode.asm`.

## Memory and peripherals

**How does the memory know that an address belongs to a peripheral?**
`rtl/memory.v` checks the top four address bits: 0111 means 448 to 511. Those accesses go to the peripheral bus and not to RAM.

**What does a servo do?**
It moves its actual position one degree toward the target each time a motion tick occurs. The tick comes from a timer with a configurable divider (TIMER_DIV, 16 after reset).

**How does the limit switch work?**
If the next step would leave 0 to 180 or the safe range, the limit bit latches, the joint stops, and the latch stays until CLEAR_FAULT is written. A negative target (bit 15 set) means "below 0".

**How does the emergency stop work, and why is it safe?**
The button is a direct input of the peripheral block. In the same clock cycle that it is pressed, a combinational signal disables all servos. On the next clock the motors-enable
bit is cleared and a latch is set. While the latch is set the firmware cannot switch the motors on again, whatever it writes. To restart, the button must be released, the firmware writes CLEAR_FAULT,
then enables the motors in a separate write. Tested in `tb/modules/tb_arm_peripherals.v`, including a misbehaving firmware.

**What is the object sensor?**
True when the gripper angle is 60 (closed) and the testbench's box model says the box is at the gripper. It is combinational and appears in STATUS bit 5.

## Assembler and firmware

**How does the assembler work?**
Two passes. Pass 1 walks through the source, handles labels, constants and directives, and gives every label an address. Pass 2 encodes each instruction.
Errors are collected with line numbers. Outputs: hex file, listing, JSON address map. `tools/assembler.py`.

**What errors does it report?**
Unknown instruction, undefined or duplicate label, operand out of range, wrong number of operands, a reserved word used as a name, overlapping addresses, code beyond word 255 ("program too large"), data outside the data area.

**Walk through MOVE_TO.**
Parameter on the stack: the waypoint address. It checks the four angles against the software safe range, then writes the four targets, waits until the moving bit is 0 while watching the fault bits,
then waits for the pause using the tick counter, and returns 0 (done), 1 (fault) or 2 (rejected) on the stack. `firmware/arm.asm`.

**What happens after a fault?**
Fault LED and buzzer on, motors off. The firmware waits until the stop button is released and Start is pressed, clears the fault, enables the motors, goes home and runs the table from the first entry.

**Why is there a software safety check as well as a hardware limit?**
Two independent layers. The software check refuses a bad waypoint before anything moves. The hardware limit protects even if the software is wrong. The tests trigger each one separately.

## The conveyor demo and the hardware

**Is the conveyor hardware?**
No. The conveyor belts and the boxes are part of the simulated world around the robot, written in the testbench (`tb/main_tb.v`), like the single box of the first demo. There is no belt register and no belt sensor in the processor or the peripherals,
and the firmware does not know about them. A test fails if the words belt, conveyor or pickup appear in the hardware files.

**How does the arm know that a box is there?**
It does not. The firmware repeats the same five waypoints. The world model decides what happens: a box is taken when the gripper closes at the end of the right belt, it lands on the left belt when the gripper opens above it.
(The arm peripherals do have an object sensor, true when the gripper is closed and a box is in it, but this firmware does not use it.)

**The simulation is finite, how does it run for ever?**
The server is stateless, so a run is a finite trace from reset (28,000 cycles). After the first round every round is the same, because the right belt delivers the next box long before the arm is back. The page repeats one complete round of the real trace.
It is a replay, not a live stream. A test checks that the end of one round equals the start of the next.

**What happens when you press the emergency stop button on the page?**
The page pauses at the current cycle, adds a button event at that cycle, asks the server for a new run and continues at the same cycle. Because every run starts from reset and is deterministic, everything before the press is identical.

**Why does the next box wait when a box is picked?**
The picked box is in the gripper but still at the stop, so the stop stays occupied until the arm has lifted it (about 38 units, more than a box is high). Before, the next box moved in at once and passed through it.

**Why does the belt texture move left?**
Boxes on both belts travel to the left. The belt surface is a plane whose texture axis u points along +x, and a growing texture offset moves the stripes toward -x. A test takes two screenshots one belt step apart and checks the shift.

**Why does the arm move for only 42 % of the time?**
The processor spends about 1,000 clock cycles per waypoint on checking the four angles and sending the targets. A faster servo would lower the share even more, a slower one raises it. (Measured, `docs/report_data.md`.)

## The 3D scene

**What is procedural instancing here?**
Parts that repeat (bolts, rivets, cooling fins, belt legs, finger teeth, and all the boxes) are `InstancedMesh`: one geometry drawn many times with a different matrix each, in one draw call. The positions are computed in code (a ring of bolts is a loop over angles).

**What are PBR textures and where do they come from?**
Physically based materials use an albedo (colour), a normal map (small bumps), roughness and metalness. We make all of them from numbers in `procedural.js` (tileable noise, scratches, stripes): the normal map is computed from a height field. No image files are loaded.

**How does the planar reflection work?**
The scene is drawn a second time from a camera mirrored in the floor plane into a small texture. The floor shows that texture under a semi-transparent glossy layer. It is cheap because the texture is small and the shadow map is reused.

**What does the colour grading do?**
One full-screen pass over the finished picture: filmic tone mapping, lift/gamma/gain, saturation, cool shadows and warm highlights, contrast, vignette, grain. During a fault the picture turns red.

**How does it run on a computer with an integrated GPU?**
It measures its own frame time and lowers the render scale, the mirror, the shadows and the anti-aliasing step by step, and it does not draw at all while paused. It also counts only a few hundred draw calls and about 100,000 triangles per frame. Honest limit: we have not measured it on a real integrated GPU.

**What if the computer has no WebGL?**
The page falls back to the 2D drawing. Everything else works the same.

## Testing

**How do you know the instructions are correct?**
Every one of the 45 instructions has a test (`docs/instruction_coverage.md`), with hand-calculated results and flag edge cases. Assembly programs write to a test port (address 511), the testbench prints registers and flags at that moment, and a Python script compares them.

**What is the golden model?**
A short Python model (`tests/golden_model.py`) that predicts, from the waypoint table alone, the order of finished moves, the pose at each of them, the final pose and the box pick and place events.
The scenario tests compare the Verilog result with it. It is never used in the demo.

**How do you know the tests can fail?**
We broke things on purpose (mutation checks, listed in `docs/bug_log.md`): inverted the subtract carry, removed the immediate emergency stop path, made the safety check accept everything, and broke the
trace lookup of the page. The matching tests failed each time.

**What was the most interesting bug?**
Look at `docs/bug_log.md` and be ready to explain two or three, for example the missing hex file that made the simulator run an empty memory.

## Web page and server

**Where does the arm angle on screen come from?**
From the `events` of the trace, which the Verilog testbench wrote. The page only looks up "what was the signal at cycle N". The only thing the page adds is smoothing between degrees.

**What does the server do?**
Validates the scenario, writes the waypoint table into the firmware's memory image and the button events into an event file, runs the simulation as a subprocess with a time limit, and returns the trace. It has no arm logic and does not edit the trace.

**What is the time scale?**
At speed 1x, one second on screen is 500 clock cycles (5 microseconds of processor time at the 10 ns clock).

**What happens when the simulation fails?**
The server returns a JSON error with a stage (validation, assembly, simulation) and messages, the page shows them in a red box. It never crashes.
