"""Publish deterministic prepared loads only after a full, hash-verified CSV scan."""

import json
import math
import tempfile
from contextlib import ExitStack
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from twin.traces import (
    TOKEN_BOUNDS,
    Population,
    Stats,
    exclusion,
    rows,
    sha256,
    utc_us,
    validate_plan,
)


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n")


def prepare(csv_path, source, plan, output, progress=None):
    partitions, loads = validate_plan(plan)
    spec = source["files"][0]
    if csv_path.stat().st_size != spec["bytes"] or sha256(csv_path) != spec["sha256"]:
        raise ValueError("Source CSV does not match pinned size/hash")
    if output.exists():
        raise FileExistsError("Prepared output already exists; use a new directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".preparing-", dir=output.parent) as temporary:
        staging = Path(temporary) / "published"
        staging.mkdir()
        total = Population(utc_us(plan["source_start"]), utc_us(plan["source_end"]))
        by_partition = {name: Population(a, b) for name, (a, b) in partitions.items()}
        prepared = []
        with ExitStack() as stack:
            for item, a, b, scale, duration_ns in loads:
                directory = staging / item["name"]
                directory.mkdir()
                prepared.append(
                    {
                        "spec": item,
                        "start": a,
                        "end": b,
                        "scale": scale,
                        "duration_ns": duration_ns,
                        "population": Population(a, b),
                        "transformed": Stats(0, math.ceil(duration_ns / 1000)),
                        "accepted": stack.enter_context((directory / "requests.jsonl").open("w")),
                        "excluded": stack.enter_context((directory / "exclusions.jsonl").open("w")),
                    }
                )
            for number, original, timestamp, inputs, outputs in rows(csv_path):
                reason = exclusion(inputs, outputs, plan["max_model_len"])
                total.add(timestamp, inputs, outputs, reason)
                partition = next(name for name, (a, b) in partitions.items() if a <= timestamp < b)
                by_partition[partition].add(timestamp, inputs, outputs, reason)
                for load in prepared:
                    if not load["start"] <= timestamp < load["end"]:
                        continue
                    load["population"].add(timestamp, inputs, outputs, reason)
                    offset_ns = int(
                        (
                            Decimal((timestamp - load["start"]) * 1000) / load["scale"]
                        ).to_integral_value(ROUND_HALF_UP)
                    )
                    row = {
                        "source_row": number,
                        "timestamp_original": original,
                        "timestamp_us": timestamp,
                        "input_tokens": inputs,
                        "output_tokens": outputs,
                        "scheduled_offset_ns": offset_ns,
                    }
                    if reason:
                        row["exclusion_reason"] = reason
                        stream = load["excluded"]
                    else:
                        load["transformed"].add(offset_ns // 1000, inputs, outputs)
                        if load["transformed"].count > plan["limits"]["max_requests_per_load"]:
                            raise ValueError("Eligible request count exceeds preparation limit")
                        stream = load["accepted"]
                    stream.write(json.dumps(row, separators=(",", ":")) + "\n")
                if progress and number % 1_000_000 == 0:
                    progress(number)
        if total.groups["original"].count == 0:
            raise ValueError("Source contains no requests")
        summary = {
            "schema_version": 1,
            "source": source,
            "plan": plan,
            "source_row_convention": "1-based data row; header excluded; ties retain file order",
            "histogram_upper_bounds_inclusive": [*TOKEN_BOUNDS, None],
            "rates": "Buckets anchored at interval start, including zeros; last may be partial",
            "population": total.summary(),
            "partitions": {name: group.summary() for name, group in by_partition.items()},
            "loads": {},
        }
        for load in prepared:
            if not load["transformed"].count:
                raise ValueError(f"No eligible requests in {load['spec']['name']}")
            directory = staging / load["spec"]["name"]
            population = load["population"].summary()
            manifest = {
                "schema_version": 1,
                "state": "prepared",
                "trace_id": source["trace_id"],
                "source_sha256": spec["sha256"],
                "load": load["spec"],
                "max_model_len": plan["max_model_len"],
                "model_selection_sha256": plan["model_selection_sha256"],
                "seed": plan["seed"],
                "limits": plan["limits"],
                "time_origin": "interval_start; exclusions do not compress time",
                "offset_rounding": "nearest integer nanosecond, half up",
                "duration_ns": load["duration_ns"],
                "population": population,
                "transformed_eligible": load["transformed"].summary(),
                "requires_exclusion_confirmation": population["excluded"]["requests"] > 0,
                "exclusions_confirmed": False,
                "inference_executed": False,
                "artifacts": {
                    name: {
                        "sha256": sha256(directory / name),
                        "bytes": (directory / name).stat().st_size,
                    }
                    for name in ["requests.jsonl", "exclusions.jsonl"]
                },
            }
            write_json(directory / "manifest.json", manifest)
            summary["loads"][load["spec"]["name"]] = manifest
        write_json(staging / "summary.json", summary)
        staging.rename(output)
    return summary
