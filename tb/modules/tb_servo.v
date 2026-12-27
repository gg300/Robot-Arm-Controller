`timescale 1ns/1ps
// Self-checking testbench for servo.v (one joint)
module tb_servo;
    reg         clk = 0, rst = 1;
    reg         we = 0;
    reg  [15:0] wdata = 0;
    reg         motion_tick = 0, enable = 1, clear_fault = 0;
    reg  [15:0] safe_min = 0, safe_max = 180;
    wire [15:0] target, pos;
    wire        limit, moving;
    integer pass = 0, fail = 0;
    integer i;

    servo dut (.clk(clk), .rst(rst), .we(we), .wdata(wdata), .motion_tick(motion_tick),
               .enable(enable), .clear_fault(clear_fault), .safe_min(safe_min), .safe_max(safe_max),
               .target(target), .pos(pos), .limit(limit), .moving(moving));

    always #5 clk = ~clk;

    task check(input [255:0] name, input [15:0] got, input [15:0] expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin fail = fail + 1; $display("FAIL %0s: got %0d expected %0d", name, got, expected); end
        end
    endtask

    task write_target(input [15:0] value);
        begin
            wdata = value; we = 1; @(posedge clk); #1; we = 0;
        end
    endtask

    // give n motion ticks (one per clock cycle)
    task tick(input integer n);
        begin
            motion_tick = 1;
            for (i = 0; i < n; i = i + 1) begin @(posedge clk); #1; end
            motion_tick = 0;
        end
    endtask

    task do_clear;
        begin clear_fault = 1; @(posedge clk); #1; clear_fault = 0; end
    endtask

    initial begin
        repeat (2) @(posedge clk); #1; rst = 0;
        check("reset: position", pos, 0);
        check("reset: target", target, 0);
        check("reset: limit", limit, 0);
        check("reset: not moving", moving, 0);

        // ---- moves exactly one degree per tick ----
        write_target(10);
        check("target stored", target, 10);
        check("moving after new target", moving, 1);
        tick(1); check("after 1 tick", pos, 1);
        tick(4); check("after 5 ticks", pos, 5);
        tick(5); check("after 10 ticks: at target", pos, 10);
        check("not moving at target", moving, 0);
        tick(5); check("stays at target", pos, 10);

        // ---- no motion without a tick ----
        write_target(20);
        repeat (10) begin @(posedge clk); #1; end
        check("no tick, no motion", pos, 10);

        // ---- moving down ----
        write_target(7);
        tick(3); check("down 3", pos, 7);

        // ---- frozen when enable drops, continues when it returns ----
        write_target(30);
        tick(4); check("before freeze", pos, 11);
        enable = 0; #1;
        check("disabled: not moving", moving, 0);
        tick(6); check("frozen while disabled", pos, 11);
        enable = 1;
        tick(2); check("continues after enable", pos, 13);

        // ---- limit: target above 180 ----
        write_target(16'd0);  tick(13);
        write_target(16'd170); tick(170);
        check("at 170", pos, 170);
        write_target(16'd200);
        tick(10); check("stops at 180", pos, 180);
        tick(1);
        check("limit latched", limit, 1);
        check("limit: not moving", moving, 0);
        tick(5); check("stays at 180", pos, 180);

        // ---- limit stays latched; a new target does not move it ----
        write_target(100);
        tick(5); check("latched: no motion", pos, 180);
        check("latched: still set", limit, 1);

        // ---- clear fault: limit released, target set to current position ----
        do_clear;
        check("cleared: limit", limit, 0);
        check("cleared: target = position", target, 180);
        check("cleared: not moving", moving, 0);
        write_target(150);
        tick(30); check("moves again after clear", pos, 150);

        // ---- limit: negative target (bit 15 set) means below 0 ----
        write_target(0); tick(150);
        check("back at 0", pos, 0);
        write_target(16'hFFFB);           // -5
        tick(3);
        check("negative target: stays at 0", pos, 0);
        check("negative target: limit", limit, 1);
        do_clear;

        // ---- configurable safe range ----
        safe_max = 100;
        write_target(150);
        tick(120); check("safe_max: stops at 100", pos, 100);
        check("safe_max: limit", limit, 1);
        do_clear;
        safe_max = 180; safe_min = 20;
        write_target(10);
        tick(100);
        check("safe_min: stops at 20", pos, 20);
        check("safe_min: limit", limit, 1);
        do_clear;
        safe_min = 0;

        // ---- writing the same position is not a move ----
        write_target(20);
        check("target = position: not moving", moving, 0);

        // ---- reset clears everything ----
        write_target(90); tick(5);
        rst = 1; @(posedge clk); #1; rst = 0;
        check("after reset: position", pos, 0);
        check("after reset: target", target, 0);
        check("after reset: limit", limit, 0);

        $display("SERVO TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("SERVO TEST PASS"); else $display("SERVO TEST FAIL");
        $finish;
    end
endmodule
