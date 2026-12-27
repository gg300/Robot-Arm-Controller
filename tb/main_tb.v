`timescale 1ns/1ps
// Main testbench: runs a program on the complete robot system and writes a JSON trace.
//
//   vvp main_tb.vvp +HEX=prog.hex [+EVENTS=events.txt] [+TRACE=trace.json] [+NAME=prog]
//                   [+MAXCYCLES=200000] [+MAXSNAP=20000] [+VCD=wave.vcd]
//
// What it does
//   1. loads the program (hex file) into memory
//   2. reads the event file: external inputs with the cycle in which each happens
//   3. generates clock and reset, drives the buttons, and models the box
//   4. records every change of an arm signal ("events") and every executed instruction ("snapshots")
//   5. stops when the program halts, the firmware reports a result, a fault is waiting with
//      nothing left to happen, or the cycle limit is reached, then writes the trace file
//
// Event file: one event per line, five integers:  cycle code a0 a1 a2   (sorted by cycle)
//   code 1  start button level      a0 = 0 released, 1 pressed
//   code 2  emergency stop level    a0 = 0 released, 1 pressed
//   code 3  place the box           a0 = base, a1 = shoulder, a2 = elbow angle of its position
//   code 4  conveyor world on       a0, a1, a2 = base, shoulder, elbow of the PICK pose (end of the right belt)
//   code 5  place pose              a0, a1, a2 = base, shoulder, elbow of the PLACE pose (start of the left belt)
//
// Conveyor world (only when code 4 is given). It is part of the simulated OUTSIDE WORLD, like the box,
// not hardware of the processor: there is no register for it and the firmware does not know about it.
//   * right belt: always running. Boxes queue behind a mechanical stop at the pickup point.
//     When the front box is taken away the queue moves up and a new box is put on the far end.
//   * the arm takes the front box when the gripper closes (60) at the pick pose (+-2 degrees). The queue waits
//     for the arm to lift the box clear (shoulder or elbow 8 degrees away from the pick pose) before the next box moves up
//   * a box released at the place pose lands on the left belt; the left belt is always running
//     and carries it off the end. A box released anywhere else falls to the floor.
//
// Simulation ports (the peripherals ignore these offsets):
//   offset 62 (address 510)  result: the firmware is finished. 1 = completed, 2 = rejected (unsafe
//                            waypoint), 3 = fault.
//   offset 61 (address 509)  progress: the firmware reports a finished move (0 = home, n = waypoint n).
//                            Every write is recorded in the trace as the signal "progress".
//
// Cycle numbers count clock cycles from the end of reset (cycle 0 = first cycle after reset).
module main_tb;
    parameter MAXEV   = 60000;     // most recorded signal changes
    parameter MAXSNAP = 20000;     // most recorded instruction snapshots (file stays a few MB)
    parameter MAXIN   = 256;       // most input events

    localparam GRIP_CLOSED = 60;   // same value as in arm_peripherals.v
    localparam BOX_TOL     = 2;    // degrees of position error allowed when picking the box up
    localparam NSIG        = 41;    // signals 0..21 arm and box, 22 progress (port), 25..40 conveyor world

    // conveyor world constants (units are millimetre-like belt units, one unit per belt step)
    localparam NSLOT   = 8;         // boxes that can exist at the same time
    localparam D_PICK  = 260;       // pickup stop, measured from the far end of the right belt
    localparam SPACING = 100;       // a new box is put on the right belt when the last one moved this far
    localparam GAP     = 60;        // boxes queue with this distance between them
    localparam LIFT_CLEAR = 8;      // degrees the shoulder or elbow must have moved away from the pick pose (about 38 units of lift,
                                    // more than a box is high) before the next box may move in
    localparam EXIT_V  = 260;       // length of the left belt
    localparam R_DIV   = 4;         // clock cycles per step of the right belt
    localparam L_DIV   = 16;        // clock cycles per step of the left belt

    reg clk = 0, rst = 1;
    reg start_btn = 0, estop_btn = 0, box_here = 0;

    wire [15:0] a, x, y, pc, sp, ir;
    wire [3:0]  flags, limits;
    wire [2:0]  state;
    wire        halted, illegal, holding, estop_latched, moving, motor_en, led_run, led_fault, buzzer;
    wire [15:0] pos_base, pos_shoulder, pos_elbow, pos_grip;
    wire [5:0]  periph_addr;
    wire        periph_we;
    wire [15:0] periph_wdata;

    robot_system dut (.clk(clk), .rst(rst), .start_btn(start_btn), .estop_btn(estop_btn), .box_here(box_here),
        .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .ir(ir), .flags(flags), .state(state),
        .halted(halted), .illegal(illegal),
        .pos_base(pos_base), .pos_shoulder(pos_shoulder), .pos_elbow(pos_elbow), .pos_grip(pos_grip),
        .limits(limits), .holding(holding), .estop_latched(estop_latched), .moving(moving),
        .motor_en(motor_en), .led_run(led_run), .led_fault(led_fault), .buzzer(buzzer),
        .periph_addr(periph_addr), .periph_we(periph_we), .periph_wdata(periph_wdata));

    always #5 clk = ~clk;     // 10 ns clock period

    // ------------------------------------------------------------------ settings
    reg [8*256-1:0] hexfile, eventfile, tracefile, progname, vcdfile;
    integer max_cycles, max_snap;

    // ------------------------------------------------------------------ input events
    integer in_cycle [0:MAXIN-1];
    integer in_code  [0:MAXIN-1];
    integer in_a0    [0:MAXIN-1];
    integer in_a1    [0:MAXIN-1];
    integer in_a2    [0:MAXIN-1];
    integer n_in, in_idx;

    // ------------------------------------------------------------------ box model
    reg        box_present, box_carried;
    reg [15:0] box_b, box_s, box_e;

    function [15:0] absdiff(input [15:0] p, input [15:0] q);
        absdiff = (p > q) ? (p - q) : (q - p);
    endfunction

    // ------------------------------------------------------------------ recorded signal changes
    reg [31:0] ev_cycle [0:MAXEV-1];
    reg [7:0]  ev_sig   [0:MAXEV-1];
    reg [15:0] ev_val   [0:MAXEV-1];
    integer    n_ev, ev_dropped;
    reg [15:0] prev_sig [0:NSIG-1];
    reg        first_sample;

    // ------------------------------------------------------------------ conveyor world state
    // slot states: 0 free, 1 on the right belt, 2 carried by the gripper, 3 on the left belt, 4 on the floor
    reg        conv_on, conv_here;
    reg [15:0] pick_b, pick_s, pick_e, place_b, place_s, place_e;
    reg [2:0]  cs_state [0:NSLOT-1];
    reg [15:0] cs_pos   [0:NSLOT-1];       // distance along the belt the box is on
    reg [15:0] cs_next  [0:NSLOT-1];
    integer    r_cnt, l_cnt, n_picked, n_placed, n_dropped;
    reg [151:0] cv_vec, prev_cv;           // all conveyor signals in one vector (fast change detection)

    // All watched signals in one vector, so a cycle in which nothing changed is detected with
    // a single comparison (looping over every signal in every cycle makes the simulation slow).
    wire [136:0] sig_vec = {pos_base, pos_shoulder, pos_elbow, pos_grip,
                            led_run, led_fault, buzzer, motor_en, limits, holding, estop_latched, moving,
                            start_btn, estop_btn, box_carried, box_b, box_s, box_e, box_present};
    reg  [136:0] prev_vec;

    function [15:0] sig_value(input integer i);
        case (i)
            0:  sig_value = pos_base;
            1:  sig_value = pos_shoulder;
            2:  sig_value = pos_elbow;
            3:  sig_value = pos_grip;
            4:  sig_value = led_run;
            5:  sig_value = led_fault;
            6:  sig_value = buzzer;
            7:  sig_value = motor_en;
            8:  sig_value = limits[0];
            9:  sig_value = limits[1];
            10: sig_value = limits[2];
            11: sig_value = limits[3];
            12: sig_value = holding;
            13: sig_value = estop_latched;
            14: sig_value = moving;
            15: sig_value = start_btn;
            16: sig_value = estop_btn;
            17: sig_value = box_carried;
            18: sig_value = box_b;
            19: sig_value = box_s;
            20: sig_value = box_e;
            21: sig_value = box_present;
            default: begin
                if (i >= 25 && i <= 40)
                    sig_value = (((i - 25) % 2) == 0) ? cs_state[(i - 25) / 2] : cs_pos[(i - 25) / 2];
                else
                    sig_value = 0;
            end
        endcase
    endfunction

    function [8*16-1:0] sig_name(input integer i);
        case (i)
            0:  sig_name = "base";
            1:  sig_name = "shoulder";
            2:  sig_name = "elbow";
            3:  sig_name = "grip";
            4:  sig_name = "led_run";
            5:  sig_name = "led_fault";
            6:  sig_name = "buzzer";
            7:  sig_name = "motor_en";
            8:  sig_name = "limit_base";
            9:  sig_name = "limit_shoulder";
            10: sig_name = "limit_elbow";
            11: sig_name = "limit_grip";
            12: sig_name = "holding";
            13: sig_name = "estop_latched";
            14: sig_name = "moving";
            15: sig_name = "start_btn";
            16: sig_name = "estop_btn";
            17: sig_name = "box_carried";
            18: sig_name = "box_base";
            19: sig_name = "box_shoulder";
            20: sig_name = "box_elbow";
            21: sig_name = "box_present";
            22: sig_name = "progress";
            25: sig_name = "cv0_state";
            26: sig_name = "cv0_pos";
            27: sig_name = "cv1_state";
            28: sig_name = "cv1_pos";
            29: sig_name = "cv2_state";
            30: sig_name = "cv2_pos";
            31: sig_name = "cv3_state";
            32: sig_name = "cv3_pos";
            33: sig_name = "cv4_state";
            34: sig_name = "cv4_pos";
            35: sig_name = "cv5_state";
            36: sig_name = "cv5_pos";
            37: sig_name = "cv6_state";
            38: sig_name = "cv6_pos";
            39: sig_name = "cv7_state";
            40: sig_name = "cv7_pos";
            default: sig_name = "?";
        endcase
    endfunction

    // ------------------------------------------------------------------ recorded instructions
    reg [31:0] sn_cycle [0:MAXSNAP-1];
    reg [15:0] sn_pc    [0:MAXSNAP-1];
    reg [15:0] sn_npc   [0:MAXSNAP-1];
    reg [15:0] sn_ir    [0:MAXSNAP-1];
    reg [15:0] sn_a     [0:MAXSNAP-1];
    reg [15:0] sn_x     [0:MAXSNAP-1];
    reg [15:0] sn_y     [0:MAXSNAP-1];
    reg [3:0]  sn_flags [0:MAXSNAP-1];
    reg [15:0] sn_sp    [0:MAXSNAP-1];
    integer    n_snap, instr_count;
    reg [2:0]  prev_state;
    reg [15:0] fetch_pc;

    // ------------------------------------------------------------------ disassembler (for readable trace)
    // format codes: 0 no operand, 1 register + address, 2 register, 3 branch address, 4 immediate
    function [8*5-1:0] op_name(input [5:0] op);
        case (op)
            6'h00: op_name = "NOP";   6'h01: op_name = "LD";    6'h02: op_name = "ST";
            6'h03: op_name = "LDI";   6'h04: op_name = "STI";   6'h05: op_name = "PUSH";
            6'h06: op_name = "POP";   6'h07: op_name = "HALT";
            6'h08: op_name = "BZ";    6'h09: op_name = "BN";    6'h0A: op_name = "BC";
            6'h0B: op_name = "BV";    6'h0C: op_name = "BR";    6'h0D: op_name = "CALL";
            6'h0E: op_name = "RET";
            6'h10: op_name = "ADD";   6'h11: op_name = "SUB";   6'h12: op_name = "SHR";
            6'h13: op_name = "SHL";   6'h14: op_name = "ROR";   6'h15: op_name = "ROL";
            6'h16: op_name = "MOV";   6'h17: op_name = "MUL";   6'h18: op_name = "DIV";
            6'h19: op_name = "MOD";   6'h1A: op_name = "AND";   6'h1B: op_name = "OR";
            6'h1C: op_name = "XOR";   6'h1D: op_name = "NOT";   6'h1E: op_name = "CMP";
            6'h1F: op_name = "TST";   6'h20: op_name = "INC";   6'h21: op_name = "DEC";
            6'h22: op_name = "MOVR";
            6'h30: op_name = "MOVI";  6'h31: op_name = "ADDI";  6'h32: op_name = "SUBI";
            6'h33: op_name = "CMPI";  6'h34: op_name = "ANDI";  6'h35: op_name = "ORI";
            6'h36: op_name = "XORI";  6'h37: op_name = "SHRI";  6'h38: op_name = "SHLI";
            6'h39: op_name = "TSTI";  6'h3A: op_name = "MULI";
            default: op_name = "???";
        endcase
    endfunction

    function [2:0] op_format(input [5:0] op);
        case (op)
            6'h01, 6'h02:                                   op_format = 3'd1;
            6'h03, 6'h04, 6'h10, 6'h11, 6'h12, 6'h13, 6'h14, 6'h15, 6'h16, 6'h17, 6'h18, 6'h19,
            6'h1A, 6'h1B, 6'h1C, 6'h1E, 6'h1F, 6'h22:       op_format = 3'd2;
            6'h08, 6'h09, 6'h0A, 6'h0B, 6'h0C, 6'h0D:       op_format = 3'd3;
            6'h30, 6'h31, 6'h32, 6'h33, 6'h34, 6'h35, 6'h36, 6'h37, 6'h38, 6'h39, 6'h3A: op_format = 3'd4;
            default:                                        op_format = 3'd0;
        endcase
    endfunction

    task disasm(input [15:0] w, output reg [8*24-1:0] text);
        reg [8*1-1:0] r;
        begin
            r = w[9] ? "Y" : "X";
            case (op_format(w[15:10]))
                3'd1:    $sformat(text, "%0s %0s, %0d", op_name(w[15:10]), r, w[8:0]);
                3'd2:    $sformat(text, "%0s %0s", op_name(w[15:10]), r);
                3'd3:    $sformat(text, "%0s %0d", op_name(w[15:10]), w[9:0]);
                3'd4:    $sformat(text, "%0s %0d", op_name(w[15:10]), w[8:0]);
                default: $sformat(text, "%0s", op_name(w[15:10]));
            endcase
        end
    endtask

    function [8*4-1:0] flags_str(input [3:0] f);
        flags_str = {f[3] ? "Z" : "-", f[2] ? "N" : "-", f[1] ? "C" : "-", f[0] ? "V" : "-"};
    endfunction

    // ------------------------------------------------------------------ simulation ports
    reg [15:0] sim_code;
    integer cycle;
    always @(posedge clk) begin
        if (periph_we && periph_addr == 6'd62) sim_code <= periph_wdata;
        // every progress write is an event, even if the value repeats
        if (periph_we && periph_addr == 6'd61) begin
            if (n_ev < MAXEV) begin
                ev_cycle[n_ev] = cycle; ev_sig[n_ev] = 22; ev_val[n_ev] = periph_wdata;
                n_ev = n_ev + 1;
            end else ev_dropped = ev_dropped + 1;
        end
    end

    // ------------------------------------------------------------------ main process
    integer stop_countdown, fault_cycles, i, fd, r, c, t, p0, p1, p2;
    reg [8*12-1:0] result_text;
    reg [8*24-1:0] text;
    reg done;
    reg near;

    // ------------------------------------------------------------------ conveyor world
    function near_pose_tol(input [15:0] b, input [15:0] sh, input [15:0] el, input [15:0] tol);
        near_pose_tol = absdiff(pos_base, b) <= tol && absdiff(pos_shoulder, sh) <= tol &&
                        absdiff(pos_elbow, el) <= tol;
    endfunction

    function near_pose(input [15:0] b, input [15:0] sh, input [15:0] el);
        near_pose = near_pose_tol(b, sh, el, BOX_TOL);
    endfunction

    integer front_slot, carried_slot, free_slot, ca, cb;
    reg blocked, spawn_ok, cv_dirty, stop_held;

    // the queue on the right belt at the start: four boxes, the first one at the pickup stop
    task conveyor_init;
        integer q;
        begin
            for (q = 0; q < NSLOT; q = q + 1) begin cs_state[q] = 0; cs_pos[q] = 0; end
            for (q = 0; q < 4; q = q + 1) begin cs_state[q] = 1; cs_pos[q] = D_PICK - q * GAP; end
            r_cnt = 0; l_cnt = 0;
            n_picked = 0; n_placed = 0; n_dropped = 0;
            front_slot = 0; carried_slot = -1;
            conv_here = 0; cv_dirty = 1;
        end
    endtask

    // one clock cycle of the conveyor world (the work per cycle is small: the belts only step every
    // few cycles, and the box at the stop and the box in the gripper are remembered)
    task conveyor_step;
        begin
            // ---- right belt: boxes move toward the stop and queue up behind each other ----
            r_cnt = r_cnt + 1;
            if (r_cnt >= R_DIV) begin
                r_cnt = 0;
                // The picked box still sits at the stop until the arm has lifted it clear: the queue must not
                // move into that place, or the next box would pass through the picked one.
                stop_held = (carried_slot >= 0) && absdiff(pos_shoulder, pick_s) <= LIFT_CLEAR &&
                            absdiff(pos_elbow, pick_e) <= LIFT_CLEAR && absdiff(pos_base, pick_b) <= 20;
                for (ca = 0; ca < NSLOT; ca = ca + 1) cs_next[ca] = cs_pos[ca];
                for (ca = 0; ca < NSLOT; ca = ca + 1) begin
                    if (cs_state[ca] == 1) begin
                        blocked = (cs_pos[ca] >= D_PICK) || (stop_held && (D_PICK - cs_pos[ca]) <= GAP);
                        for (cb = 0; cb < NSLOT; cb = cb + 1)
                            if (cs_state[cb] == 1 && cs_pos[cb] > cs_pos[ca] && (cs_pos[cb] - cs_pos[ca]) <= GAP)
                                blocked = 1;
                        if (!blocked) begin cs_next[ca] = cs_pos[ca] + 1; cv_dirty = 1; end
                    end
                end
                for (ca = 0; ca < NSLOT; ca = ca + 1) cs_pos[ca] = cs_next[ca];
                // a new box is put on the far end as soon as there is room
                spawn_ok = 1;
                free_slot = -1;
                front_slot = -1;
                for (ca = 0; ca < NSLOT; ca = ca + 1) begin
                    if (cs_state[ca] == 1 && cs_pos[ca] < SPACING) spawn_ok = 0;
                    if (cs_state[ca] == 0 && free_slot < 0) free_slot = ca;
                    if (cs_state[ca] == 1 && cs_pos[ca] == D_PICK) front_slot = ca;
                end
                if (spawn_ok && free_slot >= 0) begin cs_state[free_slot] = 1; cs_pos[free_slot] = 0; cv_dirty = 1; end
            end

            // ---- left belt: boxes move away and fall off the end ----
            l_cnt = l_cnt + 1;
            if (l_cnt >= L_DIV) begin
                l_cnt = 0;
                for (ca = 0; ca < NSLOT; ca = ca + 1) begin
                    if (cs_state[ca] == 3) begin
                        cs_pos[ca] = cs_pos[ca] + 1;
                        if (cs_pos[ca] > EXIT_V) begin cs_state[ca] = 0; cs_pos[ca] = 0; end
                        cv_dirty = 1;
                    end
                end
            end

            // ---- the arm: pick up at the stop, release onto the left belt (or the floor) ----
            if (carried_slot >= 0) begin
                if (pos_grip < GRIP_CLOSED) begin                    // gripper opened: the box is let go
                    if (near_pose(place_b, place_s, place_e)) begin
                        cs_state[carried_slot] = 3; cs_pos[carried_slot] = 0; n_placed = n_placed + 1;
                    end else begin
                        cs_state[carried_slot] = 4; cs_pos[carried_slot] = 0; n_dropped = n_dropped + 1;
                    end
                    carried_slot = -1; cv_dirty = 1;
                end
            end else if (front_slot >= 0 && pos_grip == GRIP_CLOSED && near_pose(pick_b, pick_s, pick_e)) begin
                cs_state[front_slot] = 2; cs_pos[front_slot] = 0; n_picked = n_picked + 1;
                carried_slot = front_slot; front_slot = -1; cv_dirty = 1;
            end
            // object sensor of the gripper: a box is held, or the gripper is at the box
            conv_here = (carried_slot >= 0) || (front_slot >= 0 && near_pose(pick_b, pick_s, pick_e));

            if (cv_dirty) begin
                for (ca = 0; ca < NSLOT; ca = ca + 1) begin
                    cv_vec[ca * 19 +: 3] = cs_state[ca];
                    cv_vec[ca * 19 + 3 +: 16] = cs_pos[ca];
                end
                cv_dirty = 0;
            end
        end
    endtask

    // Apply input events that are due, update the box, record signal changes.
    task step_world;
        begin
            // ---- external events ----
            while (in_idx < n_in && in_cycle[in_idx] <= cycle) begin
                case (in_code[in_idx])
                    1: start_btn = (in_a0[in_idx] != 0);
                    2: estop_btn = (in_a0[in_idx] != 0);
                    3: begin
                        box_present = 1; box_carried = 0;
                        box_b = in_a0[in_idx]; box_s = in_a1[in_idx]; box_e = in_a2[in_idx];
                    end
                    4: begin
                        conv_on = 1; conveyor_init;
                        pick_b = in_a0[in_idx]; pick_s = in_a1[in_idx]; pick_e = in_a2[in_idx];
                    end
                    5: begin
                        place_b = in_a0[in_idx]; place_s = in_a1[in_idx]; place_e = in_a2[in_idx];
                    end
                    default: ;
                endcase
                in_idx = in_idx + 1;
            end

            // ---- box model ----
            near = box_present && !box_carried &&
                   absdiff(pos_base, box_b) <= BOX_TOL && absdiff(pos_shoulder, box_s) <= BOX_TOL &&
                   absdiff(pos_elbow, box_e) <= BOX_TOL;
            if (box_carried) begin
                box_b = pos_base; box_s = pos_shoulder; box_e = pos_elbow;   // the box moves with the arm
                if (pos_grip < GRIP_CLOSED) box_carried = 0;                 // gripper opened: box is dropped here
            end else if (near && pos_grip == GRIP_CLOSED) begin
                box_carried = 1;                                             // gripper closed on the box
            end
            if (conv_on) conveyor_step;
            box_here = (box_present && (box_carried || near)) || (conv_on && conv_here);

            // ---- record changes of any arm signal ----
            for (i = 0; i < NSIG && (first_sample || sig_vec !== prev_vec || cv_vec !== prev_cv); i = i + 1) begin
                // 22 is the progress port (written by the firmware, not a watched signal),
                // 25 and up belong to the conveyor world and only exist when it is switched on
                if (i != 22 && i != 23 && i != 24 && (i < 25 || conv_on) && (first_sample || sig_value(i) !== prev_sig[i])) begin
                    // while the box is carried its position follows the arm; do not record that
                    if (!(box_carried && i >= 18 && i <= 20)) begin
                        if (n_ev < MAXEV) begin
                            ev_cycle[n_ev] = cycle; ev_sig[n_ev] = i; ev_val[n_ev] = sig_value(i);
                            n_ev = n_ev + 1;
                        end else ev_dropped = ev_dropped + 1;
                        prev_sig[i] = sig_value(i);
                    end
                end
            end
            // while the box is carried the box position bits keep changing but are not recorded,
            // so remember the vector only when every recordable signal has been handled
            prev_vec = sig_vec;
            prev_cv = cv_vec;
            first_sample = 0;

            // ---- record one snapshot per finished instruction ----
            if ((state == 3'd0 && prev_state == 3'd3) || (state == 3'd4 && prev_state != 3'd4)) begin
                instr_count = instr_count + 1;
                if (n_snap < max_snap) begin
                    sn_cycle[n_snap] = cycle; sn_pc[n_snap] = fetch_pc; sn_npc[n_snap] = pc;
                    sn_ir[n_snap] = ir; sn_a[n_snap] = a; sn_x[n_snap] = x; sn_y[n_snap] = y;
                    sn_flags[n_snap] = flags; sn_sp[n_snap] = sp;
                    n_snap = n_snap + 1;
                end
            end
            if (state == 3'd0) fetch_pc = pc;
            prev_state = state;
        end
    endtask

    task write_trace;
        reg [8*24-1:0] txt;
        integer k;
        begin
            fd = $fopen(tracefile, "w");
            $fwrite(fd, "{\n \"header\": {\"program\": \"%0s\", \"clock_period_ns\": 10, \"total_cycles\": %0d, ", progname, cycle);
            $fwrite(fd, "\"result\": \"%0s\", \"instructions\": %0d, \"max_cycles\": %0d, ", result_text, instr_count, max_cycles);
            $fwrite(fd, "\"events_dropped\": %0d, \"snapshots_dropped\": %0d},\n", ev_dropped, instr_count - n_snap);

            $fwrite(fd, " \"events\": [\n");
            for (k = 0; k < n_ev; k = k + 1) begin
                if (k > 0) $fwrite(fd, ",\n");
                $fwrite(fd, "  {\"c\": %0d, \"s\": \"%0s\", \"v\": %0d}", ev_cycle[k], sig_name(ev_sig[k]), ev_val[k]);
            end
            $fwrite(fd, "\n ],\n");

            $fwrite(fd, " \"snapshots\": [\n");
            for (k = 0; k < n_snap; k = k + 1) begin
                disasm(sn_ir[k], txt);
                if (k > 0) $fwrite(fd, ",\n");
                $fwrite(fd, "  {\"c\": %0d, \"pc\": %0d, \"npc\": %0d, \"ir\": \"%h\", \"op\": \"%0s\", ",
                        sn_cycle[k], sn_pc[k], sn_npc[k], sn_ir[k], txt);
                $fwrite(fd, "\"a\": %0d, \"x\": %0d, \"y\": %0d, \"f\": \"%0s\", \"sp\": %0d}",
                        sn_a[k], sn_x[k], sn_y[k], flags_str(sn_flags[k]), sn_sp[k]);
            end
            $fwrite(fd, "\n ],\n");

            $fwrite(fd, " \"summary\": {\"total_cycles\": %0d, \"instructions\": %0d, \"result\": \"%0s\",\n", cycle, instr_count, result_text);
            $fwrite(fd, "  \"final\": {\"base\": %0d, \"shoulder\": %0d, \"elbow\": %0d, \"grip\": %0d,\n", pos_base, pos_shoulder, pos_elbow, pos_grip);
            $fwrite(fd, "            \"limits\": %0d, \"led_fault\": %0d, \"buzzer\": %0d, \"estop_latched\": %0d},\n", limits, led_fault, buzzer, estop_latched);
            $fwrite(fd, "  \"box\": {\"present\": %0d, \"carried\": %0d, \"base\": %0d, \"shoulder\": %0d, \"elbow\": %0d},\n",
                    box_present, box_carried, box_b, box_s, box_e);
            $fwrite(fd, "  \"conveyor\": {\"enabled\": %0d, \"picked\": %0d, \"placed\": %0d, \"dropped\": %0d}}\n}\n",
                    conv_on, n_picked, n_placed, n_dropped);
            $fclose(fd);
        end
    endtask

    initial begin
        // ---- settings ----
        if (!$value$plusargs("HEX=%s", hexfile)) begin $display("ERROR: +HEX=file is required"); $finish; end
        if (!$value$plusargs("TRACE=%s", tracefile)) tracefile = "trace.json";
        if (!$value$plusargs("NAME=%s", progname)) progname = "program";
        if (!$value$plusargs("MAXCYCLES=%d", max_cycles)) max_cycles = 200000;
        if (!$value$plusargs("MAXSNAP=%d", max_snap)) max_snap = MAXSNAP;
        if (max_snap > MAXSNAP) max_snap = MAXSNAP;

        // ---- optional waveform file for GTKWave ----
        if ($value$plusargs("VCD=%s", vcdfile)) begin
            $dumpfile(vcdfile);
            $dumpvars(0, dut);
        end

        // ---- read the event file ----
        n_in = 0; in_idx = 0;
        if ($value$plusargs("EVENTS=%s", eventfile)) begin
            fd = $fopen(eventfile, "r");
            if (fd == 0) begin $display("ERROR: cannot open event file"); $finish; end
            while (!$feof(fd)) begin
                r = $fscanf(fd, "%d %d %d %d %d\n", c, t, p0, p1, p2);
                if (r == 5 && n_in < MAXIN) begin
                    in_cycle[n_in] = c; in_code[n_in] = t; in_a0[n_in] = p0; in_a1[n_in] = p1; in_a2[n_in] = p2;
                    n_in = n_in + 1;
                end
            end
            $fclose(fd);
        end

        // ---- initial state ----
        box_present = 0; box_carried = 0; box_b = 0; box_s = 0; box_e = 0;
        conv_on = 0; conv_here = 0; cv_vec = 0; prev_cv = 0;
        pick_b = 45; pick_s = 100; pick_e = 60; place_b = 135; place_s = 100; place_e = 60;
        n_picked = 0; n_placed = 0; n_dropped = 0;
        n_ev = 0; ev_dropped = 0; n_snap = 0; instr_count = 0;
        first_sample = 1; prev_state = 3'd0; fetch_pc = 0;
        sim_code = 0; stop_countdown = -1; fault_cycles = 0; done = 0;
        cycle = 0;
        result_text = "timeout";

        #1 $readmemh(hexfile, dut.core.mem.ram);       // after the memory cleared itself at time 0
        repeat (2) @(posedge clk);
        #1 rst = 0;

        // ---- run: look at the world in the middle of every clock cycle ----
        while (!done) begin
            @(negedge clk);
            step_world;

            if (stop_countdown < 0) begin
                if (sim_code != 0) begin
                    stop_countdown = 8;
                    result_text = (sim_code == 1) ? "completed" : (sim_code == 2) ? "rejected" : "fault";
                end else if (illegal) begin
                    stop_countdown = 8; result_text = "illegal";
                end else if (halted) begin
                    stop_countdown = 8; result_text = "completed";
                end else begin
                    // a fault shown by the firmware with nothing left to happen will never recover
                    if (led_fault && in_idx >= n_in) fault_cycles = fault_cycles + 1; else fault_cycles = 0;
                    if (fault_cycles >= 16) begin stop_countdown = 8; result_text = "fault"; end
                end
            end else begin
                stop_countdown = stop_countdown - 1;
                if (stop_countdown == 0) done = 1;
            end

            if (!done && cycle >= max_cycles) begin
                done = 1; result_text = "timeout";
            end
            if (!done) cycle = cycle + 1;
        end

        write_trace;
        $display("RESULT %0s cycles=%0d instructions=%0d events=%0d", result_text, cycle, instr_count, n_ev);
        $finish;
    end
endmodule
