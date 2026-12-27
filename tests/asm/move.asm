; Register transfer instructions.
; COVERS MOV, MOVR, MOVI
;
; MOV r  : A <- X or Y   (sets Z and N, keeps C and V)
; MOVI n : A <- n        (sets Z and N, keeps C and V)
; MOVR r : X or Y <- A   (changes no flags)

.equ CP, 511

; MOV X
        LD X, W_1234
        MOV X
; EXPECT CP: A=0x1234 FLAGS=0
        ST X, CP
; MOV Y with a zero value sets Z
        MOVI 0
        MOVR Y
        MOVI 7
        MOV Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; MOV Y with a negative value sets N
        LD Y, W_8000
        MOV Y
; EXPECT CP: A=0x8000 FLAGS=N
        ST X, CP
; MOVI limits
        MOVI 0
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
        MOVI 511
; EXPECT CP: A=511 FLAGS=0
        ST X, CP

; MOVI keeps the carry flag: 0xFFFF + 1 sets Z and C, then MOVI 5 clears only Z
        MOVI 1
        MOVR Y
        LD X, W_FFFF
        MOV X
        ADD Y
        MOVI 5
; EXPECT CP: A=5 FLAGS=C
        ST X, CP
; MOVI keeps the overflow flag: 0x7FFF + 1 sets N and V, then MOVI 5 clears only N
        MOVI 1
        MOVR Y
        LD X, W_7FFF
        MOV X
        ADD Y
        MOVI 5
; EXPECT CP: A=5 FLAGS=V
        ST X, CP

; MOVR changes no flags: A = 0 with flags Z and C, copy A to Y (Y was 1, becomes 0)
        MOVI 1
        MOVR Y
        LD X, W_FFFF
        MOV X
        ADD Y
        MOVR Y
; EXPECT CP: A=0 Y=0 FLAGS=ZC
        ST X, CP

; MOVR to X and to Y
        MOVI 77
        MOVR X
        MOVI 88
        MOVR Y
; EXPECT CP: A=88 X=77 Y=88
        ST X, CP
        HALT
; EXPECT: A=88 X=77 Y=88 HALTED=1

.org 256
W_1234: .word 0x1234
W_8000: .word 0x8000
W_FFFF: .word 0xFFFF
W_7FFF: .word 0x7FFF
