# Robot Arm Controller: Requirements and Development Plan

A 16-bit custom processor in Verilog, running robot arm firmware, with a web interface

## 1. How to use this document

This document is written for an AI development assistant working with two university students. It describes what must be built, how the parts fit together, what decisions are already made, and how the result will be judged. It contains no code on purpose. Write the code yourself, one module at a time, following the descriptions here.

Working rules for the assistant:

- Build in the order given in the milestone section. Do not jump ahead to the web interface before the processor passes its tests.
- Produce one module at a time, together with a self-checking test for it. Do not produce the whole system in one step.
- Explain each module briefly after writing it, because the students will be questioned on every part of the design during a quiz session.
- When this document leaves a detail open, propose a choice, state the reason, and record it in the architecture notes so it can go into the report.
- Keep all real computation inside the simulated processor. The web page and the server only send inputs and display results.

## 2. Project summary

The project is a simulated robot arm controller. It has three layers:

1. Hardware, written in Verilog: a custom 16-bit general purpose processor, plus memory-mapped peripherals that model the arm’s motors, sensors and buttons.
2. Software, written in the processor’s own assembly language: firmware that walks through a stored list of arm movements, picks up a box and puts it down somewhere else, and reacts to emergency stop and limit switch faults.
3. Frontend, written in plain HTML, CSS and JavaScript: an animated robot arm, a waypoint editor, and a processor inspector. A small Flask server connects the page to the Verilog simulation.

Nothing runs on real hardware. Everything is simulated with Icarus Verilog, and waveforms can be inspected in GTKWave.

## 3. Context and constraints

- The course is called Computer Engineering and Testing. The grade rewards a processor designed by the students, software that genuinely runs on it, and clear evidence of testing.
- The team is two people and has one week, so every feature must be small. When time is short, cut the visual polish and optional extensions first. Never cut the tests.
- The work should be roughly half hardware and half software and web, with testing as a visible part of both.
- The final deliverables are a live demonstration, a presentation of at most 20 minutes, and a written report of at least 8 pages (11 point font, A4).

## 4. System architecture

Data flows through the system like this:

- The browser sends a scenario (a list of waypoints, plus any emergency stop or fault events with their timing) to the Flask server.
- The server writes that scenario into files that the Verilog testbench can read: a memory image for the waypoint table and an event file for external inputs.
- The server runs the assembler if needed, then runs the Verilog simulation as a separate process.
- The testbench loads the program and the waypoint table into the processor’s memory, feeds the external events into the peripherals at the right times, runs the processor, and writes a trace file describing everything that happened.
- The server returns the trace to the browser. The browser replays the trace as an animation, with controls to play, pause, step and change speed.

The server is stateless. Each run replays a complete scenario from reset. Simulations are short, so this feels instant and also makes every run reproducible, which is useful for testing.

The frontend must never compute arm positions itself. Every position, light and status shown on screen must come from the trace produced by the Verilog simulation.

## 5. Processor specification

The processor follows the course specification. The decisions below fill in the details the specification leaves open.

### 5.1 Registers

- One 16-bit accumulator, called A.
- Two 16-bit general purpose registers, called X and Y.
- A program counter, a 16-bit stack pointer, and a 4-bit flag register holding Zero, Negative, Carry and Overflow.
- Word size and instruction size are both 16 bits. Memory is word addressed, so one address holds one 16-bit word.

### 5.2 Memory

Use one unified memory of 1024 words, holding code, data and stack.

The load and store instructions have only a 9-bit address, so they can reach only the lower 512 words directly. The branch instructions have a 10-bit address and can reach all 1024 words. The memory map must respect this. Use the following layout:

- Words 0 to 255: program code. Reset starts execution at address 0.
- Words 256 to 447: data area, including the waypoint table and working variables.
- Words 448 to 511: memory-mapped peripheral registers.
- Words 512 to 1023: stack region. The stack pointer starts at the top and moves downward as items are pushed.

The stack is reached only through push, pop, call and return, never through a direct address, so it can live above the 512-word direct limit.

### 5.3 Instruction formats

There are three formats, all 16 bits wide:

- Memory format: a 6-bit opcode, a 1-bit register selector (X or Y), and a 9-bit address.
- Branch format: a 6-bit opcode and a 10-bit address.
- Arithmetic and logic format: a 6-bit opcode, a 1-bit register selector, and a 9-bit immediate value.

