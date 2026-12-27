; Stack: PUSH, POP, CALL, RET, nested calls, and parameters passed on the stack.
; COVERS PUSH, POP, CALL, RET
;
; The stack starts at 1024 and grows down. PUSH writes to SP-1 first.
; There is no instruction to read "SP + 1", so a subroutine takes its parameters like this:
;   caller:  push parameter, CALL
;   callee:  POP (return address) -> save in Y, POP (parameter) -> work -> PUSH result,
;            put return address back with PUSH, RET
;   caller:  POP the result

.equ CP, 511

; ---- last in, first out ----
        MOVI 1
        PUSH
        MOVI 2
        PUSH
        MOVI 3
        PUSH
        POP
        MOVR X
        POP
        MOVR Y
        POP
; EXPECT CP: A=1 X=3 Y=2 SP=1024
        ST X, CP

; ---- PUSH and POP leave the flags alone ----
        MOVI 1
        MOVR Y
        LD X, W_7FFF
        MOV X
        ADD Y
        PUSH
        POP
; EXPECT CP: A=0x8000 FLAGS=NV SP=1024
        ST X, CP

; ---- nested calls: main -> f -> g ----
        MOVI 1
        CALL F
; EXPECT CP: A=116 SP=1024
        ST X, CP

; ---- parameter and result on the stack: double(7) = 14 ----
        MOVI 7
        PUSH
        CALL DBL
        POP
; EXPECT CP: A=14 SP=1024
        ST X, CP
        HALT
; EXPECT: SP=1024 HALTED=1

; f(a) = a + 10 + g(..) + 100, where g adds 5
F:      ADDI 10
        CALL G
        ADDI 100
        RET
G:      ADDI 5
        RET

; DBL: parameter on the stack, result left on the stack
DBL:    POP                 ; A <- return address
        MOVR Y              ; keep it in Y
        POP                 ; A <- parameter
        SHLI 1              ; A <- 2 * parameter
        PUSH                ; result
        MOV Y               ; A <- return address
        PUSH                ; put it back on top
        RET

.org 256
W_7FFF: .word 0x7FFF
