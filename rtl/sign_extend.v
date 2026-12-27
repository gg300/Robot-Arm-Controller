`timescale 1ns/1ps
// Sign extend unit: widens the 9-bit immediate field of an instruction to 16 bits.
//   is_signed = 0 : fill the upper 7 bits with zeros  (zero extend)
//   is_signed = 1 : copy bit 8 into the upper 7 bits  (sign extend)
//
// Design decision: the control unit currently always selects zero extend,
// so immediates are 0..511. To subtract use SUBI instead of ADDI with a negative number.
module sign_extend (
    input  wire [8:0]  imm,
    input  wire        is_signed,
    output wire [15:0] out
);
    assign out = (is_signed && imm[8]) ? {7'b1111111, imm} : {7'b0000000, imm};
endmodule
