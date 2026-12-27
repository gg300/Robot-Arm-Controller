; Branches: each one taken and not taken, plus a backward loop.
; COVERS BZ, BN, BC, BV, BR
;
; Pattern: set the flag, branch over "MOVI 99". If the branch is taken, A keeps the value
; it had before. If it is not taken, "MOVI 55" runs and A becomes 55.

.equ CP, 511

; ---- BZ ----
        MOVI 0              ; Z set
        BZ T1
        MOVI 99
T1:
; EXPECT CP: A=0
        ST X, CP
        MOVI 1              ; Z clear
        BZ T2
        MOVI 55
T2:
; EXPECT CP: A=55
        ST X, CP

; ---- BN ----
        LD X, W_8000
        MOV X               ; N set
        BN T3
        MOVI 99
T3:
; EXPECT CP: A=0x8000
        ST X, CP
        MOVI 1              ; N clear
        BN T4
        MOVI 55
T4:
; EXPECT CP: A=55
        ST X, CP

; ---- BC ----
        MOVI 1
        MOVR Y
        LD X, W_FFFF
        MOV X
        ADD Y               ; A=0, C set
        BC T5
        MOVI 99
T5:
; EXPECT CP: A=0
        ST X, CP
        ANDI 0              ; clears C and V
        BC T6
        MOVI 55
T6:
; EXPECT CP: A=55
        ST X, CP

; ---- BV ----
        MOVI 1
        MOVR Y
        LD X, W_7FFF
        MOV X
        ADD Y               ; A=0x8000, V set
        BV T7
        MOVI 99
T7:
; EXPECT CP: A=0x8000
        ST X, CP
        ANDI 0
        BV T8
        MOVI 55
T8:
; EXPECT CP: A=55
        ST X, CP

; ---- BR (always) ----
        MOVI 1
        BR T9
        MOVI 99
T9:
; EXPECT CP: A=1
        ST X, CP

; ---- backward loop: X = 5 + 4 + 3 + 2 + 1 = 15 ----
        MOVI 0
        MOVR X              ; sum = 0
        MOVI 5
        MOVR Y              ; counter = 5
LOOP:   MOV X
        ADD Y
        MOVR X              ; sum = sum + counter
        MOV Y
        SUBI 1
        MOVR Y              ; counter = counter - 1
        BZ DONE
        BR LOOP
DONE:   HALT
; EXPECT: X=15 Y=0 HALTED=1

.org 256
W_8000: .word 0x8000
W_FFFF: .word 0xFFFF
W_7FFF: .word 0x7FFF
