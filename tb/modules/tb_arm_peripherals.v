`timescale 1ns/1ps
// Self-checking testbench for arm_peripherals.v, driven through the bus like the processor does.
module tb_arm_peripherals;
    reg         clk = 0, rst = 1;
    reg  [5:0]  addr = 0;
    reg         we = 0;
    reg  [15:0] wdata = 0;
    wire [15:0] rdata;
    reg         start_btn = 0, estop_btn = 0, box_here = 0;
    wire [15:0] pos_base, pos_shoulder, pos_elbow, pos_grip;
    wire [3:0]  limits;
    wire        holding, estop_latched, moving, motor_en, led_run, led_fault, buzzer;
    integer pass = 0, fail = 0;
    integer i;
    reg [15:0] v, saved, t0, t1;

    // register offsets
    localparam TGT_BASE = 0, TGT_SHOULDER = 1, TGT_ELBOW = 2, TGT_GRIP = 3,
               POS_BASE = 4, POS_SHOULDER = 5, POS_ELBOW = 6, POS_GRIP = 7,
               STATUS = 8, CONTROL = 9, INPUT = 10, TICK = 11, DIV = 12, SAFE_MIN = 13, SAFE_MAX = 14;
    // control bits
    localparam C_EN = 16'h01, C_CLEAR = 16'h02, C_RUN = 16'h04, C_FAULT = 16'h08, C_BUZ = 16'h10;

    arm_peripherals dut (.clk(clk), .rst(rst), .addr(addr), .we(we), .wdata(wdata), .rdata(rdata),
        .start_btn(start_btn), .estop_btn(estop_btn), .box_here(box_here),
        .pos_base(pos_base), .pos_shoulder(pos_shoulder), .pos_elbow(pos_elbow), .pos_grip(pos_grip),
        .limits(limits), .holding(holding), .estop_latched(estop_latched), .moving(moving),
        .motor_en(motor_en), .led_run(led_run), .led_fault(led_fault), .buzzer(buzzer));

    always #5 clk = ~clk;

    task check(input [255:0] name, input [15:0] got, input [15:0] expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin fail = fail + 1; $display("FAIL %0s: got %0d (0x%h) expected %0d (0x%h)", name, got, got, expected, expected); end
        end
    endtask

    task write_reg(input [5:0] a, input [15:0] d);
        begin addr = a; wdata = d; we = 1; @(posedge clk); #1; we = 0; end
    endtask

    task read_reg(input [5:0] a);
        begin addr = a; we = 0; #1; v = rdata; end
    endtask

    task wait_cycles(input integer n);
        begin repeat (n) @(posedge clk); #1; end
    endtask

    task status_bit(input [255:0] name, input integer bit_no, input expected);
        begin read_reg(STATUS); check(name, v[bit_no], expected); end
    endtask

    initial begin
        repeat (2) @(posedge clk); #1; rst = 0;

        // ======== reset values ========
        read_reg(POS_BASE);     check("reset pos base", v, 0);
        read_reg(POS_GRIP);     check("reset pos grip", v, 0);
        read_reg(STATUS);       check("reset status", v, 0);
        read_reg(CONTROL);      check("reset control", v, 0);
        read_reg(INPUT);        check("reset input", v, 0);
        read_reg(DIV);          check("reset divider", v, 16);
        read_reg(SAFE_MIN);     check("reset safe min", v, 0);
        read_reg(SAFE_MAX);     check("reset safe max", v, 180);

        // ======== register read-back and read-only registers ========
        write_reg(TGT_BASE, 16'd45);     read_reg(TGT_BASE);     check("target readback", v, 45);
        write_reg(TGT_SHOULDER, 16'd30); read_reg(TGT_SHOULDER); check("target shoulder readback", v, 30);
        write_reg(POS_BASE, 16'd77);     read_reg(POS_BASE);     check("position is read-only", v, 0);
        write_reg(STATUS, 16'hFFFF);     read_reg(STATUS);       check("status is read-only", v, 0);
        write_reg(INPUT, 16'hFFFF);      read_reg(INPUT);        check("input is read-only", v, 0);
        write_reg(6'd63, 16'h1234);      read_reg(6'd63);        check("unmapped offset reads 0", v, 0);
        read_reg(6'd40);                 check("unmapped offset 40 reads 0", v, 0);
        write_reg(TGT_BASE, 16'd0);
        write_reg(TGT_SHOULDER, 16'd0);

        // ======== motors off: nothing moves ========
        write_reg(DIV, 16'd1);
        write_reg(TGT_BASE, 16'd10);
        wait_cycles(30);
        read_reg(POS_BASE); check("motors off: no motion", v, 0);
        status_bit("motors off: moving bit 0", 0, 0);

        // ======== motors on: moves at one degree per divider period ========
        write_reg(DIV, 16'd4);
        write_reg(CONTROL, C_EN | C_RUN);
        check("motor_en output", motor_en, 1);
        check("led_run output", led_run, 1);
        status_bit("moving bit set", 0, 1);
        wait_cycles(8);
        read_reg(POS_BASE); if (v <= 2) pass = pass + 1; else begin fail = fail + 1; $display("FAIL too fast: pos=%0d after 8 cycles at div 4", v); end
        wait_cycles(40);
        read_reg(POS_BASE); check("reached target 10", v, 10);
        status_bit("moving bit clear at target", 0, 0);

        // ======== several joints at once ========
        write_reg(DIV, 16'd1);
        write_reg(TGT_BASE, 16'd20);
        write_reg(TGT_SHOULDER, 16'd30);
        write_reg(TGT_ELBOW, 16'd40);
        write_reg(TGT_GRIP, 16'd60);
        wait_cycles(5);
        status_bit("all joints: moving", 0, 1);
        wait_cycles(60);
        read_reg(POS_BASE);     check("base at 20", v, 20);
        read_reg(POS_SHOULDER); check("shoulder at 30", v, 30);
        read_reg(POS_ELBOW);    check("elbow at 40", v, 40);
        read_reg(POS_GRIP);     check("gripper at 60", v, 60);
        status_bit("all joints: not moving", 0, 0);

        // ======== object sensor: closed gripper AND box present ========
        box_here = 0; #1;
        status_bit("no box, gripper closed: holding 0", 5, 0);
        box_here = 1; #1;
        status_bit("box here, gripper closed: holding 1", 5, 1);
        check("holding output", holding, 1);
        write_reg(TGT_GRIP, 16'd59); wait_cycles(3);
        status_bit("gripper at 59: holding 0", 5, 0);
        write_reg(TGT_GRIP, 16'd0); wait_cycles(70);
        status_bit("gripper open: holding 0", 5, 0);
        box_here = 0;

        // ======== limit switch: latches, stops the joint, clearable ========
        write_reg(TGT_ELBOW, 16'd200);
        wait_cycles(180);
        read_reg(POS_ELBOW); check("elbow stopped at 180", v, 180);
        status_bit("elbow limit bit 3", 3, 1);
        status_bit("base limit bit 1 not set", 1, 0);
        check("limits output", limits, 4'b0100);
        status_bit("not moving when limit hit", 0, 0);
        write_reg(TGT_ELBOW, 16'd100);
        wait_cycles(10);
        read_reg(POS_ELBOW); check("latched limit blocks motion", v, 180);
        write_reg(CONTROL, C_EN | C_RUN | C_CLEAR);
        status_bit("clear fault releases limit", 3, 0);
        write_reg(TGT_ELBOW, 16'd100);
        wait_cycles(100);
        read_reg(POS_ELBOW); check("moves again after clear", v, 100);
        read_reg(CONTROL);   check("clear bit is a pulse, not stored", v & C_CLEAR, 0);

        // ======== configurable safe range ========
        write_reg(SAFE_MAX, 16'd120);
        read_reg(SAFE_MAX); check("safe max readback", v, 120);
        write_reg(TGT_BASE, 16'd150);
        wait_cycles(150);
        read_reg(POS_BASE); check("stops at safe max", v, 120);
        status_bit("safe range: base limit", 1, 1);
        write_reg(CONTROL, C_EN | C_RUN | C_CLEAR);
        write_reg(SAFE_MAX, 16'd180);
        write_reg(TGT_BASE, 16'd20);
        wait_cycles(150);
        read_reg(POS_BASE); check("back to 20", v, 20);

        // ======== control outputs ========
        write_reg(CONTROL, C_EN | C_FAULT | C_BUZ);
        check("led_fault on", led_fault, 1);
        check("buzzer on", buzzer, 1);
        check("led_run off", led_run, 0);
        write_reg(CONTROL, C_EN);
        check("led_fault off", led_fault, 0);
        check("buzzer off", buzzer, 0);

        // ======== inputs ========
        start_btn = 1; #1; read_reg(INPUT); check("start button bit 0", v, 1);
        start_btn = 0; #1; read_reg(INPUT); check("start button released", v, 0);

        // ======== tick counter ========
        read_reg(TICK); t0 = v;
        wait_cycles(10);
        read_reg(TICK); t1 = v;
        check("tick counter advances 10 per 10 cycles", t1 - t0, 10);

        // ======== emergency stop ========
        write_reg(TGT_BASE, 16'd100);
        write_reg(CONTROL, C_EN | C_RUN);
        wait_cycles(10);
        read_reg(POS_BASE); saved = v;
        if (saved > 20 && saved < 100) pass = pass + 1; else begin fail = fail + 1; $display("FAIL estop test setup: base=%0d not mid-move", saved); end
        // press the button just after a clock edge: the joint must not move at the very next edge
        estop_btn = 1; #1;
        status_bit("estop: moving drops at once", 0, 0);
        wait_cycles(1);
        read_reg(POS_BASE); check("estop: frozen at the next edge", v, saved);
        check("estop: motors off", motor_en, 0);
        status_bit("estop: latched in status bit 6", 6, 1);
        check("estop_latched output", estop_latched, 1);
        read_reg(INPUT); check("input shows estop button", v, 2);
        // firmware misbehaves: keeps writing targets and enabling motors
        write_reg(TGT_BASE, 16'd150);
        write_reg(CONTROL, C_EN | C_RUN);
        wait_cycles(20);
        read_reg(POS_BASE); check("estop: still frozen", v, saved);
        check("estop: motors cannot be re-enabled", motor_en, 0);
        // release the button: latch stays
        estop_btn = 0; #1;
        status_bit("released: latch stays set", 6, 1);
        write_reg(CONTROL, C_EN | C_RUN);
        wait_cycles(10);
        read_reg(POS_BASE); check("released but latched: no motion", v, saved);
        // clear while the button is pressed again: not allowed
        estop_btn = 1; #1;
        write_reg(CONTROL, C_CLEAR);
        status_bit("clear with button pressed: latch stays", 6, 1);
        estop_btn = 0; #1;
        // now a proper clear
        write_reg(CONTROL, C_CLEAR);
        status_bit("clear with button released: latch gone", 6, 0);
        read_reg(TGT_BASE); check("clear cancels the old target", v, saved);
        wait_cycles(10);
        read_reg(POS_BASE); check("still no motion (motors off)", v, saved);
        // firmware enables motors again and sends a new target
        write_reg(CONTROL, C_EN | C_RUN);
        write_reg(TGT_BASE, 16'd100);
        wait_cycles(100);
        read_reg(POS_BASE); check("recovered: reaches 100", v, 100);

        // ======== reset ========
        rst = 1; @(posedge clk); #1; rst = 0;
        read_reg(POS_BASE); check("after reset: base", v, 0);
        read_reg(CONTROL);  check("after reset: control", v, 0);
        read_reg(DIV);      check("after reset: divider", v, 16);
        check("after reset: estop latch", estop_latched, 0);

        $display("ARM PERIPHERALS TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("ARM PERIPHERALS TEST PASS"); else $display("ARM PERIPHERALS TEST FAIL");
        $finish;
    end
endmodule
