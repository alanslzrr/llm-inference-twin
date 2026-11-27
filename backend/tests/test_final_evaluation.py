import pytest
from test_forecasts import SECOND, model
from test_profile_changes import PARAMS
from twin.calibration_model import simulate
from twin.final_evaluation import late, live, policies, simulate_policy
from twin.forecasts import next_window
from twin.replay_metrics import summarize

START = 10 * SECOND


def served(profile, rows):
    """A finished replay of `rows` served as the twin simulates `profile`."""
    seqs = {"serial": 1, "concurrent": 4}[profile]
    simulated = simulate(rows, seqs, PARAMS, 512)
    events = [
        {
            "source_row": k + 1,
            "input_tokens": i,
            "output_tokens": o,
            "scheduled_offset_ns": int(a * SECOND),
            "scheduled_ns": START + int(a * SECOND),
            "sent_ns": START + int(a * SECOND),
            "emission_delay_ms": 0,
            "first_output_ns": START + int(first * SECOND),
            "ttft_ms": (first - a) * 1000,
            "finished_ns": START + int(finish * SECOND),
            "state": "completed",
            "usage": {"completion_tokens": o},
        }
        for k, ((a, i, o), (first, finish)) in enumerate(zip(rows, simulated, strict=True))
    ]
    end = START + 1260 * SECOND
    summary = summarize(events, START, end, 20, 100, 600, 100)
    return {
        "start_ns": START,
        "duration_seconds": 1200,
        "events": events,
        "windows": summary["windows"],
        "completed": summary["completed"],
        "elapsed_seconds": summary["elapsed_seconds"],
    }


@pytest.fixture(scope="module")
def pair():
    rows = [(k * 5.0, 300 + (k * 37) % 600, 10 + (k * 11) % 40) for k in range(240)]
    return {p: served(p, rows) for p in ("serial", "concurrent")}


def test_fixed_policies_reproduce_their_paired_runs(pair):
    for policy, profile in (("fixed-serial", "serial"), ("fixed-concurrent", "concurrent")):
        result = simulate_policy(policy, model(), pair, 50)
        assert [w["profile"] for w in result["windows"]] == [profile, profile]
        assert [w["p95_ttft_ms"] for w in result["windows"]] == [
            w["p95_ttft_ms"] for w in pair[profile]["windows"][:2]
        ]
        assert result["changes"] == result["unavailable_seconds"] == 0


def test_twin_policy_follows_the_boundary_forecast_and_pays_the_pause(pair):
    result = simulate_policy("twin", model(), pair, 50)
    forecast = next_window(model(), pair["serial"]["events"], START, 1, "serial")
    advice = forecast["recommendation"]
    second = result["windows"][1]
    expected = advice["profile"] if advice["decision"] == "change" else "serial"
    assert result["windows"][0]["profile"] == "serial" and second["profile"] == expected
    assert second["decision"] == advice
    assert result["unavailable_seconds"] == 50 * result["changes"]
    # Window 0 has no history, so it carries no forecast and no compliance verdict.
    assert result["windows"][0]["false_compliance"] is None
    assert second["false_compliance"] is (
        second["forecast_p95_ttft_ms"] <= 800 and second["over_objective"]
    )


def test_reactive_rule_reads_only_waits_visible_at_the_boundary(pair):
    events = pair["serial"]["events"]
    assert late(events, START, 1, 600) == (
        sum(e["ttft_ms"] > 800 for e in events if e["sent_ns"] < START + 600 * SECOND)
        > 0.05 * sum(e["sent_ns"] < START + 600 * SECOND for e in events)
    )
    # A request still waiting at the boundary counts by the wait it has already accrued.
    waiting = [{"sent_ns": START + 599_500_000_000, "first_output_ns": START + 700 * SECOND}]
    assert not late(waiting, START, 1, 600)
    waiting[0]["sent_ns"] = START + 590 * SECOND
    assert late(waiting, START, 1, 600)


def test_policy_summary_counts_every_window(pair):
    result = policies(model(), {"load": pair}, 50)
    assert set(result) == {"fixed-serial", "fixed-concurrent", "reactive", "twin"}
    for summary in result.values():
        assert summary["windows"] == 2 and summary["evaluable_windows"] <= 2
    assert result["fixed-serial"]["false_compliance"] is None


def test_live_run_is_compared_with_the_fixed_runs_of_its_load(pair):
    record = {"replay": {**pair["concurrent"], "pauses": [], "summary": None}}
    summary = summarize(
        pair["concurrent"]["events"], START, START + 1260 * SECOND, 20, 100, 600, 100
    )
    record["replay"]["summary"] = summary
    kept = {"segment": 0, "index": 1, "recommendation": {"decision": "keep"}, "profiles": {}}
    result = live(record, None, [kept], pair)
    assert result["decision"] == {"decision": "keep"} and result["transition"] is None
    assert result["after_decision"]["p95_ttft_ms"] == summary["windows"][1]["p95_ttft_ms"]
    serial = pair["serial"]["windows"][1]["p95_ttft_ms"]
    assert result["p95_gain_over_serial"] == pytest.approx(
        1 - summary["windows"][1]["p95_ttft_ms"] / serial
    )
