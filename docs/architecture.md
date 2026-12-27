# Architecture Notes

Decisions made where the requirements left details open. Each one goes into the report.

## 1. Registers

| Name | Width | Notes |
|------|-------|-------|
| A | 16 | Accumulator. Left operand and result of every ALU instruction |
| X, Y | 16 | General purpose. Selected by instruction bit 9 (0 = X, 1 = Y) |
| PC | 16 | Reset value 0. Only the low 10 bits address memory |
| SP | 16 | Reset value 1024 (empty stack). Only the low 10 bits address memory |
| Flags | 4 | `{Z, N, C, V}`. Only ALU-class instructions change them |

## 2. Memory map (word addressed, 1024 words, unified)

| Range | Size | Use |
|-------|------|-----|
| 0 to 255 | 256 | Code. Reset vector = 0 |
| 256 to 447 | 192 | Data: waypoint table, variables |
| 448 to 511 | 64 | Peripheral registers (decoded, not RAM) |
| 512 to 1023 | 512 | Stack, grows downward from 1023 |

Direct load/store reach 0 to 511 (9-bit address). Branch/call reach 0 to 1023 (10-bit).

Stack convention: PUSH = `SP <- SP-1; mem[SP] <- value`. POP = `value <- mem[SP]; SP <- SP+1`. CALL pushes PC+1. Reset SP = 1024, so the first push writes word 1023.

## 3. Instruction formats

```
Memory : [15:10] opcode | [9] reg (0=X,1=Y) | [8:0] address
Branch : [15:10] opcode | [9:0] address
ALU    : [15:10] opcode | [9] reg (0=X,1=Y) | [8:0] immediate (zero-extended)
```

Instructions with no operand (RET, PUSH, POP, NOT, INC, DEC, NOP, HALT) ignore the low 10 bits and the assembler emits them as 0.

## 4. Opcode table

Opcode numbers are grouped so the control unit can decode by the top bits.

### Control and memory (0x00 to 0x07)

| Op | Mnemonic | Operation | Flags |
|----|----------|-----------|-------|
| 0x00 | NOP | nothing | none |
| 0x01 | LD r, addr | r <- mem[addr] | none |
| 0x02 | ST r, addr | mem[addr] <- r | none |
| 0x03 | LDI r | A <- mem[r] (extension: load indirect, pointer in r) | none |
| 0x04 | STI r | mem[r] <- A (extension: store indirect, pointer in r) | none |
| 0x05 | PUSH | push A | none |
| 0x06 | POP | pop into A | none |
| 0x07 | HALT | stop the processor, raise `halted` | none |

Design choice: the indirect forms use A as the data register and X or Y as the pointer. A table walk is: `LDI X` to read, then `MOV X`, `ADDI 1`, `MOVR X` to advance the pointer.

### Branch (0x08 to 0x0E)

