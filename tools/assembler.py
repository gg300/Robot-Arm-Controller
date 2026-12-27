#!/usr/bin/env python3
"""Assembler for the 16-bit robot arm processor.

Usage:
    python3 tools/assembler.py program.asm -o program.hex [-l program.lst] [-j program.json]

Source syntax (one statement per line):
    ; comment                 everything after ';' is ignored
    NAME  .equ 448            named constant   (also written:  .equ NAME, 448)
    label:                    label for the address of the next word
    .org 256                  set the address of the next word
    .word 1, 2, LABEL, -5     data words (numbers, constants, labels, simple + and -)
    .space 8                  reserve 8 zero words
    LD X, 300                 instruction with operands

Two passes:
    pass 1  walks through the source, gives every label an address
    pass 2  encodes every instruction and data word into 16-bit machine code
All errors are collected and printed with their line number.
"""
import argparse
import json
import re
import sys

# ---------------------------------------------------------------------------
# Instruction set (must match docs/architecture.md and rtl/control_unit.v).
# Operand formats:
#   regaddr : register X/Y and a 9-bit address      LD X, 300
#   reg     : register X/Y only                     ADD Y   LDI X   MOVR X
#   none    : no operand                            RET  NOT  INC
#   branch  : 10-bit address                        BZ loop
#   imm     : 9-bit immediate (0..511)              ADDI 5
# ---------------------------------------------------------------------------
OPCODES = {
    "NOP": (0x00, "none"),   "LD":   (0x01, "regaddr"), "ST":  (0x02, "regaddr"),
    "LDI": (0x03, "reg"),    "STI":  (0x04, "reg"),     "PUSH": (0x05, "none"),
    "POP": (0x06, "none"),   "HALT": (0x07, "none"),
    "BZ":  (0x08, "branch"), "BN":   (0x09, "branch"),  "BC":  (0x0A, "branch"),
    "BV":  (0x0B, "branch"), "BR":   (0x0C, "branch"),  "CALL": (0x0D, "branch"),
    "RET": (0x0E, "none"),
    "ADD": (0x10, "reg"),    "SUB":  (0x11, "reg"),     "SHR": (0x12, "reg"),
    "SHL": (0x13, "reg"),    "ROR":  (0x14, "reg"),     "ROL": (0x15, "reg"),
    "MOV": (0x16, "reg"),    "MUL":  (0x17, "reg"),     "DIV": (0x18, "reg"),
    "MOD": (0x19, "reg"),    "AND":  (0x1A, "reg"),     "OR":  (0x1B, "reg"),
    "XOR": (0x1C, "reg"),    "NOT":  (0x1D, "none"),    "CMP": (0x1E, "reg"),
    "TST": (0x1F, "reg"),    "INC":  (0x20, "none"),    "DEC": (0x21, "none"),
    "MOVR": (0x22, "reg"),
    "MOVI": (0x30, "imm"),   "ADDI": (0x31, "imm"),     "SUBI": (0x32, "imm"),
    "CMPI": (0x33, "imm"),   "ANDI": (0x34, "imm"),     "ORI":  (0x35, "imm"),
    "XORI": (0x36, "imm"),   "SHRI": (0x37, "imm"),     "SHLI": (0x38, "imm"),
    "TSTI": (0x39, "imm"),   "MULI": (0x3A, "imm"),
}

# Memory map limits (docs/architecture.md section 2)
CODE_END = 255          # last word of the code area
DATA_END = 447          # last word of the data area
MEM_SIZE = 1024

TOKEN = re.compile(r"[A-Za-z_][A-Za-z_0-9]*|0[xX][0-9a-fA-F]+|0[bB][01]+|\d+|[+-]")
LABEL_RE = re.compile(r"^([A-Za-z_][A-Za-z_0-9]*)\s*:\s*(.*)$")
EQU_RE = re.compile(r"^([A-Za-z_][A-Za-z_0-9]*)\s+\.equ\s+(.+)$", re.IGNORECASE)


class AsmError(Exception):
    """An error in one source line."""


