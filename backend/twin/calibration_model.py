"""Interpretable local empirical table; train-only scaling and explicit abstention."""

import hashlib
import json
import math
from statistics import median

from twin.calibration_features import FEATURES

TARGETS = ("p95_ttft_ms", "completed_requests_per_second")


def finite_features(values):
    return (
        isinstance(values, dict)
        and set(values) == set(FEATURES)
        and all(type(v) in (int, float) and math.isfinite(v) and v >= 0 for v in values.values())
    )


def fit(rows, protocol, provenance):
    eligible = [
        r
        for r in rows
        if r["partition"] == "calibration"
        and r["stage"] == "calibration"
        and r["evaluable"]
        and finite_features(r["oracle"])
    ]
    if any(r["partition"] not in {"calibration", "tuning"} for r in rows):
        raise ValueError("Test results must never enter CP-08 fitting or selection")
    profiles = {}
    for profile in protocol["profiles"]:
        points = [r for r in eligible if r["profile"] == profile]
        if not points:
            continue
        bounds = {
            key: [min(r["oracle"][key] for r in points), max(r["oracle"][key] for r in points)]
            for key in FEATURES
        }
        profiles[profile] = {
            "bounds": bounds,
            "scales": {key: max(b - a, abs(a) * 0.1, 1e-6) for key, (a, b) in bounds.items()},
            "points": points,
            "independent_runs": len({r["run_id"] for r in points}),
        }
    result = {
        "schema_version": 1,
        "method": "local median of nearest window per independent run",
        "feature_names": list(FEATURES),
        "profiles": profiles,
        "protocol": protocol,
        "provenance": provenance,
        "status": "candidate",
        "calibrated": False,
    }
    result["version"] = hashlib.sha256(
        json.dumps(result, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    return result


def predict(model, profile, features, radius):
    block = model["profiles"].get(profile)
    if not finite_features(features):
        return {"evaluable": False, "reason": "missing_or_invalid_features", "values": None}
    if not block:
        return {"evaluable": False, "reason": "profile_without_calibration", "values": None}
    margin = model["protocol"]["domain_margin_fraction"]
    if any(
        not a - margin * block["scales"][key] <= features[key] <= b + margin * block["scales"][key]
        for key, (a, b) in block["bounds"].items()
    ):
        return {"evaluable": False, "reason": "outside_training_bounds", "values": None}
    neighbors = {}
    for row in block["points"]:
        distance = max(
            abs(features[key] - row["oracle"][key]) / block["scales"][key] for key in FEATURES
        )
        previous = neighbors.get(row["run_id"])
        if distance <= radius and (previous is None or distance < previous[0]):
            neighbors[row["run_id"]] = (distance, row)
    if len(neighbors) < model["protocol"]["minimum_replicate_runs"]:
        return {"evaluable": False, "reason": "insufficient_independent_support", "values": None}
    return {
        "evaluable": True,
        "reason": None,
        "values": {
            key: median(r[1]["targets"][key] for r in neighbors.values()) for key in TARGETS
        },
        "support_run_ids": sorted(neighbors),
        "maximum_distance": max(x[0] for x in neighbors.values()),
    }


def assess(model, rows, radius, mode):
    details = []
    for row in rows:
        if row["partition"] != "tuning" or (mode != "oracle" and row["index"] == 0):
            continue
        features = row["oracle"] if mode == "oracle" else row["causal"]["values"]
        prediction = predict(model, row["profile"], features, radius)
        if mode == "persistence":
            prediction = {
                "evaluable": row["baseline"] is not None,
                "reason": None if row["baseline"] is not None else "insufficient_past_targets",
                "values": row["baseline"],
            }
        if not row["evaluable"]:
            prediction = {"evaluable": False, "reason": "invalid_target_window", "values": None}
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
                "target_evaluable": row["evaluable"],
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
        "radius": radius,
        "total_windows": len(details),
        "predicted_windows": len(predicted),
        "coverage": coverage,
        "errors": errors,
        "passes": passed,
        "windows": details,
    }


def select(model, rows):
    candidates = []
    for radius in model["protocol"]["candidate_radii"]:
        reports = [assess(model, rows, radius, mode) for mode in ("oracle", "causal")]
        # Per-profile gates prevent one profile hiding failure or lack of data in the other.
        per_profile = {
            profile: [
                assess(model, [r for r in rows if r["profile"] == profile], radius, mode)
                for mode in ("oracle", "causal")
            ]
            for profile in model["protocol"]["profiles"]
        }
        candidates.append(
            {
                "radius": radius,
                "reports": reports,
                "per_profile": per_profile,
                "accepted": all(r["passes"] for reports in per_profile.values() for r in reports),
            }
        )
    accepted = [c for c in candidates if c["accepted"]]
    # Fixed preference: smallest accepted radius, no refit using tuning targets.
    return {
        "status": "ready_to_freeze" if accepted else "insufficient_validation",
        "selected_radius": accepted[0]["radius"] if accepted else None,
        "candidates": candidates,
        "calibrated": bool(accepted),
    }
