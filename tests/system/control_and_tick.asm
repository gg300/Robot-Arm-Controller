; CONTROL register read-back and the free-running tick counter.
; Two LD instructions in a row read the counter exactly 4 cycles apart (every instruction takes 4).

.equ CONTROL, 457
.equ TICK,    459

        MOVI 29             ; bits 0, 2, 3, 4 = motor enable, run LED, fault LED, buzzer
        MOVR X
        ST X, CONTROL
        LD Y, CONTROL       ; read it back
        LD X, TICK
        LD Y, TICK
        MOV Y
        SUB X               ; A = second reading - first reading
        HALT
; EXPECT: A=4 HALTED=1
