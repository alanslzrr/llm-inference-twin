"""Download the pinned Azure trace and attribution files; publish only verified files."""

import argparse
import hashlib
import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path

from common import ROOT

SOURCE = ROOT / "config/azure-trace-source.json"


def verify(path, spec):
    if path.stat().st_size != spec["bytes"]:
        raise ValueError(f"Size mismatch: {path.name}")
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != spec["sha256"]:
        raise ValueError(f"SHA-256 mismatch: {path.name}")


def download(directory, source):
    directory.mkdir(parents=True, exist_ok=True)
    for spec in source["files"]:
        if Path(spec["name"]).name != spec["name"]:
            raise ValueError("Source filenames must be flat")
        target = directory / spec["name"]
        if not target.exists():
            partial = target.with_suffix(target.suffix + ".part")
            subprocess.run(
                [
                    "curl",
                    "--fail",
                    "--location",
                    "--show-error",
                    "--silent",
                    "--connect-timeout",
                    "15",
                    "--speed-limit",
                    "1024",
                    "--speed-time",
                    "60",
                    "--retry",
                    "3",
                    "--retry-all-errors",
                    "--continue-at",
                    "-",
                    "--output",
                    str(partial),
                    spec["url"],
                ],
                check=True,
            )
            verify(partial, spec)
            partial.rename(target)
        else:
            verify(target, spec)
        print(f"Verified {spec['name']}: {spec['bytes']} bytes", flush=True)
    manifest = {
        "downloaded_at": datetime.now(UTC).isoformat(),
        "source": source,
        "source_manifest_sha256": hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
    }
    target = directory / "download-manifest.json"
    temporary = target.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    temporary.replace(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "data/raw/azure-conversation-2024")
    args = parser.parse_args()
    download(args.output, json.loads(SOURCE.read_text()))


if __name__ == "__main__":
    main()
