"""Read-only calibration evidence; modified or absent artifacts never confer readiness."""

import json
import os
from pathlib import Path

from pydantic import AwareDatetime

from twin.contracts import Contract
from twin.experiment_coordinator import ROOT
from twin.traces import sha256

IMPLEMENTATION = (
    "backend/twin/calibration_features.py",
    "backend/twin/calibration_model.py",
    "backend/twin/calibration_dataset.py",
    "scripts/calibrate_profiles.py",
    "config/calibration-reference.json",
)


class CalibrationStatus(Contract):
    status: str
    calibrated: bool
    quality: str
    reason: str | None
    updated_at: AwareDatetime | None
    campaign: str | None
    candidate_version: str | None
    planned_trials: int
    recorded_trials: int
    profiles: dict
    window_counts: dict
    error_limits: dict
    minimum_coverage: float
    candidate_evaluations: list[dict]
    trial_outcomes: list[dict]
    test_reserved: bool


def storage():
    return Path(os.getenv("TWIN_CALIBRATION_STORAGE", str(ROOT / "storage/calibration"))).resolve()


def status():
    base = storage()
    result = {
        "status": "not_prepared",
        "calibrated": False,
        "quality": "missing",
        "reason": "Campaña aún no registrada",
        "updated_at": None,
        "campaign": None,
        "candidate_version": None,
        "planned_trials": 0,
        "recorded_trials": 0,
        "profiles": {},
        "window_counts": {},
        "error_limits": {"p95_ttft_ms": 0.15, "completed_requests_per_second": 0.10},
        "minimum_coverage": 0.8,
        "candidate_evaluations": [],
        "trial_outcomes": [],
        "test_reserved": True,
    }
    path = base / "status.json"
    if not path.exists():
        return result
    try:
        report = json.loads(path.read_text())
        folder = (ROOT / report["artifact_directory"]).resolve()
        if not folder.is_relative_to(base):
            raise ValueError("Artifact directory outside calibration storage")
        for name in ("dataset.json", "candidate.json", "evaluation.json"):
            if sha256(folder / name) != report["artifacts"][name]:
                raise ValueError("Artifact hash mismatch")
        candidate = json.loads((folder / "candidate.json").read_text())
        if candidate["version"] != report["candidate_version"]:
            raise ValueError("Candidate version mismatch")
        if candidate["protocol"]["model_selection_sha256"] != sha256(
            ROOT / "config/inference-selection.json"
        ):
            raise ValueError("Model selection changed")
        implementation = report["implementation_sha256"]
        if set(implementation) != set(IMPLEMENTATION) or any(
            sha256(ROOT / name) != digest for name, digest in implementation.items()
        ):
            raise ValueError("Calibration implementation changed")
        if report["calibrated"] and (
            sha256(folder / "frozen.json") != report["artifacts"]["frozen.json"]
            or json.loads((folder / "frozen.json").read_text())["model"] != candidate
        ):
            raise ValueError("Frozen model missing or changed")
        for key in result:
            if key in report:
                result[key] = report[key]
        result.update(quality="valid", reason=None)
        return CalibrationStatus.model_validate(result).model_dump(mode="json")
    except (OSError, ValueError, KeyError, TypeError):
        result.update(
            status="unavailable",
            quality="inconsistent",
            reason="No se pudo verificar la evidencia de calibración",
        )
        result["calibrated"] = False
        return result


def frozen_model():
    """The frozen reference, only while its published evidence still verifies."""
    if not status()["calibrated"]:
        return None
    report = json.loads((storage() / "status.json").read_text())
    return json.loads((ROOT / report["artifact_directory"] / "frozen.json").read_text())["model"]
