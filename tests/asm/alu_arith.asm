; Arithmetic instructions: result and flags (Z N C V), including edge cases.
; COVERS ADD, SUB, INC, DEC, CMP, ADDI, SUBI, CMPI
;
; Each case loads its operands, runs ONE instruction under test, then writes to the
; test port (CP) so the testbench prints A and the flags at that moment.
; Expected values are calculated by hand.  FLAGS letters: Z N C V   (0 = none set)
; For SUB and CMP the carry flag C means "borrow" (A < B unsigned).

.equ CP, 511

; ======================= ADD =======================
; 3 + 4 = 7
        MOVI 4
        MOVR Y
        MOVI 3
        ADD Y
; EXPECT CP: A=7 FLAGS=0
        ST X, CP
; 0 + 0 = 0 : zero flag
        MOVI 0
        MOVR Y
        MOVI 0
        ADD Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; 0xFFFF + 1 = 0 : carry out, zero
        MOVI 1
        MOVR Y
        LD X, W_FFFF
        MOV X
        ADD Y
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
; 0x7FFF + 1 = 0x8000 : signed overflow, negative
        MOVI 1
        MOVR Y
        LD X, W_7FFF
        MOV X
        ADD Y
; EXPECT CP: A=0x8000 FLAGS=NV
        ST X, CP
; 0x8000 + 0x8000 = 0 : carry, overflow, zero
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; EXPECT CP: A=0 FLAGS=ZCV
        ST X, CP
; 1 + 0xFFFE = 0xFFFF : negative, no carry
        LD Y, W_FFFE
        MOVI 1
        ADD Y
; EXPECT CP: A=0xFFFF FLAGS=N
        ST X, CP

; ======================= SUB =======================
; 9 - 4 = 5
        MOVI 4
        MOVR Y
        MOVI 9
        SUB Y
; EXPECT CP: A=5 FLAGS=0
        ST X, CP
; 5 - 5 = 0
        MOVI 5
        MOVR Y
        MOVI 5
        SUB Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; 3 - 5 = 0xFFFE : borrow (C), negative
        MOVI 5
        MOVR Y
        MOVI 3
        SUB Y
; EXPECT CP: A=0xFFFE FLAGS=NC
        ST X, CP
; 0x8000 - 1 = 0x7FFF : signed overflow
        MOVI 1
        MOVR Y
        LD X, W_8000
        MOV X
        SUB Y
; EXPECT CP: A=0x7FFF FLAGS=V
        ST X, CP
; 0x7FFF - 0xFFFF = 0x8000 : borrow, negative, overflow
        LD Y, W_FFFF
        LD X, W_7FFF
        MOV X
        SUB Y
; EXPECT CP: A=0x8000 FLAGS=NCV
        ST X, CP

; ======================= INC / DEC =======================
        MOVI 9
        INC
; EXPECT CP: A=10 FLAGS=0
        ST X, CP
        LD X, W_FFFF
        MOV X
        INC
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
        LD X, W_7FFF
        MOV X
        INC
; EXPECT CP: A=0x8000 FLAGS=NV
        ST X, CP
        MOVI 10
        DEC
; EXPECT CP: A=9 FLAGS=0
        ST X, CP
        MOVI 1
        DEC
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
        MOVI 0
        DEC
; EXPECT CP: A=0xFFFF FLAGS=NC
        ST X, CP
        LD X, W_8000
        MOV X
        DEC
; EXPECT CP: A=0x7FFF FLAGS=V
        ST X, CP

; ======================= CMP (flags only, A unchanged) =======================
        MOVI 5
        MOVR Y
        MOVI 5
        CMP Y
; EXPECT CP: A=5 FLAGS=Z
        ST X, CP
        MOVI 5
        MOVR Y
        MOVI 3
        CMP Y
; EXPECT CP: A=3 FLAGS=NC
        ST X, CP
        MOVI 3
        MOVR Y
        MOVI 5
        CMP Y
; EXPECT CP: A=5 FLAGS=0
        ST X, CP

; ======================= immediate forms =======================
        MOVI 5
        ADDI 3
; EXPECT CP: A=8 FLAGS=0
        ST X, CP
        MOVI 511
        ADDI 511
; EXPECT CP: A=1022 FLAGS=0
        ST X, CP
        LD X, W_FFFF
        MOV X
        ADDI 1
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
        MOVI 5
        SUBI 1
; EXPECT CP: A=4 FLAGS=0
        ST X, CP
        MOVI 0
        SUBI 1
; EXPECT CP: A=0xFFFF FLAGS=NC
        ST X, CP
        MOVI 7
        CMPI 7
; EXPECT CP: A=7 FLAGS=Z
        ST X, CP
        MOVI 7
        CMPI 9
; EXPECT CP: A=7 FLAGS=NC
        ST X, CP
        HALT

.org 256
W_FFFF: .word 0xFFFF
W_FFFE: .word 0xFFFE
W_7FFF: .word 0x7FFF
W_8000: .word 0x8000
