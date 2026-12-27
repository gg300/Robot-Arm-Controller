; =====================================================================
;  Robot arm firmware
; =====================================================================
;  What it does
;    1. Setup: set the motion speed and the hardware safe range, enable the motors.
;    2. Move to the HOME pose, then wait for the start button.
;    3. Walk through the waypoint table. Each entry is 5 words:
;           base, shoulder, elbow, gripper, pause
;       The table ends with the marker word 0xFFFF.
;       For every entry the subroutine MOVE_TO checks the four angles against the software safe
;       range, writes the targets, waits until no joint is moving, then waits for the pause.
;    4. At the end go HOME again. If LOOP_FLAG is not 0 start the table again, otherwise stop.
;    5. Fault (emergency stop or limit switch): stop sending targets, light the fault LED, sound
;       the buzzer, and wait for (a) the emergency stop button to be released and (b) the start
;       button as acknowledgement. Then clear the fault, go HOME and run the table from the
;       beginning (never from the middle of a move).
;    6. A waypoint outside the software safe range is rejected before any target is written.
;
;  MOVE_TO(entry address)  parameter on the stack, result on the stack
;    result 0 = done, 1 = fault, 2 = rejected (unsafe angle)
;    The caller pushes the entry address, calls MOVE_TO and pops the result.
;    Because there is no instruction to read relative to SP, MOVE_TO pops the return address
;    first, keeps it in memory, pops the parameter, and at the end pushes the result followed by
;    the return address again.
;
;  Registers: A accumulator, X and Y are scratch. Variables live in memory (V_ ...).
;  Pause unit: 1 pause unit = 16 clock cycles (tick counter counts).
; =====================================================================

; ---------------- peripheral registers ----------------
.equ TGT_BASE,   448
.equ STATUS,     456
.equ CONTROL,    457
.equ INPUT,      458
.equ TICK,       459
.equ TIMER_DIV,  460
.equ SAFE_MIN,   461
.equ SAFE_MAX,   462
.equ SIM_PROGRESS, 509        ; testbench only: finished move (0 = home, n = waypoint n)
.equ SIM_RESULT, 510          ; testbench only: 1 completed, 2 rejected

; STATUS: bit 0 moving, bits 1..4 limit switches, bit 6 emergency stop latched
.equ FAULT_MASK, 0x5E
; CONTROL: bit 0 motors on, bit 1 clear fault, bit 2 run LED, bit 3 fault LED, bit 4 buzzer
.equ C_MOTORS,   1
.equ C_CLEAR,    2
.equ C_RUN,      5
.equ C_FAULT,    24

; ---------------- data area (words 256..447) ----------------
.equ LOOP_FLAG,  256          ; 0 = stop after one pass, otherwise run again
.equ D_DIV,      257          ; clock cycles per degree
.equ HW_MIN,     258          ; hardware safe range (written to the peripheral)
.equ HW_MAX,     259
.equ SW_MIN,     260          ; software safe range (checked before every move)
.equ SW_MAX,     261
.equ V_PTR,      262          ; working variables
.equ V_ENTRY,    263
.equ V_DST,      264
.equ V_RET,      265
.equ V_CNT,      266
.equ V_TBL,      267
.equ V_T0,       268
.equ V_LIM,      269
.equ V_IDX,      270
.equ HOME,       272          ; 5 words
.equ TABLE,      280          ; waypoint table, up to 32 entries and the end marker

; =====================================================================
;  Main program
; =====================================================================
BOOT:   CALL SETUP
        CALL GOHOME
        CMPI 0
        BZ WSTART
        BR ERROR

WSTART: LD X, INPUT           ; wait for the start button
        MOV X
        ANDI 1
        BZ WSTART

RUN:    MOVI TABLE
        MOVR X
        ST X, V_TBL           ; pointer to the first entry
        MOVI 0
        MOVR X
        ST X, V_IDX           ; waypoint counter
        MOVI C_RUN
        MOVR X
        ST X, CONTROL         ; run LED on, motors stay on

