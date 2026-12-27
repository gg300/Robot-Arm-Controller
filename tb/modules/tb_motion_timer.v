`timescale 1ns/1ps
// Self-checking testbench for motion_timer.v (tick counter and motion tick divider)
module tb_motion_timer;
    reg         clk = 0, rst = 1;
    reg         div_we = 0;
    reg  [15:0] div_wdata = 0;
    wire [15:0] div, tick_count;
    wire        motion_tick;
    integer pass = 0, fail = 0;
    integer i, ticks;

    motion_timer dut (.clk(clk), .rst(rst), .div_we(div_we), .div_wdata(div_wdata),
                      .div(div), .tick_count(tick_count), .motion_tick(motion_tick));

    always #5 clk = ~clk;

    task check(input [255:0] name, input [15:0] got, input [15:0] expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin fail = fail + 1; $display("FAIL %0s: got %0d expected %0d", name, got, expected); end
        end
    endtask

    task set_div(input [15:0] value);
        begin
            div_wdata = value; div_we = 1; @(posedge clk); #1; div_we = 0;
        end
    endtask

    // count the motion ticks seen during n clock cycles
    task count_ticks(input integer n);
        begin
            ticks = 0;
            for (i = 0; i < n; i = i + 1) begin
                @(posedge clk);
                if (motion_tick) ticks = ticks + 1;   // sampled just before the edge updates it
                #1;
            end
        end
    endtask

    initial begin
        repeat (2) @(posedge clk); #1;
        check("reset: tick_count", tick_count, 0);
        check("reset: div default", div, 16);
        rst = 0;

        // free-running counter: +1 per clock cycle
        @(posedge clk); #1;
        check("count after 1 cycle", tick_count, 1);
        repeat (9) @(posedge clk); #1;
        check("count after 10 cycles", tick_count, 10);

        // divider 4: exactly one tick every 4 cycles
        set_div(4);
        count_ticks(40);
        check("div 4: ticks in 40 cycles", ticks, 10);

        // divider 16 (the reset value) -> 40 cycles give 2 ticks (cycles 16 and 32 after the last tick)
        set_div(16);
        count_ticks(64);
        check("div 16: ticks in 64 cycles", ticks, 4);

        // divider 1 and 0 : a tick every cycle
        set_div(1);
        count_ticks(20);
        check("div 1: ticks in 20 cycles", ticks, 20);
        set_div(0);
        count_ticks(20);
        check("div 0 behaves like 1", ticks, 20);

        // divider can be changed while counting without missing a tick forever
        set_div(1000);
        repeat (10) @(posedge clk);
        set_div(3);
        count_ticks(30);
        check("div changed on the fly: ticks in 30 cycles", ticks, 10);

        // counter wraps around after 65535
        rst = 1; @(posedge clk); #1; rst = 0;
        repeat (65535) @(posedge clk);
        #1; check("counter at 65535", tick_count, 65535);
        @(posedge clk); #1;
        check("counter wraps to 0", tick_count, 0);

        // reset clears everything again
        set_div(7);
        rst = 1; @(posedge clk); #1; rst = 0;
        check("second reset: div back to 16", div, 16);
        check("second reset: counter", tick_count, 0);

        $display("MOTION TIMER TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("MOTION TIMER TEST PASS"); else $display("MOTION TIMER TEST FAIL");
        $finish;
    end
endmodule
