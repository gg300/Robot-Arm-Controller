`timescale 1ns/1ps
// The complete system: processor + simulated robot arm hardware.
//
//   cpu  <--- peripheral bus (addresses 448..511) --->  arm_peripherals
//
// The inputs (buttons, box sensor) come from the testbench.
// The outputs are only there so the testbench can watch and record what happens.
module robot_system #(
    parameter INIT_FILE = ""
)(
    input  wire        clk,
    input  wire        rst,

    // outside world (driven by the testbench)
    input  wire        start_btn,
    input  wire        estop_btn,
    input  wire        box_here,

    // processor state, for the trace
    output wire [15:0] a, x, y, pc, sp, ir,
    output wire [3:0]  flags,
    output wire [2:0]  state,
    output wire        halted,
    output wire        illegal,

    // arm state, for the trace
    output wire [15:0] pos_base, pos_shoulder, pos_elbow, pos_grip,
    output wire [3:0]  limits,
    output wire        holding,
    output wire        estop_latched,
    output wire        moving,
    output wire        motor_en,
    output wire        led_run,
    output wire        led_fault,
    output wire        buzzer,

    // peripheral bus, visible for debugging and for the test port
    output wire [5:0]  periph_addr,
    output wire        periph_we,
    output wire [15:0] periph_wdata
);
    wire [15:0] periph_rdata;

    cpu #(.INIT_FILE(INIT_FILE)) core (
        .clk(clk), .rst(rst),
        .periph_addr(periph_addr), .periph_we(periph_we),
        .periph_wdata(periph_wdata), .periph_rdata(periph_rdata),
        .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .flags(flags), .ir(ir),
        .state(state), .halted(halted), .illegal(illegal)
    );

    arm_peripherals arm (
        .clk(clk), .rst(rst),
        .addr(periph_addr), .we(periph_we), .wdata(periph_wdata), .rdata(periph_rdata),
        .start_btn(start_btn), .estop_btn(estop_btn), .box_here(box_here),
        .pos_base(pos_base), .pos_shoulder(pos_shoulder), .pos_elbow(pos_elbow), .pos_grip(pos_grip),
        .limits(limits), .holding(holding), .estop_latched(estop_latched), .moving(moving),
        .motor_en(motor_en), .led_run(led_run), .led_fault(led_fault), .buzzer(buzzer)
    );
endmodule