def evaluate(text, symbols):
    """Evaluate a number, a symbol, or a chain like  NAME + 4 - 1."""
    text = text.strip()
    if not text:
        raise AsmError("missing value")
    # check there is nothing unexpected between the tokens
    leftover = TOKEN.sub("", text).strip()
    if leftover:
        raise AsmError("cannot understand '%s'" % text)
    tokens = TOKEN.findall(text)
    total = 0
    sign = 1
    expect_value = True
    for tok in tokens:
        if tok in "+-" and len(tok) == 1:
            if expect_value:
                if tok == "-":
                    sign = -sign           # unary minus
                continue
            sign = 1 if tok == "+" else -1
            expect_value = True
            continue
        if not expect_value:
            raise AsmError("missing + or - in '%s'" % text)
        if tok[0].isdigit():
            value = int(tok, 0)
        elif tok in symbols:
            value = symbols[tok]
        else:
            raise AsmError("undefined symbol '%s'" % tok)
        total += sign * value
        sign = 1
        expect_value = False
    if expect_value:
        raise AsmError("incomplete expression '%s'" % text)
    return total


def split_operands(text):
    text = text.strip()
    return [p.strip() for p in text.split(",")] if text else []


def parse_register(text):
    name = text.strip().upper()
    if name == "X":
        return 0
    if name == "Y":
        return 1
    raise AsmError("expected register X or Y, found '%s'" % text.strip())


def check_range(value, low, high, what):
    if not (low <= value <= high):
        raise AsmError("%s %d is out of range (%d..%d)" % (what, value, low, high))
    return value


class Assembler:
    def __init__(self):
        self.symbols = {}
        self.items = []        # (line_no, address, kind, source_text, payload)
        self.words = {}        # address -> 16-bit value
        self.errors = []       # (line_no, message)
        self.listing = []

    def error(self, line_no, message):
        self.errors.append((line_no, message))

    # ------------------------------------------------------------------
    def pass1(self, lines):
        address = 0
        for line_no, raw in enumerate(lines, start=1):
            text = raw.split(";", 1)[0].strip()
            if not text:
                continue
            try:
                # NAME .equ VALUE
                m = EQU_RE.match(text)
                if m:
                    self.define(m.group(1), evaluate(m.group(2), self.symbols))
                    continue
                # label:
                m = LABEL_RE.match(text)
                while m:
                    self.define(m.group(1), address)
                    text = m.group(2).strip()
                    m = LABEL_RE.match(text)
                if not text:
                    continue

                parts = text.split(None, 1)
                word = parts[0]
                rest = parts[1] if len(parts) > 1 else ""
                low = word.lower()

                if low == ".equ":
                    ops = split_operands(rest)
                    if len(ops) != 2:
                        raise AsmError(".equ needs a name and a value")
                    self.define(ops[0], evaluate(ops[1], self.symbols))
                elif low == ".org":
                    address = check_range(evaluate(rest, self.symbols), 0, MEM_SIZE - 1, ".org address")
                elif low == ".space":
                    count = evaluate(rest, self.symbols)
                    check_range(count, 0, MEM_SIZE, ".space size")
                    for _ in range(count):
                        self.items.append((line_no, address, "data", raw.rstrip(), "0"))
                        address += 1
                elif low == ".word":
                    values = split_operands(rest)
                    if not values:
                        raise AsmError(".word needs at least one value")
                    for v in values:
                        self.items.append((line_no, address, "data", raw.rstrip(), v))
                        address += 1
                elif word.upper() in OPCODES:
                    self.items.append((line_no, address, "code", raw.rstrip(), text))
                    address += 1
                elif word.startswith("."):
                    raise AsmError("unknown directive '%s'" % word)
                else:
                    raise AsmError("unknown instruction '%s'" % word)
            except AsmError as e:
                self.error(line_no, str(e))

    def define(self, name, value):
        if name.upper() in OPCODES or name.upper() in ("X", "Y"):
            raise AsmError("'%s' is a reserved word and cannot be used as a name" % name)
        if name in self.symbols:
            raise AsmError("'%s' is already defined" % name)
        self.symbols[name] = value

    # ------------------------------------------------------------------
    def pass2(self):
        for line_no, address, kind, source, payload in self.items:
            try:
                if address in self.words:
                    raise AsmError("address %d is already used by an earlier line" % address)
                if kind == "code":
                    if address > CODE_END:
                        raise AsmError("program too large: instruction at address %d is outside "
                                       "the code area 0..%d" % (address, CODE_END))
                    code = self.encode(payload)
                else:
                    if address > DATA_END:
                        raise AsmError("data at address %d is outside the data area 0..%d "
                                       "(448..511 are peripherals, 512..1023 is the stack)"
                                       % (address, DATA_END))
                    value = evaluate(payload, self.symbols)
                    check_range(value, -32768, 65535, "data value")
                    code = value & 0xFFFF
                self.words[address] = code
            except AsmError as e:
                self.error(line_no, str(e))

    def encode(self, text):
        parts = text.split(None, 1)
        name = parts[0].upper()
        ops = split_operands(parts[1] if len(parts) > 1 else "")
        opcode, fmt = OPCODES[name]

        def need(count, usage):
            if len(ops) != count:
                raise AsmError("%s expects %s" % (name, usage))

        if fmt == "none":
            need(0, "no operands")
            return opcode << 10
        if fmt == "reg":
            need(1, "one register operand (X or Y)")
            return (opcode << 10) | (parse_register(ops[0]) << 9)
        if fmt == "regaddr":
            need(2, "a register (X or Y) and an address, e.g. %s X, 300" % name)
            reg = parse_register(ops[0])
            addr = check_range(evaluate(ops[1], self.symbols), 0, 511, "address")
            return (opcode << 10) | (reg << 9) | addr
        if fmt == "branch":
            need(1, "one address or label")
            addr = check_range(evaluate(ops[0], self.symbols), 0, MEM_SIZE - 1, "branch address")
            return (opcode << 10) | addr
        if fmt == "imm":
            need(1, "one immediate value")
            value = evaluate(ops[0], self.symbols)
            if value < 0:
                raise AsmError("immediate %d is negative; immediates are 0..511 "
                               "(use SUBI to subtract)" % value)
            return (opcode << 10) | check_range(value, 0, 511, "immediate")
        raise AsmError("internal error: unknown format")

    # ------------------------------------------------------------------
    def assemble(self, source_text):
        lines = source_text.splitlines()
        self.pass1(lines)
        self.pass2()
        self.errors.sort()
        # build listing in address order
        by_addr = sorted(self.items, key=lambda it: it[1])
        for line_no, address, kind, source, payload in by_addr:
            if address in self.words:
                self.listing.append("%04d  %04X  %4d  %s" % (address, self.words[address], line_no, source))
        return self.words

    def hex_text(self):
        """One 4-digit hex word per line, from address 0 to the highest used address."""
        if not self.words:
            return ""
        top = max(self.words)
        return "".join("%04X\n" % self.words.get(a, 0) for a in range(top + 1))

    def listing_text(self):
        header = "addr  code  line  source\n"
        syms = "".join("%-20s = %d\n" % (n, v) for n, v in sorted(self.symbols.items(), key=lambda s: s[1]))
        return header + "\n".join(self.listing) + "\n\nSymbols:\n" + syms

    def json_map(self):
        """Address-to-source map used later by the web inspector."""
        entries = []
        for line_no, address, kind, source, payload in sorted(self.items, key=lambda it: it[1]):
            if address in self.words:
                entries.append({"addr": address, "word": "%04X" % self.words[address],
                                "line": line_no, "kind": kind, "source": source.strip(),
                                "text": payload if kind == "code" else ""})
        return {"entries": entries, "symbols": self.symbols}


