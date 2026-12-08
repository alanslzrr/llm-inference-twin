"""Authorized profile changes during a replay and their evaluation after the change."""

import json
import statistics
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, Field

from twin.calibration_features import load_features
from twin.calibration_model import predict
from twin.calibration_status import frozen_model
from twin.contracts import Contract, OperationState
from twin.experiment_coordinator import ROOT
from twin.experiment_store import Conflict
from twin.forecasts import read as forecasts
from twin.observation import observe
from twin.scenarios import read

POLICY = json.loads((ROOT / "config/profile-change.json").read_text())


class ProfileChangeRequest(Contract):
    experiment_id: UUID
    profile: Literal["serial", "concurrent"]
    scenario_id: UUID | None = None
    forecast_index: int | None = Field(default=None, ge=1)


class ChangePhase(Contract):
    phase: OperationState
    at: AwareDatetime


class ProfileChange(Contract):
    seq: int
    id: UUID
    actor: str
    experiment_id: UUID
    scenario_id: UUID | None
    forecast_index: int | None
    previous: str
    profile: str
    state: OperationState
    phases: list[ChangePhase]
    reason: str | None
    result: dict | None
    created_at: AwareDatetime
    updated_at: AwareDatetime


class PauseSummary(Contract):
    """Pause expected for a change, from the changes measured so far."""

    count: int
    min_seconds: float | None
    median_seconds: float | None
    max_seconds: float | None
    drain_limit_seconds: float


def pauses(store):
    values = sorted(store.measured_pauses())
    return PauseSummary(
        count=len(values),
        min_seconds=values[0] if values else None,
        median_seconds=statistics.median(values) if values else None,
        max_seconds=values[-1] if values else None,
        drain_limit_seconds=POLICY["drain_timeout_seconds"],
    )


def revalidate(coordinator, payload):
    """Checked again at confirmation: running replay, verified profile and current advice."""
    store = coordinator.store
    active = store.active()
    run = store.get(active[0]["id"]) if active else None
    if (
        not run
        or run["id"] != payload["experiment_id"]
        or run["phase"] != "replaying"
        or run["stop_requested"]
    ):
        raise Conflict(
            "change_not_applicable",
            "El perfil solo se cambia mientras el experimento reproduce su carga.",
        )
    current = observe(coordinator)["engine"]["effective_profile"]
    if current is None:
        raise Conflict("profile_unverified", "No se ha verificado el perfil efectivo del motor.")
    if current == payload["profile"]:
        raise Conflict("profile_already_active", "Ese perfil ya está aplicado.")
    if payload["scenario_id"]:
        scenario = read(payload["scenario_id"])
        advice = scenario["recommendation"]
        if not scenario["current"]:
            raise Conflict(
                "scenario_expired",
                "La recomendación se calculó con otra referencia. Vuelve a calcular el escenario.",
            )
        if (
            advice["decision"] != "change"
            or advice["profile"] != payload["profile"]
            or scenario["input"]["current_profile"] != current
        ):
            raise Conflict(
                "scenario_mismatch",
                "El escenario no recomienda este cambio desde el perfil actual.",
            )
    if payload["forecast_index"]:
        latest = (forecasts(coordinator, payload["experiment_id"]) or [None])[-1]
        advice = latest and latest["recommendation"]
        model = frozen_model()
        if (
            not latest
            or latest["index"] != payload["forecast_index"]
            or not model
            or latest["model_version"] != model["version"]
        ):
            raise Conflict(
                "forecast_expired",
                "Hay una previsión más reciente o la citada no existe. Revisa la nueva.",
            )
        if (
            advice["decision"] != "change"
            or advice["profile"] != payload["profile"]
            or latest["current_profile"] != current
        ):
            raise Conflict(
                "forecast_mismatch",
                "La previsión no recomienda este cambio desde el perfil actual.",
            )
    return current


def request(coordinator, actor, key, body):
    payload = body.model_dump(mode="json")
    id = coordinator.store.request_change(
        actor, key, payload, lambda: revalidate(coordinator, payload)
    )
    return coordinator.store.operation(id)


def evaluate(model, record, change):
    """First full window after the change, forecast from its planned arrivals and empty queue.

    The previous profile is forecast on the same window as the counterfactual of not changing.
    """
    replay = record.get("replay") or {}
    segment = (change["result"] or {}).get("segment")
    if model is None:
        return {"state": "not_evaluable", "reason": "calibration_unavailable"}
    if segment is None or len(replay.get("pauses", [])) < segment:
        return {"state": "not_evaluable", "reason": "change_not_applied"}
    if record["speed_multiplier"] != 1:
        return {"state": "not_evaluable", "reason": "speed_not_calibrated"}
    width = model["protocol"]["window_seconds"]
    window = next(
        (
            w
            for w in replay["summary"]["windows"]
            if w["segment"] == segment and w["segment_index"] == 0
        ),
        None,
    )
    pause = replay["pauses"][segment - 1]
    after = replay["pauses"][segment]["next_index"] if len(replay["pauses"]) > segment else None
    requests = [
        ((e["scheduled_ns"] - pause["resumed_ns"]) / 1e9, e["input_tokens"], e["output_tokens"])
        for e in replay["events"][pause["next_index"] : after]
    ]
    cohort = [r for r in requests if r[0] < width]
    features = load_features(
        [a for a, _, _ in cohort], [i for _, i, _ in cohort], [o for _, _, o in cohort], 0, width
    )
    forecasts = {
        profile: (
            {"evaluable": False, "reason": "insufficient_samples", "values": None}
            if len(cohort) < model["protocol"]["minimum_window_samples"]
            else predict(model, profile, requests, 0, features)
        )
        for profile in (change["profile"], change["previous"])
    }
    observed = (
        {k: window[k] for k in ("p95_ttft_ms", "completed_requests_per_second")}
        if window and window["evaluable"]
        else None
    )
    own = forecasts[change["profile"]]
    return {
        "state": "evaluated" if observed and own["evaluable"] else "not_evaluable",
        "reason": None
        if observed and own["evaluable"]
        else (own["reason"] if observed else "observed_window_not_evaluable"),
        "model_version": model["version"],
        "window": {
            k: window[k]
            for k in ("index", "start_offset_s", "end_offset_s", "sample_count", "reasons")
        }
        if window
        else None,
        "features": features,
        "predicted": {p: f["values"] for p, f in forecasts.items()},
        "abstentions": {p: f["reason"] for p, f in forecasts.items() if not f["evaluable"]},
        "observed": observed,
        "relative_errors": {k: abs(own["values"][k] - v) / v for k, v in observed.items() if v > 0}
        if observed and own["evaluable"]
        else None,
        "transition": {
            "paused_seconds": (pause["resumed_ns"] - pause["paused_ns"]) / 1e9,
            "in_flight_at_pause": pause["in_flight_at_pause"],
            "deferred_arrivals": pause["deferred_arrivals"],
        },
    }
