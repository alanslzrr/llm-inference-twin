"""Consistent backup, integrity verification and restore of local twin state."""

import fcntl
import json
import os
import shutil
import sqlite3
import tarfile
import tempfile
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

from twin.traces import sha256

SCHEMA_VERSION = 1
MANIFEST_NAME = "manifest.json"
SQLITE_DATABASES = (
    "storage/auth.sqlite",
    "storage/experiments/experiments.sqlite",
)
STATE_DIRECTORIES = (
    "storage/calibration",
    "storage/campaigns",
    "storage/evaluations",
    "storage/scenarios",
    "storage/experiments/runs",
)
LOCK_FILES = (
    ".local/runtime/stack.lock",
    ".local/runtime/inference-job.lock",
    "storage/experiments/coordinator.lock",
)
SKIP_NAMES = {".DS_Store"}
SKIP_SUFFIXES = (".lock", "-wal", "-shm")


def locks_idle(root: Path) -> None:
    """Refuse to snapshot or overwrite state while stack, coordinator or worker holds a lock."""
    for rel in LOCK_FILES:
        path = root / rel
        if not path.exists():
            continue
        with path.open("a+") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RuntimeError(
                    f"Active lock held on {rel}; stop stack and workers before backup or restore"
                ) from None
            fcntl.flock(handle, fcntl.LOCK_UN)


def _table_counts(connection: sqlite3.Connection) -> dict[str, int]:
    rows = connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
        "ORDER BY name"
    ).fetchall()
    counts = {}
    for (name,) in rows:
        quoted = '"' + name.replace('"', '""') + '"'
        counts[name] = connection.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()[0]
    return counts


def sqlite_verify(path: Path) -> dict[str, int]:
    if not path.is_file():
        raise FileNotFoundError(f"SQLite file not found: {path}")
    connection = sqlite3.connect(
        f"{path.resolve().as_uri()}?mode=ro&immutable=1", uri=True, timeout=10
    )
    try:
        integrity = connection.execute("PRAGMA integrity_check").fetchall()
        if integrity != [("ok",)]:
            raise ValueError(f"SQLite integrity check failed for {path.name}: {integrity}")
        return _table_counts(connection)
    finally:
        connection.close()


def sqlite_snapshot(source: Path, destination: Path) -> dict[str, int]:
    destination.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(source, timeout=10)
    dst = sqlite3.connect(destination, timeout=10)
    try:
        src.backup(dst)
        dst.execute("PRAGMA journal_mode=DELETE")
        dst.commit()
    finally:
        dst.close()
        src.close()
    return sqlite_verify(destination)


def _is_allowed_path(rel: str) -> bool:
    if rel in (MANIFEST_NAME, ".env") or rel in SQLITE_DATABASES:
        return True
    return any(rel.startswith(prefix + "/") for prefix in STATE_DIRECTORIES)


def _safe_relative(name: str) -> str:
    if not name or "\x00" in name or name.startswith("/") or "\\" in name:
        raise ValueError(f"Unsafe archive member path: {name!r}")
    parsed = PurePosixPath(name)
    if parsed.is_absolute() or ".." in parsed.parts or "." in parsed.parts:
        raise ValueError(f"Unsafe archive member path: {name!r}")
    normalized = parsed.as_posix()
    if not _is_allowed_path(normalized):
        raise ValueError(f"Unexpected archive member path: {normalized!r}")
    return normalized


def _iter_state_files(root: Path) -> list[tuple[str, Path]]:
    items: list[tuple[str, Path]] = []
    for rel_dir in STATE_DIRECTORIES:
        base = root / rel_dir
        if not base.is_dir():
            continue
        for current, dirs, files in os.walk(base):
            dirs.sort()
            for filename in sorted(files):
                if filename in SKIP_NAMES or filename.endswith(SKIP_SUFFIXES):
                    continue
                candidate = Path(current) / filename
                if candidate.is_symlink() or not candidate.is_file():
                    continue
                rel = candidate.relative_to(root).as_posix()
                items.append((rel, candidate))
    return items


def create_backup(root: Path, output: Path, *, include_env: bool = False) -> dict:
    root = Path(root).resolve()
    output = Path(output).resolve()
    locks_idle(root)

    with tempfile.TemporaryDirectory() as staging_name:
        staging = Path(staging_name)
        entries: list[dict] = []
        databases: dict[str, dict[str, int]] = {}

        for rel in SQLITE_DATABASES:
            source = root / rel
            if not source.exists():
                continue
            target = staging / rel
            databases[rel] = sqlite_snapshot(source, target)
            entries.append({"path": rel, "sha256": sha256(target), "size": target.stat().st_size})

        for rel, source in _iter_state_files(root):
            target = staging / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            entries.append({"path": rel, "sha256": sha256(target), "size": target.stat().st_size})

        included_env = False
        if include_env:
            env_source = root / ".env"
            if not env_source.is_file():
                raise FileNotFoundError("Cannot include .env because it does not exist")
            env_target = staging / ".env"
            shutil.copy2(env_source, env_target)
            entries.append(
                {
                    "path": ".env",
                    "sha256": sha256(env_target),
                    "size": env_target.stat().st_size,
                }
            )
            included_env = True

        entries.sort(key=lambda item: item["path"])
        manifest = {
            "schema_version": SCHEMA_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "includes_env": included_env,
            "databases": databases,
            "files": entries,
        }
        manifest_path = staging / MANIFEST_NAME
        manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")

        output.parent.mkdir(parents=True, exist_ok=True)
        partial = output.with_name(f".{output.name}.partial")
        try:
            with tarfile.open(partial, "w:gz") as bundle:
                bundle.add(manifest_path, arcname=MANIFEST_NAME)
                for entry in entries:
                    bundle.add(staging / entry["path"], arcname=entry["path"])
            os.chmod(partial, 0o600)
            partial.replace(output)
        finally:
            partial.unlink(missing_ok=True)
        return manifest


