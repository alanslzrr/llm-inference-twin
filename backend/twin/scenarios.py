"""What-if scenarios on the frozen scheduler reference; they never touch the engine."""

import json
import os
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import AwareDatetime, Field

from twin.calibration_features import load_features
from twin.calibration_model import outside, predict, schedule, simulate
from twin.calibration_status import frozen_model
from twin.contracts import Contract
from twin.experiment_coordinator import ROOT
from twin.experiment_store import Conflict
from twin.traces import sha256

SLO_P95_TTFT_MS = 800  # declared objective; forecasts report their margin to it
INITIAL_STATE = "warm_empty"


class ScenarioRequest(Contract):
    source_run_id: uuid.UUID
    current_profile: Literal["serial", "concurrent"]
    load_factor: float = Field(default=1, ge=0.5, le=2, allow_inf_nan=False)
    change_start_s: int = Field(default=0, ge=0)
    change_seconds: int = Field(default=0, ge=0)
    horizon_seconds: int = Field(default=600, gt=0)


class ScenarioSource(Contract):
    run_id: uuid.UUID
    load_name: str | None = None
    profile: str
    duration_seconds: float
    requests: int
    role: str
    started_at: AwareDatetime


class Scenario(Contract):
    id: uuid.UUID
    created_at: AwareDatetime
    actor: str
    input: dict
    assumptions: dict
    source: dict
    model_version: str
    profiles: list[dict]
    recommendation: dict
    current: bool


def storage():
    return Path(os.getenv("TWIN_SCENARIO_STORAGE", str(ROOT / "storage/scenarios"))).resolve()


def runs():
    return ROOT / "storage/experiments/runs"


def reference():
    model = frozen_model()
    if model is None:
        raise Conflict(
            "calibration_unavailable",
            "No hay una referencia congelada verificable; los escenarios no son evaluables.",
        )
    return model


def role(model, run_id):
    """Fitted runs are not independent evidence for the contrast with observations."""
    stages = {r["run_id"]: r["stage"] for r in model["provenance"]["runs"]}
    return stages.get(run_id, "independent")


def eligible(model, record):
    """A source is served by one profile; a changed run mixes both in its windows."""
    replay = record.get("replay", {})
    return (
        record.get("state") == "validated"
        and record.get("speed_multiplier") == 1
        and record.get("selection_sha256") == model["protocol"]["model_selection_sha256"]
        and record.get("protocol", {}).get("window_seconds") == model["protocol"]["window_seconds"]
        and bool(replay.get("summary", {}).get("valid_replay"))
        and bool(replay.get("events"))
        and not any(p["engine_changed"] for p in replay.get("pauses", []))
    )


def _load_name(record):
    name = (record.get("prepared_manifest") or {}).get("load", {}).get("name")
    return name if isinstance(name, str) and name else None


def sources():
    model = reference()
    found = []
    for path in sorted(runs().glob("*/run.json")):
        record = json.loads(path.read_text())
        if eligible(model, record):
            found.append(
                {
                    "run_id": path.parent.name,
                    "load_name": _load_name(record),
                    "profile": record["profile"],
                    "duration_seconds": record["replay"]["duration_ns"] / 1e9,
                    "requests": len(record["replay"]["events"]),
                    "role": role(model, path.parent.name),
                    "started_at": record["started_at"],
                }
            )
    return sorted(found, key=lambda s: s["started_at"], reverse=True)


def scaled(requests, factor, start, seconds):
    """The arrival clock runs `factor` times faster during the change; the request mix is kept."""
    end = start + factor * seconds

    def clock(t):
        if t < start:
            return t
        if t < end:
            return start + (t - start) / factor
        return t - (factor - 1) * seconds

    return [(clock(a), i, o) for a, i, o in requests]