def assemble_text(source_text):
    """Convenience for tests and the server: returns the Assembler object."""
    asm = Assembler()
    asm.assemble(source_text)
    return asm


def main():
    ap = argparse.ArgumentParser(description="Assembler for the robot arm processor")
    ap.add_argument("source")
    ap.add_argument("-o", "--output", help="hex output file (default: source name with .hex)")
    ap.add_argument("-l", "--listing", help="listing output file")
    ap.add_argument("-j", "--json", help="address map output file (for the web inspector)")
    args = ap.parse_args()

    with open(args.source) as f:
        text = f.read()
    asm = assemble_text(text)

    if asm.errors:
        for line_no, message in asm.errors:
            print("%s:%d: error: %s" % (args.source, line_no, message), file=sys.stderr)
        print("%d error(s), nothing written" % len(asm.errors), file=sys.stderr)
        return 1

    out = args.output or re.sub(r"\.\w+$", "", args.source) + ".hex"
    with open(out, "w") as f:
        f.write(asm.hex_text())
    if args.listing:
        with open(args.listing, "w") as f:
            f.write(asm.listing_text())
    if args.json:
        with open(args.json, "w") as f:
            json.dump(asm.json_map(), f, indent=1)
    print("assembled %d words -> %s" % (len(asm.words), out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
