import json
from pathlib import Path

import calibrate_profiles as cli
import pytest
import twin.calibration_status as status_module


@pytest.fixture
def publication(tmp_path, monkeypatch):
    source = Path(__file__).parents[2]
    for name in [
        "config/inference-selection.json",
        "backend/twin/calibration_features.py",
        "backend/twin/calibration_model.py",
        "backend/twin/calibration_dataset.py",
        "scripts/calibrate_profiles.py",
    ]:
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((source / name).read_bytes())
    protocol = json.loads((source / "config/campaign-protocol-v1.json").read_text())
    campaign = {
        "campaign": "fixture",
        "protocol": protocol,
        "trials": [{"id": "pending", "stage": "calibration"}],
        "loads": {},
    }
    monkeypatch.setattr(cli, "ROOT", tmp_path)
    monkeypatch.setattr(status_module, "ROOT", tmp_path)
    monkeypatch.delenv("TWIN_CALIBRATION_STORAGE", raising=False)
    monkeypatch.setattr(cli, "verify_campaign", lambda *_: campaign)
    path = tmp_path / "manifest.json"
    path.write_text("{}")
    return tmp_path, path


def test_missing_evidence_and_partial_campaign_cannot_confer_calibration(publication):
    root, path = publication
    assert status_module.status()["status"] == "not_prepared"
    with pytest.raises(ValueError, match="Cannot freeze"):
        cli.calibrate(path, root / "storage/calibration/rejected", freeze=True)
    assert not (root / "storage/calibration/rejected").exists()
    report = cli.calibrate(path, root / "storage/calibration/candidate")
    assert report["status"] == "campaign_incomplete" and not report["calibrated"]
    observed = status_module.status()
    assert observed["quality"] == "valid" and observed["recorded_trials"] == 0
    assert not observed["calibrated"] and observed["test_reserved"]
    (root / "storage/calibration/candidate/candidate.json").write_text("{}")
    observed = status_module.status()
    assert observed["status"] == "unavailable" and not observed["calibrated"]