Sixty-four opcodes are available and the specification uses about 27, so there is room for the additions below.

### 5.4 Instruction set

**Memory instructions.** Load a word from a direct address into X or Y, and store X or Y to a direct address. Add two student-designed extensions, because the arm firmware must walk through a table and the base set cannot do that without self-modifying code: load indirect and store indirect, where the address is taken from X or Y. Also add push and pop for the accumulator, so that procedure parameters and return values can pass through the stack as the specification requires.

**Branch instructions.** Branch if zero, branch if negative, branch if carry, branch if overflow, and branch always. Keep the specification’s call instruction (named JMP in the specification) and the return instruction. Call pushes the return address onto the stack, and return pops it back into the program counter.

**Arithmetic and logic instructions.** Add, subtract, logical shift right and left, rotate right and left, move, multiply, divide, modulo, and, or, exclusive or, not, compare, test, increment and decrement. Only these instructions may change the flag register. Loads, stores, branches and stack operations must leave the flags untouched.

Decisions to make and document in the architecture notes:

- Each arithmetic operation works on the accumulator and a second operand. Provide a register form (the second operand is X or Y) and an immediate form (the second operand is the zero-extended 9-bit value) as separate opcodes, so the one-bit selector never has to do two jobs. Provide immediate forms at least for move, add, subtract, compare, and, and shifts.
- Define exactly how carry and overflow are set for add, subtract, shifts and multiply. Define what happens on divide or modulo by zero (suggested: result of zero and the Overflow flag set, with no crash).
- Define that compare and test set flags without storing a result.
- Provide a way to move values between A and X or Y, since move is the only way data reaches the accumulator from a register.

### 5.5 Internal components

The design must contain these separately testable modules: an arithmetic logic unit that produces a result and the four flags; a register block holding A, X, Y, the program counter, the stack pointer and the flags; memory with a read and write port and address decoding that routes the peripheral address range to the peripherals instead of to RAM; a sign extend unit; a control unit; and a top-level module that connects everything.

The control unit is a hardwired finite state machine with the stages fetch, decode, execute and write back, in line with the control unit chapter of the course. Keep it simple: one instruction at a time, no pipeline. Record how many clock cycles each instruction takes, because cycle counts go into the report.

## 6. Peripherals: the simulated robot arm hardware

Peripherals are Verilog modules reached through the peripheral address range. They model the physical arm. The processor sees only registers at fixed addresses.

The arm has four joints: base rotation, shoulder, elbow, and gripper. Angles are whole numbers from 0 to 180. The gripper uses 0 for open and a fixed value for closed.

Required peripheral registers:

- **Target position registers (write by the processor):** one per joint. Writing a new target tells the joint where to go.
- **Actual position registers (read only):** one per joint. A hardware servo model moves each actual position toward its target by one degree each time a motion tick occurs. The motion tick comes from a hardware timer with a configurable divider so that movement is slow enough to watch.
- **Status register (read only):** a bit that says whether any joint is still moving, a bit for each limit switch that has triggered, a bit showing that the gripper is holding an object, and a bit showing that the emergency stop is active.
- **Control register (write by the processor):** a bit to enable the motors, a bit to clear fault latches, and bits driving status lights and a buzzer.
- **Input register (read only):** the start button and emergency stop button, driven by the testbench.
- **Free-running tick counter (read only):** lets firmware measure time and implement pauses.

Hardware behaviors to model:

- Limit switches trigger when a joint tries to go below 0 or above 180, or beyond a configurable safe range. A triggered switch latches until the fault is cleared and stops that joint.
- When the emergency stop is active, the hardware immediately freezes all joints and disables the motors, independently of the firmware. This is the safety-critical behavior, and a good testing example, because it must work even if the firmware is misbehaving.
- The object sensor reports true when the gripper is closed at the position where the box sits. The testbench models the box position so that picking and placing can succeed or fail.

## 7. Firmware specification

The firmware is written in the processor’s assembly language and assembled by the student-written assembler. It should be short and clear.

Behavior:

