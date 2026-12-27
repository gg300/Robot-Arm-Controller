; Shifts and rotates: results, carry flag, shift amounts 0, 1, 4, 16 and more than 16.
; COVERS SHR, SHL, ROR, ROL, SHRI, SHLI
;
; For the register forms the shift amount is in Y and the value to shift is in A.
; SHR/SHL use 5 bits of the amount (16 or more gives 0). ROR/ROL use the low 4 bits.
; Carry = last bit shifted out (rotates: the bit that wrapped around). Amount 0 gives C=0.

.equ CP, 511

; ======================= SHR =======================
; 3 >> 1 = 1, bit shifted out was 1
        MOVI 1
        MOVR Y
        MOVI 3
        SHR Y
; EXPECT CP: A=1 FLAGS=C
        ST X, CP
; 0x8001 >> 0 = unchanged, C = 0
        MOVI 0
        MOVR Y
        LD X, W_8001
        MOV X
        SHR Y
; EXPECT CP: A=0x8001 FLAGS=N
        ST X, CP
; 0xF0 >> 4 = 0x0F
        MOVI 4
        MOVR Y
        MOVI 240
        SHR Y
; EXPECT CP: A=0x0F FLAGS=0
        ST X, CP
; 0x8000 >> 16 = 0, carry = bit 15
        MOVI 16
        MOVR Y
        LD X, W_8000
        MOV X
        SHR Y
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
; 0xFFFF >> 17 = 0, carry 0
        MOVI 17
        MOVR Y
        LD X, W_FFFF
        MOV X
        SHR Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP

; ======================= SHL =======================
; 0x4001 << 1 = 0x8002, nothing shifted out
        MOVI 1
        MOVR Y
        LD X, W_4001
        MOV X
        SHL Y
; EXPECT CP: A=0x8002 FLAGS=N
        ST X, CP
; 0x8000 << 1 = 0, bit 15 shifted out
        MOVI 1
        MOVR Y
        LD X, W_8000
        MOV X
        SHL Y
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
; shift by 0
        MOVI 0
        MOVR Y
        LD X, W_1234
        MOV X
        SHL Y
; EXPECT CP: A=0x1234 FLAGS=0
        ST X, CP
; 0x0123 << 4 = 0x1230
        MOVI 4
        MOVR Y
        MOVI 291
        SHL Y
; EXPECT CP: A=0x1230 FLAGS=0
        ST X, CP
; 1 << 16 = 0, carry = old bit 0
        MOVI 16
        MOVR Y
        MOVI 1
        SHL Y
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
; 0xFFFF << 20 = 0, carry 0
        MOVI 20
        MOVR Y
        LD X, W_FFFF
        MOV X
        SHL Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP

; ======================= ROR =======================
; 1 ror 1 = 0x8000, wrapped bit was 1
        MOVI 1
        MOVR Y
        MOVI 1
        ROR Y
; EXPECT CP: A=0x8000 FLAGS=NC
        ST X, CP
; 0x1234 ror 4 = 0x4123
        MOVI 4
        MOVR Y
        LD X, W_1234
        MOV X
        ROR Y
; EXPECT CP: A=0x4123 FLAGS=0
        ST X, CP
; ror by 0 : unchanged
        MOVI 0
        MOVR Y
        LD X, W_1234
        MOV X
        ROR Y
; EXPECT CP: A=0x1234 FLAGS=0
        ST X, CP
; ror by 16 uses only the low 4 bits (0), so unchanged
        MOVI 16
        MOVR Y
        LD X, W_1234
        MOV X
        ROR Y
; EXPECT CP: A=0x1234 FLAGS=0
        ST X, CP

; ======================= ROL =======================
; 0x8000 rol 1 = 1, wrapped bit was 1
        MOVI 1
        MOVR Y
        LD X, W_8000
        MOV X
        ROL Y
; EXPECT CP: A=1 FLAGS=C
        ST X, CP
; 0x1234 rol 4 = 0x2341
        MOVI 4
        MOVR Y
        LD X, W_1234
        MOV X
        ROL Y
; EXPECT CP: A=0x2341 FLAGS=C
        ST X, CP
; 0 rol 3 = 0
        MOVI 3
        MOVR Y
        MOVI 0
        ROL Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP

; ======================= immediate forms =======================
        MOVI 3
        SHRI 1
; EXPECT CP: A=1 FLAGS=C
        ST X, CP
        MOVI 240
        SHRI 4
; EXPECT CP: A=0x0F FLAGS=0
        ST X, CP
        MOVI 5
        SHRI 0
; EXPECT CP: A=5 FLAGS=0
        ST X, CP
        MOVI 291
        SHLI 4
; EXPECT CP: A=0x1230 FLAGS=0
        ST X, CP
        MOVI 1
        SHLI 15
; EXPECT CP: A=0x8000 FLAGS=N
        ST X, CP
        HALT

.org 256
W_FFFF: .word 0xFFFF
W_8000: .word 0x8000
W_8001: .word 0x8001
W_4001: .word 0x4001
W_1234: .word 0x1234
