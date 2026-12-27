"""Shared helpers: find Icarus Verilog and compile testbenches. Used by the test runners and the server."""
import glob
import os
import shutil
import subprocess
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")


_compile_lock = threading.Lock()      # two server requests must not compile the same testbench at once


class ToolError(Exception):
    """A tool is missing or a compile failed. The message is meant to be shown to the user."""


def find_tool(name):
    """Find iverilog/vvp, also in ~/.local/bin where the project installs them."""
    path = os.environ.get("PATH", "") + os.pathsep + os.path.expanduser("~/.local/bin")
    found = shutil.which(name, path=path)
    if not found:
        raise ToolError("'%s' not found. Install Icarus Verilog (see README)." % name)
    return found


def rtl_files():
    return sorted(glob.glob(os.path.join(ROOT, "rtl", "*.v"))) + \
           sorted(glob.glob(os.path.join(ROOT, "rtl", "peripherals", "*.v")))


def compile_testbench(top, tb_file, exe=None, force=False):
    """Compile rtl + one testbench file into build/<top>.vvp. Skips the work if the output is up to date."""
    os.makedirs(BUILD, exist_ok=True)
    exe = exe or os.path.join(BUILD, top + ".vvp")
    sources = rtl_files() + [tb_file]
    with _compile_lock:
        if not force and os.path.exists(exe):
            newest = max(os.path.getmtime(s) for s in sources)
            if os.path.getmtime(exe) >= newest:
                return exe
        # compile to a temporary name and rename, so a running simulation never sees a half-written file
        tmp = "%s.%d.tmp" % (exe, os.getpid())
        cmd = [find_tool("iverilog"), "-g2012", "-s", top, "-o", tmp] + sources
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            if os.path.exists(tmp):
                os.remove(tmp)
            raise ToolError("Verilog compile failed:\n" + r.stdout + r.stderr)
        os.replace(tmp, exe)
    return exe
