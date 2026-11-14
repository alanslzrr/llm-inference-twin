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
    monkeypatch.setattr(worker, "LOADS", {"calibration-smoke": load})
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

    def run(
        args,
        observe,
        on_request,
        should_stop,
        change_request,
        on_change,
        on_boundary,
        allowed_partitions,
    ):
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


def test_worker_links_the_evaluation_and_cancels_changes_it_never_applied(tmp_path, monkeypatch):
    manifest = {"model_selection_sha256": "a" * 64}
    load = tmp_path / "load"
    load.mkdir()
    (load / "manifest.json").write_text(json.dumps(manifest))
    monkeypatch.setattr(worker, "LOADS", {"calibration-smoke": load})
    monkeypatch.setattr(worker, "sha256", lambda _: "a" * 64)
    monkeypatch.setattr(worker, "port_free", lambda: True)
    monkeypatch.setattr(worker, "frozen_model", lambda: {"version": "frozen-a"})
    monkeypatch.setattr(worker, "evaluate", lambda model, record, change: {"state": "evaluated"})
    advice = {"decision": "change", "profile": "concurrent", "reasons": [], "limitations": []}
    monkeypatch.setattr(
        worker,
        "next_window",
        lambda model, events, start, index, profile: {"index": index, "recommendation": advice},
    )
    store = Store(tmp_path / "experiments.sqlite")
    preview = store.preview("actor", manifest, "hash")
    body = {
        "preview_id": preview["id"],
        "profile": "serial",
        "speed_multiplier": 1,
        "accepted_exclusions_sha256": "b" * 64,
    }
    id = store.accept("actor", str(uuid4()), body, lambda *_: None)

    def change(profile):
        payload = {"experiment_id": id, "profile": profile, "scenario_id": None}
        return store.request_change("actor", str(uuid4()), payload, lambda: "serial")

    def run(
        args,
        observe,
        on_request,
        should_stop,
        change_request,
        on_change,
        on_boundary,
        allowed_partitions,
    ):
        args.output.mkdir(parents=True)
        on_boundary([], 0, 0, 1, "serial")  # the twin speaks at the first boundary
        applied = change("concurrent")
        assert change_request()["id"] == applied
        on_change(applied, "draining", result={"segment": 1})
        on_change(applied, "completed", "verified")
        change("serial")  # accepted too late: the replay is already closing
        observe(
            {
                "state": "validated",
                "port_released": True,
                "resource_guard": [],
                "replay": {"summary": {"valid_replay": True}},
            }
        )

    monkeypatch.setattr(worker, "run", run)
    worker.execute(tmp_path, id)
    late, applied = store.changes(experiment_id=id)
    assert applied["state"] == "completed"
    assert applied["result"] == {"segment": 1, "evaluation": {"state": "evaluated"}}
    assert (late["state"], late["reason"]) == ("cancelled", "experiment_finished_before_change")
    forecast = json.loads((tmp_path / "runs" / id / "forecasts.jsonl").read_text())
    assert (forecast["segment"], forecast["index"]) == (0, 1)
    activity = [a for a in store.page("activity")["items"] if a["action"] == "twin_forecast"]
    assert (activity[0]["actor"], activity[0]["detail"]) == (
        "twin",
        "Ventana 2 · change → concurrent",
    )
