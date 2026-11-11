"""Build the pinned native engine command; no service control API is implemented here."""

import argparse
import json
import os

from common import ROOT

PYTHON = ROOT / ".local/venvs/inference/bin/python"
PROTOCOL = json.loads((ROOT / "config/inference-pilot.json").read_text())
CANDIDATES = json.loads((ROOT / "config/model-candidates.json").read_text())["candidates"]


def command(key, profile):
    candidate = next(item for item in CANDIDATES if item["key"] == key)
    directory = ROOT / "models" / key
    manifest = json.loads((directory / "download-manifest.json").read_text())
    if manifest["revision"] != candidate["revision"] or manifest["repo"] != candidate["repo"]:
        raise ValueError("Downloaded snapshot does not match the pinned candidate")
    return [
        str(PYTHON),
        str(ROOT / "scripts/native_engine.py"),
        "serve",
        str(directory),
        "--host",
        "127.0.0.1",
        "--port",
        "8000",
        "--served-model-name",
        "twin-pilot",
        "--seed",
        "0",
        "--max-model-len",
        str(PROTOCOL["max_model_len"]),
        "--max-num-batched-tokens",
        str(PROTOCOL["max_num_batched_tokens"]),
        "--max-num-seqs",
        str(PROTOCOL["profiles"][profile]),
        "--gpu-memory-utilization",
        str(PROTOCOL["memory_fraction"][key]),
        "--generation-config",
        "vllm",
        "--no-enable-prefix-caching",
    ]


def environment():
    return {
        **os.environ,
        "VLLM_METAL_USE_PAGED_ATTENTION": "1",
        "VLLM_METAL_MEMORY_FRACTION": "auto",
        "VLLM_MLX_DEVICE": "gpu",
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("candidate", choices=[item["key"] for item in CANDIDATES])
    parser.add_argument("--profile", choices=PROTOCOL["profiles"], default="serial")
    args = parser.parse_args()
    argv = command(args.candidate, args.profile)
    os.execve(PYTHON, argv, environment())


if __name__ == "__main__":
    main()
