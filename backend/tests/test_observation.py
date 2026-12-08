import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from twin.experiment_coordinator import ROOT, acquire
from twin.experiment_store import Conflict, Store
from twin.observation import observe, window_results
from twin.observation_contracts import Observation
from twin.observation_queries import query_page, request_detail
from twin.traces import sha256


def setup(tmp_path):
    store = Store(tmp_path / "experiments.sqlite")
    preview = store.preview("operator", {}, "hash")
    id = store.accept(
        "operator",
        str(uuid4()),
        {"preview_id": preview["id"], "profile": "serial"},
        lambda *_: None,
    )
    return SimpleNamespace(store=store, directory=tmp_path, lease=tmp_path / "lease"), id


def client(metrics="", verified=True):
    def respond(request):
        if request.url.path == "/v1/models":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "twin-pilot",
                            "root": str(ROOT / "models/qwen3-8b") if verified else "foreign",
                            "max_model_len": 2048,
                        }
                    ]
                },
            )
        return httpx.Response(200, text=metrics)

    return httpx.Client(transport=httpx.MockTransport(respond))


def test_token_counters_are_read_from_the_engine_families(tmp_path):
    coordinator, _ = setup(tmp_path)
    metrics = (
        "# TYPE vllm:generation_tokens counter\n"
        'vllm:generation_tokens_total{model_name="twin-pilot",engine="0"} 6376\n'
        "# TYPE vllm:prompt_tokens counter\n"
        'vllm:prompt_tokens_total{model_name="twin-pilot",engine="0"} 105119\n'
        "# TYPE vllm:num_preemptions counter\n"
        'vllm:num_preemptions_total{model_name="twin-pilot",engine="0"} 0\n'
    )
    signals = Observation.model_validate(observe(coordinator, client(metrics))).signals
    assert signals["generation_tokens"].value == 6376
    assert signals["prompt_tokens"].value == 105119
    assert signals["preemptions"].value == 0
    assert signals["generation_tokens"].unit == "tokens"


def test_live_zero_missing_ambiguous_and_identity(tmp_path):
    coordinator, id = setup(tmp_path)
    metric = 'vllm:num_requests_running{model_name="twin-pilot",engine="0"} 0\n'
    result = Observation.model_validate(observe(coordinator, client(metric)))
    assert result.signals["running"].value == 0
    assert result.signals["waiting"].value is None
    assert result.engine.effective_profile is None
    assert observe(coordinator, client(metric, False))["signals"]["running"]["value"] is None
    assert (
        observe(coordinator, client(metric + metric.replace('engine="0"', 'engine="1"')))[
            "signals"
        ]["running"]["value"]
        is None
    )
    for value in ("NaN", "-1", "2"):
        result = observe(
            coordinator, client(f'vllm:kv_cache_usage_perc{{model_name="twin-pilot"}} {value}\n')
        )
        assert result["signals"]["kv_cache"]["value"] is None

    def disconnect(_):
        raise httpx.ConnectError("offline")

    result = observe(coordinator, httpx.Client(transport=httpx.MockTransport(disconnect)))
    assert result["engine"]["connected"] is False
    assert result["signals"]["running"]["quality"] == "disconnected"


def test_effective_profile_needs_owned_active_manifest(tmp_path):
    coordinator, id = setup(tmp_path)
    coordinator.store.phase(id, "replaying")
    folder = tmp_path / "runs" / id
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(
        json.dumps(
            {
                "selection_sha256": sha256(ROOT / "config/inference-selection.json"),
                "command": ["serve", "--max-num-seqs", "1"],
            }
        )
    )
    assert observe(coordinator, client())["engine"]["effective_profile"] is None
    with acquire(coordinator.lease):
        assert observe(coordinator, client())["engine"]["effective_profile"] == "serial"
        assert observe(coordinator, client(verified=False))["engine"]["effective_profile"] is None


