"""The pilot must not count SSE metadata as a token or accept incomplete output."""

import json

import httpx
import pytest
from pilot_inference import completion, summarize


def client_for(events, status=200):
    content = (
        "\n\n".join(
            "data: " + (event if isinstance(event, str) else json.dumps(event)) for event in events
        )
        + "\n\n"
    )
    return httpx.Client(
        transport=httpx.MockTransport(lambda request: httpx.Response(status, text=content))
    )


def test_chat_reasoning_counts_as_first_generation_not_final_content():
    events = [
        {"choices": [{"delta": {"role": "assistant", "content": ""}}]},
        {"choices": [{"delta": {"reasoning": "Working"}}]},
        {"choices": [{"delta": {"content": "Answer"}, "finish_reason": "stop"}]},
        {"choices": [], "usage": {"prompt_tokens": 3, "completion_tokens": 2}},
        "[DONE]",
    ]
    with client_for(events) as client:
        result = completion(client, "question", 32, chat=True, ignore_eos=False)
    assert result["error"] is None
    assert result["reasoning"] == "Working"
    assert result["text"] == "Answer"
    assert 0 <= result["ttft_ms"] <= result["first_content_ms"]


@pytest.mark.parametrize("missing", ["token", "usage", "done"])
def test_incomplete_stream_is_a_failure(missing):
    parts = {
        "token": {"choices": [{"text": "A"}]},
        "usage": {"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1}},
        "done": "[DONE]",
    }
    with client_for([value for key, value in parts.items() if key != missing]) as client:
        result = completion(client, [100], 1)
    assert result["error"]


def test_exact_output_length_is_enforced():
    with client_for(
        [
            {"choices": [{"text": "A"}]},
            {"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1}},
            "[DONE]",
        ]
    ) as client:
        result = completion(client, [100], 2)
    assert "token counts" in result["error"]


def test_http_error_is_recorded_and_excluded_from_throughput():
    with client_for([], status=400) as client:
        result = completion(client, [100], 1)
    assert result["status"] == 400
    summary = summarize([result], elapsed=2)
    assert summary["errors"] == 1
    assert summary["completed_per_s"] == 0
    assert summary["p95_ttft_ms"] is None


def test_nearest_rank_percentile_and_total_batch_duration():
    requests = [
        {"error": None, "ttft_ms": value, "usage": {"completion_tokens": 2}}
        for value in range(1, 21)
    ]
    result = summarize(requests, elapsed=10)
    assert result["p95_ttft_ms"] == 19
    assert result["completed_per_s"] == 2
    assert result["output_tokens_per_s"] == 4
