"""As-of features for causal forecasts, and explicitly separate future-load oracle features."""

import math
from statistics import mean, pstdev

from twin.replay_metrics import percentile95

FEATURES = (
    "arrival_rate",
    "mean_input_tokens",
    "p95_input_tokens",
    "mean_output_tokens",
    "p95_output_tokens",
    "arrival_cv",
    "initial_outstanding",
)


def load_features(arrivals, inputs, outputs, outstanding, seconds=300):
    if not arrivals or not inputs or not outputs:
        return None
    buckets = [0] * 10
    for offset in arrivals:
        if not 0 <= offset < seconds:
            raise ValueError("Arrival outside feature interval")
        buckets[min(9, int(offset / seconds * 10))] += 1
    return dict(
        zip(
            FEATURES,
            [
                len(arrivals) / seconds,
                mean(inputs),
                percentile95(inputs),
                mean(outputs),
                percentile95(outputs),
                pstdev(buckets) / mean(buckets),
                outstanding,
            ],
            strict=True,
        )
    )


def outstanding_at(events, cutoff):
    return sum(
        e.get("sent_ns") is not None
        and e["sent_ns"] < cutoff
        and (e.get("finished_ns") is None or e["finished_ns"] >= cutoff)
        for e in events
    )


def oracle_features(events, start_ns, left_s, width_s=300):
    left, right = left_s * 10**9, (left_s + width_s) * 10**9
    planned = [e for e in events if left <= e["scheduled_offset_ns"] < right]
    return load_features(
        [(e["scheduled_offset_ns"] - left) / 1e9 for e in planned],
        [e["input_tokens"] for e in planned],
        [e["output_tokens"] for e in planned],
        outstanding_at(events, start_ns + left),
        width_s,
    )


def causal_features(events, cutoff_ns, *, width_s=300, min_arrivals=100, min_outputs=30):
    """No future rows, requested output lengths, or final lengths of open requests."""
    left = cutoff_ns - width_s * 10**9
    observed = [
        e for e in events if e.get("sent_ns") is not None and left <= e["sent_ns"] < cutoff_ns
    ]
    completed = [
        e
        for e in events
        if e.get("finished_ns") is not None
        and left <= e["finished_ns"] < cutoff_ns
        and e["state"] == "completed"
        and e.get("usage")
    ]
    outstanding = outstanding_at(events, cutoff_ns)
    reasons = []
    if len(observed) < min_arrivals:
        reasons.append("insufficient_past_arrivals")
    if len(completed) < min_outputs:
        reasons.append("insufficient_completed_outputs")
    values = (
        None
        if reasons
        else load_features(
            [(e["sent_ns"] - left) / 1e9 for e in observed],
            [e["input_tokens"] for e in observed],
            [e["usage"]["completion_tokens"] for e in completed],
            outstanding,
            width_s,
        )
    )
    return {
        "values": values,
        "reasons": reasons,
        "past_arrivals": len(observed),
        "completed_outputs": len(completed),
        "outstanding": outstanding,
        "output_estimator": "completed requests only; long open requests may bias estimate",
    }


def persistence(events, cutoff_ns, width_s=300, minimum_samples=100):
    """Previous-window targets using only information observable at the cutoff."""
    left = cutoff_ns - width_s * 10**9
    cohort = [
        e for e in events if e.get("sent_ns") is not None and left <= e["sent_ns"] < cutoff_ns
    ]
    if len(cohort) < minimum_samples or any(
        e.get("first_output_ns") is None
        or e["first_output_ns"] >= cutoff_ns
        or ((e.get("finished_ns") or math.inf) < cutoff_ns and e["state"] != "completed")
        for e in cohort
    ):
        return None
    completed = [
        e
        for e in events
        if e.get("finished_ns") is not None
        and left <= e["finished_ns"] < cutoff_ns
        and e["state"] == "completed"
    ]
    return {
        "p95_ttft_ms": percentile95([(e["first_output_ns"] - e["sent_ns"]) / 1e6 for e in cohort]),
        "completed_requests_per_second": len(completed) / width_s,
    }
