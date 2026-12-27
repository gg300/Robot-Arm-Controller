`timescale 1ns/1ps
// The simulated robot arm hardware, seen by the processor as registers.
// The processor reaches it through the memory-mapped address range 448..511
// (the memory module passes the low 6 bits of the address as "addr").
//
//  offset  name          access   meaning
//  0..3    TGT_*         W (R)    target angle: base, shoulder, elbow, gripper
//  4..7    POS_*         R        actual angle of each joint
//  8       STATUS        R        bit0 moving, bit1..4 limit switch of base/shoulder/elbow/gripper,
//                                 bit5 holding an object, bit6 emergency stop latched
//  9       CONTROL       W (R)    bit0 motor enable, bit1 clear fault (pulse), bit2 run LED,
//                                 bit3 fault LED, bit4 buzzer
//  10      INPUT         R        bit0 start button, bit1 emergency stop button
//  11      TICK          R        free-running counter, +1 per clock cycle
//  12      TIMER_DIV     W (R)    clock cycles per one-degree step (reset 16)
//  13      SAFE_MIN      W (R)    safe range minimum (reset 0)
//  14      SAFE_MAX      W (R)    safe range maximum (reset 180)
//  others                         read 0, writes ignored
//
// Emergency stop: if the button is pressed the joints freeze IMMEDIATELY (same cycle, pure
// combinational logic) and the motors are switched off. This does not depend on the
// processor. The stop is also latched in STATUS bit 6. The latch is cleared by writing
// CLEAR_FAULT while the button is released. After that the firmware must set MOTOR_EN again.
module arm_peripherals (
    input  wire        clk,
    input  wire        rst,

    // bus from the memory module
    input  wire [5:0]  addr,
    input  wire        we,
    input  wire [15:0] wdata,
    output reg  [15:0] rdata,

    // inputs driven by the testbench (the outside world)
    input  wire        start_btn,
    input  wire        estop_btn,
    input  wire        box_here,       // the box is at the gripper's position (testbench model)

    // outputs for the testbench / trace
    output wire [15:0] pos_base, pos_shoulder, pos_elbow, pos_grip,
    output wire [3:0]  limits,         // latched limit switches {grip, elbow, shoulder, base}
    output wire        holding,        // object sensor
    output wire        estop_latched,
    output wire        moving,
    output reg         motor_en,
    output reg         led_run,
    output reg         led_fault,
    output reg         buzzer
);
    // ---------------- register offsets ----------------
    localparam R_TGT_BASE = 6'd0, R_TGT_SHOULDER = 6'd1, R_TGT_ELBOW = 6'd2, R_TGT_GRIP = 6'd3,
               R_POS_BASE = 6'd4, R_POS_SHOULDER = 6'd5, R_POS_ELBOW = 6'd6, R_POS_GRIP = 6'd7,
               R_STATUS = 6'd8, R_CONTROL = 6'd9, R_INPUT = 6'd10, R_TICK = 6'd11,
               R_DIV = 6'd12, R_SAFE_MIN = 6'd13, R_SAFE_MAX = 6'd14;

    localparam [15:0] GRIP_CLOSED = 16'd60;   // gripper angle that counts as "closed"
    localparam [15:0] SAFE_MAX_RESET = 16'd180;

    // ---------------- write strobes ----------------
    wire wr_tgt_base     = we && (addr == R_TGT_BASE);
    wire wr_tgt_shoulder = we && (addr == R_TGT_SHOULDER);
    wire wr_tgt_elbow    = we && (addr == R_TGT_ELBOW);
    wire wr_tgt_grip     = we && (addr == R_TGT_GRIP);
    wire wr_control      = we && (addr == R_CONTROL);
    wire wr_div          = we && (addr == R_DIV);
    wire wr_safe_min     = we && (addr == R_SAFE_MIN);
    wire wr_safe_max     = we && (addr == R_SAFE_MAX);

    // CLEAR_FAULT is a pulse: it exists only in the cycle where bit 1 is written as 1
    wire clear_fault = wr_control && wdata[1];

    // ---------------- safe range registers ----------------
    reg [15:0] safe_min, safe_max;
    always @(posedge clk) begin
        if (rst) begin
            safe_min <= 16'd0;
            safe_max <= SAFE_MAX_RESET;
        end else begin
            if (wr_safe_min) safe_min <= wdata;
            if (wr_safe_max) safe_max <= wdata;
        end
    end

    // ---------------- emergency stop ----------------
    reg estop_latch;
    assign estop_latched = estop_latch;
    wire estop_now = estop_btn | estop_latch;       // combinational: acts in the same cycle

    always @(posedge clk) begin
        if (rst)                    estop_latch <= 1'b0;
        else if (estop_btn)         estop_latch <= 1'b1;
        else if (clear_fault)       estop_latch <= 1'b0;   // only when the button is released
    end

    // ---------------- control register ----------------
    always @(posedge clk) begin
        if (rst) begin
            motor_en <= 1'b0; led_run <= 1'b0; led_fault <= 1'b0; buzzer <= 1'b0;
        end else begin
            if (wr_control) begin
                motor_en  <= wdata[0];
                led_run   <= wdata[2];
                led_fault <= wdata[3];
                buzzer    <= wdata[4];
            end
            // hardware safety: the emergency stop switches the motors off, whatever the firmware writes
            if (estop_now) motor_en <= 1'b0;
        end
    end

    wire servo_enable = motor_en && !estop_now;

    // ---------------- timers ----------------
    wire [15:0] div, tick_count;
    wire        motion_tick;
    motion_timer timer (.clk(clk), .rst(rst), .div_we(wr_div), .div_wdata(wdata),
                        .div(div), .tick_count(tick_count), .motion_tick(motion_tick));

    // ---------------- four joints ----------------
    wire [15:0] tgt_base, tgt_shoulder, tgt_elbow, tgt_grip;
    wire        lim_base, lim_shoulder, lim_elbow, lim_grip;
    wire        mov_base, mov_shoulder, mov_elbow, mov_grip;

    servo j_base (.clk(clk), .rst(rst), .we(wr_tgt_base), .wdata(wdata), .motion_tick(motion_tick),
                  .enable(servo_enable), .clear_fault(clear_fault), .safe_min(safe_min), .safe_max(safe_max),
                  .target(tgt_base), .pos(pos_base), .limit(lim_base), .moving(mov_base));
    servo j_shoulder (.clk(clk), .rst(rst), .we(wr_tgt_shoulder), .wdata(wdata), .motion_tick(motion_tick),
                  .enable(servo_enable), .clear_fault(clear_fault), .safe_min(safe_min), .safe_max(safe_max),
                  .target(tgt_shoulder), .pos(pos_shoulder), .limit(lim_shoulder), .moving(mov_shoulder));
    servo j_elbow (.clk(clk), .rst(rst), .we(wr_tgt_elbow), .wdata(wdata), .motion_tick(motion_tick),
                  .enable(servo_enable), .clear_fault(clear_fault), .safe_min(safe_min), .safe_max(safe_max),
                  .target(tgt_elbow), .pos(pos_elbow), .limit(lim_elbow), .moving(mov_elbow));
    servo j_grip (.clk(clk), .rst(rst), .we(wr_tgt_grip), .wdata(wdata), .motion_tick(motion_tick),
                  .enable(servo_enable), .clear_fault(clear_fault), .safe_min(safe_min), .safe_max(safe_max),
                  .target(tgt_grip), .pos(pos_grip), .limit(lim_grip), .moving(mov_grip));

    assign limits  = {lim_grip, lim_elbow, lim_shoulder, lim_base};
    assign moving  = mov_base | mov_shoulder | mov_elbow | mov_grip;

    // Object sensor: true when the gripper is closed at the place where the box sits
    assign holding = box_here && (pos_grip == GRIP_CLOSED);

    // ---------------- read side ----------------
    wire [15:0] status = {9'd0, estop_latch, holding, limits, moving};
    wire [15:0] control_value = {11'd0, buzzer, led_fault, led_run, 1'b0, motor_en};
    wire [15:0] input_value   = {14'd0, estop_btn, start_btn};

    always @* begin
        case (addr)
            R_TGT_BASE:     rdata = tgt_base;
            R_TGT_SHOULDER: rdata = tgt_shoulder;
            R_TGT_ELBOW:    rdata = tgt_elbow;
            R_TGT_GRIP:     rdata = tgt_grip;
            R_POS_BASE:     rdata = pos_base;
            R_POS_SHOULDER: rdata = pos_shoulder;
            R_POS_ELBOW:    rdata = pos_elbow;
            R_POS_GRIP:     rdata = pos_grip;
            R_STATUS:       rdata = status;
            R_CONTROL:      rdata = control_value;
            R_INPUT:        rdata = input_value;
            R_TICK:         rdata = tick_count;
            R_DIV:          rdata = div;
            R_SAFE_MIN:     rdata = safe_min;
            R_SAFE_MAX:     rdata = safe_max;
            default:        rdata = 16'd0;
        endcase
    end
endmodule
