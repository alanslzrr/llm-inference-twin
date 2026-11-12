import asyncio
import hashlib
import json
from pathlib import Path
from threading import Event

import httpx
import pytest
from twin.replay import load_prepared, prompts_for, replay


def records():
    return [
        {
            "source_row": i + 1,
            "input_tokens": 2,
            "output_tokens": 1,
            "scheduled_offset_ns": i * 20_000_000,
        }
        for i in range(2)
    ]


def response():
    return httpx.Response(
        200,
        text='data: {"choices":[{"text":"A","finish_reason":"length"}]}\n\n'
        'data: {"usage":{"prompt_tokens":2,"completion_tokens":1}}\n\n'
        "data: [DONE]\n\n",
    )


def test_open_loop_second_request_does_not_wait_for_first():
    async def run():
        both = asyncio.Event()
        calls = []

        async def handler(request):
            calls.append(request)
            if len(calls) == 2:
                both.set()
            await both.wait()
            return response()

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await replay(
                records(),
                [[1, 2], [3, 4]],
                50_000_000,
                "http://test",
                "m",
                client=client,
                timeout_s=1,
                max_limit_ms=500,
            )

    result = asyncio.run(run())
    a, b = result["events"]
    assert a["state"] == b["state"] == "completed"
    assert b["sent_ns"] < a["finished_ns"]
    assert b["scheduled_ns"] - a["scheduled_ns"] == 20_000_000
    assert result["max_client_in_flight"] == 2


def test_cap_rejects_remaining_instead_of_queueing():
    async def run():
        async def handler(request):
            await asyncio.sleep(0.08)
            return response()

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await replay(
                records(),
                [[1, 2], [3, 4]],
                50_000_000,
                "http://test",
                "m",
                client=client,
                max_in_flight=1,
                max_limit_ms=500,
            )

    result = asyncio.run(run())
    assert [e["state"] for e in result["events"]] == ["completed", "not_sent"]
    assert "in_flight_limit" in result["summary"]["invalid_reasons"]


def test_abort_emits_nothing_and_invalidates():
    async def run():
        abort = Event()
        abort.set()
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda r: pytest.fail("HTTP"))
        ) as c:
            return await replay(
                records(), [[1, 2], [3, 4]], 50_000_000, "http://test", "m", client=c, abort=abort
            )

    result = asyncio.run(run())
    assert result["summary"]["emitted"] == 0 and not result["summary"]["valid_replay"]


def test_prompts_are_stable_per_source_row_and_within_verified_pool():
    r = records()
    a = prompts_for(r, 17, [5, 6, 9])
    assert prompts_for(list(reversed(r)), 17, [5, 6, 9]) == list(reversed(a))
    assert all(len(p) == 2 and set(p) <= {5, 6, 9} for p in a)


def test_prepared_confirmation_and_hash_checks(tmp_path):
    from twin.trace_preparation import prepare
    from twin.traces import sha256

    root = Path(__file__).parents[2]
    source_file = tmp_path / "source.csv"
    source_file.write_text(
        "TIMESTAMP,ContextTokens,GeneratedTokens\n"
        "2024-05-12T00:00:00Z,10,3\n"
        "2024-05-12T00:00:01Z,2048,3\n"
        "2024-05-12T00:00:02Z,20,5\n"
        "2024-05-16T00:00:00Z,10,3\n"
        "2024-05-17T00:00:00Z,10,3\n"
    )
    source = {
        "trace_id": "fixture",
        "files": [{"bytes": source_file.stat().st_size, "sha256": sha256(source_file)}],
    }
    plan = json.loads((root / "config/azure-trace-plan.json").read_text())
    prepare(source_file, source, plan, tmp_path / "prepared")
    directory = tmp_path / "prepared/calibration-smoke"
    selection = root / "config/inference-selection.json"
    digest = hashlib.sha256((directory / "exclusions.jsonl").read_bytes()).hexdigest()
    with pytest.raises(ValueError, match="accept"):
        load_prepared(directory, selection, "wrong")
    m, r = load_prepared(directory, selection, digest)
    assert len(r) == 2
    r[0]["scheduled_offset_ns"] += 1
    requests = directory / "requests.jsonl"
    requests.write_text("".join(json.dumps(row) + "\n" for row in r))
    m["artifacts"]["requests.jsonl"].update(bytes=requests.stat().st_size, sha256=sha256(requests))
    (directory / "manifest.json").write_text(json.dumps(m))
    with pytest.raises(ValueError, match="offset"):
        load_prepared(directory, selection, digest)
    requests.write_text("corrupt")
    with pytest.raises(ValueError, match="hash"):
        load_prepared(directory, selection, digest)
    (directory / "manifest.json").write_text(
        json.dumps({**m, "load": {**m["load"], "partition": "test"}})
    )
    with pytest.raises(ValueError, match="holdouts"):
        load_prepared(directory, selection, digest)


def test_interruption_retains_cancelled_and_never_sent_events():
    async def run():
        entered = asyncio.Event()
        saved = []

        async def handler(request):
            entered.set()
            await asyncio.sleep(10)
            return response()

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            future = asyncio.create_task(
                replay(
                    records(),
                    [[1, 2], [3, 4]],
                    50_000_000,
                    "http://test",
                    "m",
                    client=c,
                    on_event=lambda e: saved.append(e.copy()),
                )
            )
            await entered.wait()
            future.cancel()
            with pytest.raises(asyncio.CancelledError):
                await future
        return saved

    saved = asyncio.run(run())
    assert sorted(e["state"] for e in saved) == ["cancelled", "not_sent"]
    assert next(e for e in saved if e["state"] == "cancelled")["finished_ns"] > 0


def test_scheduler_stall_invalidates_instead_of_sending_catchup_burst():
    import time

    async def run():
        async def handler(request):
            time.sleep(0.08)  # Simulate an event-loop stall, not server latency.
            return response()

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await replay(
                records(),
                [[1, 2], [3, 4]],
                50_000_000,
                "http://test",
                "m",
                client=client,
                max_limit_ms=30,
            )

    result = asyncio.run(run())
    assert result["events"][1]["state"] == "not_sent"
    assert "scheduler_late" in result["summary"]["invalid_reasons"]
    assert not result["summary"]["valid_replay"]


@pytest.mark.parametrize(
    "limits",
    [
        {"speed_multiplier": float("nan")},
        {"timeout_s": float("inf")},
        {"max_in_flight": 1.5},
        {"window_seconds": 0},
        {"minimum_samples": 0},
        {"p95_limit_ms": -1},
    ],
)
def test_invalid_replay_limits_rejected_before_http(limits):
    with pytest.raises(ValueError, match="limits"):
        asyncio.run(replay(records(), [[1, 2], [3, 4]], 50_000_000, "http://test", "m", **limits))


def test_tuning_is_explicit_and_test_cannot_be_enabled(tmp_path):
    directory = tmp_path / "load"
    directory.mkdir()
    # Partition gate executes before artifact access, including caller override.
    for partition in ("tuning", "test"):
        (directory / "manifest.json").write_text(
            json.dumps({"state": "prepared", "load": {"partition": partition}})
        )
        with pytest.raises(ValueError, match="holdouts"):
            load_prepared(directory, tmp_path / "selection", "hash")
    with pytest.raises(ValueError, match="holdouts"):
        load_prepared(directory, tmp_path / "selection", "hash", allowed_partitions=("test",))
