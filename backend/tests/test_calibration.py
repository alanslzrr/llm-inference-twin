import copy
import json
from pathlib import Path

import pytest
from twin.calibration_features import FEATURES, causal_features, persistence
from twin.calibration_model import (
    assess,
    causal_schedule,
    fit,
    predict,
    schedule,
    select,
    simulate,
    window_values,
)

ROOT = Path(__file__).parents[2]
TRUTH = {"step_seconds": 0.02, "prefill_seconds_per_token": 0.0021}


def protocol():
    value = json.loads((ROOT / "config/campaign-protocol-v1.json").read_text())
    return value | {"regimes": ["low"]}


def reference():
    return json.loads((ROOT / "config/calibration-reference.json").read_text())


def feature():
    return dict(zip(FEATURES, [0.5, 200, 20, 0], strict=True))


def run(seed, start_ns=0):
    """Two 600 s windows of known load; events carry the observable replay fields."""
    events = []
    for k in range(240):
        offset = k * 5 + seed % 3
        sent = start_ns + offset * 10**9
        events.append(
            {
                "source_row": k,
                "scheduled_offset_ns": offset * 10**9,
                "input_tokens": 300 + (k * 37 + seed) % 900,
                "output_tokens": 10 + (k * 11 + seed) % 60,
                "sent_ns": sent,
                "finished_ns": sent + 3 * 10**9,
                "state": "completed",
                "usage": {"completion_tokens": 10 + (k * 11 + seed) % 60},
            }
        )
    return {"start_ns": start_ns, "events": events}


def rows_for(runs, profile, partition, params=TRUTH):
    rows = []
    for id, data in runs.items():
        requests = schedule(data)
        simulated = simulate(requests, reference()["max_num_seqs"][profile], params, 512)
        for index in range(2):
            rows.append(
                {
                    "run_id": id,
                    "profile": profile,
                    "partition": partition,
                    "stage": partition,
                    "regime": "low",
                    "evaluable": True,
                    "index": index,
                    "oracle": feature(),
                    "causal": {"values": feature(), "reasons": []},
                    "baseline": None,
                    "targets": window_values(requests, simulated, index, 600),
                }
            )
    return rows


def campaign():
    runs = {f"{p}{i}": run(i) for p in ("serial", "concurrent") for i in range(2)}
    tuning = {f"{p}-tune": run(7) for p in ("serial", "concurrent")}
    rows = [
        r
        for p in ("serial", "concurrent")
        for r in rows_for({k: v for k, v in runs.items() if k.startswith(p)}, p, "calibration")
    ]
    rows += [
        r
        for p in ("serial", "concurrent")
        for r in rows_for({f"{p}-tune": tuning[f"{p}-tune"]}, p, "tuning")
    ]
    return rows, runs | tuning


def test_simulation_respects_token_budget_sequences_and_fifo():
    params = {"step_seconds": 0.01, "prefill_seconds_per_token": 0.001}
    pair = [(0, 100, 2), (0, 100, 2)]
    serial = simulate(pair, 1, params, 512)
    assert serial[0] == pytest.approx((0.11, 0.12))
    assert serial[1][0] == pytest.approx(0.23)  # waits for the only sequence slot
    concurrent = simulate(pair, 4, params, 512)
    assert concurrent[0][0] == concurrent[1][0] == pytest.approx(0.21)
    long = simulate([(0, 1200, 1)], 1, params, 512)
    assert long[0] == pytest.approx((0.01 * 3 + 1.2, 0.01 * 3 + 1.2))  # three prefill chunks
    late = simulate([(5, 100, 1)], 1, params, 512)
    assert late[0][0] == pytest.approx(5.11)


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
    # 101 observed arrivals; the open request contributes no output length yet.
    assert before["values"]["output_tokens_per_second"] == pytest.approx(101 / 300 * 20)
    assert before["outstanding"] == 1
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


