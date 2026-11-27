"""Prepare or execute an explicitly reviewed campaign, retaining every trial and failure."""

import argparse
import json
import signal
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from uuid import NAMESPACE_URL, uuid5

from common import ROOT
from replay_experiment import run

sys.path.insert(0, str(ROOT / "backend"))
from twin.campaign import build_campaign, spent, verify_campaign  # noqa: E402
from twin.experiment_coordinator import LEASE, acquire, port_free  # noqa: E402
from twin.experiment_store import Store  # noqa: E402
from twin.trace_preparation import write_json  # noqa: E402
from twin.traces import sha256  # noqa: E402

STAGE_PARTITION = {"tuning": "tuning", "test": "test"}


def execute(path, accepted_hash, stage, limit):
    campaign = verify_campaign(path, accepted_hash)
    ledger_path = path.parent / "execution.json"
    ledger = (
        json.loads(ledger_path.read_text())
        if ledger_path.exists()
        else {"campaign_sha256": accepted_hash, "trials": {}}
    )
    if ledger["campaign_sha256"] != accepted_hash:
        raise ValueError("Execution ledger belongs to another plan")
    if stage == "calibration" and any(
        ledger["trials"].get(t["id"], {}).get("state") != "completed"
        for t in campaign["trials"]
        if t["stage"] == "admission"
    ):
        raise ValueError("Complete successful admission for both profiles before calibration")
    if stage == "tuning" and any(
        t["id"] not in ledger["trials"]
        or not spent(ledger["trials"][t["id"]])
        or ledger["trials"][t["id"]]["state"]
        not in ("completed", "failed", "cancelled", "interrupted")
        for t in campaign["trials"]
        if t["stage"] == "calibration"
    ):
        raise ValueError("Complete the fixed calibration schedule before opening tuning")
    store = Store(ROOT / "storage/experiments/experiments.sqlite")

    def save():
        temp = ledger_path.with_suffix(".tmp")
        write_json(temp, ledger)
        temp.replace(ledger_path)

    count = 0
    with acquire(LEASE):
        if store.active() or not port_free():
            raise RuntimeError("Service busy or awaiting reconciliation")
        for trial in campaign["trials"]:
            previous = ledger["trials"].get(trial["id"])
            if trial["stage"] != stage or (previous and spent(previous)):
                continue
            if count >= limit:
                break
            if previous:  # retained, but a start that sent nothing never uses up the trial
                ledger.setdefault("unstarted_attempts", []).append(previous)
            attempt = sum(
                a["trial"]["id"] == trial["id"] for a in ledger.get("unstarted_attempts", [])
            )
            verify_campaign(path, accepted_hash)
            load = campaign["loads"][trial["load"]]
            directory = ROOT / load["directory"]
            manifest = json.loads((directory / "manifest.json").read_text())
            actor = "local-campaign"
            preview = store.preview(actor, manifest, load["manifest_sha256"])
            payload = {
                "preview_id": preview["id"],
                "profile": trial["profile"],
                "speed_multiplier": 1,
                "accepted_exclusions_sha256": load["exclusions_sha256"],
                "campaign_sha256": accepted_hash,
                "trial_id": trial["id"],
            }
            key = str(
                uuid5(
                    NAMESPACE_URL,
                    accepted_hash + ":" + trial["id"] + (f":{attempt}" if attempt else ""),
                )
            )
            id = store.accept(actor, key, payload, lambda *_: None)
            entry = ledger["trials"][trial["id"]] = {
                "run_id": id,
                "state": "accepted",
                "trial": trial,
            }
            save()
            args = SimpleNamespace(
                load=directory,
                output=ROOT / "storage/experiments/runs" / id,
                profile=trial["profile"],
                speed_multiplier=1,
                accept_exclusions_sha256=load["exclusions_sha256"],
            )
            print(f"Starting {trial['id']} -> {id}", flush=True)
            failure = None

            def observe(record, run_id=id):
                if record["state"] in ("preparing", "starting", "warming", "replaying", "draining"):
                    store.phase(run_id, record["state"])

            try:
                run(
                    args,
                    observe=observe,
                    on_request=lambda event, run_id=id: store.event(run_id, event),
                    should_stop=lambda run_id=id: bool(store.get(run_id)["stop_requested"]),
                    allowed_partitions=(STAGE_PARTITION.get(stage, "calibration"),),
                )
            except (Exception, SystemExit, KeyboardInterrupt) as exc:
                failure = f"{type(exc).__name__}: {exc}"
            finally:
                record_path = args.output / "run.json"
                record = json.loads(record_path.read_text()) if record_path.exists() else {}
                summary = record.get("replay", {}).get("summary")
                if not port_free():
                    state = "awaiting_reconciliation"
                elif (
                    store.get(id)["stop_requested"]
                    and record.get("server_drained")
                    and not record.get("resource_guard")
                ):
                    state = "cancelled"
                else:
                    state = "completed" if record.get("state") == "validated" else "failed"
                store.finish(
                    id,
                    state,
                    failure or record.get("failure") or record.get("state", "unknown"),
                    summary,
                )
                entry.update(
                    state=state,
                    run_sha256=sha256(record_path) if record_path.exists() else None,
                    reason=failure,
                )
                save()
                count += 1
            print(f"Finished {trial['id']}: {state}", flush=True)
            # Pressure or operator stop ends the batch; never retry to obtain a nicer result.
            if (
                state in ("cancelled", "awaiting_reconciliation")
                or record.get("resource_guard")
                or "KeyboardInterrupt" in (failure or "")
            ):
                break
            if count < limit:
                time.sleep(campaign["protocol"]["cooldown_seconds"])
    print(json.dumps({"executed": count, "ledger": str(ledger_path)}, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("prepare")
    build.add_argument("--prepared", type=Path, required=True)
    build.add_argument("--output", type=Path, required=True)
    build.add_argument("--protocol", type=Path, default=ROOT / "config/campaign-protocol-v1.json")
    start = sub.add_parser("execute")
    start.add_argument("--campaign", type=Path, required=True)
    start.add_argument("--accept-review-sha256", required=True)
    start.add_argument(
        "--stage", choices=["admission", "calibration", "tuning", "test"], required=True
    )
    start.add_argument("--limit", type=int, default=1)
    args = parser.parse_args()
    if args.command == "prepare":
        result = build_campaign(args.prepared, args.protocol, args.output)
        print(
            json.dumps(
                {
                    "review_sha256": sha256(args.output),
                    "trials": len(result["trials"]),
                    "minimum_replay_minutes": result["minimum_replay_minutes"],
                },
                indent=2,
            )
        )
    else:
        if not 1 <= args.limit <= 100:
            raise ValueError("Limit must be 1..100")
        execute(args.campaign, args.accept_review_sha256, args.stage, args.limit)


if __name__ == "__main__":

    def terminate(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, terminate)
    main()
