`timescale 1ns/1ps
// 16-bit ALU. Combinational.
// Produces a result and the next value of the flag register {Z,N,C,V}.
// Flags that an operation does not define are passed through from flags_in.
// CMP and TST are SUB and AND whose result the control unit does not store.
module alu (
    input  wire [15:0] a,
    input  wire [15:0] b,
    input  wire [3:0]  op,
    input  wire [3:0]  flags_in,   // {Z,N,C,V}
    output reg  [15:0] result,
    output reg  [3:0]  flags_out
);
    localparam ADD = 4'd0,  SUB = 4'd1,  SHR = 4'd2,  SHL = 4'd3,
               ROR = 4'd4,  ROL = 4'd5,  MOV = 4'd6,  MUL = 4'd7,
               DIV = 4'd8,  MOD = 4'd9,  AND = 4'd10, OR  = 4'd11,
               XOR = 4'd12, NOT = 4'd13, INC = 4'd14, DEC = 4'd15;

    reg        c, v;
    reg [16:0] sum;
    reg [31:0] wide, prod;
    reg [4:0]  sh5;
    reg [3:0]  sh4;
    reg [15:0] bb;

    always @* begin
        c = flags_in[1];
        v = flags_in[0];
        result = 16'd0;
        sum = 17'd0; wide = 32'd0; prod = 32'd0;
        sh5 = b[4:0];
        sh4 = b[3:0];
        bb  = b;

        case (op)
            ADD, INC: begin
                bb  = (op == INC) ? 16'd1 : b;
                sum = {1'b0, a} + {1'b0, bb};
                result = sum[15:0];
                c = sum[16];
                v = (a[15] == bb[15]) && (result[15] != a[15]);
            end
            SUB, DEC: begin
                bb  = (op == DEC) ? 16'd1 : b;
                sum = {1'b0, a} - {1'b0, bb};
                result = sum[15:0];
                c = sum[16];                       // borrow
                v = (a[15] != bb[15]) && (result[15] != a[15]);
            end
            SHR: begin
                wide = {a, 16'd0} >> sh5;
                result = wide[31:16];
                c = (sh5 == 0) ? 1'b0 : wide[15];
            end
            SHL: begin
                wide = {16'd0, a} << sh5;
                result = wide[15:0];
                c = (sh5 == 0) ? 1'b0 : wide[16];
            end
            ROR: begin
                wide = {a, a} >> sh4;
                result = wide[15:0];
                c = (sh4 == 0) ? 1'b0 : result[15];
            end
            ROL: begin
                wide = {a, a} << sh4;
                result = wide[31:16];
                c = (sh4 == 0) ? 1'b0 : result[0];
            end
            MOV: result = b;                       // C, V unchanged
            MUL: begin
                prod = a * b;
                result = prod[15:0];
                c = |prod[31:16];
            end
            DIV: begin
                if (b == 0) begin result = 16'd0; v = 1'b1; end
                else        begin result = a / b;  v = 1'b0; end
            end
            MOD: begin
                if (b == 0) begin result = 16'd0; v = 1'b1; end
                else        begin result = a % b;  v = 1'b0; end
            end
            AND: begin result = a & b; c = 1'b0; v = 1'b0; end
            OR:  begin result = a | b; c = 1'b0; v = 1'b0; end
            XOR: begin result = a ^ b; c = 1'b0; v = 1'b0; end
            NOT: begin result = ~a;    c = 1'b0; v = 1'b0; end
        endcase

        flags_out = {(result == 16'd0), result[15], c, v};
    end
endmodule
