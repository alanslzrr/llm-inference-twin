import json
import os
from uuid import uuid4

import pytest
from twin import experiment_coordinator as module
from twin.experiment_coordinator import Coordinator, acquire
from twin.experiment_store import Conflict
from twin.traces import sha256


def setup(tmp_path, monkeypatch, launch=None):
    load = tmp_path / "load"
    load.mkdir()
    m = {"artifacts": {"exclusions.jsonl": {"sha256": "a" * 64}}}
    (load / "manifest.json").write_text(json.dumps(m))
    monkeypatch.setattr(module, "load_prepared", lambda *_, **__: (m, []))
    monkeypatch.setattr(module, "port_free", lambda: True)
    coord = Coordinator(
        tmp_path / "db",
        lease=tmp_path / "lease",
        loads={"calibration-smoke": load},
        launcher=launch,
    )
    preview = coord.store.preview("operator", m, sha256(load / "manifest.json"))
    body = {"preview_id": preview["id"], "accepted_exclusions_sha256": "a" * 64}
    return coord, body


def test_worker_lease_survives_coordinator_and_duplicate_is_first(tmp_path, monkeypatch):
    descriptors = []
    coord, body = setup(tmp_path, monkeypatch, lambda id, fd: descriptors.append(os.dup(fd)))
    key = str(uuid4())
    try:
        run = coord.submit("operator", key, body)
        restarted = Coordinator(coord.directory, lease=coord.lease, loads=coord.loads)
        restarted.reconcile()
        assert restarted.store.get(run["id"])["state"] == "accepted"
        assert restarted.submit("operator", key, body)["id"] == run["id"]
        with pytest.raises(Conflict, match="reservado"):
            restarted.submit("operator", str(uuid4()), body)
    finally:
        for fd in descriptors:
            os.close(fd)
    restarted.reconcile()
    assert restarted.store.get(run["id"])["state"] == "interrupted"


def test_unowned_engine_blocks_reconciliation_and_no_process_is_killed(tmp_path, monkeypatch):
    coord, body = setup(tmp_path, monkeypatch, lambda *_: None)
    run = coord.submit("operator", str(uuid4()), body)
    monkeypatch.setattr(module, "port_free", lambda: False)
    coord.reconcile()
    assert coord.store.get(run["id"])["state"] == "awaiting_reconciliation"
    with pytest.raises(Conflict):
        coord.submit("operator", str(uuid4()), body)
    monkeypatch.setattr(module, "port_free", lambda: True)
    coord.reconcile()
    assert coord.store.get(run["id"])["state"] == "interrupted"


def test_spawn_failure_and_exclusion_rejection_are_safe(tmp_path, monkeypatch):
    def fail(*_):
        raise OSError("cannot spawn")

    coord, body = setup(tmp_path, monkeypatch, fail)
    with pytest.raises(Conflict, match="exclusiones"):
        coord.submit("operator", str(uuid4()), body | {"accepted_exclusions_sha256": "b" * 64})
    assert coord.store.active() == []
    run = coord.submit("operator", str(uuid4()), body)
    assert run["state"] == "failed"
    with acquire(coord.lease):
        pass


def test_missing_prepared_file_rejects_before_admission(tmp_path, monkeypatch):
    coord, body = setup(tmp_path, monkeypatch, lambda *_: pytest.fail("must not launch"))
    (coord.loads["calibration-smoke"] / "manifest.json").unlink()
    with pytest.raises(Conflict) as error:
        coord.submit("operator", str(uuid4()), body)
    assert error.value.code == "load_changed"
    assert coord.store.active() == []


def test_port_probe_distinguishes_listener_from_closed_tcp_connection():
    import socket

    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        listener.listen()
        assert not module.port_free(port)
        with socket.create_connection(("127.0.0.1", port)) as client:
            connection, _ = listener.accept()
            connection.close()
            assert client.recv(1) == b""
    assert module.port_free(port)
