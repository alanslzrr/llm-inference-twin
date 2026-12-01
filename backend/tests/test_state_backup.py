"""Tests for consistent backup, integrity verification and restore of local state."""

import fcntl
import io
import json
import sqlite3
import stat
import tarfile
from pathlib import Path

import pytest
from twin.experiment_store import Store
from twin.state_backup import create_backup, restore_backup, verify_backup


def _seed_workspace(root: Path) -> None:
    auth_db = root / "storage/auth.sqlite"
    auth_db.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(auth_db)
    conn.executescript(
        """
        PRAGMA journal_mode=WAL;
        CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL);
        CREATE TABLE twin_operator (user_id TEXT PRIMARY KEY, granted_at TEXT NOT NULL);
        INSERT INTO user VALUES ('u1', 'op@example.test');
        INSERT INTO twin_operator VALUES ('u1', '2026-11-11T00:00:00Z');
        """
    )
    conn.commit()
    # Keep a WAL transaction written without truncating so backup must snapshot via sqlite3.backup.
    conn.execute("INSERT INTO user VALUES ('u2', 'other@example.test')")
    conn.commit()
    conn.close()

    store = Store(root / "storage/experiments/experiments.sqlite")
    store.preview(
        "u1", {"load": {"name": "calibration-smoke"}}, "sha-demo", load="calibration-smoke"
    )

    (root / "storage/calibration/cp08-frozen").mkdir(parents=True, exist_ok=True)
    (root / "storage/calibration/status.json").write_text('{"status":"frozen_for_test"}\n')
    (root / "storage/calibration/cp08-frozen/frozen.json").write_text(
        '{"model":{"version":"v1"}}\n'
    )
    (root / "storage/scenarios").mkdir(parents=True, exist_ok=True)
    (root / "storage/scenarios/sc-1.json").write_text('{"id":"sc-1"}\n')
    (root / "storage/evaluations/cp11").mkdir(parents=True, exist_ok=True)
    (root / "storage/evaluations/cp11/report.json").write_text('{"ok":true}\n')
    (root / "storage/experiments/runs/run-1").mkdir(parents=True, exist_ok=True)
    (root / "storage/experiments/runs/run-1/run.json").write_text('{"id":"run-1"}\n')
    (root / "storage/experiments/coordinator.lock").write_text("")
    (root / ".env").write_text("TWIN_INTERNAL_TOKEN=secret\n")


def test_backup_verify_and_restore_roundtrip(tmp_path):
    source = tmp_path / "source"
    target = tmp_path / "target"
    archive = tmp_path / "state.tar.gz"
    _seed_workspace(source)

    manifest = create_backup(source, archive)
    assert manifest["includes_env"] is False
    assert stat.S_IMODE(archive.stat().st_mode) == 0o600
    assert manifest["databases"]["storage/auth.sqlite"]["user"] == 2
    assert manifest["databases"]["storage/experiments/experiments.sqlite"]["previews"] == 1
    assert all(not item["path"].endswith((".lock", "-wal", "-shm")) for item in manifest["files"])

    verified = verify_backup(archive)
    assert verified == manifest

    restored = restore_backup(archive, target)
    assert restored["restored_files"] == len(manifest["files"])
    assert restored["databases"] == manifest["databases"]
    assert stat.S_IMODE((target / "storage/auth.sqlite").stat().st_mode) == 0o600
    assert not (target / ".env").exists()
    assert (target / "storage/calibration/status.json").read_text() == (
        source / "storage/calibration/status.json"
    ).read_text()
    assert (target / "storage/experiments/runs/run-1/run.json").exists()


def test_restore_refuses_overwrite_without_force_and_clears_stale_wal(tmp_path):
    source = tmp_path / "source"
    target = tmp_path / "target"
    archive = tmp_path / "state.tar.gz"
    _seed_workspace(source)
    create_backup(source, archive)
    restore_backup(archive, target)

    stale_wal = target / "storage/auth.sqlite-wal"
    stale_wal.write_bytes(b"corrupt-stale-wal")
    extra_scenario = target / "storage/scenarios/stale.json"
    extra_scenario.write_text("{}\n")

    with pytest.raises(FileExistsError):
        restore_backup(archive, target)

    restore_backup(archive, target, force=True)
    assert not stale_wal.exists()
    assert not extra_scenario.exists()


def test_backup_and_restore_refuse_active_locks(tmp_path):
    source = tmp_path / "source"
    archive = tmp_path / "state.tar.gz"
    _seed_workspace(source)

    lock_path = source / ".local/runtime/stack.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a+") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(RuntimeError, match="Active lock"):
            create_backup(source, archive)
        fcntl.flock(handle, fcntl.LOCK_UN)

    create_backup(source, archive)
    with lock_path.open("a+") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(RuntimeError, match="Active lock"):
            restore_backup(archive, source, force=True)
        fcntl.flock(handle, fcntl.LOCK_UN)


def test_verify_detects_tampering_and_unsafe_paths(tmp_path):
    source = tmp_path / "source"
    archive = tmp_path / "state.tar.gz"
    _seed_workspace(source)
    create_backup(source, archive)

    tampered = tmp_path / "tampered.tar.gz"
    with tarfile.open(archive, "r:gz") as src, tarfile.open(tampered, "w:gz") as dst:
        for member in src.getmembers():
            data = src.extractfile(member).read()
            if member.name == "storage/scenarios/sc-1.json":
                data = b'{"id":"tampered"}\n'
            info = tarfile.TarInfo(member.name)
            info.size = len(data)
            dst.addfile(info, io.BytesIO(data))

    with pytest.raises(ValueError, match="SHA-256 mismatch|Size mismatch"):
        verify_backup(tampered)

    traversal = tmp_path / "traversal.tar.gz"
    with tarfile.open(traversal, "w:gz") as dst:
        payload = json.dumps({"schema_version": 1, "files": [], "databases": {}}).encode()
        info = tarfile.TarInfo("../escape.txt")
        info.size = len(payload)
        dst.addfile(info, io.BytesIO(payload))

    with pytest.raises(ValueError, match="Unsafe archive member path"):
        verify_backup(traversal)


def test_optional_env_backup_and_restore(tmp_path):
    source = tmp_path / "source"
    target = tmp_path / "target"
    archive = tmp_path / "state-env.tar.gz"
    _seed_workspace(source)

    manifest = create_backup(source, archive, include_env=True)
    assert manifest["includes_env"] is True

    restore_backup(archive, target)
    assert not (target / ".env").exists()

    restore_backup(archive, target, force=True, include_env=True)
    assert (target / ".env").read_text() == "TWIN_INTERNAL_TOKEN=secret\n"
    assert stat.S_IMODE((target / ".env").stat().st_mode) == 0o600

    no_env = tmp_path / "state-no-env.tar.gz"
    create_backup(source, no_env, include_env=False)
    with pytest.raises(ValueError, match="does not contain .env"):
        restore_backup(no_env, target, force=True, include_env=True)
