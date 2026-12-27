; HALT stops the processor and nothing after it runs. Cycle count: every instruction takes
; 4 cycles, HALT stops after 3 (it never reaches WRITEBACK).
; COVERS NOP, HALT

        NOP
        NOP
        HALT
        MOVI 5              ; never executed
; EXPECT: A=0 PC=3 HALTED=1 ILLEGAL=0 CYCLES=11
