"""Exercise temporal integrity, exact boundaries, and selection rejection."""

import copy
import json
from pathlib import Path

import pytest
from twin.traces import Population, Rates, exclusion, rows, utc_us, validate_plan


def test_rows_preserve_ties_and_record_numbers(tmp_path):
    path = tmp_path / "trace.csv"
    path.write_text(
        "TIMESTAMP,ContextTokens,GeneratedTokens\n"
        "2024-05-12T00:00:00Z,2,3\n2024-05-12T00:00:00Z,4,5\n"
    )
    result = list(rows(path))
    assert [r[0] for r in result] == [1, 2]
    assert result[0][2] == result[1][2]
    assert [r[3:] for r in result] == [(2, 3), (4, 5)]


@pytest.mark.parametrize(
    "text",
    [
        "time,input,output\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12,2,3\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:00+01:00,2,3\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:00Z,-2,3\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:00Z,2.0,3\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:00Z,2,3,4\n",
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:01Z,2,3\n"
        "2024-05-12T00:00:00Z,2,3\n",
    ],
)
def test_invalid_source_fails_instead_of_silently_sorting_or_coercing(tmp_path, text):
    path = tmp_path / "trace.csv"
    path.write_text(text)
    with pytest.raises(ValueError):
        list(rows(path))


def test_context_inclusive_and_zero_lengths_explicit():
    assert exclusion(2000, 48, 2048) is None
    assert exclusion(2000, 49, 2048) == "over_context"
    assert exclusion(0, 10, 2048) == "zero_input"
    assert exclusion(10, 0, 2048) == "zero_output"


def test_rate_percentile_includes_empty_time_not_only_active_buckets():
    rates = Rates(100_000_000, 1_000_000)
    rates.add(20_000_000)
    rates.add(20_000_001)
    rates.add(99_000_000)
    assert rates.summary() == {
        "width_seconds": 1,
        "buckets": 100,
        "peak_requests": 2,
        "p95_requests": 0,
        "includes_empty_buckets": True,
    }
    assert Rates(1_000_000, 1_000_000).summary()["p95_requests"] == 0


def test_population_discloses_length_and_arrival_bias():
    group = Population(0, 2_000_000)
    group.add(0, 100, 20, None)
    group.add(0, 4000, 30, "over_context")
    s = group.summary()
    assert s["original"]["requests"] == 2
    assert s["original"]["equal_timestamp_pairs"] == 1
    assert s["eligible"]["mean_input_tokens"] == 100
    assert s["excluded"]["mean_input_tokens"] == 4000
    assert s["excluded_fraction"] == 0.5
    assert s["original"]["arrival_buckets"][0]["peak_requests"] == 2
    assert s["eligible"]["arrival_buckets"][0]["peak_requests"] == 1


def plan():
    return json.loads((Path(__file__).parents[2] / "config/azure-trace-plan.json").read_text())


@pytest.mark.parametrize("scale", [0, -1, "NaN", "Infinity", 1e-12, 1e20])
def test_invalid_scale_or_duration_is_rejected(scale):
    p = plan()
    p["loads"][0]["time_scale"] = scale
    with pytest.raises(ValueError):
        validate_plan(p)


@pytest.mark.parametrize(
    "mutation", ["overlap", "gap", "outside", "reverse", "seed", "limit", "name"]
)
def test_invalid_partition_and_preparation_parameters(mutation):
    p = copy.deepcopy(plan())
    if mutation == "overlap":
        p["partitions"][1]["start"] = p["source_start"]
    if mutation == "gap":
        p["partitions"][1]["start"] = "2024-05-16T01:00:00Z"
    if mutation == "outside":
        p["loads"][0]["end"] = p["source_end"]
    if mutation == "reverse":
        p["loads"][0]["end"] = p["loads"][0]["start"]
    if mutation == "seed":
        p["seed"] = -1
    if mutation == "limit":
        p["limits"]["max_requests_per_load"] = 0
    if mutation == "name":
        p["loads"][0]["name"] = "../escape"
    with pytest.raises(ValueError):
        validate_plan(p)


def test_utc_microseconds_do_not_use_float_epoch_rounding():
    assert utc_us("2024-05-12T00:00:00.000001Z") - utc_us("2024-05-12T00:00:00Z") == 1
