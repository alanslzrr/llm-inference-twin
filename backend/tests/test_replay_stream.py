import asyncio
import json
import time

import httpx
import pytest
from twin.replay_stream import measure


def stream(parts):
    return "".join("data: " + (p if isinstance(p, str) else json.dumps(p)) + "\n\n" for p in parts)


def complete():
    return [
        {"choices": [{"text": "", "finish_reason": None}]},
        {"choices": [{"text": "A", "finish_reason": "length"}]},
        {"choices": [], "usage": {"prompt_tokens": 2, "completion_tokens": 1}},
        "[DONE]",
    ]


def run(parts, status=200, delay=0, timeout=1):
    async def invoke():
        async def handler(request):
            await asyncio.sleep(delay)
            return httpx.Response(status, text=stream(parts))

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            event = {"scheduled_ns": time.monotonic_ns()}
            return await measure(client, "http://test", "model", [10, 11], 1, event, timeout)

    return asyncio.run(invoke())


def test_metadata_is_not_output_and_usage_is_exact():
    result = run(complete(), delay=0.01)
    assert result["state"] == "completed" and result["done"]
    assert result["ttft_ms"] >= 10 and result["output_characters"] == 1
    assert result["usage"] == {"prompt_tokens": 2, "completion_tokens": 1}


@pytest.mark.parametrize("missing", ["generation", "usage", "done", "finish"])
def test_missing_stream_contract_is_incomplete(missing):
    parts = complete()
    if missing == "generation":
        parts[1]["choices"][0]["text"] = ""
    if missing == "usage":
        parts.pop(2)
    if missing == "done":
        parts.pop()
    if missing == "finish":
        parts[1]["choices"][0]["finish_reason"] = None
    result = run(parts)
    assert result["state"] == "incomplete"
    if missing == "generation":
        assert result["ttft_ms"] is None


@pytest.mark.parametrize("value", [0, True, "1", 2])
def test_usage_mismatch_or_coercion_rejected(value):
    parts = complete()
    parts[2]["usage"]["completion_tokens"] = value
    assert run(parts)["state"] == "incomplete"


def test_http_error_timeout_and_malformed_event():
    assert run([], status=503)["state"] == "failed"
    assert run(complete(), delay=0.1, timeout=0.01)["state"] == "timeout"
    assert run(["{broken", "[DONE]"])["state"] == "incomplete"
    assert run([{"error": {"message": "bad"}}, "[DONE]"])["state"] == "incomplete"


def test_partial_generation_before_absolute_timeout_is_retained():
    class Partial(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices":[{"text":"A"}]}\n\n'
            await asyncio.sleep(0.1)

    async def invoke():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda r: httpx.Response(200, stream=Partial()))
        ) as c:
            return await measure(
                c, "http://test", "m", [1], 1, {"scheduled_ns": time.monotonic_ns()}, 0.02
            )

    result = asyncio.run(invoke())
    assert (
        result["state"] == "timeout" and result["ttft_ms"] is not None and result["usage"] is None
    )
