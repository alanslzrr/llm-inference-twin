from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
import twin.profile_changes as changes
from test_profile_changes import PARAMS, changed_run
from test_profile_changes import model as fitted
from twin.calibration_model import simulate
from twin.experiment_coordinator import Coordinator
from twin.experiment_store import Conflict
from twin.forecasts import next_window, read, record
from twin.profile_changes import ProfileChangeRequest, request

SECOND = 10**9


def model():
    reference = fitted()
    reference["protocol"] |= {
        "minimum_completed_outputs": 30,
        "error_limits": {"p95_ttft_ms": 0.15, "completed_requests_per_second": 0.1},
        "profiles": ["serial", "concurrent"],
    }
    return reference


def served_run():
    """Two 600 s windows served by the simulated serial engine, as a finished replay."""
    start = 10 * SECOND
    rows = [(k * 5.0, 300 + (k * 37) % 600, 10 + (k * 11) % 40) for k in range(240)]
    simulated = simulate(rows, 1, PARAMS, 512)
    events = [
        {
            "source_row": k + 1,
            "input_tokens": i,
            "output_tokens": o,
            "scheduled_offset_ns": int(a * SECOND),
            "scheduled_ns": start + int(a * SECOND),
            "sent_ns": start + int(a * SECOND),
            "first_output_ns": start + int(first * SECOND),
            "finished_ns": start + int(finish * SECOND),
            "state": "completed",
            "usage": {"completion_tokens": o},
        }
        for k, ((a, i, o), (first, finish)) in enumerate(zip(rows, simulated, strict=True))
    ]
    return start, events


def as_seen_at(events, cutoff):
    """What the replay holds in memory at the boundary: later facts do not exist yet."""
    seen = []
    for e in events:
        if e["sent_ns"] >= cutoff:
            seen.append({**e, "state": "pending", "sent_ns": None, "finished_ns": None})
        elif e["finished_ns"] >= cutoff:
            seen.append({**e, "state": "running", "finished_ns": None, "usage": None})
        else:
            seen.append(e)
    return seen


def test_live_boundary_forecast_equals_the_offline_one():
    start, events = served_run()
    cutoff = start + 600 * SECOND
    live = next_window(model(), as_seen_at(events, cutoff), start, 1, "serial")
    offline = next_window(model(), events, start, 1, "serial")
    assert live == offline
    assert (live["horizon_start_s"], live["horizon_end_s"]) == (600, 1200)
    assert all(p["evaluable"] for p in live["profiles"].values())
    assert live["recommendation"]["decision"] in ("keep", "change")


def test_forecast_abstains_without_enough_history():
    start, events = served_run()
    forecast = next_window(model(), events[:50], start, 1, "serial")
    assert not any(p["evaluable"] for p in forecast["profiles"].values())
    assert forecast["profiles"]["serial"]["reason"] == "insufficient_past_arrivals"
    assert forecast["recommendation"]["decision"] == "not_evaluable"


@pytest.fixture
def replaying(tmp_path, monkeypatch):
    coordinator = Coordinator(tmp_path / "store", lease=tmp_path / "lease", launcher=lambda *_: 0)
    store = coordinator.store
    preview = store.preview("operator", {}, "hash", "tuning-low")
    run = store.accept(
        "operator", str(uuid4()), {"preview_id": preview["id"], "profile": "serial"}, lambda *_: 0
    )
    store.phase(run, "replaying")
    (coordinator.directory / "runs" / run).mkdir(parents=True)
    monkeypatch.setattr(changes, "observe", lambda _: {"engine": {"effective_profile": "serial"}})
    monkeypatch.setattr(changes, "frozen_model", lambda: {"version": "frozen-a"})

    def speak(index, decision="change", profile="concurrent", version="frozen-a"):
        advice = {"decision": decision, "profile": profile, "reasons": [], "limitations": []}
        forecast = {
            "model_version": version,
            "index": index,
            "current_profile": "serial",
            "recommendation": advice,
        }
        record(coordinator.directory, run, forecast, 0)

    return SimpleNamespace(coordinator=coordinator, run=run, speak=speak)


def ask(state, index):
    body = ProfileChangeRequest(
        experiment_id=UUID(state.run), profile="concurrent", forecast_index=index
    )
    return request(state.coordinator, "operator", str(uuid4()), body)


@pytest.mark.parametrize(
    "said,index,code",
    [
        ([], 1, "forecast_expired"),
        ([(1, {})], 2, "forecast_expired"),
        ([(1, {}), (2, {})], 1, "forecast_expired"),
        ([(1, {"version": "older"})], 1, "forecast_expired"),
        ([(1, {"decision": "keep", "profile": "serial"})], 1, "forecast_mismatch"),
    ],
)
def test_change_citing_a_forecast_is_revalidated(replaying, said, index, code):
    for at, values in said:
        replaying.speak(at, **values)
    with pytest.raises(Conflict) as rejected:
        ask(replaying, index)
    assert rejected.value.code == code


def test_change_follows_the_latest_forecast(replaying):
    replaying.speak(1)
    operation = ask(replaying, 1)
    change = replaying.coordinator.store.change(operation["id"])
    assert change["forecast_index"] == 1 and change["profile"] == "concurrent"
    assert [f["index"] for f in read(replaying.coordinator, replaying.run)] == [1]


def test_reading_forecasts_of_an_unknown_run_is_not_found(replaying):
    with pytest.raises(Conflict) as missing:
        read(replaying.coordinator, uuid4())
    assert missing.value.status == 404


def test_changed_run_fixture_still_available():
    assert changed_run()[0]["replay"]["pauses"]
