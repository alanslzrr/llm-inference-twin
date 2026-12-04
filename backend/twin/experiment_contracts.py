"""Implemented experiment API; raw replay events retain CP-05 measurement semantics."""

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, Field

from twin.contracts import Contract, OperationState


class PreviewRequest(Contract):
    load_name: Literal[
        "calibration-smoke",
        "calibration-low",
        "calibration-medium",
        "calibration-high",
        "calibration-high-low",
        "tuning-low",
        "tuning-medium",
        "tuning-high",
        "tuning-high-low",
        "test-day2-medium",
        "test-day2-high-low",
    ] = "calibration-smoke"


class PreparedLoad(Contract):
    id: UUID
    manifest: dict
    manifest_sha256: str


class StartExperiment(Contract):
    preview_id: UUID
    profile: Literal["serial", "concurrent"] = "serial"
    speed_multiplier: float = Field(default=1, ge=1, le=16)
    accepted_exclusions_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class Experiment(Contract):
    seq: int
    id: UUID
    actor: str
    input: dict
    manifest: dict
    state: OperationState
    phase: str
    stop_requested: bool
    created_at: AwareDatetime
    updated_at: AwareDatetime
    result: dict | None
    reason: str | None
    resolved: int
    diagnostics: dict | None = None


class Activity(Contract):
    seq: int
    actor: str
    experiment_id: UUID | None
    action: str
    detail: str
    created_at: AwareDatetime


class Page[T](Contract):
    items: list[T]
    next_cursor: str | None
