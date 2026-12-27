`timescale 1ns/1ps
// Timers for the arm.
//
//  tick_count   free-running 16-bit counter, +1 every clock cycle (firmware reads it to measure time)
//  motion_tick  one-cycle pulse every DIV clock cycles. The servos move one degree per pulse.
//
// DIV is written by the processor. Reset value 16. DIV of 0 or 1 gives a pulse every cycle.
module motion_timer (
    input  wire        clk,
    input  wire        rst,
    input  wire        div_we,
    input  wire [15:0] div_wdata,
    output reg  [15:0] div,
    output reg  [15:0] tick_count,
    output wire        motion_tick
);
    localparam DIV_RESET = 16'd16;

    reg [15:0] cnt;   // counts clock cycles since the last motion tick

    // The pulse is high in the cycle where cnt has reached DIV-1.
    // ">=" instead of "==" keeps it correct if DIV is changed while counting.
    assign motion_tick = ({1'b0, cnt} + 17'd1) >= {1'b0, div};

    always @(posedge clk) begin
        if (rst) begin
            cnt        <= 16'd0;
            tick_count <= 16'd0;
            div        <= DIV_RESET;
        end else begin
            tick_count <= tick_count + 16'd1;
            cnt        <= motion_tick ? 16'd0 : cnt + 16'd1;
            if (div_we) div <= div_wdata;
        end
    end
endmodule
