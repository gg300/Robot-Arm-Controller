# Hardware overview

What is hardware in this project, how it works, and what is not hardware. Read this before the quiz.

## 1. What is hardware and what is not

```
 ┌───────────────────────── hardware (Verilog, rtl/) ──────────────────────────┐
 │                                                                              │
 │   processor                          arm peripherals                         │
 │   ┌────────────────────┐   bus       ┌──────────────────────────────┐        │
 │   │ control unit (FSM) │◄──────────► │ registers (target, position, │        │
 │   │ ALU, registers     │ addr 448    │ status, control, input, tick)│        │
 │   │ memory 1024 words  │  to 511     │ 4 servos, timer, limit       │        │
 │   └────────────────────┘             │ switches, emergency stop     │        │
 │                                      └───────┬──────────────────────┘        │
 └──────────────────────────────────────────────┼───────────────────────────────┘
        buttons (start, stop) ────────►         │  joint angles, lights, buzzer
        object sensor           ────────►       ▼
 ┌───────────────── simulated outside world (tb/main_tb.v, not hardware) ───────┐
 │   the box model, the two conveyor belts, the buttons pressed at given times  │
 └──────────────────────────────────────────────────────────────────────────────┘
```

The processor and the arm peripherals are the hardware. The firmware runs on the processor and talks to the arm only through the peripheral registers.

The **boxes and the conveyor belts are not hardware**. They are part of the simulated world around the robot, like the box was before. They have no register, the firmware does not know that they exist, and the processor never reads a belt sensor. The firmware simply repeats its five waypoints. The world model decides what happens to a box (taken when the gripper closes at the end of the right belt, put on the left belt when the gripper opens above it). A test checks that the words `belt`, `conveyor` and `pickup` do not appear in the hardware files.

## 2. The processor (files in rtl/)

| Module | What it is | Test |
|---|---|---|
| `alu.v` | Combinational. Takes A, B and an operation code, gives the result and the next flags Z N C V | `tb_alu` |
| `regfile.v` | A, X, Y, PC, SP and flags, each with its own write enable. Reset: PC = 0, SP = 1024 | `tb_regfile` |
| `memory.v` | 1024 words. Addresses 448 to 511 go to the peripheral bus instead of the RAM | `tb_memory` |
| `sign_extend.v` | Widens the 9-bit immediate (the control unit always chooses zero extend) | `tb_memory` |
| `control_unit.v` | The state machine: decides every control signal | `tb_control_unit` |
| `cpu.v` | The data path: only wires and multiplexers that connect the modules above | `tb_cpu` |

### The control unit: one instruction in four clock cycles

| State | What happens | Signals that are active |
|---|---|---|
| FETCH | IR gets the word at address PC. PC becomes PC + 1 | memory address = PC, PC write |
| DECODE | The memory operand (if any) is read into the memory data register | MDR load |
| EXECUTE | Memory writes (ST, STI, PUSH, CALL). PC changes for taken branches, CALL and RET | memory write, PC write |
| WRITEBACK | A, X, Y, SP and the flags are written | register and flag write enables |

The ALU is combinational and always computes with the current register values. Only WRITEBACK stores its result, and only for ALU instructions, so loads, stores, branches and stack operations can never change the flags. That is a property of the signal table, not of luck.

CALL pushes PC, which is already the address of the next instruction because FETCH incremented it. RET pops it. PUSH decrements SP first and then writes, so with SP = 1024 the first item goes to word 1023.

## 3. The arm peripherals (files in rtl/peripherals/)

| Module | What it is | Test |
|---|---|---|
| `motion_timer.v` | A free-running 16-bit counter (the TICK register) and a pulse every DIV clock cycles (the motion tick) | `tb_motion_timer` |
| `servo.v` | One joint. Target and position registers. Moves one degree toward the target on each motion tick, if enabled. Latches a limit switch if the next step would leave the allowed range | `tb_servo` |
| `arm_peripherals.v` | The register map, four servos, control register, status register, the emergency stop and the object sensor | `tb_arm_peripherals` |

Register map (details in `architecture.md` section 6): targets 448 to 451, positions 452 to 455, STATUS 456, CONTROL 457, INPUT 458, TICK 459, TIMER_DIV 460, SAFE_MIN 461, SAFE_MAX 462.

### The emergency stop, the safety-critical part

```
 estop button ──┬──► (combinational, same clock cycle) ──► servo enable = 0  : every joint stops at once
                │
                └──► next clock edge: motor-enable bit cleared, latch set (STATUS bit 6)
 while the latch is set, a write of "motors on" has no effect
 to restart: button released → firmware writes CLEAR_FAULT → firmware writes "motors on" (two writes)
```

The first path does not go through the processor or any register. That is why the arm stops even when the firmware is broken. Test: `tb_arm_peripherals` presses the button just after a clock edge and checks that the position does not change at the next edge, and that a firmware which keeps writing "motors on" cannot restart the motors.

### The limit switch

A joint tries to move one degree. If the new angle would be below 0, above 180, below SAFE_MIN or above SAFE_MAX, the move is not made and the joint's limit bit is latched in STATUS. The joint stays where it is until CLEAR_FAULT is written. A target with bit 15 set (a "negative" number) makes the joint try to go below 0.

### The object sensor

STATUS bit 5 is 1 when the gripper angle is 60 (closed) **and** the outside world says that a box is at the gripper (the `box_here` input of the peripheral block). In the conveyor demo the firmware does not use it: the firmware repeats the same moves whether or not a box is there.

## 4. How the firmware talks to the hardware, an example

To move the base to 45 degrees the firmware does `MOVI 45`, `MOVR X`, `ST X, 448`. The store is an ordinary instruction: the address 448 is in the peripheral range, so `memory.v` sends it to the bus instead of the RAM, `arm_peripherals.v` writes the base target register, and the base servo starts moving one degree per motion tick. The firmware then reads STATUS bit 0 (moving) until it is 0.

## 5. What to say when asked "where is the hardware in this project?"

"The processor and the arm's peripherals are Verilog modules that we designed and tested one by one. The firmware runs on that processor. The box and the two conveyor belts are only part of the simulated world around the robot, written in the testbench, so that the robot has something to do. They are not hardware of the processor, and the firmware does not know about them."
