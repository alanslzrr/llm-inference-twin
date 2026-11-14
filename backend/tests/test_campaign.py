import json
from pathlib import Path

import campaign as runner
import pytest
import twin.campaign as campaign
from twin.experiment_store import Store
from twin.trace_preparation import prepare
from twin.traces import sha256

ROWS = [("2024-05-12T00:00:00Z", 10), ("2024-05-12T00:01:00Z", 10), ("2024-05-16T00:00:00Z", 10)]


def build(tmp_path, monkeypatch, rows=ROWS, minimum=1, **changes):
    root = Path(__file__).parents[2]
    (tmp_path / "config").mkdir(parents=True)
    (tmp_path / "config/inference-selection.json").write_bytes(
        (root / "config/inference-selection.json").read_bytes()
    )
    replay = json.loads((root / "config/replay-protocol.json").read_text())
    replay["minimum_window_samples"] = minimum
    (tmp_path / "config/replay-protocol.json").write_text(json.dumps(replay))
    plan = json.loads((root / "config/azure-trace-plan.json").read_text())
    plan["loads"] = [
        {
            "name": name,
            "partition": partition,
            "start": f"2024-05-{day}T00:0{minute}:00Z",
            "end": f"2024-05-{day}T00:0{minute}:12Z",
            "time_scale": 0.02,
        }
        for name, partition, day, minute in [
            ("admission-low", "calibration", 12, 0),
            ("calibration-low", "calibration", 12, 1),
            ("tuning-low", "tuning", 16, 0),
        ]
    ]
    (tmp_path / "config/campaign-loads-v1.json").write_text(json.dumps(plan))
    source = tmp_path / "source.csv"
    source.write_text(
        "TIMESTAMP,ContextTokens,GeneratedTokens\n"
        + "".join(f"{stamp},{tokens},2\n" for stamp, tokens in rows)
    )
    prepare(
        source,
        {"trace_id": "test", "files": [{"bytes": source.stat().st_size, "sha256": sha256(source)}]},
        plan,
        tmp_path / "prepared",
    )
    protocol = json.loads((root / "config/campaign-protocol-v1.json").read_text())
    protocol.update(regimes=["low"], cooldown_seconds=0, minimum_window_samples=minimum, **changes)
    pp = tmp_path / "config/campaign-protocol-v1.json"
    pp.write_text(json.dumps(protocol))
    monkeypatch.setattr(campaign, "ROOT", tmp_path)
    path = tmp_path / "campaign/manifest.json"
    return tmp_path, path, campaign.build_campaign(tmp_path / "prepared", pp, path)


@pytest.fixture
def prepared(tmp_path, monkeypatch):
    return build(tmp_path, monkeypatch)


def test_design_review_rejects_plans_that_cannot_be_evaluated(tmp_path, monkeypatch):
    with pytest.raises(ValueError, match=r"admission-low\[0\]: 1 planned arrivals"):
        build(tmp_path / "sparse", monkeypatch, minimum=2)
    cost = {"seconds_per_input_token": 60, "seconds_per_output_token": 0, "maximum": 0.85}
    with pytest.raises(ValueError, match="planned utilization 1.00"):
        build(tmp_path / "saturated", monkeypatch, planned_utilization=cost)
    heavier = [*ROWS[:2], ("2024-05-16T00:00:00Z", 12)]
    with pytest.raises(ValueError, match="tuning-low.*input_tokens_per_second"):
        build(tmp_path / "outside", monkeypatch, rows=heavier)
    assert not (tmp_path / "outside/campaign/manifest.json").exists()


def test_pairing_review_hash_and_holdout_fence(prepared):
    root, path, result = prepared
    assert len(result["trials"]) == 8
    calibration = [t for t in result["trials"] if t["stage"] == "calibration"]
    assert [t["profile"] for t in calibration[:2]] == list(
        reversed([t["profile"] for t in calibration[2:]])
    )
    window = result["loads"]["admission-low"]["planned_windows"][0]
    assert window["arrivals"] == 1 and "initial_outstanding" not in window["features"]
    assert window["utilization"] == pytest.approx((10 * 0.002259 + 2 * 0.02015) / 600)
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
        if len(calls) == 1:  # engine never ready: nothing sent, so the trial stays available
            raise SystemExit(1)
        (args.output / "events.jsonl").write_text("")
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
    assert len(calls) == 3 and calls[0] == calls[2]
    runner.execute(path, digest, "admission", 2)
    assert len(calls) == 3
    ledger = json.loads((path.parent / "execution.json").read_text())
    assert all(t["state"] == "failed" for t in ledger["trials"].values())
    assert [a["trial"]["profile"] for a in ledger["unstarted_attempts"]] == calls[:1]
    with pytest.raises(ValueError, match="successful admission"):
        runner.execute(path, digest, "calibration", 1)
    store = Store(root / "storage/experiments/experiments.sqlite")
    assert not store.active()
    records = store.page("experiments")["items"]
    assert all(r["actor"] == "local-campaign" for r in records)
    assert sorted(r["resolved"] for r in records) == [0, 1, 1]


def test_accepted_entry_without_replay_events_stays_available(tmp_path, monkeypatch):
    monkeypatch.setattr(campaign, "ROOT", tmp_path)
    entry = {"run_id": "interrupted-start", "state": "accepted"}
    assert not campaign.spent(entry)  # killed before the replay opened: nothing was measured
    folder = tmp_path / "storage/experiments/runs/interrupted-start"
    folder.mkdir(parents=True)
    (folder / "events.jsonl").write_text("")
    assert campaign.spent(entry)


def test_test_stage_needs_the_pinned_frozen_reference(tmp_path, monkeypatch):
    import twin.calibration_status as status

    reference = tmp_path / "frozen.json"
    reference.write_text("{}")
    pinned = {"path": "frozen.json", "sha256": sha256(reference), "model_version": "v"}
    monkeypatch.setattr(campaign, "ROOT", tmp_path)
    monkeypatch.setattr(status, "frozen_model", lambda: {"version": "v"})
    assert campaign.verify_reference({"frozen_reference": pinned}) == {"version": "v"}
    assert campaign.verify_reference({}) is None  # CP-08 campaigns pin nothing
    monkeypatch.setattr(status, "frozen_model", lambda: {"version": "refit"})
    with pytest.raises(ValueError, match="frozen reference"):
        campaign.verify_reference({"frozen_reference": pinned})
    monkeypatch.setattr(status, "frozen_model", lambda: None)
    with pytest.raises(ValueError, match="frozen reference"):
        campaign.verify_reference({"frozen_reference": pinned})
    monkeypatch.setattr(status, "frozen_model", lambda: {"version": "v"})
    reference.write_text('{"edited": true}')
    with pytest.raises(ValueError, match="frozen reference"):
        campaign.verify_reference({"frozen_reference": pinned})
