"""Run the same workspace checks locally, on candidate branches and in PR CI.

The caller supplies a working Rust toolchain. All commands run in the Orbit 3
workspace. Formatting failures do not hide compiler/lint errors; if lint passes,
tests and build still run even when formatting failed. No source mutation.
"""
import subprocess
import sys
from pathlib import Path


WORKSPACE = Path(__file__).resolve().parents[1]


def run(*args: str) -> bool:
    print("+", *args, flush=True)
    return subprocess.run(args, cwd=WORKSPACE, check=False).returncode == 0


def main() -> int:
    formatted = run("cargo", "fmt", "--all", "--", "--check")
    linted = run("cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings")
    if not linted:
        return 1
    tested = run("cargo", "test", "--workspace")
    if not tested:
        return 1
    built = run("cargo", "build", "--workspace")
    if not built:
        return 1
    smoke = run("cargo", "run", "--quiet", "-p", "orbit-cli", "--", "info")
    return 0 if formatted and smoke else 1


if __name__ == "__main__":
    sys.exit(main())