1. On reset, initialize the stack pointer, clear variables, and move the arm to a home position. Wait for the start button.
2. Read the waypoint table from the data area. Each entry holds the four target angles plus a pause duration. The table ends with a special marker value. The table supports at least 16 waypoints.
3. For each waypoint, write the targets to the peripherals, wait until the status register shows that no joint is moving, wait the requested pause, then continue to the next entry.
4. After the last entry, return to the home position and either stop or restart, according to a loop flag stored in the data area.
5. If an emergency stop or limit fault is detected, stop issuing new targets, light the fault indicator, sound the buzzer, and wait. When the emergency stop is released and the fault is cleared, resume from the home position rather than from the middle of a move.
6. Use at least one subroutine called with call and return, with its parameters passed on the stack as the course requires. A natural choice is a subroutine that moves to a waypoint and waits for completion, taking the waypoint’s address as a stack parameter.
7. Include a simple safety check in software: before writing any target, verify that each angle lies within the safe range. If not, treat it as a fault and do not move.

## 8. Assembler specification

The assembler is a small Python tool. It reads assembly text and produces a hex file that the Verilog memory loads at startup. It must support:

- Labels for branch targets, call targets and data locations.
- Comments.
- Named constants, so peripheral addresses can be written by name.
- Data directives to reserve and initialize words, used for the waypoint table.
- Clear error messages with the offending line number for unknown instructions, undefined labels, operands out of range, and programs too large for the code area.
- A listing output showing each address, its machine code and its source line, for debugging and for the report.

The assembler is also tested: feed it a set of known programs and compare the output with hand-calculated machine code.

## 9. Testbench and trace specification

The main testbench does the following:

- Generates the clock and reset.
- Loads the program and waypoint table.
- Reads an event file listing external inputs with the time each should occur: start button presses, emergency stop on and off, and box placement.
- Runs until the firmware signals completion, a fault, or a maximum cycle count is reached, so a broken program can never hang a test run.
- Writes a trace file in a structured text format (JSON is suggested).

The trace must contain:

- Header information: program name, clock period, total cycles, final result.
- A list of peripheral events: whenever any joint position, gripper state, light, buzzer, limit switch or object sensor changes, record the cycle number and the new value.
- A list of processor snapshots: one per executed instruction, giving the cycle number, program counter, the instruction in readable form, the values of A, X and Y, the flags and the stack pointer. Cap the number of snapshots to keep the file small, for example by recording all instructions but keeping the file under a few megabytes.
- A final summary: total cycles, instructions executed, and the final positions.

## 10. Server specification

The Flask server has a small number of responsibilities:

- Serve the static web page files.
- Provide a run endpoint that accepts a scenario from the browser, validates it (angle ranges, waypoint count, event timing), writes the input files, runs the assembler if the firmware changed, runs the Verilog compile and simulation as a subprocess with a timeout, and returns the trace.
- Return a clear error message to the browser when assembly, compilation or simulation fails, instead of crashing.
- Keep all generated files in a temporary working folder so runs do not interfere with each other.

The server contains no arm logic. It never edits the trace.

## 11. Frontend specification

The page uses plain HTML, CSS and JavaScript with no build step. No heavy framework is needed. Visual polish matters, because the demo should look impressive, but it must not delay the hardware work.

Required elements:

- **Arm scene:** a side view of a robot arm made of stacked, rotating elements, with each segment pivoting at its joint, a gripper that visibly opens and closes, a box on a table, and a target zone where the box should be placed. Joint angles from the trace drive the rotation. Use smooth transitions so movement looks fluid.
- **Status lights and buzzer indicator:** driven by the trace.
- **Waypoint editor:** a table where the user adds, removes and reorders waypoints, with sliders or numeric inputs for each joint angle and a pause value. A button sends the scenario to the server. A reset button restores a default pick-and-place sequence.
- **Event controls:** buttons for emergency stop, release, and start, each recorded at the current playback time and included in the scenario for the next run.
- **Playback controls:** play, pause, step, restart, and a speed slider. Because processor cycles are far too fast to watch, define a time scale between cycles and animation time and show it on screen.
- **Processor inspector panel:** shows the program counter, the current instruction, A, X, Y, the flags and the stack pointer, updating as the trace plays. Highlight the line of assembly being executed. This keeps the hardware visible to the audience.
- **Run summary:** cycles, instructions executed, and pass or fail messages.
- **Error display:** shows server or simulation errors in readable form.

Visual style: a clean, modern look with a consistent colour palette, soft shadows, smooth easing on movement, a glow on active status lights, and a shake or red flash on faults. It should work well on a projector at presentation time, so use large text and strong contrast.

## 12. Testing and quality assurance requirements

Testing is half of the course title, so it must be visible and organized. Required:

