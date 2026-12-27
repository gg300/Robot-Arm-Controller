`timescale 1ns/1ps
// Top-level processor: connects the control unit, register block, ALU,
// sign extend unit and memory. This file is the "data path": it only
// contains wires and multiplexers. All decisions are made by control_unit.
module cpu #(
    parameter INIT_FILE = ""
)(
    input  wire        clk,
    input  wire        rst,

    // peripheral bus (goes to the robot arm peripherals)
    output wire [5:0]  periph_addr,
    output wire        periph_we,
    output wire [15:0] periph_wdata,
    input  wire [15:0] periph_rdata,

    // visible state, used by the testbench and the trace
    output wire [15:0] a, x, y, pc, sp,
    output wire [3:0]  flags,
    output wire [15:0] ir,
    output wire [2:0]  state,
    output wire        halted,
    output wire        illegal
);
    // ---------------- control signals ----------------
    wire        addr_sel_pc, mem_we, mdr_load, pc_we, a_we, a_src, x_we, y_we;
    wire        reg_src, sp_we, sp_inc, flg_we, b_imm;
    wire [1:0]  data_addr_sel, wdata_sel, pc_src;
    wire [3:0]  alu_op;

    // ---------------- data wires ----------------
    wire [15:0] mem_rdata;
    wire [15:0] alu_result, imm_ext, b_operand;
    wire [3:0]  alu_flags;
    reg  [15:0] mdr;                 // memory data register
    reg  [9:0]  mem_addr;
    reg  [15:0] mem_wdata;
    reg  [15:0] pc_d, a_d, sp_d, xy_d;

    wire [15:0] reg_sel_val = ir[9] ? y : x;     // the X or Y chosen by the instruction

    // ---------------- control unit ----------------
    control_unit cu (
        .clk(clk), .rst(rst), .instr_in(mem_rdata), .flags(flags),
        .ir(ir), .state(state),
        .addr_sel_pc(addr_sel_pc), .data_addr_sel(data_addr_sel), .wdata_sel(wdata_sel),
        .mem_we(mem_we), .mdr_load(mdr_load),
        .pc_we(pc_we), .pc_src(pc_src),
        .a_we(a_we), .a_src(a_src), .x_we(x_we), .y_we(y_we), .reg_src(reg_src),
        .sp_we(sp_we), .sp_inc(sp_inc), .flg_we(flg_we),
        .alu_op(alu_op), .b_imm(b_imm),
        .halted(halted), .illegal(illegal)
    );

    // ---------------- memory address and write data ----------------
    always @* begin
        if (addr_sel_pc) mem_addr = pc[9:0];
        else begin
            case (data_addr_sel)
                2'd0:    mem_addr = {1'b0, ir[8:0]};      // direct address
                2'd1:    mem_addr = reg_sel_val[9:0];     // pointer in X or Y
                2'd2:    mem_addr = sp[9:0];              // top of stack
                default: mem_addr = sp[9:0] - 10'd1;      // next free stack slot
            endcase
        end

        case (wdata_sel)
            2'd0:    mem_wdata = reg_sel_val;
            2'd1:    mem_wdata = a;
            default: mem_wdata = pc;                      // CALL stores the return address
        endcase
    end

    memory #(.INIT_FILE(INIT_FILE)) mem (
        .clk(clk), .addr(mem_addr), .we(mem_we), .wdata(mem_wdata), .rdata(mem_rdata),
        .periph_addr(periph_addr), .periph_we(periph_we),
        .periph_wdata(periph_wdata), .periph_rdata(periph_rdata)
    );

    // Memory data register: keeps the word read in DECODE until WRITEBACK/EXECUTE.
    always @(posedge clk) begin
        if (rst)           mdr <= 16'd0;
        else if (mdr_load) mdr <= mem_rdata;
    end

    // ---------------- ALU ----------------
    sign_extend se (.imm(ir[8:0]), .is_signed(1'b0), .out(imm_ext));
    assign b_operand = b_imm ? imm_ext : reg_sel_val;

    alu alu0 (.a(a), .b(b_operand), .op(alu_op), .flags_in(flags),
              .result(alu_result), .flags_out(alu_flags));

    // ---------------- values written into the registers ----------------
    always @* begin
        case (pc_src)
            2'd0:    pc_d = pc + 16'd1;
            2'd1:    pc_d = {6'b000000, ir[9:0]};         // branch / call target
            default: pc_d = mdr;                          // RET
        endcase

        a_d  = a_src   ? mdr : alu_result;
        xy_d = reg_src ? a   : mdr;
        sp_d = sp_inc  ? sp + 16'd1 : sp - 16'd1;
    end

    regfile rf (
        .clk(clk), .rst(rst),
        .a_we(a_we),     .a_d(a_d),
        .x_we(x_we),     .x_d(xy_d),
        .y_we(y_we),     .y_d(xy_d),
        .pc_we(pc_we),   .pc_d(pc_d),
        .sp_we(sp_we),   .sp_d(sp_d),
        .flg_we(flg_we), .flg_d(alu_flags),
        .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .flags(flags)
    );
endmodule
