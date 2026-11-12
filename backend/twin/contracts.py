"""Versioned wire contracts. Domain operations are implemented in later checkpoints."""

from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

NonNegative = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Positive = Annotated[float, Field(gt=0, allow_inf_nan=False)]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Health(Contract):
    status: Literal["ok"] = "ok"


class SystemStatus(Contract):
    api_version: Literal["1"] = "1"
    status: Literal["ok"] = "ok"
    inference: Literal["not_configured"] = "not_configured"


class OperatorContext(SystemStatus):
    actor_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,200}$")


class ApiError(Contract):
    code: str
    message: str
    request_id: UUID


class Quality(StrEnum):
    VALID = "valid"
    MISSING = "missing"
    STALE = "stale"
    DISCONNECTED = "disconnected"
    INCONSISTENT = "inconsistent"
    OUT_OF_DOMAIN = "out_of_domain"


class Signal(Contract):
    value: float | None
    unit: Literal["ms", "s", "requests/s", "tokens/s", "requests", "tokens", "ratio"]
    source: str = Field(min_length=1)
    observed_at: AwareDatetime | None
    quality: Quality
    reason: str | None = None

    @model_validator(mode="after")
    def valid_has_observation(self):
        if self.quality == Quality.VALID:
            if self.value is None or self.observed_at is None:
                raise ValueError("A valid signal requires a value and timestamp")
        elif not self.reason:
            raise ValueError("A non-valid signal requires a reason")
        return self


class PageQuery(Contract):
    limit: int = Field(default=50, ge=1, le=200)
    cursor: str | None = Field(default=None, max_length=512)


class OperationState(StrEnum):
    ACCEPTED = "accepted"
    RUNNING = "running"
    STOPPING = "stopping"
    DRAINING = "draining"
    RESTARTING = "restarting"
    VERIFYING = "verifying"
    WARMING = "warming"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    FAILED = "failed"
    INTERRUPTED = "interrupted"
    AWAITING_RECONCILIATION = "awaiting_reconciliation"


class Operation(Contract):
    schema_version: Literal["1"] = "1"
    id: UUID
    kind: Literal["experiment", "experiment_stop", "profile_change"]
    actor_id: str = Field(min_length=1, max_length=200)
    idempotency_key: UUID
    state: OperationState
    created_at: AwareDatetime
    updated_at: AwareDatetime
    experiment_id: UUID | None = None
    scenario_id: UUID | None = None
    error: ApiError | None = None


class LoadSpec(Contract):
    trace_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    interval_start: AwareDatetime
    interval_end: AwareDatetime
    time_scale: Positive
    seed: int = Field(ge=0, le=2**32 - 1)
    exclusions_confirmed: bool = False

    @model_validator(mode="after")
    def ordered_interval(self):
        if self.interval_end <= self.interval_start:
            raise ValueError("interval_end must follow interval_start")
        return self


class RunManifest(Contract):
    schema_version: Literal["1"] = "1"
    id: UUID
    created_at: AwareDatetime
    load: LoadSpec
    trace_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    model_id: str = Field(min_length=1)
    model_revision: str = Field(min_length=1)
    profile_id: str = Field(min_length=1)
    profile_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    core_version: str
    plugin_version: str
    window_seconds: int = Field(default=300, gt=0)


class RequestEvent(Contract):
    schema_version: Literal["1"] = "1"
    id: UUID
    run_id: UUID
    segment_id: UUID
    source_row: int = Field(ge=0)
    profile_id: str
    scheduled_at: AwareDatetime
    sent_at: AwareDatetime | None
    ttft_ms: NonNegative | None
    duration_ms: NonNegative | None
    emission_delay_ms: NonNegative | None
    expected_input_tokens: int = Field(ge=0)
    expected_output_tokens: int = Field(ge=1)
    observed_input_tokens: int | None = Field(ge=0)
    observed_output_tokens: int | None = Field(ge=0)
    state: Literal["pending", "completed", "failed", "timeout", "incomplete"]
    error: str | None = None


class WindowResult(Contract):
    run_id: UUID
    segment_id: UUID
    start: AwareDatetime
    end: AwareDatetime
    sample_count: int = Field(ge=0)
    status: Literal["provisional", "final"]
    evaluable: bool
    reason: str | None = None
    p95_ttft_ms: NonNegative | None
    completed_requests_per_second: NonNegative | None

    @model_validator(mode="after")
    def evaluation_has_values(self):
        if self.end <= self.start:
            raise ValueError("Window end must follow start")
        if self.evaluable:
            if self.status != "final" or self.sample_count == 0:
                raise ValueError("Evaluation requires a final nonempty window")
            if self.p95_ttft_ms is None or self.completed_requests_per_second is None:
                raise ValueError("Evaluation requires both measurements")
        elif not self.reason:
            raise ValueError("Non-evaluable windows require a reason")
        return self


DOMAIN_CONTRACTS = [Signal, PageQuery, Operation, LoadSpec, RunManifest, RequestEvent, WindowResult]
