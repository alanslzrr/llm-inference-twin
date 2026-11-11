"""Keep corrupt or incomplete trace downloads out of the prepared source."""

import hashlib
from pathlib import Path

import pytest

from download_trace import download


def source(payload=b"trace"):
    return {
        "files": [
            {
                "name": "trace.csv",
                "url": "https://example.test/trace.csv",
                "bytes": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            }
        ]
    }


def test_verified_download_and_existing_file_are_reused(tmp_path, monkeypatch):
    calls = []

    def transfer(argv, **kwargs):
        calls.append(argv)
        Path(argv[argv.index("--output") + 1]).write_bytes(b"trace")

    monkeypatch.setattr("download_trace.subprocess.run", transfer)
    download(tmp_path, source())
    download(tmp_path, source())
    assert len(calls) == 1
    assert (tmp_path / "trace.csv").read_bytes() == b"trace"
    assert (tmp_path / "download-manifest.json").exists()


@pytest.mark.parametrize("payload", [b"shorter-length", b"wrong"])
def test_corruption_never_promotes_partial(tmp_path, monkeypatch, payload):
    def transfer(argv, **kwargs):
        Path(argv[argv.index("--output") + 1]).write_bytes(payload)

    monkeypatch.setattr("download_trace.subprocess.run", transfer)
    with pytest.raises(ValueError, match="mismatch"):
        download(tmp_path, source())
    assert not (tmp_path / "trace.csv").exists()
    assert not (tmp_path / "download-manifest.json").exists()


def test_existing_corrupt_file_fails_without_network(tmp_path, monkeypatch):
    (tmp_path / "trace.csv").write_bytes(b"wrong")
    monkeypatch.setattr("download_trace.subprocess.run", lambda *a, **kw: pytest.fail("network"))
    with pytest.raises(ValueError, match="SHA-256"):
        download(tmp_path, source())
