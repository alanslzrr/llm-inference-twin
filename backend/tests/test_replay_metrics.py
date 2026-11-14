from twin.replay_metrics import percentile95, summarize, windows


def event(sent, finished, ttft=50, state="completed"):
    return {
        "sent_ns": int(sent * 1e9),
        "finished_ns": int(finished * 1e9),
        "state": state,
        "ttft_ms": ttft,
        "usage": {"completion_tokens": 20},
        "emission_delay_ms": 1,
    }


def test_cohort_and_completion_windows_differ_at_boundaries():
    events = [event(299, 301, 900), event(300, 310, 100)]
    a, b = windows(events, 0, int(600e9), minimum_samples=1)
    assert a["sample_count"] == 1 and a["p95_ttft_ms"] == 900
    assert a["completion_count"] == 0 and a["completed_requests_per_second"] == 0
    assert b["sample_count"] == 1 and b["p95_ttft_ms"] == 100
    assert b["completion_count"] == 2 and b["completed_requests_per_second"] == 2 / 300
    assert a["evaluable"] and b["evaluable"]


def test_open_window_and_pending_cohort_remain_provisional():
    running = event(20, 0, None, "running")
    assert windows([running], 0, int(301e9), minimum_samples=1)[0]["status"] == "provisional"
    result = windows([event(1, 2)], 0, int(200e9), minimum_samples=1)[0]
    assert result["status"] == "provisional" and result["completed_requests_per_second"] is None
    assert result["partial_completion_rate"] == 1 / 200


def test_failures_and_missing_output_not_silently_removed_from_p95():
    result = windows(
        [event(1, 3, 10), event(2, 5, None, "timeout")], 0, int(300e9), minimum_samples=1
    )[0]
    assert result["observed_p95_ttft_ms"] == 10 and result["p95_ttft_ms"] is None
    assert result["first_output_within_800ms_fraction"] == 0.5
    assert (
        result["failures"] == 1 and result["missing_first_output"] == 1 and not result["evaluable"]
    )


def test_small_sample_and_empty_cohort_not_evaluable():
    assert "insufficient_sample" in windows([event(1, 2)], 0, int(300e9))[0]["reasons"]
    assert "empty_cohort" in windows([], 0, int(300e9))[0]["reasons"]
    assert percentile95(range(1, 21)) == 19


def test_emission_and_unsent_requests_invalidate_replay():
    events = [event(1, 2), event(2, 3)]
    events[1]["emission_delay_ms"] = 101
    result = summarize(events, 0, int(300e9))
    assert not result["valid_replay"] and "max_emission_delay" in result["invalid_reasons"]
    events.append({"state": "not_sent", "sent_ns": None})
    assert "requests_not_emitted" in summarize(events, 0, int(300e9))["invalid_reasons"]


def test_window_cut_by_a_pause_counts_only_its_own_sends():
    second = 10**9
    events = [
        {
            "sent_ns": t * second,
            "state": "completed",
            "ttft_ms": 10,
            "finished_ns": t * second + 1,
            "emission_delay_ms": 0,
            "usage": {"completion_tokens": 1},
        }
        for t in (1, 2, 5, 6)
    ]
    pauses = [{"paused_ns": 3 * second, "resumed_ns": 4 * second}]
    summary = summarize(events, 0, 10 * second, window_seconds=10, minimum_samples=1, pauses=pauses)
    cut, resumed = summary["windows"]
    assert (cut["sample_count"], cut["reasons"]) == (2, ["cut_by_pause"])
    assert resumed["sample_count"] == 2 and resumed["start_offset_s"] == 4
