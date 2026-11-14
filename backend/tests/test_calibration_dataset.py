import json
from uuid import uuid4

import pytest
import twin.calibration_dataset as module
from twin.replay_metrics import summarize
from twin.traces import sha256


@pytest.fixture
def artifact(tmp_path, monkeypatch):
    monkeypatch.setattr(module, "ROOT", tmp_path)
    id = str(uuid4())
    folder = tmp_path / "storage/experiments/runs" / id
    folder.mkdir(parents=True)
    start = 10**9
    end = start + 600 * 10**9
    events = [
        {
            "source_row": i + 1,
            "scheduled_offset_ns": i * 300 * 10**9,
            "sent_ns": start + i * 300 * 10**9,
            "first_output_ns": start + i * 300 * 10**9 + 10**8,
            "finished_ns": start + i * 300 * 10**9 + 10**9,
            "ttft_ms": 100,
            "emission_delay_ms": 0,
            "state": "completed",
            "input_tokens": 10,
            "output_tokens": 2,
            "usage": {"completion_tokens": 2},
        }
        for i in range(2)
    ]
    record = {
        "state": "validated",
        "selection_sha256": "s",
        "prepared_manifest_sha256": "m",
        "profile": "serial",
        "speed_multiplier": 1,
        "replay": {
            "start_ns": start,
            "end_ns": end,
            "events": events,
            "summary": summarize(events, start, end, minimum_samples=1),
        },
    }
    path = folder / "run.json"
    path.write_text(json.dumps(record))
    (folder / "events.jsonl").write_text("".join(json.dumps(e) + "\n" for e in events))
    trial = {
        "id": "trial",
        "load": "load",
        "stage": "calibration",
        "profile": "serial",
        "regime": "low",
        "repetition": 1,
    }
    campaign = {
        "selection_sha256": "s",
        "protocol": {
            "window_seconds": 300,
            "minimum_window_samples": 1,
            "minimum_completed_outputs": 1,
        },
        "trials": [trial],
        "loads": {
            "load": {"manifest_sha256": "m", "duration_seconds": 600, "partition": "calibration"}
        },
    }
    ledger = {
        "campaign_sha256": "c",
        "trials": {
            "trial": {
                "trial": trial,
                "run_id": id,
                "state": "completed",
                "run_sha256": sha256(path),
            }
        },
    }
    return campaign, ledger, path, record


def test_audit_preserves_invalid_windows_and_recomputes_targets(artifact):
    campaign, ledger, path, record = artifact
    rows, provenance, runs = module.collect(campaign, ledger, "c")
    assert len(rows) == 2 and all(r["evaluable"] for r in rows)
    assert rows[0]["causal"]["values"] is None
    assert rows[1]["causal"]["values"]["output_tokens_per_second"] == pytest.approx(2 / 300)
    assert (
        len(provenance) == 1
        and runs[provenance[0]["run_id"]]["events"] == record["replay"]["events"]
    )
    record["state"] = "invalid"
    path.write_text(json.dumps(record))
    ledger["trials"]["trial"]["run_sha256"] = sha256(path)
    rows, _, _ = module.collect(campaign, ledger, "c")
    assert len(rows) == 2 and not any(r["evaluable"] for r in rows)
    record["replay"]["summary"]["windows"][0]["p95_ttft_ms"] = 999
    path.write_text(json.dumps(record))
    ledger["trials"]["trial"]["run_sha256"] = sha256(path)
    with pytest.raises(ValueError, match="target"):
        module.collect(campaign, ledger, "c")


def test_changed_run_rejected_even_if_json_remains_valid(artifact):
    campaign, ledger, path, record = artifact
    record["profile"] = "concurrent"
    path.write_text(json.dumps(record))
    with pytest.raises(ValueError, match="changed"):
        module.collect(campaign, ledger, "c")
    ledger["trials"]["trial"]["run_sha256"] = sha256(path)
    with pytest.raises(ValueError, match="incompatible"):
        module.collect(campaign, ledger, "c")


def test_saved_quality_cannot_bypass_minimum_samples(artifact):
    campaign, ledger, path, record = artifact
    campaign["protocol"]["minimum_window_samples"] = 100
    rows, _, _ = module.collect(campaign, ledger, "c")
    assert not any(row["evaluable"] for row in rows)
