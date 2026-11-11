"""Install the pinned native Prometheus binary and prepare local configuration."""

import hashlib
import os
import platform
import secrets
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

from common import PROMETHEUS, ROOT, VERSIONS, read_environment


def main():
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit("This environment targets native Apple Silicon macOS")
    if platform.python_version() != VERSIONS["python"]:
        raise SystemExit(f"Use Python {VERSIONS['python']}")
    for command, expected in (
        (["node", "--version"], "v" + VERSIONS["node"]),
        (["pnpm", "--version"], VERSIONS["pnpm"]),
    ):
        if subprocess.check_output(command, text=True).strip() != expected:
            raise SystemExit(f"Expected {command[0]} {expected}")
    uv_version = subprocess.check_output(["uv", "--version"], text=True).split()[1]
    if uv_version != VERSIONS["uv"]:
        raise SystemExit(f"Expected uv {VERSIONS['uv']}")

    config = VERSIONS["prometheus"]
    downloads = ROOT / ".local/downloads"
    downloads.mkdir(parents=True, exist_ok=True)
    archive = downloads / config["archive"]
    if not archive.exists():
        partial = archive.with_suffix(".partial")
        try:
            with urllib.request.urlopen(config["url"], timeout=60) as response:
                with partial.open("wb") as output:
                    shutil.copyfileobj(response, output)
            partial.replace(archive)
        finally:
            partial.unlink(missing_ok=True)
    with archive.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != config["sha256"]:
        raise SystemExit("Prometheus checksum mismatch; archive not extracted")
    PROMETHEUS.parent.mkdir(parents=True, exist_ok=True)
    if not PROMETHEUS.exists():
        with tempfile.TemporaryDirectory(dir=PROMETHEUS.parent) as staging:
            with tarfile.open(archive) as bundle:
                bundle.extractall(staging, filter="data")
            Path(staging, PROMETHEUS.name).rename(PROMETHEUS)
    subprocess.run([str(PROMETHEUS / "prometheus"), "--version"], check=True)

    env_path = ROOT / ".env"
    if not env_path.exists():
        template = (ROOT / ".env.example").read_text()
        template = template.replace(
            "TWIN_INTERNAL_TOKEN=\n", f"TWIN_INTERNAL_TOKEN={secrets.token_hex(32)}\n"
        )
        template = template.replace(
            "BETTER_AUTH_SECRET=\n", f"BETTER_AUTH_SECRET={secrets.token_hex(32)}\n"
        )
        with env_path.open("x") as output:
            os.chmod(env_path, 0o600)
            output.write(template)
    environment = read_environment()
    runtime = ROOT / ".local/runtime"
    runtime.mkdir(parents=True, exist_ok=True, mode=0o700)
    token_file = runtime / "metrics-token"
    with token_file.open("w") as output:
        os.chmod(token_file, 0o600)
        output.write(environment["TWIN_INTERNAL_TOKEN"])
    for directory in ("storage", "storage/prometheus", "runs", "logs"):
        (ROOT / directory).mkdir(exist_ok=True)
    subprocess.run(
        [str(PROMETHEUS / "promtool"), "check", "config", "config/prometheus.yml"],
        cwd=ROOT,
        check=True,
    )
    print("Local configuration ready. No inference engine or model installed.")


if __name__ == "__main__":
    main()
