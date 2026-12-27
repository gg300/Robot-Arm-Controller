`timescale 1ns/1ps
// One joint of the arm (a simple servo model).
//
//  - The processor writes a TARGET angle.
//  - On every motion tick the actual position moves ONE degree toward the target,
//    but only while "enable" is 1 (motors on and no emergency stop).
//  - If the next step would leave the allowed range, the limit switch is latched,
//    the joint stays where it is and stops. Allowed range: 0..180 and safe_min..safe_max.
//  - The limit stays latched until clear_fault. Clearing also sets target = position,
//    so the joint does not immediately try the bad move again.
//
// The target is a 16-bit two's complement number, so a "negative" target
// (bit 15 set) means the joint tries to go below 0.
module servo (
    input  wire        clk,
    input  wire        rst,
    input  wire        we,             // write the target register
    input  wire [15:0] wdata,
    input  wire        motion_tick,
    input  wire        enable,         // motors on and no emergency stop
    input  wire        clear_fault,
    input  wire [15:0] safe_min,
    input  wire [15:0] safe_max,
    output reg  [15:0] target,
    output reg  [15:0] pos,
    output reg         limit,          // latched limit switch
    output wire        moving
);
    localparam MAX_ANGLE = 16'd180;

    // Which way do we need to go? Signed compare, so a negative target means "down".
    wire target_above = ($signed(target) > $signed(pos));
    wire [15:0] next  = target_above ? pos + 16'd1 : pos - 16'd1;

    // next[15] = 1 means the position would go below 0 (it wrapped around)
    wire out_of_range = next[15] || (next > MAX_ANGLE) || (next < safe_min) || (next > safe_max);

    wire at_target = (pos == target);

    assign moving = enable && !limit && !at_target;

    always @(posedge clk) begin
        if (rst) begin
            target <= 16'd0;
            pos    <= 16'd0;
            limit  <= 1'b0;
        end else begin
            if (clear_fault) begin
                limit  <= 1'b0;
                target <= pos;
            end
            if (we) begin
                target <= wdata;
            end else if (motion_tick && moving) begin
                if (out_of_range) limit <= 1'b1;
                else              pos   <= next;
            end
        end
    end
endmodule
