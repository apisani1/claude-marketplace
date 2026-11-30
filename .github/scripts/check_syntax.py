#!/usr/bin/env python3
"""Syntax-check every tracked shell and Python script, without running any of them.

- Shell: files ending in .sh or .bash, or whose first line is a sh/bash shebang, go
  through `bash -n` (or `sh -n` for a plain sh shebang). -n reads the script and runs
  nothing.
- Python: files ending in .py, or with a python shebang, are parsed with ast.parse,
  which compiles nothing to disk and runs nothing.

Run from the repository root: python3 .github/scripts/check_syntax.py
"""
import ast
import re
import subprocess
import sys
from pathlib import Path

SHELL_SHEBANG = re.compile(rb"^#!\s*\S*(?:/env\s+)?(?:\S*/)?(bash|sh)\b")
PYTHON_SHEBANG = re.compile(rb"^#!\s*\S*(?:/env\s+)?(?:\S*/)?python[0-9.]*\b")


def tracked_files():
    out = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout
    return [Path(p) for p in out.decode("utf-8").split("\0") if p]


def first_line(path):
    try:
        with path.open("rb") as handle:
            return handle.readline(200)
    except OSError:
        return b""


def main():
    errors = []
    shell, python = [], []
    for path in tracked_files():
        if not path.is_file() or path.is_symlink():
            continue
        head = first_line(path)
        shebang = SHELL_SHEBANG.match(head)
        if path.suffix in (".sh", ".bash") or shebang:
            interpreter = "sh" if shebang and shebang.group(1) == "sh" else "bash"
            shell.append((path, interpreter))
        elif path.suffix == ".py" or PYTHON_SHEBANG.match(head):
            python.append(path)

    for path, interpreter in shell:
        run = subprocess.run([interpreter, "-n", str(path)], capture_output=True, text=True)
        if run.returncode != 0:
            errors.append(f"{path}: {interpreter} -n failed: {run.stderr.strip()}")

    for path in python:
        try:
            ast.parse(path.read_bytes(), filename=str(path))
        except SyntaxError as exc:
            errors.append(f"{path}:{exc.lineno}: {exc.msg}")
        except ValueError as exc:  # e.g. null bytes
            errors.append(f"{path}: {exc}")

    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1
    print(f"Syntax OK: {len(shell)} shell scripts, {len(python)} Python files.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
