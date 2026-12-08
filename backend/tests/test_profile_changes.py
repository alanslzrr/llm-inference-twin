from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
import twin.profile_changes as changes
from twin.calibration_model import simulate, window_values
from twin.experiment_coordinator import Coordinator
from twin.experiment_store import Conflict
from twin.profile_changes import ProfileChangeRequest, evaluate, request
from twin.replay_metrics import summarize

PARAMS = {"step_seconds": 0.02, "prefill_seconds_per_token": 0.0021}
BOUNDS = {
    "arrival_rate": [0.15, 0.3],
    "input_tokens_per_second": [50, 300],
    "output_tokens_per_second": [2, 20],
    "initial_outstanding": [0, 4],
}


@pytest.fixture
def twin(tmp_path, monkeypatch):
    """A replaying experiment whose engine serves `serial`, plus one advising scenario."""
    coordinator = Coordinator(tmp_path / "store", lease=tmp_path / "lease", launcher=lambda *_: 0)
    store = coordinator.store
    preview = store.preview("operator", {}, "hash", "tuning-low")
    run = store.accept(
        "operator",
        str(uuid4()),
        {"preview_id": preview["id"], "profile": "serial"},
        lambda *_: None,
    )
    store.phase(run, "replaying")
    state = SimpleNamespace(
        run=run,
        coordinator=coordinator,
        effective="serial",
        scenario={
            "current": True,
            "input": {"current_profile": "serial"},
            "recommendation": {"decision": "change", "profile": "concurrent"},
        },
    )
    monkeypatch.setattr(
        changes, "observe", lambda _: {"engine": {"effective_profile": state.effective}}
    )
    monkeypatch.setattr(changes, "read", lambda _: state.scenario)
    return state


def ask(twin, key=None, **values):
    body = ProfileChangeRequest(
        **(
            {
                "experiment_id": UUID(twin.run),
                "profile": "concurrent",
                "scenario_id": uuid4(),
            }
            | values
        )
    )
    return request(twin.coordinator, "operator", key or str(uuid4()), body)


def test_confirmed_change_is_accepted_once_and_repeats_return_it(twin):
    key = str(uuid4())
    operation = ask(twin, key, scenario_id=UUID(int=7))
    assert operation["kind"] == "profile_change" and operation["state"] == "accepted"
    assert operation["scenario_id"] == str(UUID(int=7))
    assert ask(twin, key, scenario_id=UUID(int=7))["id"] == operation["id"]
    with pytest.raises(Conflict) as busy:
        ask(twin)
    assert busy.value.code == "change_pending"
    with pytest.raises(Conflict) as reused:
        ask(twin, key, profile="serial", scenario_id=None)
    assert reused.value.code == "idempotency_conflict"
    change = twin.coordinator.store.change(operation["id"])
    assert (change["previous"], change["profile"]) == ("serial", "concurrent")
    activity = twin.coordinator.store.page("activity")["items"]
    assert activity[0]["action"] == "profile_change_requested"
    assert activity[0]["detail"] == "serial → concurrent"


@pytest.mark.parametrize(
    "setup,code",
    [
        (lambda t: t.coordinator.store.phase(t.run, "warming"), "change_not_applicable"),
        (
            lambda t: t.coordinator.store.stop("operator", str(uuid4()), t.run),
            "change_not_applicable",
        ),
        (lambda t: setattr(t, "effective", None), "profile_unverified"),
        (lambda t: setattr(t, "effective", "concurrent"), "profile_already_active"),
        (lambda t: t.scenario.update(current=False), "scenario_expired"),
        (lambda t: t.scenario["recommendation"].update(decision="keep"), "scenario_mismatch"),
        (lambda t: t.scenario["input"].update(current_profile="concurrent"), "scenario_mismatch"),
    ],
)
def test_change_is_revalidated_at_confirmation(twin, setup, code):
    setup(twin)
    with pytest.raises(Conflict) as rejected:
        ask(twin)
    assert rejected.value.code == code
    assert twin.coordinator.store.changes() == []


def test_manual_change_needs_no_scenario(twin):
    twin.scenario = None  # read() would fail if it were consulted
    assert ask(twin, scenario_id=None)["scenario_id"] is None


def test_phases_are_recorded_and_terminal_outcome_is_kept(twin):
    store = twin.coordinator.store
    id = ask(twin)["id"]
    for phase in ("draining", "restarting", "verifying", "warming"):
        store.advance_change(id, phase)
    store.advance_change(id, "completed", "verified", result={"timings": {"restart_s": 50}})
    store.advance_change(id, "failed", "late failure")
    store.advance_change(id, "completed", result={"evaluation": {"state": "evaluated"}})
    change = store.change(id)
    assert [p["phase"] for p in change["phases"]] == [
        "accepted",
        "draining",
        "restarting",
        "verifying",
        "warming",
        "completed",
    ]
    assert change["state"] == "completed" and change["reason"] == "verified"
    assert change["result"] == {
        "timings": {"restart_s": 50},
        "evaluation": {"state": "evaluated"},
    }
    assert store.operation(id)["state"] == "completed"


