; Logic instructions: result, Z and N flags, and C and V being cleared.
; COVERS AND, OR, XOR, NOT, TST, ANDI, ORI, XORI, TSTI
;
; Before every case the "dirty" sequence (0x8000 + 0x8000) sets C and V, so each
; case also proves that the logic instruction clears C and V.

.equ CP, 511

; ======================= AND =======================
; dirty: A=0, flags ZCV
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; 0xF0F0 and 0xFF00 = 0xF000
        LD Y, W_FF00
        LD X, W_F0F0
        MOV X
        AND Y
; EXPECT CP: A=0xF000 FLAGS=N
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; 0x0F0F and 0xF0F0 = 0
        LD Y, W_F0F0
        LD X, W_0F0F
        MOV X
        AND Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP

; ======================= OR =======================
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; 0x00F0 or 0x0F00 = 0x0FF0
        LD Y, W_0F00
        MOVI 240
        OR Y
; EXPECT CP: A=0x0FF0 FLAGS=0
        ST X, CP

; ======================= XOR =======================
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; x xor x = 0
        LD Y, W_ABCD
        LD X, W_ABCD
        MOV X
        XOR Y
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
; 0xFF xor 0x0F = 0xF0
        MOVI 255
        MOVR Y
        MOVI 15
        XOR Y
; EXPECT CP: A=0xF0 FLAGS=0
        ST X, CP

; ======================= NOT =======================
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        LD X, W_0F0F
        MOV X
        NOT
; EXPECT CP: A=0xF0F0 FLAGS=N
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        LD X, W_FFFF
        MOV X
        NOT
; EXPECT CP: A=0 FLAGS=Z
        ST X, CP

; ======================= TST (flags only, A unchanged) =======================
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        LD Y, W_FF00
        LD X, W_F0F0
        MOV X
        TST Y
; EXPECT CP: A=0xF0F0 FLAGS=N
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        LD Y, W_0F0F
        LD X, W_F0F0
        MOV X
        TST Y
; EXPECT CP: A=0xF0F0 FLAGS=Z
        ST X, CP

; ======================= immediate forms =======================
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        MOVI 511
        ANDI 240
; EXPECT CP: A=0xF0 FLAGS=0
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        MOVI 240
        ORI 15
; EXPECT CP: A=0xFF FLAGS=0
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        MOVI 255
        XORI 511
; EXPECT CP: A=0x100 FLAGS=0
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        MOVI 5
        TSTI 2
; EXPECT CP: A=5 FLAGS=Z
        ST X, CP
        LD Y, W_8000
        LD X, W_8000
        MOV X
        ADD Y
        MOVI 5
        TSTI 4
; EXPECT CP: A=5 FLAGS=0
        ST X, CP
        HALT

.org 256
W_8000: .word 0x8000
W_FFFF: .word 0xFFFF
W_F0F0: .word 0xF0F0
W_0F0F: .word 0x0F0F
W_FF00: .word 0xFF00
W_0F00: .word 0x0F00
W_ABCD: .word 0xABCD
