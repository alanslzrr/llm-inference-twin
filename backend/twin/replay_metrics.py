"""Separate send cohorts from completion-window rates and censored requests."""

import math


def percentile95(values):
    values = sorted(values)
    return values[math.ceil(0.95 * len(values)) - 1] if values else None


def windows(
    events, start_ns, now_ns, width_s=300, minimum_samples=100, run_valid=True, until_ns=None
):
    """`until_ns` closes send cohorts at a pause; completions still count where they land."""
    width_ns = int(width_s * 1e9)
    if width_ns <= 0 or minimum_samples <= 0 or now_ns < start_ns:
        raise ValueError("Invalid window parameters")
    count = max(1, math.ceil((now_ns - start_ns) / width_ns))
    result = []
    for index in range(count):
        left, right = start_ns + index * width_ns, start_ns + (index + 1) * width_ns
        edge = right if until_ns is None else min(right, until_ns)
        cohort = [e for e in events if e.get("sent_ns") is not None and left <= e["sent_ns"] < edge]
        pending = sum(e["state"] in ("pending", "running") for e in cohort)
        ended = now_ns >= right and pending == 0
        firsts = [e["ttft_ms"] for e in cohort if e.get("ttft_ms") is not None]
        failures = sum(e["state"] not in ("pending", "running", "completed") for e in cohort)
        missing = len(cohort) - len(firsts)
        completions = [
            e for e in events if e["state"] == "completed" and left <= e["finished_ns"] < right
        ]
        reasons = []
        if not run_valid:
            reasons.append("invalid_replay")
        if not ended:
            reasons.append("window_open_or_pending")
        if not cohort:
            reasons.append("empty_cohort")
        if len(cohort) < minimum_samples:
            reasons.append("insufficient_sample")
        if missing:
            reasons.append("missing_first_output")
        if failures:
            reasons.append("failed_or_censored_requests")
        elapsed_s = (min(now_ns, right) - left) / 1e9
        result.append(
            {
                "index": index,
                "start_offset_s": index * width_s,
                "end_offset_s": (index + 1) * width_s,
                "status": "final" if ended else "provisional",
                "sample_count": len(cohort),
                "pending": pending,
                "failures": failures,
                "missing_first_output": missing,
                "observed_p95_ttft_ms": percentile95(firsts),
                "p95_ttft_ms": percentile95(firsts)
                if ended and not missing and not failures
                else None,
                "first_output_within_800ms_fraction": sum(t < 800 for t in firsts) / len(cohort)
                if cohort
                else None,
                "completion_count": len(completions),
                "completed_requests_per_second": len(completions) / width_s
                if now_ns >= right
                else None,
                "output_tokens_per_second": sum(
                    e["usage"]["completion_tokens"] for e in completions
                )
                / width_s
                if now_ns >= right
                else None,
                "observed_seconds": elapsed_s,
                "partial_completion_rate": len(completions) / elapsed_s if elapsed_s else None,
                "evaluable": not reasons,
                "reasons": reasons,
            }
        )
    return result


def segmented(events, start_ns, end_ns, pauses, width_s, minimum_samples, run_valid):
    """Windows restart after every pause; a window cut by a pause is never evaluable."""
    bounds = [start_ns, *(n for p in pauses for n in (p["paused_ns"], p["resumed_ns"])), end_ns]
    result = []
    for segment, (left, right) in enumerate(zip(bounds[::2], bounds[1::2], strict=True)):
        for window in windows(
            events, left, max(left, right), width_s, minimum_samples, run_valid, right
        ):
            begin = (left - start_ns) / 1e9 + window["index"] * width_s
            if segment < len(pauses) and "window_open_or_pending" in window["reasons"]:
                window["reasons"].remove("window_open_or_pending")
                window["reasons"].append("cut_by_pause")
            result.append(
                window
                | {
                    "index": len(result),
                    "segment": segment,
                    "segment_index": window["index"],
                    "start_offset_s": begin,
                    "end_offset_s": begin + width_s,
                }
            )
    return result


def summarize(
    events,
    start_ns,
    end_ns,
    p95_limit_ms=20,
    max_limit_ms=100,
    window_seconds=300,
    minimum_samples=100,
    pauses=(),
):
    emitted = [e for e in events if e.get("sent_ns") is not None]
    delays = [e["emission_delay_ms"] for e in emitted]
    p95 = percentile95(delays)
    issues = []
    if len(emitted) != len(events):
        issues.append("requests_not_emitted")
    if any(e["state"] != "completed" for e in events):
        issues.append("unsuccessful_requests")
    if p95 is None or p95 > p95_limit_ms:
        issues.append("p95_emission_delay")
    if delays and max(delays) > max_limit_ms:
        issues.append("max_emission_delay")
    return {
        "requests": len(events),
        "emitted": len(emitted),
        "completed": sum(e["state"] == "completed" for e in events),
        "states": {
            state: sum(e["state"] == state for e in events)
            for state in sorted({e["state"] for e in events})
        },
        "p95_emission_delay_ms": p95,
        "max_emission_delay_ms": max(delays, default=None),
        "observed_p95_ttft_ms": percentile95(
            [e["ttft_ms"] for e in emitted if e.get("ttft_ms") is not None]
        ),
        "valid_replay": not issues,
        "invalid_reasons": issues,
        "elapsed_seconds": max(0, end_ns - start_ns) / 1e9,
        "windows": segmented(
            events, start_ns, end_ns, pauses, window_seconds, minimum_samples, not issues
        )
        if pauses
        else windows(
            events,
            start_ns,
            max(start_ns, end_ns),
            width_s=window_seconds,
            minimum_samples=minimum_samples,
            run_valid=not issues,
        ),
    }
