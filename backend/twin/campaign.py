"""Reviewed immutable campaign schedules; pairing and admission precede calibration."""

import json
import random

from twin.experiment_coordinator import ROOT
from twin.load_timing import timeline
from twin.replay import load_prepared
from twin.traces import sha256


def build_campaign(prepared, protocol_path, output):
    if output.exists():
        raise FileExistsError("Campaign already exists; never replace a reviewed plan")
    protocol = json.loads(protocol_path.read_text())
    selection = ROOT / "config/inference-selection.json"
    plan_path = ROOT / protocol["load_plan"]
    plan = json.loads(plan_path.read_text())
    summary = json.loads((prepared / "summary.json").read_text())
    if summary["plan"] != plan or protocol["model_selection_sha256"] != sha256(selection):
        raise ValueError("Prepared plan or selected model changed")
    replay_protocol = ROOT / protocol["replay_protocol"]
    replay = json.loads(replay_protocol.read_text())
    if (
        protocol["window_seconds"] != replay["window_seconds"]
        or protocol["minimum_window_samples"] != replay["minimum_window_samples"]
    ):
        raise ValueError("Campaign may not silently relax replay quality")
    loads = {}
    for spec in plan["loads"]:
        directory = prepared / spec["name"]
        manifest = json.loads((directory / "manifest.json").read_text())
        manifest, records = load_prepared(
            directory,
            selection,
            manifest["artifacts"]["exclusions.jsonl"]["sha256"],
            allowed_partitions=("calibration", "tuning"),
        )
        if manifest != summary["loads"][spec["name"]] or manifest["load"] != spec:
            raise ValueError("Prepared manifest differs from reviewed source plan")
        width = protocol["window_seconds"] * 10**9
        counts = [
            sum(i * width <= r["scheduled_offset_ns"] < (i + 1) * width for r in records)
            for i in range(manifest["duration_ns"] // width)
        ]
        loads[spec["name"]] = {
            "directory": str(directory.resolve().relative_to(ROOT)),
            "manifest_sha256": sha256(directory / "manifest.json"),
            "exclusions_sha256": manifest["artifacts"]["exclusions.jsonl"]["sha256"],
            "partition": spec["partition"],
            "duration_seconds": manifest["duration_ns"] / 1e9,
            "population": manifest["population"],
            "planned_window_counts": counts,
            "windows_with_enough_planned_arrivals": sum(
                n >= protocol["minimum_window_samples"] for n in counts
            ),
            "timeline": [list(segment) for segment in timeline(spec)[0]],
        }
    trials = []
    rng = random.Random(protocol["order_seed"])
    for stage in ("admission", "calibration", "tuning"):
        regimes = ["low"] if stage == "admission" else protocol["regimes"]
        first_order = list(protocol["profiles"])
        rng.shuffle(first_order)
        for repetition in range(protocol["repetitions"][stage]):
            ordered = list(regimes)
            rng.shuffle(ordered)
            for regime in ordered:
                load = f"{stage}-{regime}"
                for profile in first_order if repetition % 2 == 0 else reversed(first_order):
                    trials.append(
                        {
                            "id": f"{stage}-{regime}-r{repetition + 1}-{profile}",
                            "stage": stage,
                            "repetition": repetition + 1,
                            "regime": regime,
                            "profile": profile,
                            "load": load,
                        }
                    )
    record = {
        "schema_version": 1,
        "campaign": protocol["campaign"],
        "protocol": protocol,
        "protocol_path": str(protocol_path.resolve().relative_to(ROOT)),
        "protocol_sha256": sha256(protocol_path),
        "load_plan_sha256": sha256(plan_path),
        "selection_sha256": sha256(selection),
        "replay_protocol_sha256": sha256(replay_protocol),
        "loads": loads,
        "trials": trials,
        "minimum_replay_minutes": sum(loads[t["load"]]["duration_seconds"] for t in trials) / 60,
        "test_reserved": True,
        "status": "prepared; no measurements implied",
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x") as f:
        f.write(json.dumps(record, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    return record


def verify_campaign(path, accepted_hash):
    if sha256(path) != accepted_hash:
        raise ValueError("Review and accept the exact campaign hash, including exclusions")
    campaign = json.loads(path.read_text())
    protocol = campaign["protocol"]
    for file, digest in [
        (campaign["protocol_path"], campaign["protocol_sha256"]),
        (protocol["load_plan"], campaign["load_plan_sha256"]),
        ("config/inference-selection.json", campaign["selection_sha256"]),
        (protocol["replay_protocol"], campaign["replay_protocol_sha256"]),
    ]:
        if sha256(ROOT / file) != digest:
            raise ValueError("Campaign dependency changed; prepare a new version")
    for load in campaign["loads"].values():
        directory = ROOT / load["directory"]
        if sha256(directory / "manifest.json") != load["manifest_sha256"]:
            raise ValueError("Prepared manifest changed")
        load_prepared(
            directory,
            ROOT / "config/inference-selection.json",
            load["exclusions_sha256"],
            allowed_partitions=("calibration", "tuning"),
        )
    return campaign
