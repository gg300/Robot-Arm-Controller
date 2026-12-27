`timescale 1ns/1ps
// Unified memory: 1024 words of 16 bits, holds code, data and stack.
//
// Address decoding:
//   0   .. 447  -> RAM
//   448 .. 511  -> peripheral registers (NOT stored in RAM, sent to the peripheral bus)
//   512 .. 1023 -> RAM (stack area)
//
// Read is combinational (the data appears as soon as addr changes).
// Write happens on the rising clock edge.
module memory #(
    parameter INIT_FILE = ""          // optional hex file loaded at start-up
)(
    input  wire        clk,
    input  wire [9:0]  addr,
    input  wire        we,
    input  wire [15:0] wdata,
    output wire [15:0] rdata,

    // peripheral bus (connected to the peripherals later)
    output wire [5:0]  periph_addr,   // offset inside the peripheral block 0..63
    output wire        periph_we,
    output wire [15:0] periph_wdata,
    input  wire [15:0] periph_rdata
);
    reg [15:0] ram [0:1023];
    integer i;

    // Start-up contents: all zero, then the program image if one is given.
    initial begin
        for (i = 0; i < 1024; i = i + 1) ram[i] = 16'd0;
        if (INIT_FILE != "") $readmemh(INIT_FILE, ram);
    end

    // Address decoder: 448 = 0b0111000000, 511 = 0b0111111111.
    // So an address is in the peripheral block when its top 4 bits are 0111.
    wire is_periph = (addr[9:6] == 4'b0111);

    // Read side: choose between RAM and the peripheral bus.
    assign rdata = is_periph ? periph_rdata : ram[addr];

    // Peripheral side
    assign periph_addr  = addr[5:0];
    assign periph_we    = we && is_periph;
    assign periph_wdata = wdata;

    // Write side: only RAM addresses are written to RAM.
    always @(posedge clk) begin
        if (we && !is_periph)
            ram[addr] <= wdata;
    end
endmodule
