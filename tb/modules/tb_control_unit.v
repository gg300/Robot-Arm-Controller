`timescale 1ns/1ps
// Self-checking testbench for control_unit.v
// For each instruction it walks through FETCH, DECODE, EXECUTE, WRITEBACK
// and compares the control signals seen in each state with what we expect.
module tb_control_unit;
    reg         clk = 0, rst = 1;
    reg  [15:0] instr_in = 0;
    reg  [3:0]  flags = 0;
    wire [15:0] ir;
    wire [2:0]  state;
    wire        addr_sel_pc, mem_we, mdr_load, pc_we, a_we, a_src, x_we, y_we;
    wire        reg_src, sp_we, sp_inc, flg_we, b_imm, halted, illegal;
    wire [1:0]  data_addr_sel, wdata_sel, pc_src;
    wire [3:0]  alu_op;
    integer pass = 0, fail = 0;

    control_unit dut (
        .clk(clk), .rst(rst), .instr_in(instr_in), .flags(flags),
        .ir(ir), .state(state),
        .addr_sel_pc(addr_sel_pc), .data_addr_sel(data_addr_sel), .wdata_sel(wdata_sel),
        .mem_we(mem_we), .mdr_load(mdr_load), .pc_we(pc_we), .pc_src(pc_src),
        .a_we(a_we), .a_src(a_src), .x_we(x_we), .y_we(y_we), .reg_src(reg_src),
        .sp_we(sp_we), .sp_inc(sp_inc), .flg_we(flg_we),
        .alu_op(alu_op), .b_imm(b_imm), .halted(halted), .illegal(illegal));

    always #5 clk = ~clk;

    // signals recorded in each state
    reg f_pc_we, f_addr_pc, d_mdr;
    reg e_mem_we, e_pc_we; reg [1:0] e_pc_src;
    reg w_a_we, w_x_we, w_y_we, w_sp_we, w_sp_inc, w_flg_we, w_a_src, w_reg_src;
    reg [3:0] w_alu_op; reg w_b_imm;

    task check1(input [255:0] name, input got, input expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin fail = fail + 1; $display("FAIL %0s: got %b expected %b", name, got, expected); end
        end
    endtask

    // Run one instruction through all four states and record the signals.
    task run(input [15:0] instr, input [3:0] f);
        begin
            instr_in = instr; flags = f;
            // wait until the machine is in FETCH
            while (state !== 3'd0) @(posedge clk);
            #1;
            f_pc_we = pc_we; f_addr_pc = addr_sel_pc;
            @(posedge clk); #1;                       // DECODE
            d_mdr = mdr_load;
            @(posedge clk); #1;                       // EXECUTE
            e_mem_we = mem_we; e_pc_we = pc_we; e_pc_src = pc_src;
            @(posedge clk); #1;                       // WRITEBACK (or HALT)
            w_a_we = a_we; w_x_we = x_we; w_y_we = y_we; w_sp_we = sp_we; w_sp_inc = sp_inc;
            w_flg_we = flg_we; w_a_src = a_src; w_reg_src = reg_src;
            w_alu_op = alu_op; w_b_imm = b_imm;
            @(posedge clk); #1;                       // back to FETCH
        end
    endtask

    // instruction builders: opcode in bits 15:10, reg in bit 9, address/immediate in 8:0
    function [15:0] enc(input [5:0] op, input r, input [8:0] v);
        enc = {op, r, v};
    endfunction

    initial begin
        repeat (2) @(posedge clk); #1; rst = 0;

        // ---- FETCH and DECODE behave the same for any instruction ----
        run(enc(6'h10, 0, 0), 4'b0000);               // ADD X
        check1("fetch: pc_we",     f_pc_we, 1);
        check1("fetch: addr is PC",f_addr_pc, 1);
        check1("decode: mdr_load", d_mdr, 1);

        // ---- ADD X: A <- A + X, flags written, no memory write, no PC change ----
        check1("add: a_we",    w_a_we, 1);
        check1("add: flg_we",  w_flg_we, 1);
        check1("add: no x_we", w_x_we, 0);
        check1("add: no sp_we",w_sp_we, 0);
        check1("add: no mem_we", e_mem_we, 0);
        check1("add: reg operand", w_b_imm, 0);
        check1("add: alu op 0", (w_alu_op == 4'd0), 1);

        // ---- ADDI: immediate operand ----
        run(enc(6'h31, 0, 9'd5), 4'b0000);
        check1("addi: b_imm", w_b_imm, 1);
        check1("addi: a_we",  w_a_we, 1);

        // ---- CMP: flags only, A not written ----
        run(enc(6'h1E, 0, 0), 4'b0000);
        check1("cmp: no a_we", w_a_we, 0);
        check1("cmp: flg_we",  w_flg_we, 1);
        check1("cmp: alu is SUB", (w_alu_op == 4'd1), 1);

        // ---- TST: flags only ----
        run(enc(6'h1F, 0, 0), 4'b0000);
        check1("tst: no a_we", w_a_we, 0);
        check1("tst: flg_we",  w_flg_we, 1);

        // ---- LD X: register written in WRITEBACK, flags untouched ----
        run(enc(6'h01, 0, 9'd300 & 9'h1FF), 4'b0000);
        check1("ld x: x_we",    w_x_we, 1);
        check1("ld x: no y_we", w_y_we, 0);
        check1("ld x: no flags",w_flg_we, 0);
        check1("ld x: src mem", w_reg_src, 0);
        run(enc(6'h01, 1, 9'd10), 4'b0000);
        check1("ld y: y_we",    w_y_we, 1);
        check1("ld y: no x_we", w_x_we, 0);

        // ---- ST: memory write in EXECUTE, nothing written back ----
        run(enc(6'h02, 0, 9'd20), 4'b0000);
        check1("st: mem_we",   e_mem_we, 1);
        check1("st: no x_we",  w_x_we, 0);
        check1("st: no flags", w_flg_we, 0);

        // ---- LDI: A written from memory ----
        run(enc(6'h03, 0, 0), 4'b0000);
        check1("ldi: a_we", w_a_we, 1);
        check1("ldi: a from mem", w_a_src, 1);
        check1("ldi: no flags", w_flg_we, 0);

        // ---- STI: memory write ----
        run(enc(6'h04, 1, 0), 4'b0000);
        check1("sti: mem_we", e_mem_we, 1);

        // ---- MOVR: register <- A, no flags ----
        run(enc(6'h22, 1, 0), 4'b0000);
        check1("movr: y_we", w_y_we, 1);
        check1("movr: from A", w_reg_src, 1);
        check1("movr: no flags", w_flg_we, 0);

        // ---- PUSH: write memory in EXECUTE, SP decremented in WRITEBACK ----
        run(enc(6'h05, 0, 0), 4'b0000);
        check1("push: mem_we", e_mem_we, 1);
        check1("push: sp_we",  w_sp_we, 1);
        check1("push: sp down",w_sp_inc, 0);
        check1("push: no flags", w_flg_we, 0);

        // ---- POP: A from memory, SP incremented ----
        run(enc(6'h06, 0, 0), 4'b0000);
        check1("pop: a_we", w_a_we, 1);
        check1("pop: sp_we", w_sp_we, 1);
        check1("pop: sp up", w_sp_inc, 1);

        // ---- CALL: write return address, jump, SP down ----
        run(enc(6'h0D, 0, 9'd100), 4'b0000);
        check1("call: mem_we", e_mem_we, 1);
        check1("call: pc_we",  e_pc_we, 1);
        check1("call: pc_src branch", (e_pc_src == 2'd1), 1);
        check1("call: sp down", (w_sp_we && !w_sp_inc), 1);

        // ---- RET: PC from stack, SP up ----
        run(enc(6'h0E, 0, 0), 4'b0000);
        check1("ret: pc_we", e_pc_we, 1);
        check1("ret: pc_src mdr", (e_pc_src == 2'd2), 1);
        check1("ret: sp up", (w_sp_we && w_sp_inc), 1);

        // ---- branches: taken only when the matching flag is set ----
        run(enc(6'h08, 0, 9'd7), 4'b1000);  check1("bz taken",     e_pc_we, 1);
        run(enc(6'h08, 0, 9'd7), 4'b0111);  check1("bz not taken", e_pc_we, 0);
        run(enc(6'h09, 0, 9'd7), 4'b0100);  check1("bn taken",     e_pc_we, 1);
        run(enc(6'h09, 0, 9'd7), 4'b1011);  check1("bn not taken", e_pc_we, 0);
        run(enc(6'h0A, 0, 9'd7), 4'b0010);  check1("bc taken",     e_pc_we, 1);
        run(enc(6'h0A, 0, 9'd7), 4'b1101);  check1("bc not taken", e_pc_we, 0);
        run(enc(6'h0B, 0, 9'd7), 4'b0001);  check1("bv taken",     e_pc_we, 1);
        run(enc(6'h0B, 0, 9'd7), 4'b1110);  check1("bv not taken", e_pc_we, 0);
        run(enc(6'h0C, 0, 9'd7), 4'b0000);  check1("br always",    e_pc_we, 1);
        check1("branch no flags", w_flg_we, 0);

        // ---- NOP does nothing ----
        run(enc(6'h00, 0, 0), 4'b0000);
        check1("nop: no a_we", w_a_we, 0);
        check1("nop: no mem_we", e_mem_we, 0);
        check1("nop: no pc_we", e_pc_we, 0);

        // ---- HALT: stops in the HALT state and stays there ----
        instr_in = enc(6'h07, 0, 0);
        while (state !== 3'd0) @(posedge clk);
        repeat (6) @(posedge clk); #1;
        check1("halt: halted", halted, 1);
        check1("halt: not illegal", illegal, 0);
        repeat (3) @(posedge clk); #1;
        check1("halt: stays", halted, 1);

        // ---- undefined opcode: stops and reports illegal ----
        rst = 1; @(posedge clk); #1; rst = 0;
        instr_in = enc(6'h3F, 0, 0);
        repeat (6) @(posedge clk); #1;
        check1("illegal: halted", halted, 1);
        check1("illegal: flag",   illegal, 1);

        // ---- reset brings it back to FETCH ----
        rst = 1; @(posedge clk); #1; rst = 0;
        check1("reset: not halted", halted, 0);
        check1("reset: FETCH", (state == 3'd0), 1);

        $display("CONTROL UNIT TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("CONTROL UNIT TEST PASS"); else $display("CONTROL UNIT TEST FAIL");
        $finish;
    end
endmodule
