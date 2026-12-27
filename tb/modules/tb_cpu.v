`timescale 1ns/1ps
// Self-checking testbench for the whole processor (cpu.v).
// Small programs are written as machine code by hand (no assembler yet),
// run until HALT, and the final registers and memory are compared with expected values.
module tb_cpu;
    reg clk = 0, rst = 1;
    wire [5:0]  periph_addr;
    wire        periph_we;
    wire [15:0] periph_wdata;
    wire [15:0] periph_rdata = 16'h7000 + periph_addr;   // fake peripheral: returns 0x7000 + offset
    wire [15:0] a, x, y, pc, sp, ir;
    wire [3:0]  flags;
    wire [2:0]  state;
    wire        halted, illegal;
    integer pass = 0, fail = 0;
    integer cycles, i;

    cpu dut (.clk(clk), .rst(rst),
             .periph_addr(periph_addr), .periph_we(periph_we),
             .periph_wdata(periph_wdata), .periph_rdata(periph_rdata),
             .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .flags(flags), .ir(ir),
             .state(state), .halted(halted), .illegal(illegal));

    always #5 clk = ~clk;

    // remember the last write sent to the peripheral bus
    reg [5:0]  last_p_addr = 0;
    reg [15:0] last_p_data = 0;
    integer    p_writes = 0;
    always @(posedge clk) if (periph_we) begin
        last_p_addr <= periph_addr; last_p_data <= periph_wdata; p_writes <= p_writes + 1;
    end

    // ---- opcodes used by the hand-written programs ----
    localparam LD = 6'h01, ST = 6'h02, LDI = 6'h03, STI = 6'h04, PUSH = 6'h05, POP = 6'h06,
               HALT = 6'h07, BZ = 6'h08, BR = 6'h0C, CALL = 6'h0D, RET = 6'h0E,
               ADD = 6'h10, MOV = 6'h16, CMP = 6'h1E, MOVR = 6'h22,
               MOVI = 6'h30, ADDI = 6'h31, SUBI = 6'h32;

    // instruction word = {opcode, reg bit, 9-bit address or immediate}
    function [15:0] enc(input [5:0] op, input r, input [8:0] v);
        enc = {op, r, v};
    endfunction
    // branch word = {opcode, 10-bit address}
    function [15:0] encb(input [5:0] op, input [9:0] addr);
        encb = {op, addr};
    endfunction

    task check(input [255:0] name, input [15:0] got, input [15:0] expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin
                fail = fail + 1;
                $display("FAIL %0s: got %h expected %h", name, got, expected);
            end
        end
    endtask

    task clear_mem;
        begin
            for (i = 0; i < 1024; i = i + 1) dut.mem.ram[i] = 16'd0;
        end
    endtask

    // Reset the processor, then run until it halts (or 500 cycles pass).
    task run;
        begin
            rst = 1; p_writes = 0;
            repeat (2) @(posedge clk);
            #1 rst = 0;
            cycles = 0;
            while (!halted && cycles < 500) begin
                @(posedge clk); #1;
                cycles = cycles + 1;
            end
            check("program finished (no timeout)", halted, 1);
        end
    endtask

    initial begin
        // ======== Program 1: add two numbers (5 + 7) ========
        clear_mem;
        dut.mem.ram[256] = 16'd5;
        dut.mem.ram[257] = 16'd7;
        dut.mem.ram[0] = enc(LD,   0, 9'd256);   // X <- mem[256]
        dut.mem.ram[1] = enc(LD,   1, 9'd257);   // Y <- mem[257]
        dut.mem.ram[2] = enc(MOV,  0, 9'd0);     // A <- X
        dut.mem.ram[3] = enc(ADD,  1, 9'd0);     // A <- A + Y
        dut.mem.ram[4] = enc(MOVR, 0, 9'd0);     // X <- A
        dut.mem.ram[5] = enc(ST,   0, 9'd258);   // mem[258] <- X
        dut.mem.ram[6] = enc(HALT, 0, 9'd0);
        run;
        check("add: A",       a, 16'd12);
        check("add: X",       x, 16'd12);
        check("add: Y",       y, 16'd7);
        check("add: result in memory", dut.mem.ram[258], 16'd12);
        check("add: cycles (6 instr x 4 + 3 to reach HALT)", cycles, 27);
        check("add: SP untouched", sp, 16'd1024);

        // ======== Program 2: call and return ========
        clear_mem;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd5);     // A <- 5
        dut.mem.ram[1] = encb(CALL, 10'd4);      // call subroutine at 4
        dut.mem.ram[2] = enc(HALT, 0, 9'd0);
        dut.mem.ram[4] = enc(ADDI, 0, 9'd3);     // subroutine: A <- A + 3
        dut.mem.ram[5] = enc(RET,  0, 9'd0);
        run;
        check("call: A",              a, 16'd8);
        check("call: SP restored",    sp, 16'd1024);
        check("call: return address on stack", dut.mem.ram[1023], 16'd2);

        // ======== Program 3: push and pop ========
        clear_mem;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd9);
        dut.mem.ram[1] = enc(PUSH, 0, 9'd0);
        dut.mem.ram[2] = enc(MOVI, 0, 9'd0);
        dut.mem.ram[3] = enc(POP,  0, 9'd0);
        dut.mem.ram[4] = enc(HALT, 0, 9'd0);
        run;
        check("pushpop: A restored", a, 16'd9);
        check("pushpop: SP restored", sp, 16'd1024);
        check("pushpop: value on stack", dut.mem.ram[1023], 16'd9);

        // ======== Program 4: loop with branch (count 3 down to 0) ========
        clear_mem;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd3);
        dut.mem.ram[1] = enc(SUBI, 0, 9'd1);     // loop:
        dut.mem.ram[2] = encb(BZ,  10'd4);       // if zero goto end
        dut.mem.ram[3] = encb(BR,  10'd1);       // goto loop
        dut.mem.ram[4] = enc(HALT, 0, 9'd0);     // end:
        run;
        check("loop: A",     a, 16'd0);
        check("loop: Z set", flags, 4'b1000);

        // ======== Program 5: loads, stores and branches leave flags untouched ========
        clear_mem;
        dut.mem.ram[256] = 16'd5;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd1);
        dut.mem.ram[1] = enc(SUBI, 0, 9'd1);     // A=0, flags = Z
        dut.mem.ram[2] = enc(LD,   0, 9'd256);   // X <- 5 (a non-zero value)
        dut.mem.ram[3] = enc(ST,   0, 9'd300);
        dut.mem.ram[4] = encb(BR,  10'd6);       // jump over the next word
        dut.mem.ram[5] = enc(MOVI, 0, 9'd77);    // skipped
        dut.mem.ram[6] = enc(HALT, 0, 9'd0);
        run;
        check("flags kept: flags", flags, 4'b1000);
        check("flags kept: A",     a, 16'd0);
        check("flags kept: X",     x, 16'd5);
        check("flags kept: store", dut.mem.ram[300], 16'd5);

        // ======== Program 6: indirect load and store (pointer in X) ========
        clear_mem;
        dut.mem.ram[256] = 16'h1234;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd256);
        dut.mem.ram[1] = enc(MOVR, 0, 9'd0);     // X <- 256 (pointer)
        dut.mem.ram[2] = enc(LDI,  0, 9'd0);     // A <- mem[X]
        dut.mem.ram[3] = enc(ADDI, 0, 9'd1);
        dut.mem.ram[4] = enc(STI,  0, 9'd0);     // mem[X] <- A
        dut.mem.ram[5] = enc(HALT, 0, 9'd0);
        run;
        check("indirect: A", a, 16'h1235);
        check("indirect: memory", dut.mem.ram[256], 16'h1235);

        // ======== Program 7: peripheral write and read ========
        clear_mem;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd90);
        dut.mem.ram[1] = enc(MOVR, 1, 9'd0);     // Y <- 90
        dut.mem.ram[2] = enc(ST,   1, 9'd450);   // write Y to peripheral offset 2
        dut.mem.ram[3] = enc(LD,   0, 9'd452);   // read peripheral offset 4 into X
        dut.mem.ram[4] = enc(HALT, 0, 9'd0);
        run;
        check("periph: one write", p_writes, 1);
        check("periph: write addr", last_p_addr, 6'd2);
        check("periph: write data", last_p_data, 16'd90);
        check("periph: not stored in RAM", dut.mem.ram[450], 16'd0);
        check("periph: read value", x, 16'h7004);

        // ======== Program 8: CMP sets flags but does not change A ========
        clear_mem;
        dut.mem.ram[0] = enc(MOVI, 0, 9'd5);
        dut.mem.ram[1] = enc(MOVR, 0, 9'd0);
        dut.mem.ram[2] = enc(CMP,  0, 9'd0);     // A - X = 0
        dut.mem.ram[3] = enc(HALT, 0, 9'd0);
        run;
        check("cmp: A unchanged", a, 16'd5);
        check("cmp: Z set", flags, 4'b1000);

        // ======== Program 9: undefined opcode stops the processor ========
        clear_mem;
        dut.mem.ram[0] = 16'hFFFF;
        run;
        check("illegal opcode flagged", illegal, 1);

        $display("CPU TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("CPU TEST PASS"); else $display("CPU TEST FAIL");
        $finish;
    end
endmodule
