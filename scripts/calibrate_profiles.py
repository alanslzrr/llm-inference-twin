"""Fit the scheduler reference on calibration, evaluate tuning, optionally freeze it."""

import argparse
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))
from twin.calibration_dataset import collect  # noqa: E402
from twin.calibration_model import fit, select  # noqa: E402
from twin.calibration_status import IMPLEMENTATION  # noqa: E402
from twin.campaign import spent, verify_campaign  # noqa: E402
from twin.trace_preparation import write_json  # noqa: E402
from twin.traces import sha256  # noqa: E402


def reference():
    spec = json.loads((ROOT / "config/calibration-reference.json").read_text())
    selection = json.loads((ROOT / "config/inference-selection.json").read_text())
    if spec["max_num_batched_tokens"] != selection["configuration"][
        "max_num_batched_tokens"
    ] or any(
        spec["max_num_seqs"][name] != profile["max_num_seqs"]
        for name, profile in selection["profiles"].items()
    ):
        raise ValueError("Reference scheduler differs from the selected engine configuration")
    return spec


def calibrate(campaign_path, output, freeze=False):
    digest = sha256(campaign_path)
    campaign = verify_campaign(campaign_path, digest)
    ledger_path = campaign_path.parent / "execution.json"
    ledger = (
        json.loads(ledger_path.read_text())
        if ledger_path.exists()
        else {"campaign_sha256": digest, "trials": {}}
    )
    rows, provenance, runs = collect(campaign, ledger, digest)
    model = fit(
        rows,
        runs,
        campaign["protocol"],
        reference(),
        {"campaign_sha256": digest, "runs": provenance},
    )
    evaluation = select(model, rows, runs)
    executed = set(ledger["trials"])
    missing = [
        t["id"]
        for t in campaign["trials"]
        if t["stage"] in ("calibration", "tuning")
        and (
            t["id"] not in executed
            or not spent(ledger["trials"][t["id"]])
            or ledger["trials"][t["id"]]["state"]
            not in ("completed", "failed", "cancelled", "interrupted")
        )
    ]
    if missing:
        evaluation.update(status="campaign_incomplete", calibrated=False)
    if freeze and not evaluation["calibrated"]:
        raise ValueError("Cannot freeze: incomplete campaign or validation thresholds not met")
    if output.exists():
        raise FileExistsError("Calibration output exists; retain prior evaluation")
    output.mkdir(parents=True)
    write_json(output / "dataset.json", {"rows": rows, "provenance": provenance})
    write_json(output / "candidate.json", model)
    write_json(output / "evaluation.json", evaluation)
    snapshot = {name: sha256(ROOT / name) for name in IMPLEMENTATION}
    frozen = None
    if freeze:
        frozen = {
            "model": model,
            "evaluation_sha256": sha256(output / "evaluation.json"),
            "dataset_sha256": sha256(output / "dataset.json"),
            "implementation_sha256": snapshot,
            "frozen_at": datetime.now(UTC).isoformat(),
            "test_executed": False,
        }
        write_json(output / "frozen.json", frozen)
    status = {
        "schema_version": 1,
        "updated_at": datetime.now(UTC).isoformat(),
        "campaign": campaign["campaign"],
        "campaign_sha256": digest,
        "status": "frozen_for_test" if frozen else evaluation["status"],
        "calibrated": bool(frozen),
        "candidate_version": model["version"],
        "planned_trials": len(campaign["trials"]),
        "recorded_trials": len(ledger["trials"]),
        "missing_trials": missing,
        "profiles": {
            p: {
                "calibration_runs": model["profiles"].get(p, {}).get("independent_runs", 0),
                "domain": model["profiles"].get(p, {}).get("bounds", {}),
                "minimum_support_runs": campaign["protocol"]["minimum_replicate_runs"],
                "evaluable_calibration_windows": sum(
                    r["profile"] == p and r["stage"] == "calibration" and r["evaluable"]
                    for r in rows
                ),
                "evaluable_tuning_windows": sum(
                    r["profile"] == p and r["partition"] == "tuning" and r["evaluable"]
                    for r in rows
                ),
            }
            for p in campaign["protocol"]["profiles"]
        },
        "trial_outcomes": provenance,
        "window_counts": {
            "planned_in_recorded_trials": len(rows),
            "evaluable": sum(r["evaluable"] for r in rows),
        },
        "error_limits": campaign["protocol"]["error_limits"],
        "minimum_coverage": campaign["protocol"]["minimum_tuning_coverage"],
        "test_reserved": True,
        "candidate_evaluations": [
            {
                "profile": e["profile"],
                "accepted": e["accepted"],
                "parameters": e["parameters"],
                "metrics": [
                    {
                        k: r[k]
                        for k in (
                            "mode",
                            "coverage",
                            "total_windows",
                            "predicted_windows",
                            "errors",
                            "passes",
                        )
                    }
                    for r in e["reports"]
                ],
            }
            for e in evaluation["profiles"]
        ],
        "artifacts": {
            name: sha256(output / name)
            for name in ["dataset.json", "candidate.json", "evaluation.json"]
            + (["frozen.json"] if frozen else [])
        },
        "artifact_directory": str(output.resolve().relative_to(ROOT)),
        "implementation_sha256": snapshot,
        "limitations": [
            "No final test performed",
            "Causal forecasts estimate open requests with the mean of completed outputs",
            "First window initializes history; causal evaluation starts at the next boundary",
            "Regime names are planned occupancy levels, not proven saturation classifications",
        ],
    }
    write_json(output / "status.json", status)
    published = ROOT / "storage/calibration/status.json"
    published.parent.mkdir(parents=True, exist_ok=True)
    temporary = published.with_suffix(".tmp")
    write_json(temporary, status)
    temporary.replace(published)
    return status


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--campaign", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--freeze", action="store_true")
    args = parser.parse_args()
    status = calibrate(args.campaign, args.output, args.freeze)
    print(
        json.dumps(
            {
                k: status[k]
                for k in (
                    "status",
                    "calibrated",
                    "recorded_trials",
                    "planned_trials",
                    "profiles",
                    "window_counts",
                )
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
