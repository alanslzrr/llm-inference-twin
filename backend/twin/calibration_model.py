"""Scheduler simulation fitted on calibration only; explicit domain and abstention."""

import hashlib
import itertools
import json
import math
from statistics import mean, median

from twin.calibration_features import FEATURES
from twin.replay_metrics import percentile95

TARGETS = ("p95_ttft_ms", "completed_requests_per_second")


def finite_features(values):
    return (
        isinstance(values, dict)
        and set(values) == set(FEATURES)
        and all(type(v) in (int, float) and math.isfinite(v) and v >= 0 for v in values.values())
    )


def domain(points):
    """Observed bounds and distance scales; shared by fitting and campaign design review."""
    bounds = {key: [min(p[key] for p in points), max(p[key] for p in points)] for key in points[0]}
    return bounds, {key: max(b - a, abs(a) * 0.1, 1e-6) for key, (a, b) in bounds.items()}


def outside(features, bounds, scales, margin):
    return [
        key
        for key, (a, b) in bounds.items()
        if not a - margin * scales[key] <= features[key] <= b + margin * scales[key]
    ]


def simulate(requests, max_num_seqs, params, budget):
    """Requests are (arrival_s, input_tokens, output_tokens); returns (first_output_s, finish_s)."""
    order = sorted(range(len(requests)), key=lambda k: requests[k][0])
    step = params["step_seconds"]
    prefill = params["prefill_seconds_per_token"]
    result = [None] * len(requests)
    waiting, running, now, arrived = [], [], 0.0, 0
    while arrived < len(order) or waiting or running:
        while arrived < len(order) and requests[order[arrived]][0] <= now:
            k = order[arrived]
            waiting.append([k, requests[k][1], requests[k][2]])
            arrived += 1
        if not waiting and not running:
            now = requests[order[arrived]][0]
            continue
        decoding = [r for r in running if r[1] == 0]
        left = budget - len(decoding)
        chunked, first = 0, []
        # Running prefills continue first; waiting requests are admitted in FIFO order.
        for r in [r for r in running if r[1] > 0]:
            take = min(r[1], max(left, 0))
            r[1], left, chunked = r[1] - take, left - take, chunked + take
            if take and r[1] == 0:
                first.append(r)
        while waiting and len(running) < max_num_seqs and left > 0:
            r = waiting.pop(0)
            running.append(r)
            take = min(r[1], left)
            r[1], left, chunked = r[1] - take, left - take, chunked + take
            if r[1] == 0:
                first.append(r)
        now += step + prefill * chunked
        for r in first:
            result[r[0]] = [now, None]
            r[2] -= 1
        for r in decoding:
            r[2] -= 1
        for r in [r for r in running if r[1] == 0 and r[2] <= 0]:
            result[r[0]][1] = now
            running.remove(r)
    return [tuple(r) for r in result]


def window_values(requests, simulated, index, width):
    left, right = index * width, (index + 1) * width
    cohort = [k for k, r in enumerate(requests) if left <= r[0] < right]
    if not cohort:
        return None
    return {
        "p95_ttft_ms": percentile95([(simulated[k][0] - requests[k][0]) * 1000 for k in cohort]),
        "completed_requests_per_second": sum(left <= s[1] < right for s in simulated) / width,
    }


def schedule(run):
    """Known future load of a replay: planned offsets and requested lengths."""
    return [
        (e["scheduled_offset_ns"] / 1e9, e["input_tokens"], e["output_tokens"])
        for e in run["events"]
    ]


