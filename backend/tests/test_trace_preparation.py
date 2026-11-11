"""Verify preparation against a tiny trace with independently known outcomes."""

import json
from pathlib import Path

import pytest
from twin.trace_preparation import prepare
from twin.traces import sha256


@pytest.fixture
def inputs(tmp_path):
    path = tmp_path / "source.csv"
    path.write_text(
        "TIMESTAMP,ContextTokens,GeneratedTokens\n"
        "2024-05-12T00:00:00Z,11,1\n"
        "2024-05-12T00:00:01Z,2,3\n"
        "2024-05-12T00:00:01Z,4,2\n"
        "2024-05-12T00:00:05Z,2,2\n"
        "2024-05-16T00:00:00Z,2,2\n"
        "2024-05-17T00:00:00Z,2,2\n"
    )
    source = {
        "trace_id": "fixture",
        "files": [{"name": path.name, "bytes": path.stat().st_size, "sha256": sha256(path)}],
    }
    plan = json.loads((Path(__file__).parents[2] / "config/azure-trace-plan.json").read_text())
    plan["max_model_len"] = 10
    for load in plan["loads"]:
        load["time_scale"] = 0.5
    return path, source, plan


def test_deterministic_outputs_keep_ties_lengths_exclusions_and_time_origin(inputs, tmp_path):
    path, source, plan = inputs
    first, second = tmp_path / "first", tmp_path / "second"
    result = prepare(path, source, plan, first)
    assert prepare(path, source, plan, second) == result
    for artifact in first.rglob("*"):
        if artifact.is_file():
            assert artifact.read_bytes() == (second / artifact.relative_to(first)).read_bytes()
    load = result["loads"]["calibration-smoke"]
    assert load["population"]["original"]["requests"] == 3  # end is exclusive
    assert load["population"]["eligible"]["requests"] == 2
    assert load["population"]["exclusion_reasons"] == {"over_context": 1}
    assert load["duration_ns"] == 10_000_000_000
    assert load["requires_exclusion_confirmation"] and not load["exclusions_confirmed"]
    assert not load["inference_executed"]
    records = [
        json.loads(s) for s in (first / "calibration-smoke/requests.jsonl").read_text().splitlines()
    ]
    assert [r["source_row"] for r in records] == [2, 3]
    assert [r["scheduled_offset_ns"] for r in records] == [2_000_000_000] * 2
    assert [(r["input_tokens"], r["output_tokens"]) for r in records] == [(2, 3), (4, 2)]
    assert result["population"]["original"]["requests"] == 6
    with pytest.raises(FileExistsError):
        prepare(path, source, plan, first)


def test_source_hash_mismatch_does_not_publish(inputs, tmp_path):
    path, source, plan = inputs
    path.write_text(path.read_text().replace(",11,1", ",12,1"))
    with pytest.raises(ValueError, match="size/hash"):
        prepare(path, source, plan, tmp_path / "output")
    assert not (tmp_path / "output").exists()


def test_invalid_late_row_rolls_back_all_prepared_artifacts(inputs, tmp_path):
    path, source, plan = inputs
    with path.open("a") as stream:
        stream.write("2024-05-12T00:00:00Z,2,2\n")
    source["files"][0].update(bytes=path.stat().st_size, sha256=sha256(path))
    with pytest.raises(ValueError, match="nondecreasing"):
        prepare(path, source, plan, tmp_path / "output")
    assert not (tmp_path / "output").exists()
    assert not list(tmp_path.glob(".preparing-*"))


def test_count_limit_and_empty_eligible_load_rejected(inputs, tmp_path):
    path, source, plan = inputs
    plan["limits"]["max_requests_per_load"] = 1
    with pytest.raises(ValueError, match="count exceeds"):
        prepare(path, source, plan, tmp_path / "output")
    plan["limits"]["max_requests_per_load"] = 100
    plan["max_model_len"] = 1
    with pytest.raises(ValueError, match="No eligible"):
        prepare(path, source, plan, tmp_path / "output")
    assert not (tmp_path / "output").exists()
