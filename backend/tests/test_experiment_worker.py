import json
from uuid import uuid4

import experiment_worker as worker
import pytest
from twin.experiment_store import Store


@pytest.mark.parametrize(
    "stopped,valid,released,expected",
    [
        (False, True, True, "completed"),
        (True, False, True, "cancelled"),
        (False, False, True, "failed"),
        (True, False, False, "awaiting_reconciliation"),
    ],
)
def test_worker_finishes_only_after_release(
    tmp_path, monkeypatch, stopped, valid, released, expected
):
    manifest = {"model_selection_sha256": "a" * 64}
    load = tmp_path / "load"
    load.mkdir()
    (load / "manifest.json").write_text(json.dumps(manifest))
    monkeypatch.setattr(worker, "LOAD", load)
    monkeypatch.setattr(worker, "sha256", lambda _: "a" * 64)
    monkeypatch.setattr(worker, "port_free", lambda: released)
    store = Store(tmp_path / "experiments.sqlite")
    preview = store.preview("actor", manifest, "hash")
    body = {
        "preview_id": preview["id"],
        "profile": "serial",
        "speed_multiplier": 1,
        "accepted_exclusions_sha256": "b" * 64,
    }
    id = store.accept("actor", str(uuid4()), body, lambda *_: None)

    def run(args, observe, on_request, should_stop):
        on_request({"source_row": 1, "state": "completed"})
        if stopped:
            store.stop("actor", str(uuid4()), id)
        assert should_stop() == stopped
        observe({"state": "draining"})
        assert store.get(id)["state"] == "draining"
        observe(
            {
                "state": "validated" if valid else "invalid",
                "port_released": released,
                "server_drained": True,
                "resource_guard": [],
                "replay": {"summary": {"valid_replay": valid}},
            }
        )

    monkeypatch.setattr(worker, "run", run)
    worker.execute(tmp_path, id)
    assert store.get(id)["state"] == expected
    assert store.get(id)["resolved"] == 1
