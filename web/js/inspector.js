// Processor inspector: registers, flags, the instruction being executed, and the firmware
// source with the executing line highlighted. All values come from the trace snapshots.

const $ = (id) => document.getElementById(id);

function dec(n) {
  return String(n);
}

function hex(n) {
  return "0x" + n.toString(16).toUpperCase().padStart(4, "0");
}

export class Inspector {
  constructor() {
    this.lines = [];             // DOM nodes of the source lines, index = line number - 1
    this.activeLine = -1;
    this.lastScroll = -1000;
  }

  // source: the firmware text
  setSource(source) {
    const box = $("source");
    box.innerHTML = "";
    this.lines = source.split("\n").map((text, i) => {
      const row = document.createElement("div");
      row.className = "ln" + (text.trim().startsWith(";") ? " comment" : "");
      const no = document.createElement("span");
      no.className = "no";
      no.textContent = String(i + 1);
      const code = document.createElement("span");
      code.textContent = text;
      row.append(no, code);
      box.appendChild(row);
      return row;
    });
    this.activeLine = -1;
  }

  clear() {
    for (const id of ["rPC", "rA", "rX", "rY", "rSP"]) $(id).textContent = "-";
    $("curInstr").textContent = "-";
    $("lastInstr").textContent = "-";
    for (const f of ["fZ", "fN", "fC", "fV"]) $(f).classList.remove("on");
    this.highlight(-1, false);
  }

  // processor: TraceView.processor(cycle); view: the TraceView (address -> source line)
  update(processor, view, now, force = false) {
    const { done, running } = processor;
    // registers after the last finished instruction (before the first one: reset values)
    const regs = done || { a: 0, x: 0, y: 0, sp: 1024, f: "----", npc: 0 };
    $("rPC").textContent = `${dec(regs.npc)}  ${hex(regs.npc)}`;
    $("rA").textContent = `${dec(regs.a)}  ${hex(regs.a)}`;
    $("rX").textContent = `${dec(regs.x)}  ${hex(regs.x)}`;
    $("rY").textContent = `${dec(regs.y)}  ${hex(regs.y)}`;
    $("rSP").textContent = `${dec(regs.sp)}`;
    ["Z", "N", "C", "V"].forEach((letter, i) => $("f" + letter).classList.toggle("on", regs.f[i] === letter));

    $("curInstr").textContent = running ? `${running.pc}: ${running.op}` : "(processor halted)";
    $("lastInstr").textContent = done ? `${done.pc}: ${done.op}` : "(none yet)";

    // the line of the instruction being executed (or the last one after the program ended)
    const shown = running || done;
    const info = shown ? view.lineOfAddress[shown.pc] : null;
    this.highlight(info ? info.line - 1 : -1, true, now, force);
  }

  highlight(index, scroll, now = 0, force = false) {
    if (index === this.activeLine) return;
    if (this.lines[this.activeLine]) this.lines[this.activeLine].classList.remove("active");
    this.activeLine = index;
    const row = this.lines[index];
    if (!row) return;
    row.classList.add("active");
    if (scroll && (force || now - this.lastScroll > 120)) {          // do not scroll more than ~8 times a second
      const box = $("source");
      box.scrollTop = row.offsetTop - box.clientHeight / 2;
      this.lastScroll = now;
    }
  }
}
