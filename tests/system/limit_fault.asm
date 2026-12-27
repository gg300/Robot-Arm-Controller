; The firmware sends a target beyond the end of the elbow joint (200 > 180).
; The hardware limit switch latches, the joint stops at 180 and STATUS bit 3 is set.
; (The firmware's own range check, written later, would normally prevent this.)

.equ POS_ELBOW, 454
.equ TGT_ELBOW, 450
.equ STATUS,    456
.equ CONTROL,   457
.equ TIMER_DIV, 460

        MOVI 1
        MOVR X
        ST X, TIMER_DIV
        ST X, CONTROL
        MOVI 200
        MOVR X
        ST X, TGT_ELBOW
WAIT:   LD X, STATUS
        MOV X
        ANDI 1
        BZ DONE
        BR WAIT
DONE:   LD X, STATUS        ; X = status: only the elbow limit bit (bit 3 = 8)
        LD Y, POS_ELBOW
        HALT
; EXPECT: X=8 Y=180 HALTED=1
