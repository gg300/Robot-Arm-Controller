`timescale 1ns/1ps
// Control unit: a hardwired finite state machine (no microcode).
//
// Every instruction goes through the same four states, one clock cycle each:
//   FETCH     read the instruction at PC into the instruction register (IR), PC <- PC + 1
//   DECODE    read the memory operand (if the instruction needs one) into the memory data register
//   EXECUTE   memory writes, and PC changes for branches, CALL and RET
//   WRITEBACK write the results into A, X, Y, SP and the flags
// So every instruction takes exactly 4 clock cycles. (HALT stops in EXECUTE, after 3.)
//
// This module only produces control signals. The data path is in cpu.v.
module control_unit (
    input  wire        clk,
    input  wire        rst,
    input  wire [15:0] instr_in,      // word coming from memory, captured in FETCH
    input  wire [3:0]  flags,         // {Z,N,C,V}

    output reg  [15:0] ir,            // instruction register
    output reg  [2:0]  state,

    // memory control
    output reg         addr_sel_pc,   // 1 = memory address is PC (fetch), 0 = data address
    output reg  [1:0]  data_addr_sel, // 0 direct, 1 pointer X/Y, 2 SP, 3 SP-1
    output reg  [1:0]  wdata_sel,     // 0 X/Y, 1 A, 2 PC
    output reg         mem_we,
    output reg         mdr_load,      // capture memory read data

    // program counter
    output reg         pc_we,
    output reg  [1:0]  pc_src,        // 0 PC+1, 1 branch address, 2 memory data (RET)

    // registers
    output reg         a_we,
    output reg         a_src,         // 0 ALU result, 1 memory data
    output reg         x_we,
    output reg         y_we,
    output reg         reg_src,       // for X/Y: 0 memory data, 1 accumulator A
    output reg         sp_we,
    output reg         sp_inc,        // 1 SP+1 (POP, RET), 0 SP-1 (PUSH, CALL)
    output reg         flg_we,

    // ALU
    output reg  [3:0]  alu_op,
    output reg         b_imm,         // 1 = second operand is the immediate, 0 = X/Y

    output wire        halted,
    output wire        illegal        // stopped because of an undefined opcode
);
    // ---------------- state encoding ----------------
    localparam FETCH = 3'd0, DECODE = 3'd1, EXECUTE = 3'd2, WRITEBACK = 3'd3, HALT = 3'd4;

    // ---------------- opcodes (see docs/architecture.md) ----------------
    localparam OP_NOP  = 6'h00, OP_LD   = 6'h01, OP_ST   = 6'h02, OP_LDI  = 6'h03,
               OP_STI  = 6'h04, OP_PUSH = 6'h05, OP_POP  = 6'h06, OP_HALT = 6'h07,
               OP_BZ   = 6'h08, OP_BN   = 6'h09, OP_BC   = 6'h0A, OP_BV   = 6'h0B,
               OP_BR   = 6'h0C, OP_CALL = 6'h0D, OP_RET  = 6'h0E,
               OP_ADD  = 6'h10, OP_SUB  = 6'h11, OP_SHR  = 6'h12, OP_SHL  = 6'h13,
               OP_ROR  = 6'h14, OP_ROL  = 6'h15, OP_MOV  = 6'h16, OP_MUL  = 6'h17,
               OP_DIV  = 6'h18, OP_MOD  = 6'h19, OP_AND  = 6'h1A, OP_OR   = 6'h1B,
               OP_XOR  = 6'h1C, OP_NOT  = 6'h1D, OP_CMP  = 6'h1E, OP_TST  = 6'h1F,
               OP_INC  = 6'h20, OP_DEC  = 6'h21, OP_MOVR = 6'h22,
               OP_MOVI = 6'h30, OP_ADDI = 6'h31, OP_SUBI = 6'h32, OP_CMPI = 6'h33,
               OP_ANDI = 6'h34, OP_ORI  = 6'h35, OP_XORI = 6'h36, OP_SHRI = 6'h37,
               OP_SHLI = 6'h38, OP_TSTI = 6'h39, OP_MULI = 6'h3A;

    // ---------------- ALU operation codes (same numbers as alu.v) ----------------
    localparam A_ADD = 4'd0, A_SUB = 4'd1, A_SHR = 4'd2, A_SHL = 4'd3,
               A_ROR = 4'd4, A_ROL = 4'd5, A_MOV = 4'd6, A_MUL = 4'd7,
               A_DIV = 4'd8, A_MOD = 4'd9, A_AND = 4'd10, A_OR = 4'd11,
               A_XOR = 4'd12, A_NOT = 4'd13, A_INC = 4'd14, A_DEC = 4'd15;

    wire [5:0] opcode = ir[15:10];

    // ---------------- state register ----------------
    reg [2:0] next_state;

    // Is the instruction a known one? Is it HALT?
    reg is_halt, is_bad;

    always @(posedge clk) begin
        if (rst) begin
            state <= FETCH;
            ir    <= 16'd0;
        end else begin
            state <= next_state;
            if (state == FETCH) ir <= instr_in;     // capture the instruction
        end
    end

    // ---------------- instruction decode: what kind of instruction is this? ----------------
    // These signals depend only on IR, so they are valid in every state.
    reg is_ld, is_st, is_ldi, is_sti, is_push, is_pop, is_call, is_ret, is_movr;
    reg is_branch;        // conditional or unconditional branch (taken or not)
    reg branch_taken;
    reg is_alu;           // ALU instruction that writes A
    reg is_alu_flags;     // ALU instruction that only sets flags (CMP, TST...)

    always @* begin
        // defaults
        is_ld = 0; is_st = 0; is_ldi = 0; is_sti = 0; is_push = 0; is_pop = 0;
        is_call = 0; is_ret = 0; is_movr = 0; is_branch = 0; branch_taken = 0;
        is_alu = 0; is_alu_flags = 0; is_halt = 0; is_bad = 0;
        alu_op = A_ADD; b_imm = 0;
        data_addr_sel = 2'd0; wdata_sel = 2'd0;

        case (opcode)
            OP_NOP:  ;
            OP_HALT: is_halt = 1;

            // ----- memory instructions -----
            OP_LD:   begin is_ld = 1;  data_addr_sel = 2'd0; end
            OP_ST:   begin is_st = 1;  data_addr_sel = 2'd0; wdata_sel = 2'd0; end
            OP_LDI:  begin is_ldi = 1; data_addr_sel = 2'd1; end
            OP_STI:  begin is_sti = 1; data_addr_sel = 2'd1; wdata_sel = 2'd1; end
            OP_PUSH: begin is_push = 1; data_addr_sel = 2'd3; wdata_sel = 2'd1; end
            OP_POP:  begin is_pop = 1;  data_addr_sel = 2'd2; end

            // ----- branches -----
            OP_BZ:   begin is_branch = 1; branch_taken = flags[3]; end
            OP_BN:   begin is_branch = 1; branch_taken = flags[2]; end
            OP_BC:   begin is_branch = 1; branch_taken = flags[1]; end
            OP_BV:   begin is_branch = 1; branch_taken = flags[0]; end
            OP_BR:   begin is_branch = 1; branch_taken = 1'b1; end
            OP_CALL: begin is_call = 1; data_addr_sel = 2'd3; wdata_sel = 2'd2; end
            OP_RET:  begin is_ret = 1;  data_addr_sel = 2'd2; end

            // ----- ALU, register form -----
            OP_ADD:  begin is_alu = 1; alu_op = A_ADD; end
            OP_SUB:  begin is_alu = 1; alu_op = A_SUB; end
            OP_SHR:  begin is_alu = 1; alu_op = A_SHR; end
            OP_SHL:  begin is_alu = 1; alu_op = A_SHL; end
            OP_ROR:  begin is_alu = 1; alu_op = A_ROR; end
            OP_ROL:  begin is_alu = 1; alu_op = A_ROL; end
            OP_MOV:  begin is_alu = 1; alu_op = A_MOV; end
            OP_MUL:  begin is_alu = 1; alu_op = A_MUL; end
            OP_DIV:  begin is_alu = 1; alu_op = A_DIV; end
            OP_MOD:  begin is_alu = 1; alu_op = A_MOD; end
            OP_AND:  begin is_alu = 1; alu_op = A_AND; end
            OP_OR:   begin is_alu = 1; alu_op = A_OR;  end
            OP_XOR:  begin is_alu = 1; alu_op = A_XOR; end
            OP_NOT:  begin is_alu = 1; alu_op = A_NOT; end
            OP_INC:  begin is_alu = 1; alu_op = A_INC; end
            OP_DEC:  begin is_alu = 1; alu_op = A_DEC; end
            OP_CMP:  begin is_alu_flags = 1; alu_op = A_SUB; end
            OP_TST:  begin is_alu_flags = 1; alu_op = A_AND; end
            OP_MOVR: is_movr = 1;                  // register <- A, no ALU, no flags

            // ----- ALU, immediate form -----
            OP_MOVI: begin is_alu = 1; alu_op = A_MOV; b_imm = 1; end
            OP_ADDI: begin is_alu = 1; alu_op = A_ADD; b_imm = 1; end
            OP_SUBI: begin is_alu = 1; alu_op = A_SUB; b_imm = 1; end
            OP_ANDI: begin is_alu = 1; alu_op = A_AND; b_imm = 1; end
            OP_ORI:  begin is_alu = 1; alu_op = A_OR;  b_imm = 1; end
            OP_XORI: begin is_alu = 1; alu_op = A_XOR; b_imm = 1; end
            OP_SHRI: begin is_alu = 1; alu_op = A_SHR; b_imm = 1; end
            OP_SHLI: begin is_alu = 1; alu_op = A_SHL; b_imm = 1; end
            OP_MULI: begin is_alu = 1; alu_op = A_MUL; b_imm = 1; end
            OP_CMPI: begin is_alu_flags = 1; alu_op = A_SUB; b_imm = 1; end
            OP_TSTI: begin is_alu_flags = 1; alu_op = A_AND; b_imm = 1; end

            default: is_bad = 1;                   // undefined opcode: stop the processor
        endcase
    end

    // ---------------- next state ----------------
    always @* begin
        case (state)
            FETCH:     next_state = DECODE;
            DECODE:    next_state = EXECUTE;
            EXECUTE:   next_state = (is_halt || is_bad) ? HALT : WRITEBACK;
            WRITEBACK: next_state = FETCH;
            default:   next_state = HALT;          // HALT stays until reset
        endcase
    end

    assign halted  = (state == HALT);
    assign illegal = (state == HALT) && is_bad;

    // ---------------- control signals for each state ----------------
    always @* begin
        // defaults: nothing happens
        addr_sel_pc = 0; mem_we = 0; mdr_load = 0;
        pc_we = 0; pc_src = 2'd0;
        a_we = 0; a_src = 0; x_we = 0; y_we = 0; reg_src = 0;
        sp_we = 0; sp_inc = 0; flg_we = 0;

        case (state)
            FETCH: begin
                addr_sel_pc = 1;               // memory address = PC
                pc_we = 1; pc_src = 2'd0;      // PC <- PC + 1
            end

            DECODE: begin
                mdr_load = 1;                  // read the operand (harmless if unused)
            end

            EXECUTE: begin
                if (is_st || is_sti || is_push || is_call)
                    mem_we = 1;
                if (is_call || (is_branch && branch_taken)) begin
                    pc_we = 1; pc_src = 2'd1;  // PC <- address field
                end
                if (is_ret) begin
                    pc_we = 1; pc_src = 2'd2;  // PC <- value popped from the stack
                end
            end

            WRITEBACK: begin
                if (is_ld) begin               // X or Y <- memory
                    x_we = ~ir[9]; y_we = ir[9]; reg_src = 0;
                end
                if (is_movr) begin             // X or Y <- A
                    x_we = ~ir[9]; y_we = ir[9]; reg_src = 1;
                end
                if (is_ldi || is_pop) begin    // A <- memory
                    a_we = 1; a_src = 1;
                end
                if (is_alu) begin              // A <- ALU result, flags updated
                    a_we = 1; a_src = 0; flg_we = 1;
                end
                if (is_alu_flags)              // CMP/TST: only the flags
                    flg_we = 1;
                if (is_push || is_call) begin
                    sp_we = 1; sp_inc = 0;
                end
                if (is_pop || is_ret) begin
                    sp_we = 1; sp_inc = 1;
                end
            end

            default: ;                         // HALT: nothing
        endcase
    end
endmodule