def _extract_verified(archive: Path, staging: Path) -> dict:
    archive = Path(archive).resolve()
    if not archive.is_file():
        raise FileNotFoundError(f"Backup archive not found: {archive}")

    seen_files: set[str] = set()
    with tarfile.open(archive, "r:gz") as bundle:
        members = bundle.getmembers()
        for member in members:
            if not member.isfile():
                raise ValueError(f"Archive contains non-regular member: {member.name!r}")
            normalized = _safe_relative(member.name)
            if normalized in seen_files:
                raise ValueError(f"Archive contains duplicate member: {normalized!r}")
            seen_files.add(normalized)
        bundle.extractall(staging, filter="data")

    if MANIFEST_NAME not in seen_files:
        raise ValueError("Backup archive is missing manifest.json")
    manifest = json.loads((staging / MANIFEST_NAME).read_text())
    if manifest.get("schema_version") != SCHEMA_VERSION:
        raise ValueError(f"Unsupported backup schema_version: {manifest.get('schema_version')!r}")

    files = manifest.get("files")
    if not isinstance(files, list):
        raise ValueError("Invalid manifest files list")
    expected_paths = set()
    for entry in files:
        rel = _safe_relative(entry["path"])
        expected_paths.add(rel)
        extracted = staging / rel
        if not extracted.is_file():
            raise ValueError(f"Manifest entry missing from archive: {rel}")
        if extracted.stat().st_size != entry["size"]:
            raise ValueError(f"Size mismatch for {rel}")
        if sha256(extracted) != entry["sha256"]:
            raise ValueError(f"SHA-256 mismatch for {rel}")

    if seen_files - {MANIFEST_NAME} != expected_paths:
        raise ValueError("Archive members do not match manifest entries")

    databases = manifest.get("databases", {})
    for rel, expected_counts in databases.items():
        if rel not in SQLITE_DATABASES or rel not in expected_paths:
            raise ValueError(f"Unexpected database entry in manifest: {rel!r}")
        observed_counts = sqlite_verify(staging / rel)
        if observed_counts != expected_counts:
            raise ValueError(f"SQLite table counts mismatch for {rel}")

    return manifest


def verify_backup(archive: Path) -> dict:
    with tempfile.TemporaryDirectory() as staging_name:
        return _extract_verified(archive, Path(staging_name))


def _has_existing_state(root: Path, include_env: bool) -> list[str]:
    existing = []
    for rel in SQLITE_DATABASES:
        if (root / rel).exists():
            existing.append(rel)
    for rel_dir in STATE_DIRECTORIES:
        directory = root / rel_dir
        if directory.is_dir() and any(directory.iterdir()):
            existing.append(rel_dir)
    if include_env and (root / ".env").exists():
        existing.append(".env")
    return existing


def restore_backup(
    archive: Path, root: Path, *, force: bool = False, include_env: bool = False
) -> dict:
    root = Path(root).resolve()
    locks_idle(root)

    with tempfile.TemporaryDirectory() as staging_name:
        staging = Path(staging_name)
        manifest = _extract_verified(archive, staging)

        if include_env and not manifest.get("includes_env"):
            raise ValueError("Backup does not contain .env")

        existing = _has_existing_state(root, include_env)
        if existing and not force:
            joined = ", ".join(existing)
            raise FileExistsError(
                f"Target already contains state ({joined}); pass --force to replace it"
            )

        if force:
            for rel_dir in STATE_DIRECTORIES:
                directory = root / rel_dir
                if directory.is_dir():
                    shutil.rmtree(directory)

        restored = 0
        for entry in manifest["files"]:
            rel = entry["path"]
            if rel == ".env" and not include_env:
                continue
            source = staging / rel
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            if rel in SQLITE_DATABASES:
                for suffix in ("-wal", "-shm"):
                    Path(f"{target}{suffix}").unlink(missing_ok=True)
            shutil.copy2(source, target)
            if rel in ("storage/auth.sqlite", ".env"):
                os.chmod(target, 0o600)
            restored += 1

        verified_databases = {}
        for rel, expected_counts in manifest.get("databases", {}).items():
            observed = sqlite_verify(root / rel)
            if observed != expected_counts:
                raise ValueError(f"Restored SQLite verification mismatch for {rel}")
            verified_databases[rel] = observed

        return {
            "created_at": manifest["created_at"],
            "restored_files": restored,
            "databases": verified_databases,
            "restored_env": include_env,
        }