NEXTWP: LD X, V_TBL
        LDI X                 ; A = first word of the entry
        INC                   ; 0xFFFF + 1 = 0 : end marker
        BZ ENDTBL
        LD X, V_TBL
        MOV X
        PUSH                  ; parameter: address of the entry
        CALL MOVE_TO
        POP                   ; result
        CMPI 0
        BZ ADV
        BR ERROR
ADV:    LD X, V_IDX
        MOV X
        INC
        MOVR X
        ST X, V_IDX
        ST X, SIM_PROGRESS    ; report: waypoint n done
        LD X, V_TBL
        MOV X
        ADDI 5
        MOVR X
        ST X, V_TBL
        BR NEXTWP

ENDTBL: CALL GOHOME
        CMPI 0
        BZ ENDOK
        BR ERROR
ENDOK:  LD X, LOOP_FLAG
        MOV X
        CMPI 0
        BZ DONE
        BR RUN

DONE:   MOVI 0
        MOVR X
        ST X, CONTROL         ; lights off
        MOVI 1
        MOVR X
        ST X, SIM_RESULT      ; tell the testbench: completed
        HALT

; =====================================================================
;  Fault handling. A = result code of MOVE_TO (1 fault, 2 rejected)
; =====================================================================
ERROR:  CMPI 2
        BZ REJECT
        BR FAULT
REJECT: MOVI C_FAULT
        MOVR X
        ST X, CONTROL         ; fault LED and buzzer, motors off
        MOVI 2
        MOVR X
        ST X, SIM_RESULT      ; tell the testbench: rejected
        BR FWAIT
FAULT:  MOVI C_FAULT
        MOVR X
        ST X, CONTROL         ; fault LED and buzzer, motors off
FWAIT:  LD X, INPUT           ; wait until the emergency stop button is released
        MOV X
        ANDI 2
        BZ FACK
        BR FWAIT
FACK:   LD X, INPUT           ; wait for the start button (acknowledge)
        MOV X
        ANDI 1
        BZ FACK
        MOVI C_CLEAR
        MOVR X
        ST X, CONTROL         ; clear the fault latches (lights, buzzer and motors off)
        MOVI C_MOTORS
        MOVR X
        ST X, CONTROL         ; motors on again
        CALL GOHOME           ; resume from the home pose
        CMPI 0
        BZ RUN
        BR ERROR

; =====================================================================
;  SETUP: speed, safe range, clear faults, motors on
; =====================================================================
SETUP:  LD X, D_DIV
        ST X, TIMER_DIV
        LD X, HW_MIN
        ST X, SAFE_MIN
        LD X, HW_MAX
        ST X, SAFE_MAX
        MOVI C_CLEAR
        MOVR X
        ST X, CONTROL
        MOVI C_MOTORS
        MOVR X
        ST X, CONTROL
        RET

; =====================================================================
;  GOHOME: move to the HOME pose. Returns the MOVE_TO result in A.
; =====================================================================
GOHOME: MOVI HOME
        PUSH
        CALL MOVE_TO
        POP
        CMPI 0
        BZ GH_OK
        RET                   ; A = error code
GH_OK:  MOVI 0
        MOVR X
        ST X, SIM_PROGRESS    ; report: home reached
        MOVI 0
        RET

; =====================================================================
;  MOVE_TO: parameter on the stack = address of a waypoint entry
;           result on the stack: 0 done, 1 fault, 2 rejected
; =====================================================================
MOVE_TO: POP                  ; A = return address
        MOVR Y
        ST Y, V_RET           ; keep it in memory
        POP                   ; A = entry address (the parameter)
        MOVR X
        ST X, V_ENTRY
        ST X, V_PTR

        ; ---- safety check of the four angles ----
        MOVI 4
        MOVR X
        ST X, V_CNT
VLOOP:  CALL CHKNEXT
        CMPI 0
        BZ VOK
        MOVI 2                ; unsafe: do not move
        BR MTDONE
