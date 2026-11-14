"""Audit campaign provenance and retain every planned window, including failures."""

import json
import math
from uuid import UUID

from twin.calibration_features import causal_features, oracle_features, persistence
from twin.calibration_model import TARGETS
from twin.experiment_coordinator import ROOT
from twin.replay_metrics import summarize
from twin.traces import sha256


def collect(campaign, ledger, campaign_hash):
    if ledger["campaign_sha256"] != campaign_hash:
        raise ValueError("Ledger belongs to another campaign")
    rows, provenance, runs = [], [], {}
    width = campaign["protocol"]["window_seconds"]
    for trial in campaign["trials"]:
        entry = ledger["trials"].get(trial["id"])
        if not entry or entry["state"] not in ("completed", "failed", "cancelled", "interrupted"):
            continue
        if entry["trial"] != trial:
            raise ValueError("Trial provenance mismatch")
        id = str(UUID(entry["run_id"]))
        folder = ROOT / "storage/experiments/runs" / id
        path = folder / "run.json"
        if not path.exists():
            if entry.get("run_sha256") is not None:
                raise ValueError("Missing recorded run")
            record = {}
        else:
            if sha256(path) != entry["run_sha256"]:
                raise ValueError("Run changed after ledger finalization")
            record = json.loads(path.read_text())
        load = campaign["loads"][trial["load"]]
        if record and (
            record["selection_sha256"] != campaign["selection_sha256"]
            or record["prepared_manifest_sha256"] != load["manifest_sha256"]
            or record["profile"] != trial["profile"]
            or record["speed_multiplier"] != 1
        ):
            raise ValueError("Run is incompatible with its campaign trial")
        replay = record.get("replay", {})
        events = replay.get("events", [])
        summary = replay.get("summary", {})
        recomputed = {"valid_replay": False, "windows": []}
        if events:
            disk = [json.loads(line) for line in (folder / "events.jsonl").read_text().splitlines()]
            if sorted(events, key=lambda x: x["source_row"]) != sorted(
                disk, key=lambda x: x["source_row"]
            ):
                raise ValueError("Event ledger differs from replay result")
            recomputed = summarize(
                events,
                replay["start_ns"],
                replay["end_ns"],
                window_seconds=width,
                minimum_samples=campaign["protocol"]["minimum_window_samples"],
            )
            # Engine invalidation only adds reasons; observed targets must still agree exactly.
            for stored, calculated in zip(summary["windows"], recomputed["windows"], strict=True):
                for key in (*TARGETS, "observed_p95_ttft_ms", "sample_count", "completion_count"):
                    if stored[key] != calculated[key]:
                        raise ValueError("Window target differs from original events")
        if events:
            runs[id] = {"start_ns": replay["start_ns"], "events": events}
        provenance.append(
            {
                "run_id": id,
                "trial_id": trial["id"],
                "stage": trial["stage"],
                "state": entry["state"],
                "run_sha256": entry.get("run_sha256"),
                "events_sha256": sha256(folder / "events.jsonl")
                if (folder / "events.jsonl").exists()
                else None,
            }
        )
        for index in range(int(load["duration_seconds"]) // width):
            window = next((w for w in summary.get("windows", []) if w["index"] == index), {})
            cutoff = replay.get("start_ns", 0) + index * width * 10**9
            targets = {key: window.get(key) for key in TARGETS}
            audited_window = next((w for w in recomputed["windows"] if w["index"] == index), {})
            valid = (
                record.get("state") == "validated"
                and bool(summary.get("valid_replay"))
                and recomputed["valid_replay"]
                and bool(audited_window.get("evaluable"))
                and bool(window.get("evaluable"))
                and all(
                    type(v) in (int, float) and math.isfinite(v) and v >= 0
                    for v in targets.values()
                )
            )
            rows.append(
                {
                    "run_id": id,
                    "trial_id": trial["id"],
                    "partition": load["partition"],
                    "stage": trial["stage"],
                    "regime": trial["regime"],
                    "repetition": trial["repetition"],
                    "profile": trial["profile"],
                    "index": index,
                    "oracle": oracle_features(
                        events, replay.get("start_ns", 0), index * width, width
                    )
                    if events
                    else None,
                    "causal": causal_features(
                        events,
                        cutoff,
                        width_s=width,
                        min_arrivals=campaign["protocol"]["minimum_window_samples"],
                        min_outputs=campaign["protocol"]["minimum_completed_outputs"],
                    ),
                    "baseline": persistence(
                        events, cutoff, width, campaign["protocol"]["minimum_window_samples"]
                    ),
                    "targets": targets,
                    "evaluable": valid,
                    "reasons": window.get("reasons", ["missing_window_summary"]),
                }
            )
    return rows, provenance, runs
