"""Install the independently locked Apple Silicon inference environment."""

import argparse
import platform
import subprocess

from common import ROOT


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh-lock", action="store_true", help="Re-resolve; review before use")
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit("This lock targets native Apple Silicon macOS")
    if int(platform.mac_ver()[0].split(".")[0]) < 15:
        raise SystemExit("The pinned plugin wheel requires macOS 15 or later")
    directory = ROOT / ".local/venvs/inference"
    python = directory / "bin/python"
    if not python.exists():
        subprocess.run(["uv", "venv", "--python", "3.12.5", str(directory)], check=True)
    if args.refresh_lock:
        subprocess.run(
            [
                "uv",
                "pip",
                "compile",
                "config/inference.in",
                "--python",
                str(python),
                "--generate-hashes",
                "--output-file",
                "config/inference.lock",
            ],
            cwd=ROOT,
            check=True,
        )
    subprocess.run(
        ["uv", "pip", "sync", "config/inference.lock", "--python", str(python)],
        cwd=ROOT,
        check=True,
    )
    subprocess.run(["uv", "pip", "check", "--python", str(python)], cwd=ROOT, check=True)
    subprocess.run(
        [
            str(python),
            "-c",
            (
                "import importlib.metadata as m; import mlx.core as mx; "
                "from vllm.platforms import current_platform; "
                "assert mx.metal.is_available(); "
                "assert current_platform.__class__.__module__.startswith('vllm_metal'); "
                "packages=('vllm','vllm-metal','mlx','mlx-lm','transformers'); "
                "print({k: m.version(k) for k in packages}); "
                "print(mx.device_info())"
            ),
        ],
        cwd=ROOT,
        check=True,
    )


if __name__ == "__main__":
    main()
