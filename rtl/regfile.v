`timescale 1ns/1ps
// Register block: A, X, Y, PC, SP and the flag register {Z,N,C,V}.
// Each register has its own write enable, so the control unit decides
// exactly what is written in each state. Synchronous active-high reset.
module regfile (
    input  wire        clk,
    input  wire        rst,
    input  wire        a_we,     input wire [15:0] a_d,
    input  wire        x_we,     input wire [15:0] x_d,
    input  wire        y_we,     input wire [15:0] y_d,
    input  wire        pc_we,    input wire [15:0] pc_d,
    input  wire        sp_we,    input wire [15:0] sp_d,
    input  wire        flg_we,   input wire [3:0]  flg_d,
    output reg  [15:0] a, x, y, pc, sp,
    output reg  [3:0]  flags
);
    localparam SP_RESET = 16'd1024;   // empty stack, first push writes word 1023

    always @(posedge clk) begin
        if (rst) begin
            a <= 16'd0; x <= 16'd0; y <= 16'd0;
            pc <= 16'd0; sp <= SP_RESET; flags <= 4'b0000;
        end else begin
            if (a_we)   a     <= a_d;
            if (x_we)   x     <= x_d;
            if (y_we)   y     <= y_d;
            if (pc_we)  pc    <= pc_d;
            if (sp_we)  sp    <= sp_d;
            if (flg_we) flags <= flg_d;
        end
    end
endmodule
