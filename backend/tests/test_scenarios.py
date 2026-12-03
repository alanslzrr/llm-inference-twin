import json
from uuid import UUID

import pytest
import twin.scenarios as scenarios
from twin.calibration_model import schedule, simulate, window_values
from twin.experiment_store import Conflict
from twin.scenarios import ScenarioRequest, calculate, read, recent, recommend, scaled

SERIAL = "11111111-1111-4111-8111-111111111111"
FAST = "22222222-2222-4222-8222-222222222222"
CHANGED = "33333333-3333-4333-8333-333333333333"
PARAMS = {"step_seconds": 0.02, "prefill_seconds_per_token": 0.0021}
BOUNDS = {
    "arrival_rate": [0.18, 0.26],
    "input_tokens_per_second": [100, 250],
    "output_tokens_per_second": [5, 15],
    "initial_outstanding": [0, 10],
}


def model(version="frozen-a", profiles=("serial", "concurrent")):
    scales = {key: b - a for key, (a, b) in BOUNDS.items()}
    return {
        "version": version,
        "protocol": {
            "profiles": ["serial", "concurrent"],
            "window_seconds": 600,
            "minimum_window_samples": 100,
            "domain_margin_fraction": 0.05,
            "error_limits": {"p95_ttft_ms": 0.15, "completed_requests_per_second": 0.10},
            "model_selection_sha256": "s" * 64,
        },
        "reference": {
            "max_num_seqs": {"serial": 1, "concurrent": 4},
            "max_num_batched_tokens": 512,
        },
        "profiles": {
            p: {"bounds": BOUNDS, "scales": scales, "parameters": PARAMS} for p in profiles
        },
        "provenance": {"runs": [{"run_id": SERIAL, "stage": "tuning"}]},
    }


def record(profile="serial", speed=1):
    """1200 s replay at 0.2 requests/s; observed windows come from the same simulation."""
    events = [
        {
            "scheduled_offset_ns": k * 5 * 10**9,
            "input_tokens": 300 + (k * 37) % 900,
            "output_tokens": 10 + (k * 11) % 60,
        }
        for k in range(240)
    ]
    replay = {"events": events}
    simulated = simulate(schedule(replay), 1, PARAMS, 512)
    windows = [
        window_values(schedule(replay), simulated, index, 600) | {"index": index, "evaluable": True}
        for index in range(2)
    ]
    return {
        "state": "validated",
        "profile": profile,
        "speed_multiplier": speed,
        "selection_sha256": "s" * 64,
        "protocol": {"window_seconds": 600},
        "prepared_manifest": {"load": {"name": "tuning-medium"}},
        "started_at": "2026-11-14T05:00:00+00:00",
        "replay": replay
        | {"duration_ns": 1200 * 10**9, "summary": {"valid_replay": True, "windows": windows}},
    }


@pytest.fixture
def twin(tmp_path, monkeypatch):
    changed = record()
    changed["replay"]["pauses"] = [{"engine_changed": True}]
    for id, value in [(SERIAL, record()), (FAST, record(speed=2)), (CHANGED, changed)]:
        (tmp_path / "runs" / id).mkdir(parents=True)
        (tmp_path / "runs" / id / "run.json").write_text(json.dumps(value))
    state = {"model": model()}
    monkeypatch.setattr(scenarios, "runs", lambda: tmp_path / "runs")
    monkeypatch.setattr(scenarios, "frozen_model", lambda: state["model"])
    monkeypatch.setenv("TWIN_SCENARIO_STORAGE", str(tmp_path / "scenarios"))
    return state


def ask(**values):
    return ScenarioRequest(
        **({"source_run_id": UUID(SERIAL), "current_profile": "serial"} | values)
    )


def test_forty_percent_for_five_minutes_compresses_arrivals_and_keeps_the_mix():
    base = [(t, 500, 20) for t in range(0, 1200, 5)]
    surge = scaled(base, 1.4, 300, 300)
    assert [a for a, *_ in surge if a < 300] == [t for t in range(0, 300, 5)]
    assert sum(300 <= a < 600 for a, *_ in surge) == 84  # 420 s of registered load in 300 s
    assert surge[144][0] == pytest.approx(600)  # the source arrival at 720 s
    assert sorted(i for _, i, _ in surge) == sorted(i for _, i, _ in base)


def test_surge_scenario_is_stored_with_assumptions_and_does_not_need_the_engine(twin):
    scenario = calculate(ask(load_factor=1.4, change_start_s=300, change_seconds=300), "operator")
    serial = scenario["profiles"][0]
    assert serial["windows"][0]["sample_count"] == 144
    assert serial["windows"][0]["features"]["arrival_rate"] == pytest.approx(0.24)
    assert scenario["assumptions"]["initial_state"] == "warm_empty"
    assert scenario["source"]["role"] == "tuning" and scenario["actor"] == "operator"
    assert serial["slo_margin_ms"] == pytest.approx(serial["worst_p95_ttft_ms"] - 800)
    assert scenario["recommendation"]["decision"] in {"keep", "change"}
    assert read(scenario["id"]) == scenario and recent() == [scenario]


