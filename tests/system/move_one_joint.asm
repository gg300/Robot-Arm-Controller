; First firmware: move the base joint to 30 degrees and wait until it stops.
; Runs on the full system (processor + real peripherals).

.equ TGT_BASE,  448
.equ POS_BASE,  452
.equ STATUS,    456
.equ CONTROL,   457
.equ TIMER_DIV, 460

        MOVI 1
        MOVR X
        ST X, TIMER_DIV     ; one clock cycle per degree (fast simulation)
        ST X, CONTROL       ; bit 0 = motor enable
        MOVI 30
        MOVR X
        ST X, TGT_BASE      ; start moving
WAIT:   LD X, STATUS
        MOV X
        ANDI 1              ; bit 0 = some joint is moving
        BZ DONE
        BR WAIT
DONE:   LD Y, POS_BASE
        HALT
; EXPECT: X=0 Y=30 HALTED=1
