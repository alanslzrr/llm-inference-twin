from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError
from twin.contracts import LoadSpec, PageQuery, Signal, WindowResult

NOW = datetime(2026, 11, 11, tzinfo=UTC)


def test_valid_zero_is_distinct_from_missing():
    signal = Signal(value=0, unit="requests", source="test", observed_at=NOW, quality="valid")
    assert signal.value == 0
    missing = Signal(
        value=None,
        unit="requests",
        source="test",
        observed_at=None,
        quality="missing",
        reason="No observation",
    )
    assert missing.value is None
    with pytest.raises(ValidationError):
        Signal(value=None, unit="requests", source="test", observed_at=NOW, quality="valid")


@pytest.mark.parametrize("value", [float("nan"), float("inf"), -float("inf")])
def test_signals_reject_nonfinite_values(value):
    with pytest.raises(ValidationError):
        Signal(value=value, unit="ms", source="test", observed_at=NOW, quality="valid")


def load(**overrides):
    return (
        dict(
            trace_id="conversation",
            interval_start=NOW,
            interval_end=NOW + timedelta(minutes=5),
            time_scale=1,
            seed=42,
        )
        | overrides
    )


@pytest.mark.parametrize(
    "overrides",
    [
        {"time_scale": 0},
        {"time_scale": -1},
        {"interval_end": NOW},
        {"trace_id": "../../secrets"},
        {"interval_start": NOW.replace(tzinfo=None)},
        {"actor_id": "untrusted-browser"},
    ],
)
def test_invalid_loads_are_rejected(overrides):
    with pytest.raises(ValidationError):
        LoadSpec(**load(**overrides))


def test_wire_roundtrip_and_cursor_bounds():
    spec = LoadSpec(**load())
    assert LoadSpec.model_validate_json(spec.model_dump_json()) == spec
    assert PageQuery(limit=200).limit == 200
    with pytest.raises(ValidationError):
        PageQuery(limit=201)
    with pytest.raises(ValidationError):
        PageQuery(cursor="x" * 513)


def test_provisional_window_cannot_claim_evaluation():
    from uuid import uuid4

    values = dict(
        run_id=uuid4(),
        segment_id=uuid4(),
        start=NOW,
        end=NOW + timedelta(seconds=300),
        sample_count=100,
        status="provisional",
        evaluable=True,
        p95_ttft_ms=500,
        completed_requests_per_second=1,
    )
    with pytest.raises(ValidationError):
        WindowResult(**values)
    final = WindowResult(**(values | {"status": "final"}))
    assert final.evaluable
