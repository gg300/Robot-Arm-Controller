; Load and store: direct and indirect, and the edges of the memory map.
; COVERS LD, ST, LDI, STI
;
; LD r, addr : r <- mem[addr]            ST r, addr : mem[addr] <- r
; LDI r      : A <- mem[r]               STI r      : mem[r] <- A     (r holds the address)

.equ CP, 511

; direct load and store
        LD X, D0
        LD Y, D1
        ST Y, OUT0
        ST X, OUT1
; EXPECT CP: X=0x1234 Y=0xBEEF
        ST X, CP

; indirect load through X, then through Y
        MOVI D0
        MOVR X
        LDI X
; EXPECT CP: A=0x1234
        ST X, CP
        MOVI D1
        MOVR Y
        LDI Y
; EXPECT CP: A=0xBEEF
        ST X, CP

; indirect store through Y
        MOVI OUT2
        MOVR Y
        MOVI 119
        STI Y

; last word of the data area (447)
        MOVI 85
        MOVR X
        ST X, 447
        LD Y, 447
; EXPECT CP: Y=0x55
        ST X, CP

; indirect access to the stack area (address 600 is above the 9-bit direct limit)
        MOVI 300
        ADDI 300
        MOVR X
        MOVI 99
        STI X
        MOVI 0
        LDI X
; EXPECT CP: A=99 X=600
        ST X, CP

; reading a peripheral address: the testbench peripheral returns 0x7000 + offset
        LD X, 452
; EXPECT CP: X=0x7004
        ST X, CP
        HALT
; EXPECT: MEM[258]=0xBEEF MEM[259]=0x1234 MEM[260]=0x77 MEM[447]=0x55 MEM[600]=99 HALTED=1

.org 256
D0:   .word 0x1234     ; 256
D1:   .word 0xBEEF     ; 257
OUT0: .word 0          ; 258
OUT1: .word 0          ; 259
OUT2: .word 0          ; 260