def test_fit_recovers_parameters_from_calibration_only_and_rejects_test():
    rows, runs = campaign()
    model = fit(rows, runs, protocol(), reference(), {})
    for profile in ("serial", "concurrent"):
        assert model["profiles"][profile]["parameters"] == TRUTH
        assert model["profiles"][profile]["independent_runs"] == 2
    corrupted = copy.deepcopy(rows)
    for r in corrupted:
        if r["partition"] == "tuning":
            r["targets"]["p95_ttft_ms"] *= 50
    assert fit(corrupted, runs, protocol(), reference(), {}) == model
    test = dict(rows[0], partition="test", stage="test")
    with pytest.raises(ValueError, match="Test"):
        fit(rows + [test], runs, protocol(), reference(), {})


def test_one_run_per_condition_cannot_be_accepted():
    rows, runs = campaign()
    single = [r for r in rows if r["run_id"] not in ("serial1", "concurrent1")]
    model = fit(single, runs, protocol(), reference(), {})
    assert model["profiles"]["serial"]["runs_per_regime"] == {"low": 1}
    chosen = select(model, single, runs)
    assert chosen["profiles"][0]["reports"][0]["passes"] and not chosen["calibrated"]


def test_prediction_abstains_outside_domain_or_without_profile():
    rows, runs = campaign()
    model = fit([r for r in rows if r["profile"] == "serial"], runs, protocol(), reference(), {})
    requests = schedule(runs["serial0"])
    assert predict(model, "serial", requests, 0, feature())["evaluable"]
    assert predict(model, "concurrent", requests, 0, feature())["reason"] == (
        "profile_without_calibration"
    )
    for change in (
        {"arrival_rate": 99},
        {"initial_outstanding": 1},
        {"arrival_rate": float("nan")},
    ):
        assert not predict(model, "serial", requests, 0, feature() | change)["evaluable"]


def test_known_load_fidelity_gates_freezing_and_forecasts_are_reported():
    rows, runs = campaign()
    model = fit(rows, runs, protocol(), reference(), {})
    chosen = select(model, rows, runs)
    assert chosen["calibrated"] and all(p["accepted"] for p in chosen["profiles"])
    for r in rows:  # a wrong load forecast is reported but never blocks known-load fidelity
        r["causal"]["values"] = feature() | {"arrival_rate": 99}
    chosen = select(model, rows, runs)
    causal = [p["reports"][1] for p in chosen["profiles"]]
    assert chosen["calibrated"] and not any(r["passes"] for r in causal)
    tuning = [r for r in rows if r["partition"] == "tuning" and r["profile"] == "serial"]
    tuning[0]["targets"]["p95_ttft_ms"] *= 2
    report = assess(model, tuning, runs, "oracle")
    assert report["errors"]["p95_ttft_ms"]["maximum"] == pytest.approx(0.5)
    assert not select(model, rows, runs)["calibrated"]
    tuning[0]["evaluable"] = False
    report = assess(model, tuning, runs, "oracle")
    assert report["coverage"] == 0.5
    assert report["windows"][0]["prediction"]["reason"] == "invalid_target_window"
    assert assess(model, tuning[:1], runs, "causal")["total_windows"] == 0  # first window


def test_causal_schedule_hides_future_rows_and_open_lengths():
    data = run(1)
    cutoff = 600 * 10**9
    for e in data["events"]:
        if 590 * 10**9 <= e["sent_ns"] < cutoff:
            e["finished_ns"] = cutoff + 10**9  # still open at the boundary
    before = causal_schedule(data, 1, 600)
    changed = copy.deepcopy(data)
    for e in changed["events"]:
        e["output_tokens"] = 99999  # requested lengths are replay targets, never inputs
        if e["sent_ns"] >= 590 * 10**9:
            e["usage"] = {"completion_tokens": 88888}
    assert causal_schedule(changed, 1, 600) == before
    assert all(a < 1200 for a, _, _ in before) and max(o for _, _, o in before) < 1000
    assert len(before) == 2 * sum(e["sent_ns"] < cutoff for e in data["events"])