def fit(rows, runs, protocol, reference, provenance):
    if any(r["partition"] not in {"calibration", "tuning"} for r in rows):
        raise ValueError("Test results must never enter CP-08 fitting or selection")
    eligible = [
        r
        for r in rows
        if r["partition"] == "calibration"
        and r["stage"] == "calibration"
        and r["evaluable"]
        and finite_features(r["oracle"])
    ]
    width = protocol["window_seconds"]
    grid = reference["grid"]
    profiles = {}
    for profile in protocol["profiles"]:
        points = [r for r in eligible if r["profile"] == profile]
        if not points:
            continue
        bounds, scales = domain([r["oracle"] for r in points])
        by_run = {}
        for r in points:
            by_run.setdefault(r["run_id"], []).append(r)
        best = None
        for values in itertools.product(*grid.values()):
            params = dict(zip(grid, values, strict=True))
            worst = 0.0
            for run_id, windows in by_run.items():
                requests = schedule(runs[run_id])
                simulated = simulate(
                    requests,
                    reference["max_num_seqs"][profile],
                    params,
                    reference["max_num_batched_tokens"],
                )
                for w in windows:
                    predicted = window_values(requests, simulated, w["index"], width)
                    worst = max(
                        worst,
                        abs(math.log(predicted["p95_ttft_ms"] / w["targets"]["p95_ttft_ms"])),
                    )
            if best is None or worst < best[0]:
                best = (worst, params)
        profiles[profile] = {
            "bounds": bounds,
            "scales": scales,
            "parameters": best[1],
            "calibration_max_abs_log_error": best[0],
            "calibration_windows": len(points),
            "independent_runs": len(by_run),
            "runs_per_regime": {
                regime: len({r["run_id"] for r in points if r["regime"] == regime})
                for regime in protocol["regimes"]
            },
        }
    result = {
        "schema_version": 2,
        "method": reference["method"],
        "feature_names": list(FEATURES),
        "profiles": profiles,
        "protocol": protocol,
        "reference": reference,
        "provenance": provenance,
        "status": "candidate",
        "calibrated": False,
    }
    result["version"] = hashlib.sha256(
        json.dumps(result, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    return result


def predict(model, profile, requests, index, features):
    """Window values for a request schedule; abstains outside the calibrated load domain."""
    block = model["profiles"].get(profile)
    if not finite_features(features):
        return {"evaluable": False, "reason": "missing_or_invalid_features", "values": None}
    if not block:
        return {"evaluable": False, "reason": "profile_without_calibration", "values": None}
    margin = model["protocol"]["domain_margin_fraction"]
    if outside(features, block["bounds"], block["scales"], margin):
        return {"evaluable": False, "reason": "outside_training_bounds", "values": None}
    reference = model["reference"]
    simulated = simulate(
        requests,
        reference["max_num_seqs"][profile],
        block["parameters"],
        reference["max_num_batched_tokens"],
    )
    values = window_values(requests, simulated, index, model["protocol"]["window_seconds"])
    if values is None:
        return {"evaluable": False, "reason": "empty_forecast_cohort", "values": None}
    return {"evaluable": True, "reason": None, "values": values}


def causal_schedule(run, index, width):
    """Arrivals observed before the boundary, then the previous window persisted forward."""
    cutoff = run["start_ns"] + index * width * 10**9

    def known(e):
        return (
            e.get("finished_ns") is not None
            and e["finished_ns"] < cutoff
            and e["state"] == "completed"
            and e.get("usage")
        )

    past = [e for e in run["events"] if e.get("sent_ns") is not None and e["sent_ns"] < cutoff]
    completed = [e["usage"]["completion_tokens"] for e in past if known(e)]
    if not completed:
        return None
    # Open requests keep an estimated length: their final usage is not observable yet.
    estimate = round(mean(completed))
    history = [
        (
            (e["sent_ns"] - run["start_ns"]) / 1e9,
            e["input_tokens"],
            e["usage"]["completion_tokens"] if known(e) else estimate,
        )
        for e in past
    ]
    left = (index - 1) * width
    return history + [(a + width, i, o) for a, i, o in history if left <= a < index * width]


def assess(model, rows, runs, mode):
    width = model["protocol"]["window_seconds"]
    details = []
    for row in rows:
        if row["partition"] != "tuning" or (mode != "oracle" and row["index"] == 0):
            continue
        if not row["evaluable"]:
            prediction = {"evaluable": False, "reason": "invalid_target_window", "values": None}
        elif mode == "persistence":
            prediction = {
                "evaluable": row["baseline"] is not None,
                "reason": None if row["baseline"] is not None else "insufficient_past_targets",
                "values": row["baseline"],
            }
        elif mode == "oracle":
            prediction = predict(
                model, row["profile"], schedule(runs[row["run_id"]]), row["index"], row["oracle"]
            )
        elif row["causal"]["values"] is None:
            prediction = {
                "evaluable": False,
                "reason": ",".join(row["causal"]["reasons"]),
                "values": None,
            }
        else:
            requests = causal_schedule(runs[row["run_id"]], row["index"], width)
            prediction = (
                predict(model, row["profile"], requests, row["index"], row["causal"]["values"])
                if requests
                else {"evaluable": False, "reason": "no_completed_outputs", "values": None}
            )
        errors = None
        if prediction["evaluable"]:
            errors = {
                key: abs(prediction["values"][key] - row["targets"][key]) / row["targets"][key]
                if row["targets"][key] > 0
                else (0 if prediction["values"][key] == 0 else None)
                for key in TARGETS
            }
        details.append(
            {
                "run_id": row["run_id"],
                "profile": row["profile"],
                "index": row["index"],
                "targets": row["targets"],
                "prediction": prediction,
                "relative_errors": errors,
            }
        )
    predicted = [r for r in details if r["relative_errors"] is not None]
    errors = {}
    for key in TARGETS:
        values = [
            r["relative_errors"][key] for r in predicted if r["relative_errors"][key] is not None
        ]
        errors[key] = {
            "median": median(values) if values else None,
            "maximum": max(values) if values else None,
            "within_limit_fraction": sum(
                v <= model["protocol"]["error_limits"][key] for v in values
            )
            / len(predicted)
            if predicted
            else None,
        }
    coverage = len(predicted) / len(details) if details else 0
    passed = (
        bool(details)
        and coverage >= model["protocol"]["minimum_tuning_coverage"]
        and all(
            errors[key]["maximum"] is not None and errors[key]["within_limit_fraction"] == 1
            for key in TARGETS
        )
    )
    return {
        "mode": mode,
        "total_windows": len(details),
        "predicted_windows": len(predicted),
        "coverage": coverage,
        "errors": errors,
        "passes": passed,
        "windows": details,
    }


def select(model, rows, runs):
    """Known-load fidelity per profile gates freezing; forecasts are reported, never gating."""
    evaluations = []
    for profile in model["protocol"]["profiles"]:
        own = [r for r in rows if r["profile"] == profile]
        reports = [assess(model, own, runs, mode) for mode in ("oracle", "causal", "persistence")]
        evaluations.append(
            {
                "profile": profile,
                "parameters": model["profiles"].get(profile, {}).get("parameters"),
                "reports": reports,
                # One run per condition cannot show repeatability, even if tuning errors are low.
                "accepted": reports[0]["passes"]
                and all(
                    model["profiles"].get(profile, {}).get("runs_per_regime", {}).get(regime, 0)
                    >= model["protocol"]["minimum_replicate_runs"]
                    for regime in model["protocol"]["regimes"]
                ),
            }
        )
    calibrated = all(e["accepted"] for e in evaluations)
    return {
        "status": "ready_to_freeze" if calibrated else "insufficient_validation",
        "profiles": evaluations,
        "calibrated": calibrated,
    }
