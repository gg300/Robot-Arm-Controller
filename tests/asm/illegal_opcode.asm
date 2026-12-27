; An undefined opcode (0x3F) stops the processor and raises the illegal flag.

        .word 0xFFFF
; EXPECT: HALTED=1 ILLEGAL=1 CYCLES=3
