"""Run the CP-01 checks, failing at the first unsuccessful command."""

import hashlib
import os
import subprocess

from common import ROOT


def run(*command):
    print("+ " + " ".join(command), flush=True)
    subprocess.run(
        command, cwd=ROOT, env={**os.environ, "NEXT_TELEMETRY_DISABLED": "1"}, check=True
    )


def main():
    run("uv", "lock", "--check")
    run("uv", "run", "--locked", "ruff", "check", "backend", "scripts")
    run("uv", "run", "--locked", "ruff", "format", "--check", "backend", "scripts")
    run("uv", "run", "--locked", "pytest", "-q")
    run("uv", "run", "--locked", "python", "scripts/export_contracts.py", "--check")
    generated = ROOT / "web/lib/api.generated.ts"
    before = hashlib.sha256(generated.read_bytes()).digest()
    run("pnpm", "--dir", "web", "contracts")
    if before != hashlib.sha256(generated.read_bytes()).digest():
        raise SystemExit("Generated TypeScript drift; review the generated diff")
    run("pnpm", "--dir", "web", "typecheck")
    run("pnpm", "--dir", "web", "build")


if __name__ == "__main__":
    main()
