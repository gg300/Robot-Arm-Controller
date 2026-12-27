`timescale 1ns/1ps
// Like run_program.v, but the processor is connected to the REAL arm peripherals
// (robot_system.v). Used for the tests in tests/system/. The buttons stay released and no
// box is present. Writing to peripheral offset 63 is still the test port: the peripherals
// ignore that offset, and this testbench prints a checkpoint line.
//
// Usage: vvp run_system.vvp +HEX=program.hex [+MAXCYCLES=20000]
module run_system;
    reg clk = 0, rst = 1;
    wire [15:0] a, x, y, pc, sp, ir;
    wire [3:0]  flags, limits;
    wire [2:0]  state;
    wire        halted, illegal, holding, estop_latched, moving, motor_en, led_run, led_fault, buzzer;
    wire [15:0] pos_base, pos_shoulder, pos_elbow, pos_grip;
    wire [5:0]  periph_addr;
    wire        periph_we;
    wire [15:0] periph_wdata;

    robot_system dut (.clk(clk), .rst(rst), .start_btn(1'b0), .estop_btn(1'b0), .box_here(1'b0),
        .a(a), .x(x), .y(y), .pc(pc), .sp(sp), .ir(ir), .flags(flags), .state(state),
        .halted(halted), .illegal(illegal),
        .pos_base(pos_base), .pos_shoulder(pos_shoulder), .pos_elbow(pos_elbow), .pos_grip(pos_grip),
        .limits(limits), .holding(holding), .estop_latched(estop_latched), .moving(moving),
        .motor_en(motor_en), .led_run(led_run), .led_fault(led_fault), .buzzer(buzzer),
        .periph_addr(periph_addr), .periph_we(periph_we), .periph_wdata(periph_wdata));

    always #5 clk = ~clk;

    reg [8*256-1:0] hexfile;
    integer max_cycles, cycles, checkpoints, i;

    always @(posedge clk) begin
        if (periph_we && periph_addr == 6'd63) begin
            checkpoints = checkpoints + 1;
            $display("CP %0d A=%h X=%h Y=%h SP=%h FLAGS=%b", checkpoints, a, x, y, sp, flags);
        end
    end

    initial begin
        checkpoints = 0;
        if (!$value$plusargs("HEX=%s", hexfile)) begin
            $display("ERROR no +HEX=file given");
            $finish;
        end
        if (!$value$plusargs("MAXCYCLES=%d", max_cycles)) max_cycles = 20000;

        #1 $readmemh(hexfile, dut.core.mem.ram);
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
            if (dut.core.mem.ram[i] !== 16'd0) $display("MEM %0d %h", i, dut.core.mem.ram[i]);
        $finish;
    end
endmodule
