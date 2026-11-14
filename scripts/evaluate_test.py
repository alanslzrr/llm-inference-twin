"""Evaluate the reserved test once with the frozen reference; nothing here refits or reselects."""

import argparse
import json
import sys
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))
from twin.calibration_dataset import collect  # noqa: E402
from twin.campaign import verify_campaign, verify_reference  # noqa: E402
from twin.experiment_store import Store  # noqa: E402
from twin.final_evaluation import fidelity, live, policies, service  # noqa: E402
from twin.trace_preparation import write_json  # noqa: E402
from twin.traces import sha256  # noqa: E402

RUNS = ROOT / "storage/experiments/runs"
# The authorized changes of CP-10 measured the pause when no live test change exists.
CP10_RUNS = ("1d2db414-fa65-4348-b772-ed71c222700f", "a896546d-bf0c-42c6-99d1-fec91ac0c1db")


def paired(campaign, ledger):
    pairs, stability = {}, []
    for trial in campaign["trials"]:
        entry = ledger["trials"].get(trial["id"])
        if not entry or entry.get("run_sha256") is None:
            continue
        record = json.loads((RUNS / entry["run_id"] / "run.json").read_text())
        replay = record.get("replay") or {}
        summary = replay.get("summary") or {}
        stability.append(
            {
                "trial": trial["id"],
                "run_id": entry["run_id"],
                "state": entry["state"],
                "valid_replay": summary.get("valid_replay"),
                "invalid_reasons": summary.get("invalid_reasons"),
                "p95_emission_delay_ms": summary.get("p95_emission_delay_ms"),
                "max_emission_delay_ms": summary.get("max_emission_delay_ms"),
                "max_client_in_flight": replay.get("max_client_in_flight"),
                "counters_match": bool(record.get("counter_check"))
                and all(c["matches"] for c in record["counter_check"].values()),
                "resource_guard": record.get("resource_guard"),
            }
        )
        if entry["state"] == "completed":
            pairs.setdefault(trial["load"], {})[trial["profile"]] = {
                "run_id": entry["run_id"],
                "start_ns": replay["start_ns"],
                "duration_seconds": replay["duration_ns"] / 1e9,
                "events": replay["events"],
                "windows": summary["windows"],
                "completed": summary["completed"],
                "elapsed_seconds": summary["elapsed_seconds"],
            }
    complete = {name: pair for name, pair in pairs.items() if len(pair) == 2}
    return complete, stability


def pause_seconds(changes):
    measured = [
        c["result"]["evaluation"]["transition"]["paused_seconds"]
        for c in changes
        if c and c["state"] == "completed" and "evaluation" in (c["result"] or {})
    ]
    if not measured:
        for id in CP10_RUNS:
            pause = json.loads((RUNS / id / "run.json").read_text())["replay"]["pauses"][0]
            measured.append((pause["resumed_ns"] - pause["paused_ns"]) / 1e9)
    return sum(measured) / len(measured), len(measured)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--campaign", type=Path, required=True)
    parser.add_argument("--accept-review-sha256", required=True)
    parser.add_argument("--live", nargs="*", default=[], help="Live policy run ids")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError("The test is evaluated once; keep the previous report")
    campaign = verify_campaign(args.campaign, args.accept_review_sha256)
    model = verify_reference(campaign["protocol"])
    ledger = json.loads((args.campaign.parent / "execution.json").read_text())
    rows, provenance, runs = collect(campaign, ledger, args.accept_review_sha256)
    pairs, stability = paired(campaign, ledger)
    store = Store(ROOT / "storage/experiments/experiments.sqlite")
    sessions = []
    for id in args.live:
        job = store.get(id)
        changes = store.changes(experiment_id=id)
        file = RUNS / id / "forecasts.jsonl"
        sessions.append(
            {
                "run_id": id,
                "load": store.load_of(job["input"]["preview_id"]),
                "actor": job["actor"],
                "state": job["state"],
                "record": json.loads((RUNS / id / "run.json").read_text()),
                "change": changes[0] if changes else None,
                "forecasts": [json.loads(line) for line in file.read_text().splitlines()]
                if file.exists()
                else [],
            }
        )
    pause, pause_sources = pause_seconds([s["change"] for s in sessions])
    report = {
        "schema_version": 1,
        "campaign": campaign["campaign"],
        "campaign_sha256": args.accept_review_sha256,
        "model_version": model["version"],
        "frozen_reference": campaign["protocol"]["frozen_reference"],
        "trials": provenance,
        "stability": stability,
        "fidelity": fidelity(model, rows, runs),
        "service": service(rows),
        "transition_pause_seconds": {"value": pause, "measurements": pause_sources},
        "policies": policies(model, pairs, pause),
        "live": [
            {
                "run_id": s["run_id"],
                "load": s["load"],
                "actor": s["actor"],
                "state": s["state"],
                **live(s["record"], s["change"], s["forecasts"], pairs[s["load"]]),
            }
            for s in sessions
            if s["load"] in pairs
        ],
        "limitations": [
            "Policy windows reuse paired measurements; only the live runs include the real "
            "drain, restart and empty queue after a change",
            "Each test load has two windows, so a rule decides once per load",
        ],
    }
    args.output.mkdir(parents=True)
    write_json(args.output / "report.json", report)
    write_json(args.output / "rows.json", rows)
    print(
        json.dumps(
            {
                "report": str(args.output / "report.json"),
                "sha256": sha256(args.output / "report.json"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