1. **Module tests.** A self-checking testbench for each of the arithmetic logic unit, register block, memory and address decoding, control unit, and each peripheral. Each test compares results with expected values and prints a clear pass or fail line with a total.
2. **Instruction test suite.** At least one small assembly test per instruction, including edge cases for flags: zero result, negative result, carry out, signed overflow, shifts by various amounts, and division by zero. Record each instruction, its test and the outcome in a coverage table for the report.
3. **Peripheral behavior tests.** Servo movement speed, limit switch latching, emergency stop freezing all motion immediately, object sensor logic, and the tick counter.
4. **Scenario tests.** Complete runs of the firmware, each with an expected outcome checked automatically: normal pick and place; an out-of-range waypoint rejected by the firmware; emergency stop in the middle of a move, then release and recovery; emergency stop during a pause; limit switch fault; start pressed twice; an empty waypoint table; a full 16-waypoint table.
5. **Golden model.** A short Python model that predicts the final joint positions and the expected order of main events for a given waypoint table. The test runner compares the Verilog result with this prediction. This model is used for checking only and is never used in the demo.
6. **Regression runner.** One command that runs every test and prints a one-page summary. It must be run after every change.
7. **Bug log.** A running list of every defect found, how it was found, the cause and the fix. It goes into the report.
8. **Cross-review.** Each student writes tests for the other student’s work.

## 13. Suggested work split for two students

- Student A (hardware focus): arithmetic logic unit, registers, memory with address decoding, control unit, top-level module, and the instruction tests.
- Student B (software and web focus): assembler, firmware, peripherals, the Flask server, the web page, and the scenario tests.
- Together: instruction encoding table, memory map, trace format, golden model, the report and the presentation.

## 14. Milestones

- **Day 1:** Finalize the instruction encoding table, opcode list and memory map. Set up the toolchain and folder structure. Finish and test the arithmetic logic unit and the register block.
- **Day 2:** Memory, sign extend and the control unit. Run a first tiny program, such as adding two numbers, by hand-written machine code.
- **Day 3:** Assembler working with labels. Call, return and stack verified. Instruction test suite largely complete. Regression runner in place.
- **Day 4:** Peripherals and the main testbench with the trace output. First version of the firmware moving one joint to one target.
- **Day 5:** Full firmware with the waypoint table, emergency stop and fault handling. Scenario tests and golden model passing. Flask server returning real traces.
- **Day 6:** Web page: arm scene, playback, waypoint editor and processor inspector. Report writing begins.
- **Day 7:** Visual polish, final regression run, finish the report, build the slides, rehearse, and prepare answers for the quiz session.

If time runs short, cut in this order: visual polish, the waypoint editor reordering, extra scenario tests beyond the core ones, and any optional processor extension. Never cut the module tests or the regression runner.

## 15. Optional extension (only if ahead of schedule)

Add one application-specific instruction, for example an instruction that moves a value toward a target by one step and sets a flag when the target is reached, which the servo-wait loop uses constantly. Run the firmware with and without it and report the difference in instruction count and cycles. This provides a measurable result for the report and ties to the idea of an application-specific processor.

## 16. Acceptance criteria

The project is complete when all of the following are true:

- The processor implements every instruction in the specification plus the documented extensions, and every instruction has a passing test.
- The assembler converts the firmware and test programs correctly, with labels and clear errors.
- The firmware completes a default pick-and-place sequence in simulation, and handles an emergency stop and a limit fault safely.
- The regression runner passes with no failures from a clean start.
- The web page can edit waypoints, run a scenario through the server, and replay the resulting trace with the arm animation and the processor inspector.
- All arm motion on screen comes from the Verilog trace.
- The report documents the architecture, instruction encoding, memory map, peripherals, firmware, test coverage, bug log, measured cycle counts, and at least one simple expression example with no calls, one example using a subroutine, and the pick-and-place program as the complex example.

## 17. Out of scope

Real hardware or FPGA work, pipelining, caches, interrupts, floating point, multi-user accounts, saving scenarios to a database, and mobile layouts. Mention these as possible future work in the report instead of building them.

## 18. Deliverables

- The complete source tree: hardware, software, server, web page and tests.
- A one-command way to run the regression suite and a one-command way to start the demo.
- A short README explaining how to install the tools and run everything.
- The report (Word or equivalent, at least 8 pages) and the presentation (at most 20 minutes).
- A short demonstration script for the live presentation, listing the order of scenarios to show and what to say at each step.
