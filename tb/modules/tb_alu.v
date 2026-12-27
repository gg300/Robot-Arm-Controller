`timescale 1ns/1ps
// Self-checking testbench for alu.v
module tb_alu;
    reg  [15:0] a, b;
    reg  [3:0]  op, fin;
    wire [15:0] result;
    wire [3:0]  fout;
    integer pass = 0, fail = 0;

    alu dut (.a(a), .b(b), .op(op), .flags_in(fin), .result(result), .flags_out(fout));

    localparam ADD = 0, SUB = 1, SHR = 2, SHL = 3, ROR = 4, ROL = 5, MOV = 6, MUL = 7,
               DIV = 8, MOD = 9, AND = 10, OR = 11, XOR = 12, NOT = 13, INC = 14, DEC = 15;

    // flags are {Z,N,C,V}
    task check(input [255:0] name, input [3:0] o, input [15:0] ia, input [15:0] ib,
               input [3:0] f_in, input [15:0] exp_r, input [3:0] exp_f);
        begin
            a = ia; b = ib; op = o; fin = f_in;
            #1;
            if (result === exp_r && fout === exp_f) pass = pass + 1;
            else begin
                fail = fail + 1;
                $display("FAIL %0s: a=%h b=%h got r=%h f=%b, expected r=%h f=%b",
                         name, ia, ib, result, fout, exp_r, exp_f);
            end
        end
    endtask

    initial begin
        // ADD
        check("add basic",      ADD, 16'd3,    16'd4,    4'b0000, 16'd7,      4'b0000);
        check("add zero",       ADD, 16'd0,    16'd0,    4'b0000, 16'd0,      4'b1000);
        check("add carry",      ADD, 16'hFFFF, 16'd1,    4'b0000, 16'd0,      4'b1010);
        check("add overflow",   ADD, 16'h7FFF, 16'd1,    4'b0000, 16'h8000,   4'b0101);
        check("add neg ovf",    ADD, 16'h8000, 16'h8000, 4'b0000, 16'd0,      4'b1011);
        check("add negative",   ADD, 16'd1,    16'hFFFE, 4'b0000, 16'hFFFF,   4'b0100);
        // SUB (C = borrow)
        check("sub basic",      SUB, 16'd9,    16'd4,    4'b0000, 16'd5,      4'b0000);
        check("sub zero",       SUB, 16'd5,    16'd5,    4'b0000, 16'd0,      4'b1000);
        check("sub borrow",     SUB, 16'd3,    16'd5,    4'b0000, 16'hFFFE,   4'b0110);
        check("sub overflow",   SUB, 16'h8000, 16'd1,    4'b0000, 16'h7FFF,   4'b0001);
        check("sub ovf2",       SUB, 16'h7FFF, 16'hFFFF, 4'b0000, 16'h8000,   4'b0111);
        // SHR
        check("shr by 1",       SHR, 16'h0003, 16'd1,    4'b0000, 16'h0001,   4'b0010);
        check("shr by 0",       SHR, 16'h8001, 16'd0,    4'b0010, 16'h8001,   4'b0100);
        check("shr by 4",       SHR, 16'h00F0, 16'd4,    4'b0000, 16'h000F,   4'b0000);
        check("shr by 16",      SHR, 16'h8000, 16'd16,   4'b0000, 16'd0,      4'b1010);
        check("shr by 17",      SHR, 16'hFFFF, 16'd17,   4'b0000, 16'd0,      4'b1000);
        check("shr keeps V",    SHR, 16'd2,    16'd1,    4'b0001, 16'd1,      4'b0001);
        // SHL
        check("shl by 1",       SHL, 16'h4001, 16'd1,    4'b0000, 16'h8002,   4'b0100);
        check("shl carry",      SHL, 16'h8000, 16'd1,    4'b0000, 16'd0,      4'b1010);
        check("shl by 0",       SHL, 16'h1234, 16'd0,    4'b0010, 16'h1234,   4'b0000);
        check("shl by 4",       SHL, 16'h0123, 16'd4,    4'b0000, 16'h1230,   4'b0000);
        check("shl by 16",      SHL, 16'h0001, 16'd16,   4'b0000, 16'd0,      4'b1010);
        check("shl by 20",      SHL, 16'hFFFF, 16'd20,   4'b0000, 16'd0,      4'b1000);
        // ROR / ROL
        check("ror by 1",       ROR, 16'h0001, 16'd1,    4'b0000, 16'h8000,   4'b0110);
        check("ror by 4",       ROR, 16'h1234, 16'd4,    4'b0000, 16'h4123,   4'b0000);
        check("ror by 0",       ROR, 16'h1234, 16'd0,    4'b0010, 16'h1234,   4'b0000);
        check("ror by 16=0",    ROR, 16'h1234, 16'd16,   4'b0000, 16'h1234,   4'b0000);
        check("rol by 1",       ROL, 16'h8000, 16'd1,    4'b0000, 16'h0001,   4'b0010);
        check("rol by 4",       ROL, 16'h1234, 16'd4,    4'b0000, 16'h2341,   4'b0010);
        check("rol zero res",   ROL, 16'h0000, 16'd3,    4'b0000, 16'h0000,   4'b1000);
        // MOV (Z,N only; C,V unchanged)
        check("mov",            MOV, 16'hAAAA, 16'h1234, 4'b0011, 16'h1234,   4'b0011);
        check("mov zero",       MOV, 16'hAAAA, 16'h0000, 4'b0011, 16'h0000,   4'b1011);
        check("mov neg",        MOV, 16'h0000, 16'h8000, 4'b0000, 16'h8000,   4'b0100);
        // MUL
        check("mul small",      MUL, 16'd6,    16'd7,    4'b0000, 16'd42,     4'b0000);
        check("mul zero",       MUL, 16'd6,    16'd0,    4'b0000, 16'd0,      4'b1000);
        check("mul carry",      MUL, 16'h0100, 16'h0100, 4'b0000, 16'd0,      4'b1010);
        check("mul big",        MUL, 16'hFFFF, 16'hFFFF, 4'b0000, 16'h0001,   4'b0010);
        check("mul keeps V",    MUL, 16'd2,    16'd3,    4'b0001, 16'd6,      4'b0001);
        // DIV / MOD
        check("div basic",      DIV, 16'd20,   16'd6,    4'b0010, 16'd3,      4'b0010);
        check("div to zero",    DIV, 16'd3,    16'd6,    4'b0000, 16'd0,      4'b1000);
        check("div by zero",    DIV, 16'd20,   16'd0,    4'b0000, 16'd0,      4'b1001);
        check("div unsigned",   DIV, 16'hFFFE, 16'd2,    4'b0000, 16'h7FFF,   4'b0000);
        check("mod basic",      MOD, 16'd20,   16'd6,    4'b0000, 16'd2,      4'b0000);
        check("mod zero res",   MOD, 16'd20,   16'd5,    4'b0000, 16'd0,      4'b1000);
        check("mod by zero",    MOD, 16'd20,   16'd0,    4'b0000, 16'd0,      4'b1001);
        // Logic (C = V = 0)
        check("and",            AND, 16'hF0F0, 16'hFF00, 4'b0011, 16'hF000,   4'b0100);
        check("and zero",       AND, 16'h0F0F, 16'hF0F0, 4'b0011, 16'd0,      4'b1000);
        check("or",             OR,  16'h00F0, 16'h0F00, 4'b0011, 16'h0FF0,   4'b0000);
        check("xor same",       XOR, 16'hABCD, 16'hABCD, 4'b0011, 16'd0,      4'b1000);
        check("not",            NOT, 16'h0F0F, 16'h0000, 4'b0011, 16'hF0F0,   4'b0100);
        check("not ffff",       NOT, 16'hFFFF, 16'h0000, 4'b0000, 16'h0000,   4'b1000);
        // INC / DEC (ignore b)
        check("inc",            INC, 16'd9,    16'hDEAD, 4'b0000, 16'd10,     4'b0000);
        check("inc wrap",       INC, 16'hFFFF, 16'hDEAD, 4'b0000, 16'd0,      4'b1010);
        check("inc ovf",        INC, 16'h7FFF, 16'hDEAD, 4'b0000, 16'h8000,   4'b0101);
        check("dec",            DEC, 16'd10,   16'hDEAD, 4'b0000, 16'd9,      4'b0000);
        check("dec to zero",    DEC, 16'd1,    16'hDEAD, 4'b0000, 16'd0,      4'b1000);
        check("dec borrow",     DEC, 16'd0,    16'hDEAD, 4'b0000, 16'hFFFF,   4'b0110);
        check("dec ovf",        DEC, 16'h8000, 16'hDEAD, 4'b0000, 16'h7FFF,   4'b0001);

        $display("ALU TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("ALU TEST PASS"); else $display("ALU TEST FAIL");
        $finish;
    end
endmodule
