"""Verified prepared inputs and an open-loop scheduler with explicit admission failure."""

import asyncio
import hashlib
import json
import math
import random
import time
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

import httpx

from twin.load_timing import offset_ns, timeline
from twin.replay_metrics import summarize
from twin.replay_stream import measure
from twin.traces import exclusion, sha256, utc_us


def load_prepared(
    directory, selection_path, accepted_exclusions, *, allowed_partitions=("calibration",)
):
    manifest = json.loads((directory / "manifest.json").read_text())
    if (
        set(allowed_partitions) - {"calibration", "tuning", "test"}
        or manifest["state"] != "prepared"
        or manifest["load"]["partition"] not in allowed_partitions
    ):
        raise ValueError(
            "Unauthorized partition; holdouts remain reserved unless explicitly enabled"
        )
    timeline(manifest["load"])
    if manifest["model_selection_sha256"] != sha256(selection_path):
        raise ValueError("Selected model manifest mismatch")
    selection = json.loads(selection_path.read_text())
    if manifest["max_model_len"] != selection["configuration"]["max_model_len"]:
        raise ValueError("Context mismatch")
    if accepted_exclusions != manifest["artifacts"]["exclusions.jsonl"]["sha256"]:
        raise ValueError("Review and accept the exact exclusions hash before replay")
    groups = {}
    seen = set()
    start, end = utc_us(manifest["load"]["start"]), utc_us(manifest["load"]["end"])
    scale = Decimal(str(manifest["load"]["time_scale"]))
    if not scale.is_finite() or scale <= 0:
        raise ValueError("Invalid prepared scale")
    for filename in ["requests.jsonl", "exclusions.jsonl"]:
        spec, path = manifest["artifacts"][filename], directory / filename
        if path.stat().st_size != spec["bytes"] or sha256(path) != spec["sha256"]:
            raise ValueError(f"Prepared artifact hash mismatch: {filename}")
        group = groups[filename] = [json.loads(line) for line in path.read_text().splitlines()]
        previous = (-1, -1)
        for row in group:
            number = row["source_row"]
            timestamp = utc_us(row["timestamp_original"])
            if type(number) is not int or number <= 0 or number in seen:
                raise ValueError("Invalid or duplicate source row")
            seen.add(number)
            if not start <= timestamp < end or timestamp != row["timestamp_us"]:
                raise ValueError("Prepared timestamp outside interval or inconsistent")
            if (timestamp, number) <= previous:
                raise ValueError("Prepared order changed")
            previous = (timestamp, number)
            i, o = row["input_tokens"], row["output_tokens"]
            if any(type(value) is not int or value < 0 for value in [i, o]):
                raise ValueError("Invalid prepared token lengths")
            reason = exclusion(i, o, manifest["max_model_len"])
            if (
                filename == "requests.jsonl"
                and reason
                or filename == "exclusions.jsonl"
                and (not reason or row.get("exclusion_reason") != reason)
            ):
                raise ValueError("Prepared eligibility inconsistent")
            expected = offset_ns(timestamp, manifest["load"])
            if row["scheduled_offset_ns"] != expected:
                raise ValueError("Prepared offset inconsistent")
    records = groups["requests.jsonl"]
    if not records or len(records) > manifest["limits"]["max_requests_per_load"]:
        raise ValueError("Empty load or preparation count limit exceeded")
    if (
        len(records) != manifest["population"]["eligible"]["requests"]
        or len(seen) != manifest["population"]["original"]["requests"]
    ):
        raise ValueError("Prepared counts inconsistent")
    duration = int((Decimal((end - start) * 1000) / scale).to_integral_value(ROUND_HALF_UP))
    if (
        duration != manifest["duration_ns"]
        or duration <= 0
        or duration > manifest["limits"]["max_duration_seconds"] * 1e9
    ):
        raise ValueError("Prepared duration inconsistent")
    return manifest, records


def prompts_for(records, seed, token_pool):
    if not token_pool or any(type(t) is not int or t < 0 for t in token_pool):
        raise ValueError("A verified nonempty tokenizer pool is required")
    prompts = []
    for row in records:
        rng = random.Random(f"{seed}:{row['source_row']}")
        prompts.append([rng.choice(token_pool) for _ in range(row["input_tokens"])])
    return prompts


