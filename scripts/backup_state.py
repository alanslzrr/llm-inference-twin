"""Create, verify or restore a consistent archive of local twin state."""

import argparse
import json
import sys
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))
from twin.state_backup import create_backup, restore_backup, verify_backup  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    backup_cmd = subparsers.add_parser("backup", help="Create a verified state archive")
    backup_cmd.add_argument("--output", required=True, type=Path)
    backup_cmd.add_argument("--root", type=Path, default=ROOT)
    backup_cmd.add_argument("--include-env", action="store_true")

    verify_cmd = subparsers.add_parser("verify", help="Verify manifest, checksums and SQLite DBs")
    verify_cmd.add_argument("archive", type=Path)

    restore_cmd = subparsers.add_parser("restore", help="Verify and restore a state archive")
    restore_cmd.add_argument("archive", type=Path)
    restore_cmd.add_argument("--root", type=Path, default=ROOT)
    restore_cmd.add_argument("--force", action="store_true")
    restore_cmd.add_argument("--include-env", action="store_true")

    args = parser.parse_args()
    if args.command == "backup":
        result = create_backup(args.root, args.output, include_env=args.include_env)
        summary = {
            "output": str(args.output.resolve()),
            "created_at": result["created_at"],
            "files": len(result["files"]),
            "includes_env": result["includes_env"],
            "databases": result["databases"],
        }
    elif args.command == "verify":
        result = verify_backup(args.archive)
        summary = {
            "archive": str(args.archive.resolve()),
            "created_at": result["created_at"],
            "files": len(result["files"]),
            "includes_env": result["includes_env"],
            "databases": result["databases"],
        }
    else:
        summary = restore_backup(
            args.archive, args.root, force=args.force, include_env=args.include_env
        )
    print(json.dumps(summary, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
