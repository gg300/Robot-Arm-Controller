#!/usr/bin/env python3
"""Tests for tools/assembler.py.

Expected machine code is calculated by hand from the formats:
    memory/ALU : opcode<<10 | reg<<9 | 9-bit value        (reg: X=0, Y=1)
    branch     : opcode<<10 | 10-bit address
Example: LD X,256  = 0x01<<10 | 0<<9 | 256 = 0x0400 + 0x0100 = 0x0500
"""
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import assembler  # noqa: E402


def asm(text):
    return assembler.assemble_text(text)


def words(text):
    """Assemble and return the list of words from address 0 up."""
    a = asm(text)
    assert not a.errors, a.errors
    return [a.words[i] for i in sorted(a.words)]


class EncodingTests(unittest.TestCase):
    """One hand-calculated encoding per instruction format and edge case."""

    def check(self, source, expected):
        self.assertEqual(words(source), [expected], source)

    def test_no_operand(self):
        self.check("NOP", 0x0000)
        self.check("HALT", 0x1C00)       # 0x07 << 10
        self.check("PUSH", 0x1400)       # 0x05 << 10
        self.check("POP", 0x1800)        # 0x06 << 10
        self.check("RET", 0x3800)        # 0x0E << 10
        self.check("NOT", 0x7400)        # 0x1D << 10
        self.check("INC", 0x8000)        # 0x20 << 10
        self.check("DEC", 0x8400)        # 0x21 << 10

    def test_load_store(self):
        self.check("LD X, 256", 0x0500)
        self.check("LD Y, 257", 0x0701)  # 0x0400 + 0x0200 + 0x101
        self.check("ST X, 258", 0x0902)  # 0x0800 + 0x102
        self.check("LD X, 511", 0x05FF)  # largest direct address
        self.check("LD X, 0", 0x0400)

    def test_indirect(self):
        self.check("LDI X", 0x0C00)      # 0x03 << 10
        self.check("STI Y", 0x1200)      # 0x1000 + 0x200

    def test_register_alu(self):
        self.check("ADD Y", 0x4200)      # 0x4000 + 0x200
        self.check("SUB X", 0x4400)
        self.check("MOV X", 0x5800)      # 0x16 << 10
        self.check("CMP X", 0x7800)      # 0x1E << 10
        self.check("MOVR X", 0x8800)     # 0x22 << 10
        self.check("MOVR Y", 0x8A00)

    def test_immediate_alu(self):
        self.check("MOVI 5", 0xC005)     # 0x30 << 10
        self.check("ADDI 3", 0xC403)     # 0x31 << 10
        self.check("SUBI 1", 0xC801)     # 0x32 << 10
        self.check("MOVI 511", 0xC1FF)
        self.check("CMPI 0", 0xCC00)     # 0x33 << 10

    def test_branches(self):
        self.check("BZ 4", 0x2004)       # 0x08 << 10
        self.check("BR 1", 0x3001)       # 0x0C << 10
        self.check("CALL 4", 0x3404)     # 0x0D << 10
        self.check("BR 1023", 0x33FF)    # largest branch address

    def test_case_insensitive(self):
        self.check("ld x, 256", 0x0500)
        self.check("  Add   y  ", 0x4200)

    def test_hex_binary_and_expressions(self):
        self.check("LD X, 0x100", 0x0500)
        self.check("LD X, 0b100000000", 0x0500)
        self.check("LD X, 250 + 6", 0x0500)
        self.check("LD X, 260 - 4", 0x0500)


class SymbolTests(unittest.TestCase):
    def test_backward_and_forward_labels(self):
        src = """
        start:  MOVI 3
        loop:   SUBI 1
                BZ done
                BR loop
        done:   HALT
        """
        self.assertEqual(words(src), [0xC003, 0xC801, 0x2004, 0x3001, 0x1C00])

    def test_label_on_own_line(self):
        src = "BR end\nend:\nHALT"
        self.assertEqual(words(src), [0x3001, 0x1C00])

    def test_equ_both_forms(self):
        src = """
        PERIPH .equ 448
        .equ LEDS, 457
        ST X, PERIPH
        ST Y, LEDS + 0
        ST X, PERIPH+1
        """
        self.assertEqual(words(src), [0x0800 | 448,
                                      0x0800 | 0x200 | 457,
                                      0x0800 | 449])

    def test_org_word_space(self):
        src = """
        HALT
        .org 256
        table: .word 1, 0x10, -1
        .space 2
        end:   .word end
        """
        a = asm(src)
        self.assertEqual(a.errors, [])
        self.assertEqual(a.words[0], 0x1C00)
        self.assertEqual([a.words[256 + i] for i in range(3)], [1, 0x10, 0xFFFF])
        self.assertEqual(a.words[259], 0)
        self.assertEqual(a.words[260], 0)
        self.assertEqual(a.words[261], 261)          # label value stored as data
        self.assertEqual(a.symbols["table"], 256)
        self.assertEqual(a.symbols["end"], 261)

    def test_data_label_used_as_address(self):
        src = """
        LD X, value
        HALT
        .org 300
        value: .word 42
        """
        self.assertEqual(words(src)[0], 0x0400 | 300)

    def test_comments_and_blank_lines(self):
        src = "; header\n\n   NOP   ; do nothing\n; end\n"
        self.assertEqual(words(src), [0x0000])

    def test_hex_output_format(self):
        a = asm("MOVI 5\nHALT")
        self.assertEqual(a.hex_text(), "C005\n1C00\n")

    def test_hex_output_fills_gaps_with_zero(self):
        a = asm("HALT\n.org 3\n.word 0xABCD")
        self.assertEqual(a.hex_text(), "1C00\n0000\n0000\nABCD\n")

    def test_listing_contains_address_code_and_source(self):
        a = asm("MOVI 5 ; five\nHALT")
        listing = a.listing_text()
        self.assertIn("0000  C005     1  MOVI 5 ; five", listing)
        self.assertIn("0001  1C00     2  HALT", listing)

    def test_json_map(self):
        a = asm("loop: MOVI 5\nBR loop")
        m = a.json_map()
        self.assertEqual(m["entries"][0]["addr"], 0)
        self.assertEqual(m["entries"][0]["line"], 1)
        self.assertEqual(m["symbols"]["loop"], 0)


