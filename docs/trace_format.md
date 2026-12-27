# Trace and event file formats

`tb/main_tb.v` reads an **event file** (inputs from the outside world) and writes a **trace file** (everything that happened). `tools/simulate.py` runs it.

Cycle numbers count clock cycles from the end of reset (cycle 0 is the first cycle after reset). The clock period is 10 ns.

## Event file (input)

Plain text, one event per line, five integers sorted by cycle:

    cycle code a0 a1 a2

| code | meaning | arguments |
|------|---------|-----------|
| 1 | start button level | a0 = 1 pressed, 0 released |
| 2 | emergency stop button level | a0 = 1 pressed, 0 released |
| 3 | place the box | a0, a1, a2 = base, shoulder, elbow angle where the box sits |

Unused arguments are 0. The testbench applies an event in the middle of its cycle, so the hardware sees the new value from the next clock edge.

## Box model (in the testbench)

- The box is picked up when the gripper is closed (60 degrees) and the base, shoulder and elbow are each within 2 degrees of the box position. While carried, the box position follows the arm.
- The box is dropped when the gripper angle goes below 60. It stays at the arm position at that moment.
- The peripheral object sensor (STATUS bit 5) is true when the box is carried or in reach, and the gripper is closed.

## When a run ends

| result | condition |
|--------|-----------|
| `completed` | the processor executed HALT, or the firmware wrote 1 to the simulation result port |
| `rejected` | the firmware wrote 2 to the result port (it refused an unsafe waypoint) |
| `fault` | the firmware wrote 3 to the result port, or the fault LED has been on for 16 cycles and there are no more events to come |
| `illegal` | the processor stopped on an undefined opcode |
| `timeout` | the cycle limit was reached |

The result port is peripheral offset 62 (address 510). The hardware ignores it. A second simulation port, offset 61 (address 509), is the **progress port**: the firmware writes 0 after reaching home and n after finishing waypoint n. Each write is recorded as an event with signal `progress` (also when the value repeats). After the end condition the run continues for 8 cycles so that the last changes are recorded.

## Trace file (output, JSON)

```
{
 "header":    { "program", "clock_period_ns", "total_cycles", "result", "instructions",
                "max_cycles", "events_dropped", "snapshots_dropped" },
 "events":    [ {"c": cycle, "s": signal, "v": new value}, ... ],
 "snapshots": [ {"c","pc","npc","ir","op","a","x","y","f","sp"}, ... ],
 "summary":   { "total_cycles", "instructions", "result",
                "final": { "base","shoulder","elbow","grip","limits","led_fault","buzzer","estop_latched" },
                "box":   { "present","carried","base","shoulder","elbow" } }
}
```

### events

One entry each time a signal changes. All signals get an entry at cycle 0 with their initial value.

| signal | value |
|--------|-------|
| `base`, `shoulder`, `elbow`, `grip` | actual joint angle |
| `led_run`, `led_fault`, `buzzer`, `motor_en` | 0 or 1 |
| `limit_base`, `limit_shoulder`, `limit_elbow`, `limit_grip` | latched limit switch, 0 or 1 |
| `holding` | object sensor |
| `estop_latched` | emergency stop latch in the hardware |
| `moving` | any joint moving |
| `start_btn`, `estop_btn` | the input buttons |
| `box_present`, `box_carried` | box state |
| `box_base`, `box_shoulder`, `box_elbow` | box position, only recorded while the box is not carried |
| `progress` | written by the firmware when a move is finished: 0 = home, n = waypoint n |

### snapshots

One entry per executed instruction, taken when the instruction has finished.

| field | meaning |
|-------|---------|
| `c` | cycle in which the instruction finished |
| `pc` | address of the instruction |
| `npc` | program counter after the instruction (the next address) |
| `ir`, `op` | machine code in hex, and the readable instruction, e.g. `ST X, 460` |
| `a`, `x`, `y`, `sp` | register values after the instruction |
| `f` | flags after the instruction, 4 letters in the order Z N C V, `-` for a flag that is clear (e.g. `Z-C-`) |

At most 20000 snapshots are stored (about 2 MB). `header.instructions` always counts every executed instruction, and `header.snapshots_dropped` says how many were not stored.

The web page maps `pc` to a source line with the address map written by the assembler (`-j`).
