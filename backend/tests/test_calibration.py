import copy
import json
from pathlib import Path

import pytest
from twin.calibration_features import FEATURES, causal_features, persistence
from twin.calibration_model import assess, fit, predict, select


def protocol():
    return json.loads((Path(__file__).parents[2] / "config/campaign-protocol-v1.json").read_text())


def feature():
    return dict(zip(FEATURES, [0.5, 200, 300, 20, 30, 0.2, 0], strict=True))


def row(id, profile="serial", partition="calibration", value=100):
    return {
        "run_id": id,
        "profile": profile,
        "partition": partition,
        "stage": partition,
        "evaluable": True,
        "oracle": feature(),
        "causal": {"values": feature()},
        "baseline": {"p95_ttft_ms": value, "completed_requests_per_second": 0.5},
        "index": 1,
        "targets": {"p95_ttft_ms": value, "completed_requests_per_second": 0.5},
    }


def test_causal_features_ignore_future_lengths_and_outcomes():
    events = []
    for i in range(100):
        sent = (i + 1) * 10**9
        events.append(
            {
                "sent_ns": sent,
                "finished_ns": sent + 10**8,
                "first_output_ns": sent + 10**7,
                "input_tokens": 100,
                "output_tokens": 20,
                "usage": {"completion_tokens": 20},
                "state": "completed",
            }
        )
    pending = {
        "sent_ns": 290 * 10**9,
        "finished_ns": 400 * 10**9,
        "first_output_ns": 350 * 10**9,
        "input_tokens": 50,
        "output_tokens": 999,
        "usage": {"completion_tokens": 999},
        "state": "completed",
    }
    future = {
        "sent_ns": 301 * 10**9,
        "finished_ns": 302 * 10**9,
        "first_output_ns": 301 * 10**9,
        "input_tokens": 999,
        "output_tokens": 999,
        "usage": {"completion_tokens": 999},
        "state": "completed",
    }
    events.extend([pending, future])
    cutoff = 300 * 10**9
    before = causal_features(events, cutoff)
    assert before["values"]["mean_output_tokens"] == 20 and before["outstanding"] == 1
    changed = copy.deepcopy(events)
    for e in changed:
        e["output_tokens"] = 123456  # replay targets must never enter causal inputs
    changed[-1].update(input_tokens=999999, usage={"completion_tokens": 999999}, state="failed")
    changed[-2].update(
        usage={"completion_tokens": 888888}, state="failed", first_output_ns=399 * 10**9
    )
    assert causal_features(changed, cutoff) == before
    assert persistence(events, cutoff) is None  # unresolved first output cannot become known early
    assert causal_features(events[:20], cutoff)["values"] is None
    assert persistence(events[:100], cutoff) == {
        "p95_ttft_ms": 10,
        "completed_requests_per_second": 100 / 300,
    }
    changed[-2]["finished_ns"] = None
    assert persistence(changed, cutoff) is None


def test_independent_runs_required_not_duplicate_windows():
    rows = [row("one"), row("one")]
    model = fit(rows, protocol(), {})
    assert predict(model, "serial", feature(), 1)["reason"] == "insufficient_independent_support"
    rows.append(row("two", value=200))
    model = fit(rows, protocol(), {})
    assert predict(model, "serial", feature(), 1)["values"]["p95_ttft_ms"] == 150
    assert not predict(model, "concurrent", feature(), 1)["evaluable"]
    for change in (
        {"arrival_rate": 99},
        {"initial_outstanding": 1},
        {"arrival_rate": float("nan")},
    ):
        assert not predict(model, "serial", feature() | change, 1)["evaluable"]


def test_tuning_never_changes_training_bounds_or_predictions_and_test_rejected():
    train = [row("one"), row("two")]
    tuning = row("tuning", partition="tuning", value=99999)
    tuning["oracle"]["arrival_rate"] = 12345
    a = fit(train, protocol(), {})
    b = fit(train + [tuning], protocol(), {})
    assert a == b
    with pytest.raises(ValueError, match="Test"):
        fit(train + [row("test", partition="test")], protocol(), {})


def test_selection_reports_errors_and_coverage_per_profile_without_optimistic_filtering():
    train = [row(f"{p}{i}", p) for p in ("serial", "concurrent") for i in range(2)]
    tuning = [row(f"{p}-tune", p, "tuning") for p in ("serial", "concurrent")]
    model = fit(train, protocol(), {})
    assert select(model, tuning)["calibrated"]
    tuning[0]["targets"]["p95_ttft_ms"] = 1000
    report = assess(model, tuning, 1, "oracle")
    assert report["errors"]["p95_ttft_ms"]["maximum"] == 0.9 and report["coverage"] == 1
    assert not select(model, tuning)["calibrated"]
    tuning[0]["evaluable"] = False
    report = assess(model, tuning, 1, "causal")
    assert report["coverage"] == 0.5 and report["total_windows"] == 2
    assert report["windows"][0]["prediction"]["reason"] == "invalid_target_window"
    first = row("warmup", "serial", "tuning")
    first["index"] = 0
    assert assess(model, [first], 1, "causal")["total_windows"] == 0
    assert assess(model, [first], 1, "oracle")["total_windows"] == 1
