; Multiply, divide and modulo, including divide by zero.
; COVERS MUL, DIV, MOD, MULI
;
; MUL: result = low 16 bits, C = 1 if the upper 16 bits of the product are not zero. V unchanged.
; DIV/MOD: unsigned. Division by zero gives result 0 and V = 1, no crash. C unchanged.
; "ANDI 0" is used to clear C and V before the DIV/MOD cases (logic clears C and V).

.equ CP, 511

; ======================= MUL =======================
; 6 * 7 = 42
        MOVI 7
        MOVR Y
        MOVI 6
        MUL Y
; EXPECT CP: A=42 FLAGS=0
        ST X, CP
; 6 * 0 = 0
        MOVI 0
        MOVR Y
        MOVI 6
        MUL Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; 256 * 256 = 0x10000 : low 16 bits are 0, carry because upper half is not 0
        MOVI 256
        MOVR Y
        MOVI 256
        MUL Y
; EXPECT CP: A=0 FLAGS=ZC
        ST X, CP
; 0xFFFF * 0xFFFF = 0xFFFE0001 : low = 1, carry
        LD Y, W_FFFF
        LD X, W_FFFF
        MOV X
        MUL Y
; EXPECT CP: A=1 FLAGS=C
        ST X, CP
; MUL leaves V unchanged: first make V = 1 (0x7FFF + 1), then multiply 6 * 7
        MOVI 1
        MOVR Y
        LD X, W_7FFF
        MOV X
        ADD Y
        MOVI 7
        MOVR Y
        MOVI 6
        MUL Y
; EXPECT CP: A=42 FLAGS=V
        ST X, CP
; MULI
        ANDI 0
        MOVI 6
        MULI 7
; EXPECT CP: A=42 FLAGS=0
        ST X, CP
; 0xFFFF * 2 = 0x1FFFE : low = 0xFFFE (negative), carry
        LD X, W_FFFF
        MOV X
        MULI 2
; EXPECT CP: A=0xFFFE FLAGS=NC
        ST X, CP

; ======================= DIV =======================
; 20 / 6 = 3
        ANDI 0
        MOVI 6
        MOVR Y
        MOVI 20
        DIV Y
; EXPECT CP: A=3 FLAGS=0
        ST X, CP
; 3 / 6 = 0
        ANDI 0
        MOVI 6
        MOVR Y
        MOVI 3
        DIV Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; 20 / 0 : result 0, V set
        ANDI 0
        MOVI 0
        MOVR Y
        MOVI 20
        DIV Y
; EXPECT CP: A=0 FLAGS=ZV
        ST X, CP
; 0xFFFE / 2 = 0x7FFF (unsigned division)
        ANDI 0
        MOVI 2
        MOVR Y
        LD X, W_FFFE
        MOV X
        DIV Y
; EXPECT CP: A=0x7FFF FLAGS=0
        ST X, CP
; DIV leaves C unchanged: set C (0xFFFF + 1), then 20 / 6
        MOVI 1
        MOVR Y
        LD X, W_FFFF
        MOV X
        ADD Y
        MOVI 6
        MOVR Y
        MOVI 20
        DIV Y
; EXPECT CP: A=3 FLAGS=C
        ST X, CP

; ======================= MOD =======================
; 20 mod 6 = 2
        ANDI 0
        MOVI 6
        MOVR Y
        MOVI 20
        MOD Y
; EXPECT CP: A=2 FLAGS=0
        ST X, CP
; 20 mod 5 = 0
        ANDI 0
        MOVI 5
        MOVR Y
        MOVI 20
        MOD Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
; 20 mod 0 : result 0, V set
        ANDI 0
        MOVI 0
        MOVR Y
        MOVI 20
        MOD Y
; EXPECT CP: A=0 FLAGS=ZV
        ST X, CP
; 65535 mod 10 = 5
        ANDI 0
        MOVI 10
        MOVR Y
        LD X, W_FFFF
        MOV X
        MOD Y
; EXPECT CP: A=5 FLAGS=0
        ST X, CP
        HALT

.org 256
W_FFFF: .word 0xFFFF
W_FFFE: .word 0xFFFE
W_7FFF: .word 0x7FFF