VOK:    LD X, V_CNT
        MOV X
        DEC
        MOVR X
        ST X, V_CNT
        BZ VEND
        BR VLOOP

        ; ---- write the four targets ----
VEND:   LD X, V_ENTRY
        ST X, V_PTR
        MOVI TGT_BASE
        MOVR X
        ST X, V_DST
        MOVI 4
        MOVR X
        ST X, V_CNT
SLOOP:  CALL SEND
        LD X, V_CNT
        MOV X
        DEC
        MOVR X
        ST X, V_CNT
        BZ WMOVE
        BR SLOOP

        ; ---- wait until no joint is moving (and watch for faults) ----
WMOVE:  LD X, STATUS
        MOV X
        ANDI FAULT_MASK
        BZ WM1
        MOVI 1                ; fault
        BR MTDONE
WM1:    MOV X
        ANDI 1
        BZ PAUSE
        BR WMOVE

        ; ---- pause (fifth word of the entry), in units of 16 clock cycles ----
PAUSE:  CALL READW
        SHLI 4
        MOVR X
        ST X, V_LIM
        LD X, TICK
        ST X, V_T0
PLOOP:  LD X, STATUS
        MOV X
        ANDI FAULT_MASK
        BZ PL1
        MOVI 1                ; fault during the pause
        BR MTDONE
PL1:    LD X, TICK
        LD Y, V_T0
        MOV X
        SUB Y                 ; A = clock cycles since the pause began
        LD X, V_LIM
        CMP X                 ; borrow (C) while A < limit
        BC PLOOP
        MOVI 0                ; success

MTDONE: PUSH                  ; result first, then the return address on top
        LD Y, V_RET
        MOV Y
        PUSH
        RET

; =====================================================================
;  READW: A = mem[V_PTR], then V_PTR = V_PTR + 1
; =====================================================================
READW:  LD X, V_PTR
        LDI X
        MOVR Y                ; save the word
        MOV X
        INC
        MOVR X
        ST X, V_PTR
        MOV Y
        RET

; =====================================================================
;  CHKNEXT: read the next word and check it. CHK: A = angle -> A = 0 safe, 1 unsafe
; =====================================================================
CHKNEXT: CALL READW
        CALL CHK
        RET

CHK:    MOVR Y                ; Y = angle
        LD X, SW_MIN
        MOV Y
        CMP X
        BC CHKBAD             ; angle < minimum
        LD X, SW_MAX
        CMP X
        BC CHKOK              ; angle < maximum
        BZ CHKOK              ; angle = maximum
CHKBAD: MOVI 1
        RET
CHKOK:  MOVI 0
        RET

; =====================================================================
;  SEND: write the next entry word to the next target register
; =====================================================================
SEND:   CALL READW
        LD X, V_DST
        STI X                 ; mem[V_DST] <- A (a peripheral address)
        MOV X
        INC
        MOVR X
        ST X, V_DST
        RET

; =====================================================================
;  Data
; =====================================================================
.org 256
        .word 0               ; LOOP_FLAG
        .word 4               ; D_DIV
        .word 0               ; HW_MIN
        .word 180             ; HW_MAX
        .word 0               ; SW_MIN
        .word 180             ; SW_MAX
        .space 10             ; working variables (262..271)

.org 272
        .word 90, 30, 90, 0, 0          ; HOME: base, shoulder, elbow, gripper, pause

.org 280
; Default pick and place sequence. The box sits at base 45, shoulder 100, elbow 60.
        .word 45, 60, 90, 0, 5          ; 1 above the box
        .word 45, 100, 60, 0, 5         ; 2 lower to the box
        .word 45, 100, 60, 60, 10       ; 3 close the gripper
        .word 45, 60, 90, 60, 5         ; 4 lift
        .word 135, 60, 90, 60, 5        ; 5 swing to the target zone
        .word 135, 100, 60, 60, 5       ; 6 lower
        .word 135, 100, 60, 0, 10       ; 7 open the gripper
        .word 135, 60, 90, 0, 5         ; 8 lift
        .word 0xFFFF                    ; end of table