def test_observations_are_contrasted_only_with_the_same_load_and_profile(twin):
    same = calculate(ask(horizon_seconds=1200), "operator")
    serial, concurrent = same["profiles"]
    assert all(w["relative_errors"]["p95_ttft_ms"] == 0 for w in serial["windows"])
    assert all(w["observed"] is None for w in concurrent["windows"])
    changed = calculate(ask(load_factor=1.1, change_seconds=600), "operator")
    assert all(w["observed"] is None for p in changed["profiles"] for w in p["windows"])


def test_load_outside_the_calibrated_domain_abstains(twin):
    scenario = calculate(ask(load_factor=2, change_seconds=300), "operator")
    window = scenario["profiles"][0]["windows"][0]
    assert not window["evaluable"] and window["reason"] == "outside_training_bounds"
    assert "arrival_rate" in window["outside"] and window["predicted"] is None
    assert scenario["recommendation"]["decision"] == "not_evaluable"


def test_windows_with_too_few_requests_are_not_evaluable(twin):
    scenario = calculate(ask(load_factor=0.5, change_seconds=600), "operator")
    window = scenario["profiles"][0]["windows"][0]
    assert window["sample_count"] == 60 and window["reason"] == "insufficient_samples"


def test_profiles_without_calibration_or_frozen_reference_block_recommendations(twin):
    twin["model"] = model(profiles=())
    scenario = calculate(ask(), "operator")
    assert {w["reason"] for p in scenario["profiles"] for w in p["windows"]} == {
        "profile_without_calibration"
    }
    assert scenario["recommendation"]["decision"] == "not_evaluable"
    twin["model"] = None
    with pytest.raises(Conflict) as rejected:
        calculate(ask(), "operator")
    assert rejected.value.code == "calibration_unavailable"


def test_recommendations_expire_when_the_reference_changes(twin):
    scenario = calculate(ask(), "operator")
    twin["model"] = model(version="frozen-b")
    assert not read(scenario["id"])["current"]
    twin["model"] = None
    assert not recent()[0]["current"]


@pytest.mark.parametrize(
    "values,code",
    [
        ({"source_run_id": UUID(FAST)}, "scenario_source_incompatible"),
        ({"source_run_id": UUID(CHANGED)}, "scenario_source_incompatible"),
        ({"source_run_id": UUID(int=3)}, "scenario_source_not_found"),
        ({"horizon_seconds": 900}, "scenario_horizon_invalid"),
        ({"change_start_s": 500, "change_seconds": 300}, "scenario_horizon_invalid"),
        (
            {"horizon_seconds": 1200, "load_factor": 1.4, "change_seconds": 300},
            "scenario_source_too_short",
        ),
    ],
)
def test_incompatible_sources_and_horizons_are_rejected(twin, values, code):
    with pytest.raises(Conflict) as rejected:
        calculate(ask(**values), "operator")
    assert rejected.value.code == code
    assert not recent()


def forecast(profile, p95):
    return {"profile": profile, "evaluable": True, "worst_p95_ttft_ms": p95}


@pytest.mark.parametrize(
    "serial,concurrent,decision,profile,reason,limited",
    [
        (700, 300, "keep", "serial", "current_meets_slo", False),
        (10000, 8000, "change", "concurrent", "improvement_exceeds_tolerance", True),
        (10000, 9000, "keep", "serial", "difference_within_tolerance", True),
        (900, 500, "change", "concurrent", "improvement_exceeds_tolerance", False),
    ],
)
def test_change_only_when_current_misses_and_gain_exceeds_twin_error(
    serial, concurrent, decision, profile, reason, limited
):
    result = recommend(
        "serial", [forecast("serial", serial), forecast("concurrent", concurrent)], 0.15
    )
    assert (result["decision"], result["profile"], result["reasons"]) == (
        decision,
        profile,
        [reason],
    )
    assert (result["limitations"] == ["no_profile_meets_slo"]) is limited


def test_sources_and_saved_scenarios_expose_load_name(twin):
    listed = scenarios.sources()
    assert listed and listed[0]["load_name"] == "tuning-medium"
    created = calculate(ScenarioRequest(source_run_id=UUID(SERIAL), current_profile="serial"), "op")
    assert created["source"]["load_name"] == "tuning-medium"
    # Legacy scenario JSON without load_name gets hydrated from run.json when read back.
    saved_path = scenarios.storage() / f"{created['id']}.json"
    saved = json.loads(saved_path.read_text())
    saved["source"].pop("load_name", None)
    saved_path.write_text(json.dumps(saved))
    assert read(created["id"])["source"]["load_name"] == "tuning-medium"
    assert recent(5)[0]["source"]["load_name"] == "tuning-medium"