def profile_forecast(model, profile, requests, observed, width, horizon):
    """Window forecasts with the same abstention as the fitted evaluation."""
    block = model["profiles"].get(profile)
    simulated = (
        simulate(
            requests,
            model["reference"]["max_num_seqs"][profile],
            block["parameters"],
            model["reference"]["max_num_batched_tokens"],
        )
        if block
        else None
    )
    windows = []
    for index in range(horizon // width):
        left, right = index * width, (index + 1) * width
        cohort = [r for r in requests if left <= r[0] < right]
        # Pending requests at the boundary come from the simulation: no measurement exists yet.
        pending = (
            sum(r[0] < left <= s[1] for r, s in zip(requests, simulated, strict=True))
            if simulated
            else 0
        )
        features = load_features(
            [a - left for a, _, _ in cohort],
            [i for _, i, _ in cohort],
            [o for _, _, o in cohort],
            pending,
            width,
        )
        if len(cohort) < model["protocol"]["minimum_window_samples"]:
            prediction = {"evaluable": False, "reason": "insufficient_samples", "values": None}
        else:
            prediction = predict(model, profile, requests, index, features)
        seen = observed.get(index)
        windows.append(
            {
                "index": index,
                "sample_count": len(cohort),
                "features": features,
                "outside": outside(
                    features,
                    block["bounds"],
                    block["scales"],
                    model["protocol"]["domain_margin_fraction"],
                )
                if block and features
                else [],
                "evaluable": prediction["evaluable"],
                "reason": prediction["reason"],
                "predicted": prediction["values"],
                "observed": seen,
                "relative_errors": {
                    key: abs(prediction["values"][key] - seen[key]) / seen[key]
                    for key in seen
                    if seen[key] > 0
                }
                if seen and prediction["evaluable"]
                else None,
            }
        )
    predicted = [w["predicted"] for w in windows if w["evaluable"]]
    evaluable = len(predicted) == len(windows)
    worst = max(p["p95_ttft_ms"] for p in predicted) if evaluable else None
    return {
        "profile": profile,
        "evaluable": evaluable,
        "worst_p95_ttft_ms": worst,
        "slo_margin_ms": worst - SLO_P95_TTFT_MS if evaluable else None,
        "minimum_requests_per_second": min(p["completed_requests_per_second"] for p in predicted)
        if evaluable
        else None,
        "windows": windows,
    }


def recommend(current, forecasts, tolerance):
    """Keep while the current profile meets the objective or no change beats the twin's error."""
    blocked = [f["profile"] for f in forecasts if not f["evaluable"]]
    if blocked:
        reasons = [f"profile_not_evaluable:{p}" for p in blocked]
        return {"decision": "not_evaluable", "profile": None, "reasons": reasons, "limitations": []}
    best = min(forecasts, key=lambda f: f["worst_p95_ttft_ms"])
    own = next(f for f in forecasts if f["profile"] == current)["worst_p95_ttft_ms"]
    limitations = ["no_profile_meets_slo"] if best["worst_p95_ttft_ms"] > SLO_P95_TTFT_MS else []
    if own <= SLO_P95_TTFT_MS:
        decision, profile, reason = "keep", current, "current_meets_slo"
    elif (own - best["worst_p95_ttft_ms"]) / own > tolerance:
        decision, profile, reason = "change", best["profile"], "improvement_exceeds_tolerance"
    else:
        decision, profile, reason = "keep", current, "difference_within_tolerance"
    return {
        "decision": decision,
        "profile": profile,
        "reasons": [reason],
        "limitations": limitations,
    }


def calculate(body, actor):
    model = reference()
    width = model["protocol"]["window_seconds"]
    path = runs() / str(body.source_run_id) / "run.json"
    if not path.exists():
        raise Conflict("scenario_source_not_found", "La carga registrada no existe.", 404)
    record = json.loads(path.read_text())
    if not eligible(model, record):
        raise Conflict(
            "scenario_source_incompatible",
            "La carga debe ser un replay validado a velocidad real, "
            "con la selección y la ventana de la referencia.",
            422,
        )
    factor, start, seconds = body.load_factor, body.change_start_s, body.change_seconds
    duration = record["replay"]["duration_ns"] / 1e9
    if body.horizon_seconds % width or start + seconds > body.horizon_seconds:
        raise Conflict(
            "scenario_horizon_invalid",
            f"El horizonte debe ser múltiplo de {width} s y contener el cambio de carga.",
            422,
        )
    # The faster clock consumes more of the registered load than the horizon it covers.
    if (
        duration < start + factor * seconds
        or duration - (factor - 1) * seconds < body.horizon_seconds
    ):
        raise Conflict(
            "scenario_source_too_short",
            "La carga registrada no cubre el horizonte con ese cambio.",
            422,
        )
    requests = [
        r
        for r in scaled(schedule(record["replay"]), factor, start, seconds)
        if r[0] < body.horizon_seconds
    ]
    unchanged = factor == 1 or seconds == 0
    observed = {
        w["index"]: {key: w[key] for key in ("p95_ttft_ms", "completed_requests_per_second")}
        for w in record["replay"]["summary"]["windows"]
        if w["evaluable"]
    }
    forecasts = [
        profile_forecast(
            model,
            profile,
            requests,
            observed if unchanged and profile == record["profile"] else {},
            width,
            body.horizon_seconds,
        )
        for profile in model["protocol"]["profiles"]
    ]
    tolerance = model["protocol"]["error_limits"]["p95_ttft_ms"]
    scenario = {
        "id": str(uuid.uuid4()),
        "created_at": datetime.now(UTC).isoformat(),
        "actor": actor,
        "input": body.model_dump(mode="json"),
        "assumptions": {
            "initial_state": INITIAL_STATE,
            "window_seconds": width,
            "slo_p95_ttft_ms": SLO_P95_TTFT_MS,
            "change_tolerance": tolerance,
            "observed_contrast": "same load, profile and window only",
        },
        "source": {
            "run_id": str(body.source_run_id),
            "load_name": _load_name(record),
            "profile": record["profile"],
            "duration_seconds": duration,
            "role": role(model, str(body.source_run_id)),
            "run_sha256": sha256(path),
        },
        "model_version": model["version"],
        "profiles": forecasts,
        "recommendation": recommend(body.current_profile, forecasts, tolerance),
    }
    folder = storage()
    folder.mkdir(parents=True, exist_ok=True)
    staging = folder / f"{scenario['id']}.json.tmp"
    staging.write_text(json.dumps(scenario, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    staging.replace(folder / f"{scenario['id']}.json")
    return scenario | {"current": True}


def _with_load_name(scenario, cache):
    source = scenario.get("source") or {}
    if source.get("load_name"):
        return scenario
    run_id = source.get("run_id")
    if not run_id:
        return scenario
    if run_id not in cache:
        path = runs() / str(run_id) / "run.json"
        try:
            cache[run_id] = _load_name(json.loads(path.read_text())) if path.exists() else None
        except (OSError, ValueError):
            cache[run_id] = None
    return scenario | {"source": source | {"load_name": cache[run_id]}}


def current(scenarios):
    """A recommendation expires once the reference that produced it no longer verifies."""
    model = frozen_model()
    version = model["version"] if model else None
    cache: dict[str, str | None] = {}
    return [
        _with_load_name(s, cache) | {"current": s["model_version"] == version} for s in scenarios
    ]


def read(id):
    path = storage() / f"{id}.json"
    if not path.exists():
        raise Conflict("scenario_not_found", "El escenario no existe.", 404)
    return current([json.loads(path.read_text())])[0]


def recent(limit=20):
    found = [json.loads(p.read_text()) for p in storage().glob("*.json")]
    found.sort(key=lambda s: s["created_at"], reverse=True)
    return current(found[:limit])
