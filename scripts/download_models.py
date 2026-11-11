"""Download immutable MLX snapshots, resume transfers and verify weight hashes."""

import argparse
import hashlib
import json
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

from common import ROOT

CHUNK = 32 * 1024 * 1024


def curl(*arguments):
    try:
        subprocess.run(
            [
                "curl",
                "--fail",
                "--location",
                "--silent",
                "--show-error",
                "--retry",
                "3",
                "--retry-all-errors",
                "--connect-timeout",
                "15",
                "--speed-limit",
                "1024",
                "--speed-time",
                "60",
                *arguments,
            ],
            check=True,
            capture_output=True,
            text=True,
        )
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"Transfer failed for {arguments[-1]}: {exc.stderr.strip()}") from exc


def transfer(url, target, size):
    partial = target.with_suffix(target.suffix + ".partial")
    if size <= CHUNK:
        curl("--output", str(partial), url)
    else:
        # A partial sequential transfer can become the verified snapshot prefix.
        # Only completed 32 MiB chunks are reused; final SHA-256 covers everything.
        prefix = partial.stat().st_size if partial.exists() else 0
        prefix = prefix // CHUNK * CHUNK
        parts = target.with_suffix(target.suffix + ".parts")
        parts.mkdir(exist_ok=True)

        def chunk(start):
            end = min(start + CHUNK, size) - 1
            part = parts / str(start)
            if not part.exists() or part.stat().st_size != end - start + 1:
                temporary = part.with_suffix(".partial")
                curl(
                    "--range",
                    f"{start}-{end}",
                    "--max-filesize",
                    str(end - start + 1),
                    "--output",
                    str(temporary),
                    url,
                )
                if temporary.stat().st_size != end - start + 1:
                    raise ValueError(f"Server did not honor byte range: {start}-{end}")
                temporary.replace(part)
            return part

        with ThreadPoolExecutor(max_workers=8) as pool:
            try:
                pieces = list(pool.map(chunk, range(prefix, size, CHUNK)))
            except Exception:
                pool.shutdown(wait=True, cancel_futures=True)
                raise
        with partial.open("r+b" if partial.exists() else "wb") as output:
            output.truncate(prefix)
            output.seek(prefix)
            for piece in pieces:
                with piece.open("rb") as source:
                    shutil.copyfileobj(source, output)
    if partial.stat().st_size != size:
        raise ValueError(f"Unexpected size: {partial}")
    partial.replace(target)
    parts = target.with_suffix(target.suffix + ".parts")
    if parts.exists():
        shutil.rmtree(parts)


def download(candidate):
    directory = ROOT / "models" / candidate["key"]
    directory.mkdir(parents=True, exist_ok=True)

    def fetch(entry):
        target = directory / entry["path"]
        if Path(entry["path"]).name != entry["path"]:
            raise ValueError("Only flat model snapshots are accepted")
        if not target.exists():
            url = (
                f"https://huggingface.co/{candidate['repo']}/resolve/"
                f"{candidate['revision']}/{quote(entry['path'])}"
            )
            transfer(url, target, entry["bytes"])
        with target.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if target.stat().st_size != entry["bytes"] or (
            entry["sha256"] and digest != entry["sha256"]
        ):
            raise ValueError(f"Snapshot verification failed: {target}")
        print(
            f"Verified {candidate['key']}/{target.name}: {target.stat().st_size} bytes", flush=True
        )
        return {"path": entry["path"], "bytes": target.stat().st_size, "sha256": digest}

    # One file at a time keeps the global connection count at eight for sharded models.
    files = [fetch(entry) for entry in candidate["files"]]
    manifest = {
        "repo": candidate["repo"],
        "revision": candidate["revision"],
        "downloaded_at": datetime.now(UTC).isoformat(),
        "files": files,
    }
    (directory / "download-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Snapshot complete: {candidate['key']}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    candidates = json.loads((ROOT / "config/model-candidates.json").read_text())["candidates"]
    parser.add_argument("keys", nargs="*", help="Candidate keys; default: all")
    args = parser.parse_args()
    unknown = set(args.keys) - {item["key"] for item in candidates}
    if unknown:
        parser.error(f"Unknown candidates: {sorted(unknown)}")
    for candidate in candidates:
        if not args.keys or candidate["key"] in args.keys:
            download(candidate)


if __name__ == "__main__":
    main()
