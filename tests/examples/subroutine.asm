; EXAMPLE 2: a subroutine with parameters on the stack.
;
;     MAX(a, b): returns the larger of two numbers.
;     main computes MAX(12, 7) + MAX(3, 9) = 12 + 9 = 21
;
; Convention (the same one the arm firmware uses):
;   caller: PUSH a, PUSH b, CALL MAX, then POP the result
;   MAX:    POP the return address and keep it in memory, POP b, POP a, compare,
;           PUSH the result, PUSH the return address again, RET
; There is no instruction to read relative to SP, which is why the return address has to be
; taken off the stack first.

        MOVI 12
        PUSH                ; a
        MOVI 7
        PUSH                ; b
        CALL MAX
        POP                 ; result
        MOVR X
        ST X, R1            ; 12

        MOVI 3
        PUSH
        MOVI 9
        PUSH
        CALL MAX
        POP
        MOVR Y
        ST Y, R2            ; 9

        LD X, R1
        MOV X
        ADD Y               ; 12 + 9
        MOVR X
        ST X, SUM
        HALT
; Instructions executed: first call 5 + 18 + 3 = 26, second call 5 + 18 + 3 = 26 (the second MAX takes the
; branch to TAKEB and skips BR), final sum 6 = 58. Cycles to HALT: 57 x 4 + 3 = 231.
; EXPECT: A=21 MEM[256]=12 MEM[257]=9 MEM[258]=21 SP=1024 HALTED=1 CYCLES=231

MAX:    POP
        MOVR Y
        ST Y, RETADDR       ; return address
        POP
        MOVR X
        ST X, PB            ; b
        POP
        MOVR Y
        ST Y, PA            ; a (A still holds a)
        LD X, PB
        CMP X               ; a - b : borrow (C) if a < b
        BC TAKEB
        BR OUT              ; a >= b: the result is a
TAKEB:  MOV X               ; a < b: the result is b
OUT:    PUSH                ; result
        LD Y, RETADDR
        MOV Y
        PUSH                ; return address on top
        RET

.org 256
R1:     .word 0             ; 256
R2:     .word 0             ; 257
SUM:    .word 0             ; 258
RETADDR: .word 0
PA:     .word 0
PB:     .word 0
