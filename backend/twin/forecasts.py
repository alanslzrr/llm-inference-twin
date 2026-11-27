"""The twin's forecast of the next window while a replay runs, from what its boundary observed."""

import json
from datetime import UTC, datetime
from uuid import UUID

from pydantic import AwareDatetime

from twin.calibration_features import causal_features
from twin.calibration_model import causal_schedule, predict
from twin.contracts import Contract
from twin.scenarios import SLO_P95_TTFT_MS, recommend


class Forecast(Contract):
    experiment_id: UUID
    created_at: AwareDatetime
    model_version: str
    segment: int
    index: int
    horizon_start_s: float
    horizon_end_s: float
    current_profile: str
    slo_p95_ttft_ms: float
    features: dict
    profiles: dict
    recommendation: dict


def next_window(model, events, start_ns, index, current):
    """Causal mode of the frozen reference: no future rows, requested lengths or open usage.

    `events` belong to the segment that started at `start_ns`; boundary `index` closes window
    `index - 1` and the forecast covers window `index`. Offline replays of a finished run give
    the same answer, because every input is filtered at the boundary.
    """
    protocol = model["protocol"]
    width = protocol["window_seconds"]
    cutoff = start_ns + index * width * 10**9
    observed = causal_features(
        events,
        cutoff,
        width_s=width,
        min_arrivals=protocol["minimum_window_samples"],
        min_outputs=protocol["minimum_completed_outputs"],
    )
    requests = (
        causal_schedule({"start_ns": start_ns, "events": events}, index, width)
        if observed["values"]
        else None
    )
    profiles = {
        profile: predict(model, profile, requests, index, observed["values"])
        if requests
        else {
            "evaluable": False,
            "reason": ",".join(observed["reasons"]) or "no_completed_outputs",
            "values": None,
        }
        for profile in protocol["profiles"]
    }
    advice = recommend(
        current,
        [
            {
                "profile": p,
                "evaluable": f["evaluable"],
                "worst_p95_ttft_ms": f["values"]["p95_ttft_ms"] if f["evaluable"] else None,
            }
            for p, f in profiles.items()
        ],
        protocol["error_limits"]["p95_ttft_ms"],
    )
    return {
        "model_version": model["version"],
        "index": index,
        "horizon_start_s": index * width,
        "horizon_end_s": (index + 1) * width,
        "current_profile": current,
        "features": observed,
        "profiles": profiles,
        "slo_p95_ttft_ms": SLO_P95_TTFT_MS,
        "recommendation": advice,
    }


def record(directory, id, forecast, segment):
    entry = {"experiment_id": str(id), "created_at": datetime.now(UTC).isoformat()}
    entry |= {"segment": segment} | forecast
    with (directory / "runs" / str(id) / "forecasts.jsonl").open("a") as stream:
        stream.write(json.dumps(entry, ensure_ascii=False, allow_nan=False) + "\n")
    return entry


def read(coordinator, id):
    coordinator.store.get(str(id))
    file = coordinator.directory / "runs" / str(id) / "forecasts.jsonl"
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []
