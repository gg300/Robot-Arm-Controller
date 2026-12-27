; Only ALU instructions may change the flags. Loads, stores, stack operations, MOVR,
; NOP and branches must leave them alone.
; COVERS NOP, LD, ST, LDI, STI, PUSH, POP, MOVR, BR
;
; Setup: A = 0x7FFF and the flags are exactly V (from DEC of 0x8000).

.equ CP, 511
.equ OUT, 300

        MOVI OUT
        MOVR X              ; X = pointer to OUT
        MOVI 1
        SHLI 15             ; A = 0x8000
        DEC                 ; A = 0x7FFF, flags = V
        LD Y, W_1234        ; load
        ST Y, OUT2          ; store
        STI X               ; indirect store: mem[300] <- 0x7FFF
        PUSH
        POP
        MOVR Y              ; Y <- 0x7FFF
        NOP
        BR NEXT
        MOVI 5              ; skipped
NEXT:   LDI X               ; indirect load: A <- mem[300]
; EXPECT CP: A=0x7FFF Y=0x7FFF FLAGS=V SP=1024
        ST X, CP
        HALT
; EXPECT: HALTED=1 MEM[300]=0x7FFF MEM[257]=0x1234

.org 256
W_1234: .word 0x1234
OUT2:   .word 0
.org 300
OUTW:   .word 0
