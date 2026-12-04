from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from twin.experiment_store import Conflict, Store


def submission(store, actor="operator"):
    preview = store.preview(actor, {"population": {"eligible": {"requests": 2}}}, "hash")
    return {"preview_id": preview["id"], "profile": "serial"}


def accept(store, body, key=None):
    return store.accept("operator", key or str(uuid4()), body, lambda *_: None)


def test_atomic_duplicate_and_conflicting_admission(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    body, key = submission(store), str(uuid4())
    with ThreadPoolExecutor(max_workers=8) as pool:
        ids = list(pool.map(lambda _: accept(store, body, key), range(8)))
    assert len(set(ids)) == 1
    assert len(store.page("experiments")["items"]) == 1
    with pytest.raises(Conflict, match="otros parámetros"):
        accept(store, body | {"profile": "concurrent"}, key)
    with pytest.raises(Conflict, match="activo"):
        accept(store, body)
    reopened = Store(store.path)
    assert accept(reopened, body, key) == ids[0]
    assert reopened.operation(ids[0])["actor_id"] == "operator"


def test_failed_validation_rolls_back_and_stop_is_durable(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    body = submission(store)

    def reject(*_):
        raise ValueError("changed")

    with pytest.raises(ValueError):
        store.accept("operator", str(uuid4()), body, reject)
    assert store.active() == []
    run = accept(store, body)
    key = str(uuid4())
    stop = store.stop("second-operator", key, run)
    assert store.stop("second-operator", key, run) == stop
    store.phase(run, "replaying")
    assert store.get(run)["state"] == "stopping"
    store.phase(run, "draining")
    assert store.get(run)["state"] == "draining"
    store.finish(run, "cancelled", "drained")
    assert store.operation(stop)["state"] == "completed"
    assert store.operation(run)["state"] == "cancelled"
    store.phase(run, "replaying")
    assert store.get(run)["state"] == "cancelled"
    assert store.stop("second-operator", str(uuid4()), run)
    assert any(a["actor"] == "second-operator" for a in store.page("activity")["items"])


def test_events_survive_reopen_and_cursors_bind_filters(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    run = accept(store, submission(store))
    for n in range(5):
        store.event(run, {"source_row": n + 1, "state": "completed"})
    store = Store(store.path)
    store.event(run, {"source_row": 1, "state": "completed"})
    with pytest.raises(RuntimeError, match="Immutable"):
        store.event(run, {"source_row": 1, "state": "failed"})
    page = store.page("events", 2, run_id=run)
    next_page = store.page("events", 2, page["next_cursor"], run)
    assert [r["source_row"] for r in page["items"] + next_page["items"]] == [5, 4, 3, 2]
    with pytest.raises(Conflict):
        store.page("activity", 2, page["next_cursor"], run)
    with pytest.raises(Conflict):
        store.page("events", 2, "invalid", run)
    assert store.get(run)["resolved"] == 5


def test_preview_actor_cannot_be_spoofed(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    with pytest.raises(Conflict, match="sesión"):
        accept(store, submission(store, "another"))


def test_reconciliation_preserves_partial_summary(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    run = accept(store, submission(store))
    partial = {"valid_replay": False, "completed": 3}
    store.finish(run, "awaiting_reconciliation", "engine occupied", partial)
    store.finish(run, "interrupted", "engine free")
    assert store.get(run)["result"] == partial


def test_failed_run_exposes_structured_diagnostics(tmp_path):
    store = Store(tmp_path / "test.sqlite")
    run = accept(store, submission(store))
    run_dir = tmp_path / "runs" / run
    run_dir.mkdir(parents=True)
    (run_dir / "run.json").write_text(
        '{"resource_guard":["resource_guard"],"memory_before":{"swap_used_mib":300.0},'
        '"memory_after_stop":{"swap_used_mib":2100.5},"protocol":{"max_swap_growth_mib":1536},'
        '"failure":"ConnectError"}'
    )
    store.finish(
        run,
        "failed",
        "Replay invalid",
        {"valid_replay": False, "invalid_reasons": ["resource_or_operator_abort"]},
    )
    diagnostics = store.get(run)["diagnostics"]
    assert diagnostics["resource_guard"] == ["resource_guard"]
    assert diagnostics["swap_delta_mib"] == 1800.5
    assert diagnostics["swap_limit_mib"] == 1536.0
    assert diagnostics["invalid_reasons"] == ["resource_or_operator_abort"]
