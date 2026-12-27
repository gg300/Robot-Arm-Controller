`timescale 1ns/1ps
// Self-checking testbench for regfile.v
module tb_regfile;
    reg clk = 0, rst = 1;
    reg a_we=0, x_we=0, y_we=0, pc_we=0, sp_we=0, flg_we=0;
    reg [15:0] a_d=0, x_d=0, y_d=0, pc_d=0, sp_d=0;
    reg [3:0]  flg_d=0;
    wire [15:0] a, x, y, pc, sp;
    wire [3:0]  flags;
    integer pass = 0, fail = 0;

    regfile dut (.clk(clk), .rst(rst),
        .a_we(a_we), .a_d(a_d), .x_we(x_we), .x_d(x_d), .y_we(y_we), .y_d(y_d),
        .pc_we(pc_we), .pc_d(pc_d), .sp_we(sp_we), .sp_d(sp_d),
        .flg_we(flg_we), .flg_d(flg_d),
        .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .flags(flags));

    always #5 clk = ~clk;

    task check_regs(input [255:0] name, input [15:0] ea, ex, ey, epc, esp, input [3:0] ef);
        begin
            if (a===ea && x===ex && y===ey && pc===epc && sp===esp && flags===ef) pass = pass + 1;
            else begin
                fail = fail + 1;
                $display("FAIL %0s: A=%h X=%h Y=%h PC=%h SP=%h F=%b | expected %h %h %h %h %h %b",
                         name, a, x, y, pc, sp, flags, ea, ex, ey, epc, esp, ef);
            end
        end
    endtask

    task clear_we; begin
        a_we=0; x_we=0; y_we=0; pc_we=0; sp_we=0; flg_we=0;
    end endtask

    initial begin
        // reset values
        repeat (2) @(posedge clk); #1;
        check_regs("reset values", 0, 0, 0, 0, 1024, 4'b0000);
        rst = 0;

        // each register written alone; others must not change
        a_d = 16'h1111; a_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write A only", 16'h1111, 0, 0, 0, 1024, 4'b0000);
        x_d = 16'h2222; x_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write X only", 16'h1111, 16'h2222, 0, 0, 1024, 4'b0000);
        y_d = 16'h3333; y_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write Y only", 16'h1111, 16'h2222, 16'h3333, 0, 1024, 4'b0000);
        pc_d = 16'h0044; pc_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write PC only", 16'h1111, 16'h2222, 16'h3333, 16'h44, 1024, 4'b0000);
        sp_d = 16'd1023; sp_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write SP only", 16'h1111, 16'h2222, 16'h3333, 16'h44, 1023, 4'b0000);
        flg_d = 4'b1010; flg_we = 1; @(posedge clk); #1; clear_we;
        check_regs("write flags only", 16'h1111, 16'h2222, 16'h3333, 16'h44, 1023, 4'b1010);

        // no write enable: data inputs change but nothing is stored
        a_d = 16'hFFFF; x_d = 16'hFFFF; y_d = 16'hFFFF; pc_d = 16'hFFFF; sp_d = 16'hFFFF; flg_d = 4'b1111;
        @(posedge clk); #1;
        check_regs("hold without enable", 16'h1111, 16'h2222, 16'h3333, 16'h44, 1023, 4'b1010);

        // several writes in one cycle
        a_d = 16'hAAAA; pc_d = 16'h0001; flg_d = 4'b0101;
        a_we = 1; pc_we = 1; flg_we = 1; @(posedge clk); #1; clear_we;
        check_regs("multi write", 16'hAAAA, 16'h2222, 16'h3333, 16'h0001, 1023, 4'b0101);

        // reset overrides a simultaneous write
        rst = 1; a_we = 1; a_d = 16'h5555; @(posedge clk); #1; clear_we; rst = 0;
        check_regs("reset wins", 0, 0, 0, 0, 1024, 4'b0000);

        $display("REGFILE TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("REGFILE TEST PASS"); else $display("REGFILE TEST FAIL");
        $finish;
    end
endmodule
