"""Reviewed immutable campaign schedules; pairing and admission precede calibration."""

import json
import random

from twin.calibration_features import load_features
from twin.calibration_model import domain, outside
from twin.experiment_coordinator import ROOT
from twin.load_timing import timeline
from twin.replay import load_prepared
from twin.traces import sha256


def planned_windows(records, duration_ns, protocol):
    """Known-schedule load per window; the engine state is unknown before measuring."""
    width = protocol["window_seconds"]
    cost = protocol["planned_utilization"]
    result = []
    for index in range(duration_ns // (width * 10**9)):
        left = index * width * 10**9
        rows = [r for r in records if left <= r["scheduled_offset_ns"] < left + width * 10**9]
        features = load_features(
            [(r["scheduled_offset_ns"] - left) / 1e9 for r in rows],
            [r["input_tokens"] for r in rows],
            [r["output_tokens"] for r in rows],
            None,
            width,
        )
        if features:
            del features["initial_outstanding"]
        result.append(
            {
                "index": index,
                "arrivals": len(rows),
                "features": features,
                "utilization": cost["seconds_per_input_token"] * features["input_tokens_per_second"]
                + cost["seconds_per_output_token"] * features["output_tokens_per_second"]
                if features
                else None,
            }
        )
    return result


def review_design(loads, protocol):
    """Reject plans without evaluable windows or with tuning load outside planned calibration.

    Pending requests at a window boundary are only known after measuring, so the fitted domain
    may still abstain on that feature.
    """
    issues = []
    for name, load in loads.items():
        for window in load["planned_windows"]:
            label = f"{name}[{window['index']}]"
            if window["arrivals"] < protocol["minimum_window_samples"]:
                issues.append(f"{label}: {window['arrivals']} planned arrivals")
            elif window["utilization"] > protocol["planned_utilization"]["maximum"]:
                issues.append(f"{label}: planned utilization {window['utilization']:.2f}")
    fitted = [
        w["features"]
        for name, load in loads.items()
        if name.startswith("calibration-")
        for w in load["planned_windows"]
        if w["features"]
    ]
    if fitted:
        bounds, scales = domain(fitted)
        for name, load in loads.items():
            for window in load["planned_windows"]:
                if not name.startswith("tuning-") or not window["features"]:
                    continue
                keys = outside(
                    window["features"], bounds, scales, protocol["domain_margin_fraction"]
                )
                if keys:
                    issues.append(f"{name}[{window['index']}]: outside calibration {keys}")
    tuning = any(name.startswith("tuning-") for name in loads)
    if issues or (tuning and not fitted):
        raise ValueError("Campaign design cannot meet its own criteria: " + "; ".join(issues))


def partitions(protocol):
    return tuple(protocol.get("partitions", ("calibration", "tuning")))


def verify_reference(protocol):
    """The reserved test only runs against the reference frozen before it, still verifiable."""
    pinned = protocol.get("frozen_reference")
    if not pinned:
        return None
    from twin.calibration_status import frozen_model

    model = frozen_model()
    if (
        sha256(ROOT / pinned["path"]) != pinned["sha256"]
        or model is None
        or model["version"] != pinned["model_version"]
    ):
        raise ValueError("The frozen reference changed or no longer verifies")
    return model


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
    verify_reference(protocol)
    loads = {}
    for spec in plan["loads"]:
        directory = prepared / spec["name"]
        manifest = json.loads((directory / "manifest.json").read_text())
        manifest, records = load_prepared(
            directory,
            selection,
            manifest["artifacts"]["exclusions.jsonl"]["sha256"],
            allowed_partitions=partitions(protocol),
        )
        if manifest != summary["loads"][spec["name"]] or manifest["load"] != spec:
            raise ValueError("Prepared manifest differs from reviewed source plan")
        loads[spec["name"]] = {
            "directory": str(directory.resolve().relative_to(ROOT)),
            "manifest_sha256": sha256(directory / "manifest.json"),
            "exclusions_sha256": manifest["artifacts"]["exclusions.jsonl"]["sha256"],
            "partition": spec["partition"],
            "duration_seconds": manifest["duration_ns"] / 1e9,
            "population": manifest["population"],
            "planned_windows": planned_windows(records, manifest["duration_ns"], protocol),
            "timeline": [list(segment) for segment in timeline(spec)[0]],
        }
    review_design(loads, protocol)
    trials = []
    rng = random.Random(protocol["order_seed"])
    for stage in protocol.get("stages", ("admission", "calibration", "tuning")):
        regimes = ["low"] if stage == "admission" else protocol["regimes"]
        first_order = list(protocol["profiles"])
        rng.shuffle(first_order)
        for repetition in range(protocol["repetitions"][stage]):
            ordered = list(regimes)
            rng.shuffle(ordered)
            for regime in ordered:
                # Test blocks are days of the reserved partition, each with its own intervals.
                load = (
                    f"test-day{repetition + 1}-{regime}" if stage == "test" else f"{stage}-{regime}"
                )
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
        "test_reserved": "test" not in partitions(protocol),
        "status": "prepared; no measurements implied",
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x") as f:
        f.write(json.dumps(record, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    return record


def spent(entry):
    """A trial is used once its replay opens; an engine that never became ready measured nothing.

    A run still in progress holds the experiment reservation, so execution refuses to start
    before reconciliation; an accepted entry without events is then safe to attempt again.
    """
    return (ROOT / "storage/experiments/runs" / entry["run_id"] / "events.jsonl").exists()


def verify_campaign(path, accepted_hash):
    if sha256(path) != accepted_hash:
        raise ValueError("Review and accept the exact campaign hash, including exclusions")
    campaign = json.loads(path.read_text())
    protocol = campaign["protocol"]
    verify_reference(protocol)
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
            allowed_partitions=partitions(protocol),
        )
    return campaign
