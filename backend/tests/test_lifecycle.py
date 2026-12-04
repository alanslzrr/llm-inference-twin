import asyncio
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from test_experiment_api import HEADERS, TOKEN, environment  # noqa: F401
from test_replay import Switch, records, response
from twin.api import create_app
from twin.experiment_coordinator import Coordinator
from twin.lifecycle import FILE, LifecycleLog, rebuild
from twin.replay import replay

SLOTS = {"serial": 1, "concurrent": 4}


def logged_replay(log, switch=None, handler=None):
    async def default(request):
        return response()

    async def run():
        transport = httpx.MockTransport(handler or default)
        async with httpx.AsyncClient(transport=transport) as client:
            return await replay(
                records(),
                [[1, 2], [3, 4]],
                50_000_000,
                "http://test",
                "m",
                client=client,
                timeout_s=1,
                max_limit_ms=500,
                window_seconds=1,
                minimum_samples=1,
                pause=switch,
                lifecycle=log,
            )

    return asyncio.run(run())


def lines(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def test_replay_writes_every_transition_on_the_replay_clock(tmp_path):
    log = LifecycleLog(tmp_path / FILE, SLOTS, "serial")
    result = logged_replay(log)
    log.close()
    entries = lines(tmp_path / FILE)
    start, *rest = entries
    assert start["kind"] == "start" and start["slots"] == 1 and start["requests"] == 2
    for event in result["events"]:
        row = [e for e in rest if e.get("row") == event["source_row"]]
        assert [e["kind"] for e in row] == ["scheduled", "sent", "first_token", "finished"]
        scheduled, sent, first, finished = (e["t_ms"] for e in row)
        assert 0 <= scheduled <= sent <= first <= finished
        assert sent == pytest.approx((event["sent_ns"] - result["start_ns"]) / 1e6, abs=1e-3)
        assert row[-1]["state"] == "completed" and row[-1]["ttft_ms"] == event["ttft_ms"]


def test_pause_and_profile_change_are_logged(tmp_path):
    log = LifecycleLog(tmp_path / FILE, SLOTS, "serial")
    switch = Switch("change")
    original = switch.apply

    def apply(drained):
        changed = original(drained)
        log.profile("concurrent")
        return changed

    switch.apply = apply

    async def handler(request):
        switch.wanted.set()
        return response()

    result = logged_replay(log, switch, handler)
    log.close()
    entries = lines(tmp_path / FILE)
    kinds = [e["kind"] for e in entries]
    (pause,) = result["pauses"]
    paused, profile, resumed = (entries[kinds.index(k)] for k in ("paused", "profile", "resumed"))
    assert paused["t_ms"] <= profile["t_ms"] <= resumed["t_ms"]
    assert profile["slots"] == 4 and resumed["engine_changed"]
    assert resumed["shift_ms"] == pytest.approx(
        (pause["resumed_ns"] - pause["paused_ns"]) / 1e6, abs=1e-3
    )


def test_a_failing_log_never_alters_the_replay():
    class Broken:
        def __getattr__(self, name):
            raise OSError("disk full")

    result = logged_replay(Broken())
    assert [e["state"] for e in result["events"]] == ["completed", "completed"]
    assert result["summary"]["valid_replay"]


def test_rebuild_orders_stored_records_and_restores_the_change():
    base, anchor = 10_000_000_000, 9_800_000_000
    events = [
        {
            "source_row": 1,
            "scheduled_ns": base + 1_000_000,
            "scheduled_at": "2026-11-26T21:41:08+00:00",
            "sent_ns": base + 2_000_000,
            "first_output_ns": base + 50_000_000,
            "finished_ns": base + 90_000_000,
            "state": "completed",
            "input_tokens": 3,
            "output_tokens": 2,
        },
        {
            "source_row": 2,
            "scheduled_ns": base + 200_000_000,
            "scheduled_at": "2026-11-26T21:41:08.2+00:00",
            "state": "not_sent",
        },
    ]
    run = {
        "engines": [{"profile": "serial"}, {"profile": "concurrent"}],
        "replay": {
            "start_ns": base,
            "clock_anchor_ns": anchor,
            "clock_anchor_utc": "2026-11-26T21:41:08+00:00",
            "duration_ns": 300_000_000,
            "pauses": [
                {"paused_ns": base + 100_000_000, "resumed_ns": base + 150_000_000}
                | {"engine_changed": True}
            ],
        },
    }
    job = {"input": {"profile": "serial"}}
    entries = rebuild(job, run, events, SLOTS)
    assert entries[0] == {
        "kind": "start",
        "t_ms": 0,
        "at": "2026-11-26T21:41:08.200000+00:00",
        "profile": "serial",
        "slots": 1,
        "requests": 2,
        "duration_ms": 300.0,
    }
    assert [(e["kind"], e["t_ms"]) for e in entries[1:]] == [
        ("scheduled", 1.0),
        ("sent", 2.0),
        ("first_token", 50.0),
        ("finished", 90.0),
        ("paused", 100.0),
        ("profile", 150.0),
        ("resumed", 150.0),
        ("scheduled", 200.0),
        ("finished", 200.0),
    ]
    assert entries[6]["slots"] == 4


def submit(client):
    preview = client.post("/api/v1/loads/preview", headers=HEADERS, json={})
    body = {
        "preview_id": preview.json()["id"],
        "profile": "serial",
        "speed_multiplier": 1,
        "accepted_exclusions_sha256": "a" * 64,
    }
    headers = HEADERS | {"Idempotency-Key": str(uuid4())}
    return client.post("/api/v1/experiments", headers=headers, json=body).json()["id"]


def test_live_log_is_paged_without_a_half_written_line(environment):  # noqa: F811
    coordinator = environment
    with TestClient(create_app(TOKEN, coordinator)) as client:
        id = submit(client)
        url = f"/api/v1/experiments/{id}/lifecycle"
        empty = client.get(url, headers=HEADERS).json()
        assert empty["source"] == "live" and empty["items"] == [] and not empty["complete"]
        folder = coordinator.directory / "runs" / id
        folder.mkdir(parents=True)
        start = {"kind": "start", "t_ms": 0, "at": "2026-12-04T10:00:00+00:00"}
        start |= {"profile": "serial", "slots": 1, "requests": 1, "duration_ms": 1000.0}
        (folder / FILE).write_text(
            json.dumps(start)
            + "\n"
            + json.dumps({"kind": "scheduled", "t_ms": 5, "row": 1})
            + '\n{"kind":"sent","t_'
        )
        page = client.get(url, headers=HEADERS, params={"limit": 1}).json()
        assert page["total"] == 2 and page["next_after"] == 1 and page["now_ms"] > 0
        assert [i["seq"] for i in page["items"]] == [1]
        rest = client.get(url, headers=HEADERS, params={"after": 1}).json()
        assert [(i["seq"], i["kind"]) for i in rest["items"]] == [(2, "scheduled")]
        invalid = client.get(url, headers=HEADERS, params={"after": 9})
        assert invalid.status_code == 422 and invalid.json()["code"] == "invalid_cursor"
        coordinator.store.finish(id, "completed", "done")
        done = client.get(url, headers=HEADERS, params={"after": 2}).json()
        assert done["source"] == "recorded" and done["complete"] and done["now_ms"] is None


def test_finished_run_without_log_is_rebuilt_in_read_only_mode(environment):  # noqa: F811
    with TestClient(create_app(TOKEN, environment)) as client:
        id = submit(client)
    environment.store.event(
        id,
        {
            "source_row": 7,
            "scheduled_ns": 1_000,
            "scheduled_at": "2026-12-04T10:00:00+00:00",
            "sent_ns": 2_000_000,
            "finished_ns": 3_000_000,
            "state": "failed",
        },
    )
    environment.store.finish(id, "failed", "engine error")
    reader = Coordinator(environment.directory, lease=environment.lease, read_only=True)
    with TestClient(create_app(TOKEN, reader, read_only=True)) as client:
        body = client.get(f"/api/v1/experiments/{id}/lifecycle", headers=HEADERS).json()
    assert body["source"] == "reconstructed" and body["complete"]
    assert [i["kind"] for i in body["items"]] == ["start", "scheduled", "sent", "finished"]
    assert body["items"][-1]["state"] == "failed"


@pytest.mark.parametrize("params", [{"after": -1}, {"limit": 0}, {"limit": 2001}])
def test_lifecycle_rejects_invalid_paging(environment, params):  # noqa: F811
    with TestClient(create_app(TOKEN, environment)) as client:
        id = submit(client)
        response = client.get(f"/api/v1/experiments/{id}/lifecycle", headers=HEADERS, params=params)
    assert response.status_code == 422