| Op | Mnemonic | Operation |
|----|----------|-----------|
| 0x08 | BZ addr | if Z, PC <- addr |
| 0x09 | BN addr | if N, PC <- addr |
| 0x0A | BC addr | if C, PC <- addr |
| 0x0B | BV addr | if V, PC <- addr |
| 0x0C | BR addr | PC <- addr |
| 0x0D | CALL addr | push PC+1, PC <- addr (the specification's JMP) |
| 0x0E | RET | PC <- pop |

### ALU, register form (0x10 to 0x23). Second operand B = X or Y

| Op | Mnemonic | Operation | Flags |
|----|----------|-----------|-------|
| 0x10 | ADD r | A <- A + B | ZNCV |
| 0x11 | SUB r | A <- A - B | ZNCV |
| 0x12 | SHR r | A <- A >> B[4:0] (logical) | ZNC |
| 0x13 | SHL r | A <- A << B[4:0] | ZNC |
| 0x14 | ROR r | rotate right by B[3:0] | ZNC |
| 0x15 | ROL r | rotate left by B[3:0] | ZNC |
| 0x16 | MOV r | A <- B (register to accumulator) | ZN |
| 0x17 | MUL r | A <- low 16 bits of A * B (unsigned) | ZNC |
| 0x18 | DIV r | A <- A / B (unsigned) | ZNV |
| 0x19 | MOD r | A <- A mod B (unsigned) | ZNV |
| 0x1A | AND r | A <- A and B | ZNCV (C,V cleared) |
| 0x1B | OR r | A <- A or B | ZNCV (C,V cleared) |
| 0x1C | XOR r | A <- A xor B | ZNCV (C,V cleared) |
| 0x1D | NOT | A <- not A | ZNCV (C,V cleared) |
| 0x1E | CMP r | flags of A - B, A unchanged | ZNCV |
| 0x1F | TST r | flags of A and B, A unchanged | ZNCV (C,V cleared) |
| 0x20 | INC | A <- A + 1 | ZNCV |
| 0x21 | DEC | A <- A - 1 | ZNCV |
| 0x22 | MOVR r | r <- A (accumulator to register) | none |
| 0x23 | (reserved) | | |

MOVR is the one non-flag-changing instruction in the ALU group. It is a pure register transfer, so the "only ALU instructions change flags" rule still holds (it is classed with the transfer instructions).

### ALU, immediate form (0x30 to 0x3A). B = zero-extended imm9

| Op | Mnemonic | Operation |
|----|----------|-----------|
| 0x30 | MOVI imm | A <- imm |
| 0x31 | ADDI imm | A <- A + imm |
| 0x32 | SUBI imm | A <- A - imm |
| 0x33 | CMPI imm | flags of A - imm |
| 0x34 | ANDI imm | A <- A and imm |
| 0x35 | ORI imm | A <- A or imm |
| 0x36 | XORI imm | A <- A xor imm |
| 0x37 | SHRI imm | A <- A >> imm[4:0] |
| 0x38 | SHLI imm | A <- A << imm[4:0] |
| 0x39 | TSTI imm | flags of A and imm |
| 0x3A | MULI imm | A <- A * imm |

The bit 9 selector is unused in immediate forms and is emitted as 0. To load a constant into X: `MOVI 5` then `MOVR X`.

## 5. Flag rules

| Flag | Meaning |
|------|---------|
| Z | result == 0 |
| N | result bit 15 |
| C (add) | carry out of bit 15 |
| C (sub, cmp) | borrow: 1 if A < B unsigned |
| C (shift) | last bit shifted out. Shift amount 0 gives C = 0 |
| C (rotate) | bit that wrapped around. Amount 0 gives C = 0 |
| C (mul) | 1 if the upper 16 bits of the 32-bit product are non-zero |
| V (add) | signed overflow: operands share a sign and the result differs |
| V (sub, cmp) | signed overflow: operands differ in sign and the result sign differs from A |
| V (div, mod) | 1 only on divide by zero |
| Logic ops | C = 0, V = 0 |

Shift amount: SHR/SHL use 5 bits. An amount of 16 or more gives result 0. Rotates use the low 4 bits only.

Divide or modulo by zero: result = 0, V = 1, no trap.

Flags not listed for an instruction in the table are left unchanged by it. (Example: SHR leaves V unchanged.)

## 6. Peripheral register map (base 448 = 0x1C0)

Implemented in `rtl/peripherals/` (`arm_peripherals`, `servo`, `motion_timer`).

| Addr | Offset | Name | Access | Description |
|------|--------|------|--------|-------------|
| 448 | 0 | TGT_BASE | W (readable) | target angle, base |
| 449 | 1 | TGT_SHOULDER | W (readable) | target angle, shoulder |
| 450 | 2 | TGT_ELBOW | W (readable) | target angle, elbow |
| 451 | 3 | TGT_GRIP | W (readable) | target angle, gripper |
| 452 | 4 | POS_BASE | R | actual angle |
| 453 | 5 | POS_SHOULDER | R | actual angle |
| 454 | 6 | POS_ELBOW | R | actual angle |
| 455 | 7 | POS_GRIP | R | actual angle |
| 456 | 8 | STATUS | R | see below |
| 457 | 9 | CONTROL | W (readable) | see below |
| 458 | 10 | INPUT | R | bit 0 start button, bit 1 emergency stop button |
| 459 | 11 | TICK | R | free-running counter, +1 every clock cycle, wraps at 65535 |
| 460 | 12 | TIMER_DIV | W (readable) | clock cycles per one-degree step. Reset 16. 0 or 1 = every cycle |
| 461 | 13 | SAFE_MIN | W (readable) | safe range minimum. Reset 0 |
| 462 | 14 | SAFE_MAX | W (readable) | safe range maximum. Reset 180 |
| 463 to 511 | 15 to 63 | unused | | read 0, writes ignored. Offset 63 (address 511) is the **test port** used by the testbenches |

Decision: the write registers can also be read back. This lets firmware read-modify-write CONTROL and costs nothing.

STATUS bits: 0 MOVING (any joint), 1 to 4 limit latch of base, shoulder, elbow, gripper, 5 HOLDING (object sensor), 6 ESTOP (latched).
CONTROL bits: 0 MOTOR_EN, 1 CLEAR_FAULT (a pulse, never stored), 2 LED_RUN, 3 LED_FAULT, 4 BUZZER.

### Peripheral behaviour decisions

- **Motion:** each joint moves 1 degree per motion tick toward its target. A motion tick is one clock pulse every TIMER_DIV cycles. A joint moves only while MOTOR_EN is 1 and there is no emergency stop.
- **MOVING** is 1 only for a joint that is really moving (motors on, no latched limit, position not equal to target). Under emergency stop or a latched limit it reads 0, so firmware must also check the fault bits.
- **Limit switch:** angles are 0 to 180 and must also lie inside SAFE_MIN..SAFE_MAX. The target is a signed 16-bit number, so a "negative" target means going below 0. When the NEXT step would leave the allowed range, the joint's limit bit latches and the joint stays at its last valid angle. The latch is released only by CLEAR_FAULT. Clearing also sets target = position, so the joint does not retry the bad move.
- **Emergency stop** (button in INPUT bit 1):
  1. Combinational: in the same clock cycle the button is pressed, every joint stops and MOVING drops. The processor is not involved.
  2. The next clock edge clears MOTOR_EN and sets the STATUS bit 6 latch.
  3. While the latch is set, MOTOR_EN cannot be set again, whatever the firmware writes. Targets and LED/buzzer bits can still be written.
  4. Writing CLEAR_FAULT while the button is released clears the latch. The firmware then writes CONTROL again to enable the motors. These need two separate writes.
- **Object sensor (HOLDING):** `box_here AND gripper angle == 60`. The value 60 is the gripper "closed" angle (0 = open). `box_here` is driven by the testbench's box model.
- **Test port:** writes to address 511 are ignored by the hardware. The testbenches print a checkpoint when they see one (see the instruction tests).

## 7. Control unit and clock cycles

The control unit is a hardwired FSM with five states: FETCH, DECODE, EXECUTE, WRITEBACK and HALT. One instruction at a time, no pipeline.

| State | What happens |
|-------|--------------|
| FETCH | IR <- mem[PC]; PC <- PC + 1 |
| DECODE | Memory data register (MDR) <- mem[operand address]. Only LD, LDI, POP and RET use it; for the others it is harmless |
| EXECUTE | Memory writes (ST, STI, PUSH, CALL). PC <- target for taken branches and CALL. PC <- MDR for RET |
| WRITEBACK | Registers written: A, X, Y, SP and the flags |

Design decision: every instruction uses all four states, so every instruction takes exactly **4 clock cycles**. This keeps the FSM trivial to explain and to test. The cost is that simple instructions such as NOP or BR waste cycles. A faster design could skip states that have nothing to do. This is a trade-off to mention in the report.

| Instruction group | Cycles |
|-------------------|--------|
| All instructions (memory, branch, ALU, stack, call, return) | 4 |
| HALT or undefined opcode | 3 (stops in EXECUTE and stays in HALT) |

Measured by tb_cpu: a 6-instruction program followed by HALT reaches HALT after 27 cycles (6 x 4 + 3).

Because PC is incremented in FETCH, CALL pushes the current PC, which is already the return address.

Undefined opcodes stop the processor and raise the `illegal` output, so a corrupted program can not run wild.

The sign extend unit exists as its own module, but the control unit always selects zero extend (see section 4).

## 8. Module test status

| Module | Testbench | Checks |
|--------|-----------|--------|
| alu | tb/modules/tb_alu.v | 58 |
| regfile | tb/modules/tb_regfile.v | 10 |
| memory + sign_extend | tb/modules/tb_memory.v | 21 |
| control_unit | tb/modules/tb_control_unit.v | 67 |
| cpu (hand-written machine code) | tb/modules/tb_cpu.v | 37 |
| assembler (Python, tests/test_assembler.py) | 39 unit tests |
| motion_timer | tb/modules/tb_motion_timer.v | 13 |
| servo | tb/modules/tb_servo.v | 39 |
| arm_peripherals | tb/modules/tb_arm_peripherals.v | 75 |
| processor + peripherals (tests/system/*.asm) | tb/run_system.v | 3 programs |
| main testbench and trace (tests/test_trace.py) | tb/main_tb.v | 19 tests |
| firmware scenarios (tests/test_scenarios.py) | tb/main_tb.v + golden model | 32 tests |
| Flask server (tests/test_server.py) | | 31 tests |
| web page logic (tests/js, node) | | 25 tests |
| web page with a real trace and in Chrome (tests/test_web.py) | | 11 tests |

## 9. Assembler syntax summary

```
; comment
NAME  .equ 448          named constant (also: .equ NAME, 448)
label:                  label = address of the next word
.org 256                set the address of the next word
.word 1, 0x10, LABEL    data words (numbers, constants, labels, + and -)
.space 8                8 zero words
LD X, TABLE + 1         instruction (mnemonics and X/Y are not case sensitive)
```

- Immediates are 0..511 (negative is an error, use SUBI). Direct addresses are 0..511. Branch addresses are 0..1023.
- Instructions must be at addresses 0..255. Data words must be at 0..447. Anything else is an error ("program too large", "outside the data area").
- Output: `.hex` (one 16-bit word per line, loaded by `$readmemh`), optional listing (`-l`) and address map (`-j`, used by the web inspector).
- A test checks that the assembler opcode table equals the `OP_*` constants in `control_unit.v`.

## 10. Firmware (firmware/arm.asm)

### Data area layout

| Address | Name | Content |
|---------|------|---------|
| 256 | LOOP_FLAG | 0 = stop after one pass, otherwise run the table again |
| 257 | D_DIV | clock cycles per degree, written to TIMER_DIV (default 4) |
| 258, 259 | HW_MIN, HW_MAX | hardware safe range, written to SAFE_MIN/SAFE_MAX (default 0, 180) |
| 260, 261 | SW_MIN, SW_MAX | range checked by the firmware before every move (default 0, 180) |
| 262 to 270 | V_PTR, V_ENTRY, V_DST, V_RET, V_CNT, V_TBL, V_T0, V_LIM, V_IDX | working variables |
| 272 to 276 | HOME | home pose: base, shoulder, elbow, gripper, pause (default 90, 30, 90, 0, 0) |
| 280 to 440 | TABLE | up to 32 entries of 5 words (base, shoulder, elbow, gripper, pause), then the end marker 0xFFFF |

The server (tools/scenario.py) writes the scenario into these words before the run. The firmware code itself is never changed.

### Program flow

1. SETUP: set speed and hardware safe range, clear faults, enable motors.
2. GOHOME (moves to HOME), then wait for the start button (level, so it must be pressed after the arm is home).
3. For every table entry: `MOVE_TO`. At the end GOHOME. If LOOP_FLAG is set, run the table again, otherwise write the result to the testbench and HALT.
4. Fault (result 1 from MOVE_TO): fault LED and buzzer on, motors off. Wait for the emergency stop button to be released, then for the start button as acknowledgement. Then clear the fault, enable the motors, GOHOME and run the table from the first entry.
5. Rejected waypoint (result 2): same lights, no motion, the testbench is told "rejected". The firmware then waits in the fault state like case 4.

### MOVE_TO subroutine (parameters on the stack)

    caller:   MOVI entry_address ; PUSH ; CALL MOVE_TO ; POP     (A = result)
    MOVE_TO:  POP return address, keep in memory  ->  POP entry address
              check the 4 angles (CHKNEXT -> CHK) with the software range, unsigned compare
              write the 4 targets (SEND, indirect store to the peripheral addresses)
              wait until STATUS bit 0 (moving) is 0, watching the fault bits (mask 0x5E)
              wait for the pause: pause x 16 clock cycles, using the TICK register
              PUSH result ; PUSH return address ; RET

Result codes: 0 done, 1 fault, 2 rejected. Other subroutines: SETUP, GOHOME, READW (read the next table word), CHKNEXT, CHK, SEND. There is no instruction that reads relative to SP, so this pop-the-return-address pattern is how a parameter is taken from the stack.

### Decisions

- The pause unit is 16 clock cycles (the TICK register counts clock cycles). A pause value up to 1000 is allowed.
- After a fault the firmware always starts again from HOME and the first table entry, never in the middle of a move. The start button is the operator's acknowledgement.
- All four angles of an entry are checked before any of its targets is written, so a rejected waypoint moves no joint.
- Typical time per waypoint: about 1000 clock cycles of processor work for the safety check and for sending the targets, plus the real motion and the pause. This was measured in the scenario tests.
- Simulation ports (ignored by the hardware): offset 62 result, offset 61 progress. The firmware reports 0 after every home move and n after waypoint n.

## 11. Golden model and scenario tests

`tests/golden_model.py` predicts, for a scenario, the order of finished moves (progress codes), the pose of the arm at each of them, the final pose, the final box position and the pick and place events. It models only the rules, not the processor. `tests/test_scenarios.py` compares the Verilog result with it. The runs with a hardware fault or an emergency stop are checked against stated behaviour instead (latch sequences, frozen arm, recovery order).

## 12. Server (server/app.py)

| Request | Answer |
|---------|--------|
| `GET /` and other files | the static web page (`web/`) |
| `GET /api/default` | the default pick-and-place scenario |
| `GET /api/firmware` | firmware source plus address map (address, source line, symbols) |
| `POST /api/run` | `{"scenario": cleaned scenario, "trace": the simulator trace, "map": address map}` |

Steps of a run: validate the JSON (all problems at once) -> assemble the firmware (cached until the file changes) -> write the scenario into the memory image and the event file inside a private temporary folder -> run the Verilog simulation as a subprocess with a real-time limit (30 s) -> return the trace untouched -> delete the folder.

Errors are always `{"error": {"stage": ..., "messages": [...]}}`: 400 validation (angles, waypoint count, event times), 413 request larger than 256 KB, 500 assembler or simulator problem, 503 all simulation slots busy (2 at the same time), 504 simulation timeout. Unexpected exceptions return a generic 500 and the details only go to the server log. The server contains no arm logic. Compiling the testbench is protected by a lock and an atomic rename, so parallel requests cannot break each other.

Test count: 31 tests in `tests/test_server.py` (needs Flask).

## 14. The conveyor demo

The default demo: boxes arrive on a conveyor belt on the right, the arm moves each one to a conveyor belt on the left, again and again. See `docs/hardware_overview.md` for what is hardware and what is not.

- **No new hardware.** The conveyors are part of the simulated outside world in `tb/main_tb.v`, like the box of the table demo. There is no belt register and no sensor in `rtl/`, and the firmware is not changed: it already repeats its table when the loop flag is set. A test (`test_the_hardware_has_no_conveyor_registers`) fails if the words belt, conveyor or pickup appear in the hardware files.
- **The loop.** Five waypoints (go to the box with the gripper open, close, lift and swing to the left, lower, open), the firmware loop flag on. One round takes 10,572 cycles. (With other parking poses the servo timer runs freely against the round and rounds can differ by up to 32 cycles, the tests allow for that.)
- **Servo speed and park pose.** 12 clock cycles per degree, so the arm moves for about 42 % of the time (at 4 cycles per degree: 23 %). The demo parks the arm at base 90, shoulder 75, elbow 105 (a low pose, `CONVEYOR_HOME` in `tools/scenario.py`); the table demo keeps 90, 30, 90.
- **Simulating for ever.** The server stays stateless, so a run is always a finite trace of 28,000 cycles (three round ends, 2,800 signal changes, 1.2 s to simulate). Every round after the first starts and ends in the same state, because the right belt supplies a new box in much less time than a round. The page therefore repeats one complete round of the real trace. A test checks that the state at the end of every round equals the state at the end of the previous one (the left belt may differ by one unit, which is one pixel). The repeat is only used when the run ends at its cycle limit, after the last button event (and after an emergency stop and recovery, when three round ends follow). This is a replay, not a live stream, and the page says so (the loop chip and a note in the details).
- **The queue waits for the lift.** A picked box is in the gripper but still sits at the stop. The world model keeps the stop occupied until the shoulder or elbow has moved 8 degrees from the pick pose (about 38 units of lift, more than a box is high), and only then does the queue move up. In the first version the next box moved into the stop at once and passed through the picked box. Tests: `CollisionTests` in `tests/test_conveyor.py` (no box closer than a box length to the picked box that is still down, the next box arrives only after the lift, and no overlap in the queue); four of them fail with the old behaviour.
- **The belt stripes move like the boxes.** Boxes on both belts travel toward -x. The belt surface is a flat plane whose texture u axis points along +x, so a growing texture offset moves the stripes toward -x (`treadOffset` in `belt.js`). Tests: the plane's u axis (against three.js itself), the sign of the offset, and a pixel test that takes screenshots one belt step apart and checks that the stripes moved to the left on both belts.
- **Emergency stop in the demo.** The button pauses the playback at the current cycle, adds the stop at that cycle, runs the simulation again and continues at the same cycle. A run is deterministic, so everything before the stop is unchanged and the arm freezes at that moment. The firmware shows the fault, then the button turns into "Release and restart", which adds the release and a start press, and the loop continues. A box in the gripper at the stop is dropped when the recovery opens the gripper away from the left belt, and stays on the floor.

## 15. The 3D scene (web/js/scene3d.js)

The picture is a real 3D scene drawn with three.js (WebGL 2). three.js is copied into `web/vendor/three/` (MIT license), so the page works without internet and needs no build step. If WebGL 2 is not available, or `?renderer=svg` is in the address, the page draws the 2D scene (`scene.js`) instead, and the simulation, the box counter, the emergency stop and everything else work the same.

| Technique | How it is done | Cost control |
|---|---|---|
| **Procedural PBR textures** | `procedural.js` makes albedo, normal, roughness and metalness maps from tileable noise at start-up: scuffed orange paint, brushed metal, rubber tread, cardboard, polished concrete, hazard stripes. No image files. Roughness and metalness share one texture (glTF "ORM" packing) | 256 x 256 pixels, six materials, generated in about 100 ms |
| **Instancing** | `InstancedMesh` for bolts, rivets, cooling fins, belt legs and cross bars, finger teeth, spacers, and for all boxes (body, tape and label are three instanced meshes for eight boxes) | one draw call per group |
| **Planar reflection** | three.js `Reflector`: the scene is rendered a second time from a camera mirrored in the floor, into a small texture (half the screen size at "high", a third at "medium"). The floor is that mirror under a semi-transparent glossy concrete layer, so the reflection is dimmed and uneven like a real floor | shadow map is rendered once per frame and reused by the mirror pass. Off at "low" |
| **Colour grading** | The scene is rendered into a half-float texture and one full-screen pass applies filmic (ACES) tone mapping, lift / gamma / gain, saturation, split toning (cool shadows, warm highlights), contrast, vignette and a little film grain. During a fault the grade turns red | one pass |
| **Lighting** | Environment from a procedural studio (`RoomEnvironment`), one key light with a soft shadow, a cool rim light, a hemisphere fill, a red point light that is only on during a fault | 3 lights, 1 shadow map |

The arm is built from parts: a plinth with hazard stripe and anchor bolts, a lathe-turned pedestal, a turntable with the shoulder housing, a shoulder hub with bolted caps and a side motor with fins, a tapered upper arm made of two extruded plates with holes and spacers, an elbow hub, a forearm with a cable, a wrist, and a gas strut whose length is recomputed every frame. Link lengths and angles are the same as in the 2D drawing (`arm3d.js` uses `planePoints()` of `geometry.js`; a test checks that the link lengths stay constant for every pose). The gripper is a tool that hangs upright from the wrist and stays lined up with the belts, like a robot with a compensating wrist, so the fingers always close on the sides of the box. Its tip is the FK tip of the arm.

Everything shown still comes from the trace: joint angles, boxes (`cv<i>_state`, `cv<i>_pos`), lights. The scene only adds the glide of the angles, the belt texture movement (belts run at a constant speed, so the offset is `cycles / 4 / 20`) and the box yaw.

### Working on an integrated GPU

- **Adaptive quality** (`quality.js`): three levels. High: full render scale, mirror at half size, 1024 shadow map, 4x MSAA. Medium: 85 % scale, mirror at a third, 512 shadow map, no MSAA. Low: 70 % scale, no mirror, no shadows. The page averages the time between drawn frames over 45 frames. Slower than 30 ms (below about 33 frames per second): one level down. Faster than 14 ms for 45 frames: one level up. It never goes back above a level that was too slow (no flapping), ignores hidden-tab frames, and waits 90 frames after every change. It starts at medium. The user can fix a level in Details, Graphics, or with `?quality=low|medium|high`.
- **No work when nothing changes**: while the playback is paused the scene is not drawn at all.
- **Half-float render target** only when the GPU supports it, otherwise 8 bit.
- **Pixel ratio** is limited to 1.5.
- Measured with the demo (`data-draws` and `data-triangles` on the scene element): high level 235 draw calls and 103,680 triangles per frame (all passes: shadow, mirror, scene, grading), low level 86 draw calls and 36,274 triangles.
- **Not measured: real integrated GPUs.** The development machine only had software WebGL, so frame rates on a real integrated GPU are not measured. The design (counts above, adaptive quality) is meant to keep it playable. If the picture is slow on the presentation computer, choose Low in Details, or check that the browser uses the GPU (not "software rendering").

### Looking around

Drag to turn the view (limited), scroll to zoom, double-click to reset.

### Tests

`tests/js/graphics.test.mjs` (29 tests, no GPU needed): texture recipes (range, determinism, tiling, normal vectors, what each material should look like), the quality controller (steps down, steps up, never flaps, ignores odd frames), the 3D kinematics (same link lengths, directions, belt layout equals the 2D ground points, a box at the stop is under the gripper tip). `tests/test_web.py` class `Scene3DTests` runs the real page in headless Chrome with software WebGL: the 3D scene is used, the draw call and triangle counts are in range, lower quality does less work, the screenshot contains the orange arm and its reflection in the floor (a small PNG reader looks at the pixels), the page falls back to the 2D scene without WebGL, and `?renderer=svg` forces it.

## 13. Web page (web/)

Plain HTML, CSS and JavaScript modules, no build step, no external resources (works offline). Dark theme, large text and strong colours for a projector.

**Default view: only the simulation.** The scene fills the window. On top of it: a box counter, a small "repeating one round" note, two buttons (**Processor** and **Details**) and a slim bar with restart, play and pause, the speed slider, the time scale and the emergency stop button. The status lights are a signal tower drawn on the machine (red fault, amber buzzer, green running). Everything else is in two drawers that slide in: **Processor** (registers, flags, the executing instruction and the highlighted firmware source) and **Details** (scenario choice, run summary, stepping and timeline, all status lights, waypoint editor, settings, button events). Escape closes a drawer.

| File | Role |
|------|------|
| `js/main.js` | wires everything: run button, animation loop, playback buttons, summary, errors |
| `js/api.js` | requests to the server, every failure turned into `{stage, messages}` |
| `js/trace.js` | reads the trace: value of any signal at any cycle (binary search), processor state, progress reports |
| `js/clock.js` | playback clock and the time scale |
| `js/geometry.js` | how angles are drawn (projection of the arm), no decisions |
| `js/scene.js` | the SVG scene: table, arm, gripper fingers, box, target zone, top view |
| `js/editor.js`, `js/model.js` | waypoint table, button events, settings (data and HTML) |
| `js/inspector.js` | registers, flags, executing instruction and highlighted firmware source |
| `js/summary.js` | pass / fail text for the run |

### Time scale

Processor cycles are far too fast to watch. At speed 1x, **1 second on screen = 500 clock cycles** (5 microseconds of processor time with the 10 ns clock). The speed slider goes from 0.1x to 100x, the default is 2x, and the current scale is printed under the controls. The step buttons move one instruction forward or back, and the timeline can be dragged.

### Where every shown value comes from

- Joint angles, lights, buzzer, limit switches, object sensor: `events` of the trace at the current cycle.
- Box: `box_carried` and `box_*` events. While the box is carried it is drawn at the gripper.
- Processor inspector: the `snapshots` of the trace. Registers and flags are shown after the last finished instruction, "Executing" is the next snapshot. The source line is found with the address map the assembler wrote.
- Waypoint row highlighting: the firmware's `progress` reports.
- Run summary: `header` and `summary` of the trace. Pass means the run completed and the final box position is within 2 degrees of the target zone.
- The only thing the page adds is visual smoothing: the drawn angle glides toward the traced angle.

### The drawing

The arm is seen from the front and slightly above. The base angle is the direction the arm points on the table (0 = right, 90 = toward the viewer, 180 = left). Shoulder is measured from straight up, elbow 90 means a straight forearm. A small top view in the corner shows the base angle, the box and the target zone. The target zone is part of the scenario (`target`) and is only used to draw it and to judge the result. The simulation does not use it.

### Fault look

While a fault light, the emergency stop latch or a limit switch is on in the trace: red glow around the scene, a blinking banner (EMERGENCY STOP, LIMIT SWITCH or FAULT), and one shake when the fault starts.

### Demo shortcuts (URL parameters)

`?autorun=1` runs the default scenario at once. `&t=6500` jumps to cycle 6500 and pauses. `&speed=3` sets the speed index. `&events=start:2000,estop:3800,release:5000` replaces the button events.

### Tests

`tests/js/web_logic.test.mjs` (25 tests, run with `node --test`), `tests/js/real_trace.check.mjs` (a real simulation trace read through the page logic and compared with the golden model), and `tests/test_web.py` (11 tests: file and id checks, no external resources, and a headless Chrome smoke test of the real page against the real server).
