`timescale 1ns/1ps
// Generic testbench: loads an assembled program, runs it until HALT, and prints
// what happened. It does not judge anything itself. tests/run_asm_tests.py reads the
// printed lines and compares them with the EXPECT lines written in the .asm file.
//
// Usage: vvp run_program.vvp +HEX=program.hex [+MAXCYCLES=20000]
//
// Output lines:
//   CP  n A=.. X=.. Y=.. SP=.. FLAGS=ZNCV   checkpoint: program wrote to test port (address 511)
//   PW  offset data                         any other write to the peripheral bus
//   FINAL A=.. X=.. Y=.. SP=.. PC=.. FLAGS=.. HALTED=. ILLEGAL=. CYCLES=n
//   MEM  address value                      every non-zero memory word
module run_program;
    reg clk = 0, rst = 1;
    wire [5:0]  periph_addr;
    wire        periph_we;
    wire [15:0] periph_wdata;
    wire [15:0] periph_rdata = 16'h7000 + periph_addr;   // fake peripheral: 0x7000 + offset
    wire [15:0] a, x, y, pc, sp, ir;
    wire [3:0]  flags;
    wire [2:0]  state;
    wire        halted, illegal;

    cpu dut (.clk(clk), .rst(rst),
             .periph_addr(periph_addr), .periph_we(periph_we),
             .periph_wdata(periph_wdata), .periph_rdata(periph_rdata),
             .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .flags(flags), .ir(ir),
             .state(state), .halted(halted), .illegal(illegal));

    always #5 clk = ~clk;

    reg [8*256-1:0] hexfile;
    integer max_cycles, cycles, checkpoints, i;

    // Writing to peripheral offset 63 is the test port: print a snapshot.
    // Any other peripheral write is just logged.
    always @(posedge clk) begin
        if (periph_we) begin
            if (periph_addr == 6'd63) begin
                checkpoints = checkpoints + 1;
                $display("CP %0d A=%h X=%h Y=%h SP=%h FLAGS=%b", checkpoints, a, x, y, sp, flags);
            end else begin
                $display("PW %0d %h", periph_addr, periph_wdata);
            end
        end
    end

    initial begin
        checkpoints = 0;
        if (!$value$plusargs("HEX=%s", hexfile)) begin
            $display("ERROR no +HEX=file given");
            $finish;
        end
        if (!$value$plusargs("MAXCYCLES=%d", max_cycles)) max_cycles = 20000;

        #1 $readmemh(hexfile, dut.mem.ram);       // after the memory cleared itself at time 0
        repeat (2) @(posedge clk);
        #1 rst = 0;

        cycles = 0;
        while (!halted && cycles < max_cycles) begin
            @(posedge clk); #1;
            cycles = cycles + 1;
        end

        if (!halted) $display("TIMEOUT after %0d cycles", cycles);
        $display("FINAL A=%h X=%h Y=%h SP=%h PC=%h FLAGS=%b HALTED=%b ILLEGAL=%b CYCLES=%0d",
                 a, x, y, sp, pc, flags, halted, illegal, cycles);
        for (i = 0; i < 1024; i = i + 1)
            if (dut.mem.ram[i] !== 16'd0) $display("MEM %0d %h", i, dut.mem.ram[i]);
        $finish;
    end
endmodule