class ErrorTests(unittest.TestCase):
    """Every error must name the right line and say what is wrong."""

    def first_error(self, source):
        a = asm(source)
        self.assertTrue(a.errors, "expected an error for: %r" % source)
        return a.errors[0]

    def assertError(self, source, line, text):
        got_line, message = self.first_error(source)
        self.assertEqual(got_line, line, message)
        self.assertIn(text, message)

    def test_unknown_instruction(self):
        self.assertError("NOP\nFOO X", 2, "unknown instruction 'FOO'")

    def test_unknown_directive(self):
        self.assertError(".bogus 1", 1, "unknown directive")

    def test_undefined_label(self):
        self.assertError("NOP\nNOP\nBR nowhere", 3, "undefined symbol 'nowhere'")

    def test_duplicate_label(self):
        self.assertError("a: NOP\na: NOP", 2, "already defined")

    def test_reserved_name(self):
        self.assertError("ADD: NOP", 1, "reserved")
        self.assertError("X: NOP", 1, "reserved")

    def test_immediate_too_large(self):
        self.assertError("MOVI 512", 1, "out of range")

    def test_immediate_negative(self):
        self.assertError("NOP\nADDI -1", 2, "negative")

    def test_address_too_large_for_load(self):
        self.assertError("LD X, 512", 1, "out of range")

    def test_branch_address_too_large(self):
        self.assertError("BR 1024", 1, "out of range")

    def test_bad_register(self):
        self.assertError("LD Z, 5", 1, "expected register X or Y")

    def test_missing_operand(self):
        self.assertError("LD X", 1, "expects")
        self.assertError("ADD", 1, "expects")

    def test_extra_operand(self):
        self.assertError("RET 5", 1, "expects")

    def test_garbage_expression(self):
        self.assertError("MOVI 5 $", 1, "cannot understand")

    def test_program_too_large(self):
        self.assertError(".org 256\nNOP", 2, "program too large")

    def test_data_in_peripheral_area(self):
        self.assertError(".org 448\n.word 1", 2, "outside the data area")

    def test_data_value_out_of_range(self):
        self.assertError(".word 70000", 1, "out of range")

    def test_overlapping_addresses(self):
        self.assertError("NOP\n.org 0\nNOP", 3, "already used")

    def test_all_errors_reported_with_lines(self):
        a = asm("FOO\nNOP\nMOVI 999\nBR nowhere")
        self.assertEqual([line for line, _ in a.errors], [1, 3, 4])

    def test_cli_writes_nothing_on_error(self):
        import subprocess, tempfile
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, "bad.asm")
            out = os.path.join(d, "bad.hex")
            with open(src, "w") as f:
                f.write("FOO\n")
            r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "assembler.py"),
                                src, "-o", out], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1)
            self.assertIn("bad.asm:1: error", r.stderr)
            self.assertFalse(os.path.exists(out))


class ConsistencyTests(unittest.TestCase):
    def test_opcodes_match_control_unit(self):
        """The assembler table must agree with the OP_* constants in control_unit.v."""
        with open(os.path.join(ROOT, "rtl", "control_unit.v")) as f:
            verilog = f.read()
        in_verilog = {name: int(val, 16)
                      for name, val in re.findall(r"OP_(\w+)\s*=\s*6'h([0-9A-Fa-f]+)", verilog)}
        in_assembler = {name: code for name, (code, _) in assembler.OPCODES.items()}
        self.assertEqual(in_verilog, in_assembler)

    def test_program_from_cpu_testbench(self):
        """Same program as 'add two numbers' in tb_cpu.v, which was encoded by hand there."""
        src = """
        LD X, 256
        LD Y, 257
        MOV X
        ADD Y
        MOVR X
        ST X, 258
        HALT
        """
        self.assertEqual(words(src), [0x0500, 0x0701, 0x5800, 0x4200, 0x8800, 0x0902, 0x1C00])


if __name__ == "__main__":
    unittest.main(verbosity=1)
