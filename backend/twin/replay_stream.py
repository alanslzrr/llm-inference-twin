"""Measure one completion stream without retries or inferred token counts."""

import asyncio
import hashlib
import json
import time
from datetime import UTC, datetime

import httpx


def utc_now():
    return datetime.now(UTC).isoformat()


async def sse_data(response):
    lines = []
    async for line in response.aiter_lines():
        if not line:
            if lines:
                yield "\n".join(lines)
                lines.clear()
        elif line.startswith("data:"):
            lines.append(line[5:].removeprefix(" "))
    # An event without its terminating blank line is incomplete, not dispatched.


async def measure(client, base_url, model, tokens, output_tokens, event, timeout_s, on_phase=None):
    body = {
        "model": model,
        "prompt": tokens,
        "add_special_tokens": False,
        "max_tokens": output_tokens,
        "ignore_eos": True,
        "temperature": 0,
        "n": 1,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    digest = hashlib.sha256()
    event.update(
        state="running",
        sent_ns=time.monotonic_ns(),
        sent_at=utc_now(),
        first_output_ns=None,
        ttft_ms=None,
        usage=None,
        done=False,
        finish_reason=None,
        http_status=None,
        error=None,
        output_characters=0,
    )
    event["emission_delay_ms"] = max(0, (event["sent_ns"] - event["scheduled_ns"]) / 1e6)
    if on_phase:
        on_phase("sent")
    try:
        async with asyncio.timeout(timeout_s):
            async with client.stream("POST", base_url + "/v1/completions", json=body) as response:
                event["http_status"] = response.status_code
                response.raise_for_status()
                async for data in sse_data(response):
                    if data == "[DONE]":
                        event["done"] = True
                        break
                    packet = json.loads(data)
                    if packet.get("error"):
                        raise ValueError(f"Server stream error: {packet['error']}")
                    if packet.get("usage") is not None:
                        usage = packet["usage"]
                        if not isinstance(usage, dict):
                            raise ValueError("Invalid usage object")
                        event["usage"] = usage
                    for choice in packet.get("choices", []):
                        text = choice.get("text") or ""
                        if not isinstance(text, str):
                            raise ValueError("Non-text completion chunk")
                        if text:
                            if event["first_output_ns"] is None:
                                event["first_output_ns"] = time.monotonic_ns()
                                event["first_output_at"] = utc_now()
                                event["ttft_ms"] = (
                                    event["first_output_ns"] - event["sent_ns"]
                                ) / 1e6
                                if on_phase:
                                    on_phase("first_token")
                            event["output_characters"] += len(text)
                            digest.update(text.encode())
                        if choice.get("finish_reason"):
                            event["finish_reason"] = choice["finish_reason"]
            if not event["done"] or event["first_output_ns"] is None or not event["usage"]:
                raise ValueError("Missing generation, usage or DONE")
            if event["finish_reason"] not in ("length", "stop"):
                raise ValueError("Missing or unsuccessful finish reason")
            for key, expected in [
                ("prompt_tokens", len(tokens)),
                ("completion_tokens", output_tokens),
            ]:
                value = event["usage"].get(key)
                if type(value) is not int or value != expected:
                    raise ValueError(f"Usage mismatch: {key}")
            event["state"] = "completed"
    except TimeoutError:
        event.update(state="timeout", error="Absolute request deadline exceeded")
    except asyncio.CancelledError:
        event.update(state="cancelled", error="Replay interrupted; server drain not implied")
        raise
    except httpx.HTTPStatusError as exc:
        event.update(state="failed", error=f"HTTP {exc.response.status_code}")
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as exc:
        event.update(state="incomplete", error=f"{type(exc).__name__}: {exc}")
    finally:
        event["finished_ns"] = time.monotonic_ns()
        event["finished_at"] = utc_now()
        event["duration_ms"] = (event["finished_ns"] - event["sent_ns"]) / 1e6
        event["output_sha256"] = digest.hexdigest()
    return event
