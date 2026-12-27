# Bug log

Every defect found, how it was found, the cause and the fix. Goes into the report.

| # | Where | How found | Cause | Fix |
|---|-------|-----------|-------|-----|
| 1 | tb_alu.v (test) | tb_alu reported 1 failure: "rol by 4" | Wrong expected value in the test. Rotating 0x1234 left by 4 moves a 1 into bit 0, so carry is 1, not 0. The ALU was right | Corrected the expected flags to `0010` |
| 2 | tb_regfile.v (test) | iverilog syntax error on first compile | `expect` is a reserved word in SystemVerilog (`-g2012`) and was used as a task name | Renamed the task to `check_regs` |
| 3 | architecture.md (design) | Review while writing the ALU | The opcode table listed AND/OR/XOR/NOT/TST as changing only Z and N, while the flag rules said they clear C and V | Table changed to match the flag rules (ZNCV, C and V cleared) |
| 4 | illegal_opcode.asm (test) | The runner's COVERS check | The test claimed to cover HALT but never used it | Removed the wrong COVERS line |

## Mutation check (Day 3)

To prove the instruction tests can fail, the ALU subtract carry was temporarily inverted. `alu_arith.asm` and `flags_preserved.asm` failed as expected. The change was reverted and all tests passed again.
