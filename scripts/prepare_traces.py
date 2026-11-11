"""Prepare verified Azure loads; this command never starts an experiment."""

import argparse
import json
import sys
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))

from twin.trace_preparation import prepare  # noqa: E402
from twin.traces import sha256  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, default=ROOT / "config/azure-trace-plan.json")
    parser.add_argument(
        "--source-dir", type=Path, default=ROOT / "data/raw/azure-conversation-2024"
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    source = json.loads((ROOT / "config/azure-trace-source.json").read_text())
    plan = json.loads(args.plan.read_text())
    selection = ROOT / "config/inference-selection.json"
    if sha256(selection) != plan["model_selection_sha256"]:
        raise ValueError("Plan refers to a different selected model manifest")
    if json.loads(selection.read_text())["configuration"]["max_model_len"] != plan["max_model_len"]:
        raise ValueError("Plan context differs from the selected model")
    for spec in source["files"]:
        path = args.source_dir / spec["name"]
        if path.stat().st_size != spec["bytes"] or sha256(path) != spec["sha256"]:
            raise ValueError(f"Pinned source verification failed: {path.name}")
    summary = prepare(
        args.source_dir / source["files"][0]["name"],
        source,
        plan,
        args.output,
        progress=lambda n: print(f"Validated {n:,} source rows", flush=True),
    )
    print(
        json.dumps(
            {
                "requests": summary["population"]["original"]["requests"],
                "excluded_fraction": summary["population"]["excluded_fraction"],
                "output": str(args.output),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
