`timescale 1ns/1ps
// Self-checking testbench for memory.v (RAM + address decoding) and sign_extend.v
module tb_memory;
    reg         clk = 0;
    reg  [9:0]  addr = 0;
    reg         we = 0;
    reg  [15:0] wdata = 0;
    wire [15:0] rdata;
    wire [5:0]  periph_addr;
    wire        periph_we;
    wire [15:0] periph_wdata;
    reg  [15:0] periph_rdata = 16'hBEEF;
    integer pass = 0, fail = 0;

    memory dut (.clk(clk), .addr(addr), .we(we), .wdata(wdata), .rdata(rdata),
                .periph_addr(periph_addr), .periph_we(periph_we),
                .periph_wdata(periph_wdata), .periph_rdata(periph_rdata));

    // sign extend unit test wires
    reg  [8:0]  imm = 0;
    reg         sgn = 0;
    wire [15:0] ext;
    sign_extend se (.imm(imm), .is_signed(sgn), .out(ext));

    always #5 clk = ~clk;

    task check(input [255:0] name, input [15:0] got, input [15:0] expected);
        begin
            if (got === expected) pass = pass + 1;
            else begin
                fail = fail + 1;
                $display("FAIL %0s: got %h expected %h", name, got, expected);
            end
        end
    endtask

    // write one word and wait for the clock edge
    task write_word(input [9:0] a, input [15:0] d);
        begin
            addr = a; wdata = d; we = 1;
            @(posedge clk); #1;
            we = 0;
        end
    endtask

    initial begin
        // ---- RAM ----
        write_word(10'd0,   16'h1111);
        write_word(10'd255, 16'h2222);
        write_word(10'd256, 16'h3333);
        write_word(10'd447, 16'h4444);   // last RAM word before peripherals
        write_word(10'd512, 16'h5555);   // first RAM word after peripherals
        write_word(10'd1023,16'h6666);
        addr = 0;    #1; check("ram 0",    rdata, 16'h1111);
        addr = 255;  #1; check("ram 255",  rdata, 16'h2222);
        addr = 256;  #1; check("ram 256",  rdata, 16'h3333);
        addr = 447;  #1; check("ram 447",  rdata, 16'h4444);
        addr = 512;  #1; check("ram 512",  rdata, 16'h5555);
        addr = 1023; #1; check("ram 1023", rdata, 16'h6666);
        addr = 5;    #1; check("ram unwritten is 0", rdata, 16'h0000);

        // ---- address decoding: peripheral range 448..511 ----
        addr = 447; we = 1; #1; check("447 not periph we", periph_we, 0); we = 0;
        addr = 448; we = 1; wdata = 16'hABCD; #1;
        check("448 periph we",   periph_we, 1);
        check("448 periph addr", periph_addr, 0);
        check("448 periph data", periph_wdata, 16'hABCD);
        we = 0;
        addr = 511; we = 1; #1;
        check("511 periph we",   periph_we, 1);
        check("511 periph addr", periph_addr, 63);
        we = 0;
        addr = 512; we = 1; #1; check("512 not periph we", periph_we, 0); we = 0;

        // peripheral reads come from the peripheral bus, not the RAM
        addr = 450; #1; check("periph read", rdata, 16'hBEEF);

        // a write to the peripheral range must not change RAM
        write_word(10'd460, 16'h9999);
        periph_rdata = 16'h0000;
        addr = 460; #1; check("periph write not in ram", rdata, 16'h0000);

        // ---- sign extend ----
        imm = 9'h0AB; sgn = 0; #1; check("zext positive", ext, 16'h00AB);
        imm = 9'h1AB; sgn = 0; #1; check("zext top bit",  ext, 16'h01AB);
        imm = 9'h0AB; sgn = 1; #1; check("sext positive", ext, 16'h00AB);
        imm = 9'h1FF; sgn = 1; #1; check("sext -1",       ext, 16'hFFFF);
        imm = 9'h100; sgn = 1; #1; check("sext -256",     ext, 16'hFF00);

        $display("MEMORY TEST: %0d passed, %0d failed", pass, fail);
        if (fail == 0) $display("MEMORY TEST PASS"); else $display("MEMORY TEST FAIL");
        $finish;
    end
endmodule
