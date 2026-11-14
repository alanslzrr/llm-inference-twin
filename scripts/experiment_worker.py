"""Detached worker. Owns the engine lease until exit and persists every terminal event."""

import argparse
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

from common import ROOT
from replay_experiment import run

sys.path.insert(0, str(ROOT / "backend"))
from twin.calibration_status import frozen_model  # noqa: E402
from twin.experiment_coordinator import DEFAULT_LOAD, LOADS, PARTITIONS, port_free  # noqa: E402
from twin.experiment_store import Store  # noqa: E402
from twin.forecasts import next_window  # noqa: E402
from twin.forecasts import record as record_forecast  # noqa: E402
from twin.profile_changes import evaluate  # noqa: E402
from twin.traces import sha256  # noqa: E402


def execute(directory, id):
    store = Store(directory / "experiments.sqlite")
    job = store.get(id)
    output = directory / "runs" / id
    payload = job["input"]
    load = LOADS[store.load_of(payload["preview_id"]) or DEFAULT_LOAD]
    record = None
    try:
        # Preparation is immutable; changes after acceptance must fail before launch.
        if json.loads((load / "manifest.json").read_text()) != job["manifest"]:
            raise ValueError("Prepared manifest changed after acceptance")
        if (
            sha256(ROOT / "config/inference-selection.json")
            != job["manifest"]["model_selection_sha256"]
        ):
            raise ValueError("Selected model changed after acceptance")
        if job["stop_requested"]:
            store.finish(id, "cancelled", "Stopped before engine launch")
            return
        store.phase(id, "preparing")
        model = frozen_model()

        def forecast(events, start, segment, index, profile):
            """The twin's view of the next window, kept with the run and in the activity."""
            if model is None:
                return
            entry = record_forecast(
                directory, id, next_window(model, events, start, index, profile), segment
            )
            store.forecast(id, entry)

        def observe(value):
            nonlocal record
            record = value
            if value["state"] in {
                "starting",
                "warming",
                "replaying",
                "changing_profile",
                "draining",
            }:
                store.phase(id, value["state"])

        try:
            run(
                SimpleNamespace(
                    load=load,
                    output=output,
                    profile=payload["profile"],
                    speed_multiplier=payload["speed_multiplier"],
                    accept_exclusions_sha256=payload["accepted_exclusions_sha256"],
                ),
                observe=observe,
                on_request=lambda event: store.event(id, event),
                should_stop=lambda: bool(store.get(id)["stop_requested"]),
                change_request=lambda: store.pending_change(id),
                on_change=store.advance_change,
                on_boundary=forecast,
                allowed_partitions=PARTITIONS,
            )
        except SystemExit:
            pass  # Runner retains invalid/failed artifacts before returning nonzero.
        store.close_changes("cancelled", "experiment_finished_before_change", id)
        # The evaluation is linked once the first window after each change is final.
        for change in store.changes(experiment_id=id):
            if change["state"] == "completed" and record:
                store.advance_change(
                    change["id"],
                    "completed",
                    result={"evaluation": evaluate(model, record, change)},
                )
        stopped = store.get(id)["stop_requested"]
        released = bool(record and record.get("port_released")) and port_free()
        if not released:
            state, reason = "awaiting_reconciliation", "Engine release not verified"
        elif record["state"] == "validated":
            state, reason = "completed", "Replay and engine counters verified"
        elif stopped and record.get("server_drained") and not record.get("resource_guard"):
            state, reason = (
                "cancelled",
                "Admissions stopped; emitted requests resolved and engine released",
            )
        else:
            state, reason = (
                "failed",
                "Replay invalid or engine verification failed; inspect retained evidence",
            )
        store.finish(id, state, reason, record.get("replay", {}).get("summary") if record else None)
    except BaseException as exc:
        store.close_changes("interrupted", f"Worker interrupted: {type(exc).__name__}", id)
        store.finish(
            id,
            "interrupted" if port_free() else "awaiting_reconciliation",
            f"Worker interrupted: {type(exc).__name__}; no automatic replay",
        )
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--id", required=True)
    parser.add_argument("--lease-fd", type=int, required=True)
    args = parser.parse_args()
    # Inherited open-file description, never unlock it while the engine is owned.
    with os.fdopen(args.lease_fd, "a"):
        execute(args.directory, args.id)


if __name__ == "__main__":
    main()
