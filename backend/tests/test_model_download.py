"""Exercise resumable file assembly and hash rejection without network traffic."""

import hashlib
from pathlib import Path

import pytest
from download_models import download, transfer


def test_resume_reuses_complete_prefix_and_assembles_ordered_ranges(tmp_path, monkeypatch):
    payload = b"0123456789abcdefgh"
    target = tmp_path / "weights.bin"
    target.with_suffix(".bin.partial").write_bytes(payload[:7])
    monkeypatch.setattr("download_models.CHUNK", 4)
    ranges = []

    def curl(argv, **kwargs):
        first, last = map(int, argv[argv.index("--range") + 1].split("-"))
        ranges.append((first, last))
        Path(argv[argv.index("--output") + 1]).write_bytes(payload[first : last + 1])

    monkeypatch.setattr("download_models.subprocess.run", curl)
    transfer("https://example.test/weights", target, len(payload))
    assert target.read_bytes() == payload
    assert sorted(ranges) == [(4, 7), (8, 11), (12, 15), (16, 17)]
    assert not target.with_suffix(".bin.parts").exists()


def test_ignored_range_never_promotes_to_snapshot(tmp_path, monkeypatch):
    target = tmp_path / "weights.bin"
    monkeypatch.setattr("download_models.CHUNK", 4)
    monkeypatch.setattr(
        "download_models.subprocess.run",
        lambda argv, **kwargs: Path(argv[argv.index("--output") + 1]).write_bytes(b"wrong-length"),
    )
    with pytest.raises(ValueError, match="byte range"):
        transfer("https://example.test/weights", target, 10)
    assert not target.exists()


def test_existing_wrong_hash_does_not_receive_completion_manifest(tmp_path, monkeypatch):
    monkeypatch.setattr("download_models.ROOT", tmp_path)
    directory = tmp_path / "models" / "candidate"
    directory.mkdir(parents=True)
    (directory / "weights.bin").write_bytes(b"wrong")
    candidate = {
        "key": "candidate",
        "repo": "owner/name",
        "revision": "pinned",
        "files": [
            {"path": "weights.bin", "bytes": 5, "sha256": hashlib.sha256(b"right").hexdigest()}
        ],
    }
    with pytest.raises(ValueError, match="verification failed"):
        download(candidate)
    assert not (directory / "download-manifest.json").exists()
