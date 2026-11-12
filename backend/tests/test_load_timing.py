import pytest
from twin.load_timing import micros, offset_ns, timeline


def step():
    return {
        "start": "2024-05-12T00:00:00Z",
        "end": "2024-05-12T00:00:30Z",
        "time_scale": 0.05,
        "segments": [
            {"start": "2024-05-12T00:00:00Z", "end": "2024-05-12T00:00:06Z", "time_scale": 0.02},
            {"start": "2024-05-12T00:00:06Z", "end": "2024-05-12T00:00:30Z", "time_scale": 0.08},
        ],
    }


def test_step_preserves_gaps_and_exact_boundary():
    spec = step()
    assert timeline(spec)[1] == 600_000_000_000
    assert offset_ns(micros("2024-05-12T00:00:03Z"), spec) == 150_000_000_000
    assert offset_ns(micros("2024-05-12T00:00:06Z"), spec) == 300_000_000_000
    assert offset_ns(micros("2024-05-12T00:00:18Z"), spec) == 450_000_000_000
    assert offset_ns(micros("2024-05-12T00:00:06.000001Z"), spec) == 300_000_012_500
    with pytest.raises(ValueError):
        offset_ns(micros(spec["end"]), spec)


@pytest.mark.parametrize(
    "change",
    [
        {"start": "2024-05-12T00:00:07Z"},
        {"end": "2024-05-12T00:00:31Z"},
        {"time_scale": 0},
        {"time_scale": float("nan")},
        {"time_scale": 0.04},
    ],
)
def test_malformed_timeline_rejected(change):
    spec = step()
    spec["segments"][1].update(change)
    with pytest.raises(ValueError):
        timeline(spec)