def test_effective_profile_needs_every_argument_the_engine_reports(tmp_path):
    coordinator, id = setup(tmp_path)
    coordinator.store.phase(id, "replaying")
    folder = tmp_path / "runs" / id
    folder.mkdir(parents=True)
    selection = sha256(ROOT / "config/inference-selection.json")
    declared = {"max_num_seqs": 4, "max_num_batched_tokens": 512, "max_model_len": 2048}

    def engine(record):
        (folder / "run.json").write_text(json.dumps({"selection_sha256": selection, **record}))
        with acquire(coordinator.lease):
            return observe(coordinator, client())["engine"]

    # After a change only the engine serving now counts, and its own report decides.
    served = engine(
        {
            "command": ["serve", "--max-num-seqs", "1"],
            "engines": [
                {
                    "profile": "serial",
                    "command": [],
                    "engine_arguments": {**declared, "max_num_seqs": 1},
                },
                {"profile": "concurrent", "command": [], "engine_arguments": declared},
            ],
        }
    )
    assert served["effective_profile"] == "concurrent"
    assert served["profile_reason"] is None
    for name, value in (("max_num_batched_tokens", 1024), ("max_model_len", 4096)):
        rejected = engine(
            {
                "command": [],
                "engines": [
                    {
                        "profile": "concurrent",
                        "command": [],
                        "engine_arguments": {**declared, name: value},
                    }
                ],
            }
        )
        assert rejected["effective_profile"] is None
        assert rejected["profile_reason"] == (
            f"Engine reports {name}={value}; profile concurrent expects {declared[name]}"
        )
    missing = engine(
        {
            "command": [],
            "engines": [
                {
                    "profile": "concurrent",
                    "command": [],
                    "engine_arguments": {**declared, "max_model_len": None},
                }
            ],
        }
    )
    assert missing["effective_profile"] is None

    # Older runs only kept the launch command; every flag it declares is checked.
    command = ["serve", "--max-model-len", "2048", "--max-num-batched-tokens", "512"]
    assert engine({"command": [*command, "--max-num-seqs", "1"]})["effective_profile"] == "serial"
    wrong = engine({"command": [*command[:-1], "1024", "--max-num-seqs", "1"]})
    assert wrong["effective_profile"] is None
    assert wrong["profile_reason"] == (
        "Engine reports max_num_batched_tokens=1024; profile serial expects 512"
    )

    (folder / "run.json").write_text(
        json.dumps({"selection_sha256": "other", "command": ["serve", "--max-num-seqs", "1"]})
    )
    with acquire(coordinator.lease):
        foreign = observe(coordinator, client())["engine"]
    assert foreign["effective_profile"] is None
    assert foreign["profile_reason"] == "Run selection differs from config/inference-selection.json"


def test_windows_preserve_quality_and_requests_bind_filters(tmp_path):
    coordinator, id = setup(tmp_path)
    store = coordinator.store
    assert window_results(store, id)["ready"] is False
    for n in range(4):
        store.event(
            id,
            {
                "source_row": n + 1,
                "state": "completed" if n < 3 else "not_sent",
                "scheduled_offset_ns": n * 10**9,
                "scheduled_ns": 100 * 10**9 + n * 10**9,
                "sent_ns": 100 * 10**9 + n * 10**9 if n < 3 else None,
            },
        )
    window = {
        "start_offset_s": 0,
        "end_offset_s": 300,
        "observed_p95_ttft_ms": 20463.467917,
        "p95_ttft_ms": None,
        "evaluable": False,
        "status": "provisional",
    }
    store.finish(id, "completed", "test", {"windows": [window], "valid_replay": True})
    assert window_results(store, id)["items"] == [window]
    assert window_results(store, id, 300, 600)["items"] == []
    page = query_page(store, "events", run_id=id, limit=1, state="completed", from_s=1, to_s=3)
    assert page["items"][0]["source_row"] == 3
    second = query_page(
        store,
        "events",
        run_id=id,
        limit=1,
        state="completed",
        from_s=1,
        to_s=3,
        cursor=page["next_cursor"],
    )
    assert second["items"][0]["source_row"] == 2
    with pytest.raises(Conflict):
        query_page(store, "events", run_id=id, state="not_sent", cursor=page["next_cursor"])
    assert request_detail(store, id, 4)["state"] == "not_sent"
    with pytest.raises(Conflict):
        request_detail(store, id, 99)
    assert (
        query_page(store, "experiments", state="completed", profile="serial")["items"][0]["id"]
        == id
    )
    assert query_page(store, "experiments", profile="concurrent")["items"] == []
    assert query_page(store, "activity", actor="foreign")["items"] == []
    for kwargs in (
        {"from_s": float("nan")},
        {"to_s": 0},
        {"since": "2026-11-12"},
        {"since": "2026-11-12T00:00:00Z", "until": "2026-11-11T00:00:00Z"},
        {"cursor": "invalid"},
        {"state": "completed"},
    ):
        with pytest.raises(Conflict):
            query_page(store, "activity", **kwargs)


def test_terminal_without_summary_is_not_presented_as_pending(tmp_path):
    coordinator, id = setup(tmp_path)
    coordinator.store.finish(id, "interrupted", "worker disappeared")
    result = window_results(coordinator.store, id)
    assert not result["ready"] and result["items"] == []
    assert "terminada sin resumen" in result["reason"]
