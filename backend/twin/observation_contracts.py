from pydantic import AwareDatetime

from twin.contracts import Contract, Signal


class EngineObservation(Contract):
    connected: bool
    model_verified: bool
    effective_profile: str | None
    profile_source: str | None
    profile_reason: str | None = None


class Observation(Contract):
    observed_at: AwareDatetime
    stale_after_seconds: int
    host: dict[str, str]
    selection: dict
    engine: EngineObservation
    active_experiment_id: str | None
    pending_change_id: str | None
    signals: dict[str, Signal]


class ObservedWindows(Contract):
    experiment_id: str
    observed_at: AwareDatetime
    source: str
    ready: bool
    valid_replay: bool
    reason: str | None
    items: list[dict]
