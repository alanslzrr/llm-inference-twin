import json
from pathlib import Path

import campaign as runner
import pytest
import twin.campaign as campaign
from twin.experiment_store import Store
from twin.trace_preparation import prepare
from twin.traces import sha256


@pytest.fixture
def prepared(tmp_path, monkeypatch):
    root = Path(__file__).parents[2]
    (tmp_path / "config").mkdir()
    for name in ("inference-selection.json", "replay-protocol.json"):
        (tmp_path / "config" / name).write_bytes((root / "config" / name).read_bytes())
    plan = json.loads((root / "config/azure-trace-plan.json").read_text())
    plan["loads"] = [
        {
            "name": "admission-low",
            "partition": "calibration",
            "start": "2024-05-12T00:00:00Z",
            "end": "2024-05-12T00:00:06Z",
            "time_scale": 0.02,
        },
        {
            "name": "calibration-low",
            "partition": "calibration",
            "start": "2024-05-12T00:01:00Z",
            "end": "2024-05-12T00:01:12Z",
            "time_scale": 0.02,
        },
        {
            "name": "tuning-low",
            "partition": "tuning",
            "start": "2024-05-16T00:00:00Z",
            "end": "2024-05-16T00:00:12Z",
            "time_scale": 0.02,
        },
    ]
    (tmp_path / "config/campaign-loads-v1.json").write_text(json.dumps(plan))
    source = tmp_path / "source.csv"
    source.write_text(
        "TIMESTAMP,ContextTokens,GeneratedTokens\n2024-05-12T00:00:00Z,10,2\n2024-05-12T00:01:00Z,10,2\n2024-05-16T00:00:00Z,10,2\n"
    )
    prepare(
        source,
        {"trace_id": "test", "files": [{"bytes": source.stat().st_size, "sha256": sha256(source)}]},
        plan,
        tmp_path / "prepared",
    )
    protocol = json.loads((root / "config/campaign-protocol-v1.json").read_text())
    protocol["regimes"] = ["low"]
    protocol["cooldown_seconds"] = 0
    pp = tmp_path / "config/campaign-protocol-v1.json"
    pp.write_text(json.dumps(protocol))
    monkeypatch.setattr(campaign, "ROOT", tmp_path)
    path = tmp_path / "campaign/manifest.json"
    result = campaign.build_campaign(tmp_path / "prepared", pp, path)
    return tmp_path, path, result


def test_pairing_review_hash_and_holdout_fence(prepared):
    root, path, result = prepared
    assert len(result["trials"]) == 8
    calibration = [t for t in result["trials"] if t["stage"] == "calibration"]
    assert [t["profile"] for t in calibration[:2]] == list(
        reversed([t["profile"] for t in calibration[2:]])
    )
    assert result["loads"]["admission-low"]["windows_with_enough_planned_arrivals"] == 0
    assert campaign.verify_campaign(path, sha256(path)) == result
    with pytest.raises(ValueError, match="accept"):
        campaign.verify_campaign(path, "bad")
    (root / "config/replay-protocol.json").write_text("{}")
    with pytest.raises(ValueError, match="dependency"):
        campaign.verify_campaign(path, sha256(path))


def test_execution_records_failures_and_never_repeats_trials(prepared, monkeypatch):
    root, path, _ = prepared
    monkeypatch.setattr(runner, "ROOT", root)
    monkeypatch.setattr(runner, "LEASE", root / "lease")
    monkeypatch.setattr(runner, "port_free", lambda: True)
    calls = []

    def run(args, **hooks):
        calls.append(args.profile)
        args.output.mkdir(parents=True)
        hooks["observe"]({"state": "replaying"})
        hooks["on_request"]({"source_row": 1, "state": "completed"})
        (args.output / "run.json").write_text(
            json.dumps(
                {
                    "state": "invalid",
                    "port_released": True,
                    "resource_guard": [],
                    "replay": {"summary": {"valid_replay": False}},
                }
            )
        )
        raise SystemExit(1)

    monkeypatch.setattr(runner, "run", run)
    digest = sha256(path)
    with pytest.raises(ValueError, match="successful admission"):
        runner.execute(path, digest, "calibration", 1)
    with pytest.raises(ValueError, match="calibration schedule"):
        runner.execute(path, digest, "tuning", 1)
    runner.execute(path, digest, "admission", 2)
    assert len(calls) == 2
    runner.execute(path, digest, "admission", 2)
    assert len(calls) == 2
    ledger = json.loads((path.parent / "execution.json").read_text())
    assert all(t["state"] == "failed" for t in ledger["trials"].values())
    with pytest.raises(ValueError, match="successful admission"):
        runner.execute(path, digest, "calibration", 1)
    store = Store(root / "storage/experiments/experiments.sqlite")
    assert not store.active()
    assert all(
        r["actor"] == "local-campaign" and r["resolved"] == 1
        for r in store.page("experiments")["items"]
    )