async def replay(
    records,
    prompts,
    duration_ns,
    base_url,
    model,
    *,
    speed_multiplier=1,
    max_in_flight=32,
    timeout_s=180,
    p95_limit_ms=20,
    max_limit_ms=100,
    window_seconds=300,
    minimum_samples=100,
    abort=None,
    on_event=None,
    client=None,
    pause=None,
    on_boundary=None,
    lifecycle=None,
):
    """`pause` holds admissions on request: `requested()`, `drain_seconds` and a blocking
    `apply(drained)` that returns once the engine can resume, or raises to stop admissions.

    `on_boundary(events, segment_start_ns, segment, index)` runs at each window boundary of the
    current segment with a snapshot of its events; it is advisory and never affects the replay.

    `lifecycle` receives each request transition (`start`, `transition`, `pause`, `resume`) for
    the live view; like the forecasts, a failure there never affects the replay."""
    speed = Decimal(str(speed_multiplier))
    if (
        not speed.is_finite()
        or speed <= 0
        or type(max_in_flight) is not int
        or max_in_flight < 1
        or not math.isfinite(timeout_s)
        or timeout_s <= 0
        or not math.isfinite(p95_limit_ms)
        or p95_limit_ms <= 0
        or not math.isfinite(max_limit_ms)
        or max_limit_ms < p95_limit_ms
        or type(window_seconds) is not int
        or window_seconds <= 0
        or type(minimum_samples) is not int
        or minimum_samples <= 0
    ):
        raise ValueError("Invalid replay limits")
    if len(records) != len(prompts) or not records:
        raise ValueError("Prompt count mismatch or empty replay")
    scaled_duration = int((Decimal(duration_ns) / speed).to_integral_value(ROUND_HALF_UP))
    if scaled_duration <= 0 or scaled_duration > 1800 * 1e9:
        raise ValueError("Replay duration outside allowed range")
    own_client = client is None
    if own_client:
        limits = httpx.Limits(
            max_connections=max_in_flight + 4, max_keepalive_connections=max_in_flight + 4
        )
        client = httpx.AsyncClient(
            transport=httpx.AsyncHTTPTransport(retries=0, limits=limits),
            timeout=httpx.Timeout(timeout_s, connect=5, pool=0.001),
        )
        # A new client's first request loads its async network stack and blocks the event
        # loop for about 100 ms; pay that before anchoring the schedule, not between arrivals.
        try:
            await client.get(base_url + "/v1/models", timeout=5)
        except httpx.HTTPError:
            pass
    anchor_ns, anchor_utc = time.monotonic_ns(), datetime.now(UTC)
    start_ns = anchor_ns + 200_000_000
    events = []
    for row, tokens in zip(records, prompts, strict=True):
        offset = int((Decimal(row["scheduled_offset_ns"]) / speed).to_integral_value(ROUND_HALF_UP))
        if not 0 <= offset < scaled_duration or len(tokens) != row["input_tokens"]:
            if own_client:
                await client.aclose()
            raise ValueError("Invalid prepared offset or prompt length")
        scheduled = start_ns + offset
        events.append(
            {
                **row,
                "scheduled_offset_ns": offset,
                "scheduled_ns": scheduled,
                "scheduled_at": (
                    anchor_utc + timedelta(microseconds=(scheduled - anchor_ns) / 1000)
                ).isoformat(),
                "prompt_sha256": hashlib.sha256(
                    json.dumps(tokens, separators=(",", ":")).encode()
                ).hexdigest(),
                "state": "pending",
                "sent_ns": None,
                "sent_at": None,
                "ttft_ms": None,
                "error": None,
            }
        )
    tasks, active, issues, pauses = [], set(), [], []
    max_active = 0

    def note(method, *args):
        if lifecycle:
            try:
                getattr(lifecycle, method)(*args)
            except Exception:  # noqa: S110 - the live view must not alter the measurement
                pass

    note("start", start_ns, anchor_ns, anchor_utc, events, scaled_duration)

    async def execute(index):
        try:
            await measure(
                client,
                base_url,
                model,
                prompts[index],
                records[index]["output_tokens"],
                events[index],
                timeout_s,
                on_phase=lambda kind: note("transition", kind, events[index]),
            )
        except Exception as exc:
            events[index].update(state="incomplete", error=f"Request task failed: {exc}")
        finally:
            note("transition", "finished", events[index])
            if on_event:
                on_event(events[index])

    def held():
        return bool(pause and pause.requested() and not issues and not (abort and abort.is_set()))

    async def hold(index):
        """Stop admissions, let emitted requests finish, then rebase the remaining schedule."""
        paused = time.monotonic_ns()
        note("pause", paused)
        pending = {task for task in active if not task.done()}
        _, left = await asyncio.wait(pending, timeout=pause.drain_seconds) if pending else ((), ())
        try:
            changed = await asyncio.to_thread(pause.apply, not left)
        except Exception as exc:
            issues.append(f"profile_change_failed: {exc}")
            changed = None
        resumed = time.monotonic_ns()
        shift = resumed - paused
        deferred = sum(e["scheduled_ns"] < resumed for e in events[index:])
        for e in events[index:]:
            e["scheduled_ns"] += shift
            e["scheduled_at"] = (
                anchor_utc + timedelta(microseconds=(e["scheduled_ns"] - anchor_ns) / 1000)
            ).isoformat()
        note("resume", resumed, shift, bool(changed))
        pauses.append(
            {
                "paused_ns": paused,
                "resumed_ns": resumed,
                "next_index": index,
                "in_flight_at_pause": len(pending),
                "drained": not left,
                "engine_changed": bool(changed),
                "deferred_arrivals": deferred,
            }
        )

    async def boundaries():
        width = window_seconds * 10**9
        segment, k, seen = start_ns, 1, 0
        while True:
            await asyncio.sleep(0.25)
            if len(pauses) > seen:  # windows restart with each resumed segment
                segment, k, seen = pauses[-1]["resumed_ns"], 1, len(pauses)
            if held() or time.monotonic_ns() < segment + k * width:
                continue
            first = pauses[-1]["next_index"] if pauses else 0
            snapshot = [dict(e) for e in events[first:]]
            try:
                await asyncio.to_thread(on_boundary, snapshot, segment, seen, k)
            except Exception:  # noqa: S110 - a failed forecast must not alter the measurement
                pass
            k += 1

    watcher = asyncio.create_task(boundaries()) if on_boundary else None
    try:
        index = 0
        while index < len(events):
            event = events[index]
            while (
                time.monotonic_ns() < event["scheduled_ns"]
                and not issues
                and not (abort and abort.is_set())
                and not held()
            ):
                await asyncio.sleep(
                    min(0.1, max(0, (event["scheduled_ns"] - time.monotonic_ns()) / 1e9))
                )
            if held():
                await hold(index)
                continue
            active = {task for task in active if not task.done()}
            if not issues:  # a failed profile change already stopped admissions
                if abort and abort.is_set():
                    issues.append("resource_or_operator_abort")
                if len(active) >= max_in_flight:
                    issues.append("in_flight_limit")
                if (time.monotonic_ns() - event["scheduled_ns"]) / 1e6 > max_limit_ms:
                    issues.append("scheduler_late")
            if issues:
                for remaining in events[index:]:
                    remaining.update(state="not_sent", error=issues[-1])
                    note("transition", "finished", remaining)
                    if on_event:
                        on_event(remaining)
                break
            task = asyncio.create_task(execute(index))
            tasks.append(task)
            active.add(task)
            max_active = max(max_active, len(active))
            index += 1
            # Give each due task a chance to start; never wait for its completion.
            await asyncio.sleep(0)
        outcomes = await asyncio.gather(*tasks, return_exceptions=True)
        if any(isinstance(value, BaseException) for value in outcomes):
            issues.append("request_task_error")
        finish_ns = (
            start_ns + scaled_duration + sum(p["resumed_ns"] - p["paused_ns"] for p in pauses)
        )
        while time.monotonic_ns() < finish_ns and not issues and not (abort and abort.is_set()):
            await asyncio.sleep(min(0.1, (finish_ns - time.monotonic_ns()) / 1e9))
        if abort and abort.is_set() and "resource_or_operator_abort" not in issues:
            issues.append("resource_or_operator_abort")
    finally:
        if watcher:
            watcher.cancel()
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for event in events:
            if event["state"] == "pending":
                event.update(state="not_sent", error="replay_interrupted")
                note("transition", "finished", event)
                if on_event:
                    on_event(event)
        if own_client:
            await client.aclose()
    end_ns = time.monotonic_ns()
    summary = summarize(
        events,
        start_ns,
        end_ns,
        p95_limit_ms,
        max_limit_ms,
        window_seconds,
        minimum_samples,
        pauses,
    )
    summary["invalid_reasons"] += issues
    summary["valid_replay"] = not summary["invalid_reasons"]
    if not summary["valid_replay"]:
        for window in summary["windows"]:
            window["evaluable"] = False
            if "invalid_replay" not in window["reasons"]:
                window["reasons"].append("invalid_replay")
    return {
        "start_ns": start_ns,
        "end_ns": end_ns,
        "clock_anchor_ns": anchor_ns,
        "clock_anchor_utc": anchor_utc.isoformat(),
        "duration_ns": scaled_duration,
        "speed_multiplier": str(speed),
        "max_client_in_flight": max_active,
        "pauses": pauses,
        "events": events,
        "summary": summary,
    }
