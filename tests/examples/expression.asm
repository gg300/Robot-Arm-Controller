; EXAMPLE 1: a simple expression, no calls and no stack.
;
;     result = (a + b) * c - d / e          with a=7, b=5, c=3, d=20, e=4
;            = (12) * 3 - 5 = 31
;
; The processor has one accumulator A, so each step is: load operands, one ALU instruction,
; keep the partial result in memory.

        LD X, VA
        LD Y, VB
        MOV X               ; A = a
        ADD Y               ; A = a + b = 12
        LD Y, VC
        MUL Y               ; A = (a + b) * c = 36
        MOVR X
        ST X, TEMP          ; keep 36
        LD Y, VE
        LD X, VD
        MOV X               ; A = d
        DIV Y               ; A = d / e = 5
        MOVR Y              ; Y = 5
        LD X, TEMP
        MOV X               ; A = 36
        SUB Y               ; A = 36 - 5 = 31
        MOVR X
        ST X, RESULT
        HALT
; 19 instructions executed (HALT included): 18 x 4 cycles + 3 cycles to reach HALT = 75
; EXPECT: A=31 X=31 MEM[261]=31 SP=1024 HALTED=1 CYCLES=75

.org 256
VA:     .word 7
VB:     .word 5
VC:     .word 3
VD:     .word 20
VE:     .word 4
RESULT: .word 0             ; 261
TEMP:   .word 0             ; 262