def test_expected_pause_counts_only_applied_changes_of_valid_runs(twin):
    store = twin.coordinator.store
    assert changes.pauses(store).count == 0
    id = ask(twin)["id"]
    transition = {"evaluation": {"transition": {"paused_seconds": 45.5}}}
    store.advance_change(id, "completed", result=transition)
    assert changes.pauses(store).count == 0  # the run has not proved its replay valid yet
    store.finish(twin.run, "completed", "verified", result={"valid_replay": True})
    summary = changes.pauses(store)
    assert (summary.count, summary.min_seconds, summary.median_seconds) == (1, 45.5, 45.5)
    assert summary.max_seconds == 45.5
    assert summary.drain_limit_seconds == changes.POLICY["drain_timeout_seconds"]


def test_coordinator_restart_interrupts_a_change_without_worker(twin):
    id = ask(twin)["id"]
    twin.coordinator.store.advance_change(id, "restarting")
    twin.coordinator.reconcile()  # the lease is free: no worker owns the engine
    change = twin.coordinator.store.change(id)
    assert change["state"] == "interrupted"
    assert twin.coordinator.store.get(twin.run)["state"] == "interrupted"


def model():
    scales = {key: b - a for key, (a, b) in BOUNDS.items()}
    return {
        "version": "frozen-a",
        "protocol": {
            "window_seconds": 600,
            "minimum_window_samples": 100,
            "domain_margin_fraction": 0.05,
        },
        "reference": {
            "max_num_seqs": {"serial": 1, "concurrent": 4},
            "max_num_batched_tokens": 512,
        },
        "profiles": {
            p: {"bounds": BOUNDS, "scales": scales, "parameters": PARAMS}
            for p in ("serial", "concurrent")
        },
    }


def changed_run(after_seconds=700, speed=1):
    """300 s on the old engine, a 60 s pause, then the new engine; events follow the twin."""
    second = 10**9
    start, paused, resumed = 10 * second, 310 * second, 370 * second
    events = []
    for k in range(int((300 + after_seconds) / 5)):
        offset = k * 5 * second
        scheduled = start + offset if offset < 300 * second else resumed + offset - 300 * second
        events.append(
            {
                "source_row": k + 1,
                "input_tokens": 300 + (k * 37) % 600,
                "output_tokens": 10 + (k * 11) % 40,
                "scheduled_offset_ns": offset,
                "scheduled_ns": scheduled,
            }
        )
    after = [e for e in events if e["scheduled_ns"] >= resumed]
    requests = [
        ((e["scheduled_ns"] - resumed) / 1e9, e["input_tokens"], e["output_tokens"]) for e in after
    ]
    simulated = simulate(requests, 4, PARAMS, 512)
    for e, (first, finish) in zip(after, simulated, strict=True):
        e.update(
            state="completed",
            sent_ns=e["scheduled_ns"],
            emission_delay_ms=0,
            ttft_ms=(first - (e["scheduled_ns"] - resumed) / 1e9) * 1000,
            finished_ns=resumed + int(finish * 1e9),
            usage={"completion_tokens": e["output_tokens"]},
        )
    for e in events[: len(events) - len(after)]:
        e.update(
            state="completed",
            sent_ns=e["scheduled_ns"],
            emission_delay_ms=0,
            ttft_ms=4000,
            finished_ns=e["scheduled_ns"] + 5 * second,
            usage={"completion_tokens": e["output_tokens"]},
        )
    pauses = [
        {
            "paused_ns": paused,
            "resumed_ns": resumed,
            "next_index": len(events) - len(after),
            "in_flight_at_pause": 1,
            "drained": True,
            "engine_changed": True,
            "deferred_arrivals": 12,
        }
    ]
    end = resumed + after_seconds * second + 60 * second
    summary = summarize(events, start, end, 20, 100, 600, 100, pauses)
    expected = window_values(requests, simulated, 0, 600)
    record = {
        "speed_multiplier": speed,
        "replay": {"events": events, "pauses": pauses, "summary": summary},
    }
    return record, expected


def completed_change():
    return {"profile": "concurrent", "previous": "serial", "result": {"segment": 1}}


def test_first_full_window_after_the_change_is_contrasted_with_both_forecasts():
    record, expected = changed_run()
    result = evaluate(model(), record, completed_change())
    assert result["state"] == "evaluated" and result["model_version"] == "frozen-a"
    assert (
        result["window"]["sample_count"] == 120 and result["features"]["initial_outstanding"] == 0
    )
    assert result["observed"]["p95_ttft_ms"] == pytest.approx(expected["p95_ttft_ms"])
    assert result["relative_errors"]["p95_ttft_ms"] == pytest.approx(0, abs=1e-9)
    # Not changing is forecast on the same arrivals as the counterfactual.
    assert all(result["predicted"][p] for p in ("serial", "concurrent"))
    assert result["transition"] == {
        "paused_seconds": 60,
        "in_flight_at_pause": 1,
        "deferred_arrivals": 12,
    }


@pytest.mark.parametrize(
    "case,reason",
    [
        (lambda: (None, changed_run()[0], completed_change()), "calibration_unavailable"),
        (lambda: (model(), changed_run(speed=2)[0], completed_change()), "speed_not_calibrated"),
        (
            lambda: (model(), changed_run()[0], completed_change() | {"result": {}}),
            "change_not_applied",
        ),
        (
            lambda: (model(), changed_run(after_seconds=500)[0], completed_change()),
            "observed_window_not_evaluable",
        ),
    ],
)
def test_evaluation_abstains_without_a_comparable_window(case, reason):
    result = evaluate(*case())
    assert result["state"] == "not_evaluable" and result["reason"] == reason
