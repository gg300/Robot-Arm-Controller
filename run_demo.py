#!/usr/bin/env python3
"""Start the demo: the Flask server, which also serves the web page.

    python3 run_demo.py            then open http://127.0.0.1:5000
"""
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))


def python_with_flask():
    """Return a python interpreter that can import flask (this one, or a virtual environment)."""
    try:
        import flask  # noqa: F401
        return sys.executable
    except ImportError:
        pass
    for candidate in (os.path.join(ROOT, ".venv", "bin", "python"),
                      os.path.expanduser("~/.local/venv-cet/bin/python")):
        if os.path.exists(candidate):
            return candidate
    return None


if __name__ == "__main__":
    py = python_with_flask()
    if py is None:
        sys.exit("Flask is not installed. Run:  python3 -m venv .venv && .venv/bin/pip install -r requirements.txt")
    os.execv(py, [py, os.path.join(ROOT, "server", "app.py")])
