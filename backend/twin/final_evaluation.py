"""Reserved test of the frozen reference: fidelity, service, policies and the live change."""

from statistics import mean, median

from twin.calibration_features import outstanding_at
from twin.calibration_model import TARGETS, assess
from twin.forecasts import next_window
from twin.scenarios import SLO_P95_TTFT_MS

MODES = ("oracle", "causal", "persistence")
POLICIES = ("fixed-serial", "fixed-concurrent", "reactive", "twin")
LATE_FRACTION = 0.05  # over 5 % late first outputs means the window's P95 broke the objective


def fidelity(model, rows, runs):
    """Every planned test window, per profile and mode, with the frozen assessment.

    `assess` scores the partition it was written to hold out; test rows take that role here.
    """
    held_out = [r | {"partition": "tuning"} for r in rows]
    result = {}
    for profile in model["protocol"]["profiles"]:
        own = [r for r in held_out if r["profile"] == profile]
        result[profile] = {mode: assess(model, own, runs, mode) for mode in MODES}
        for report in result[profile].values():
            report["abstentions"] = sorted(
                {
                    w["prediction"]["reason"]
                    for w in report["windows"]
                    if w["relative_errors"] is None
                }
                - {None}
            )
    return result


def service(rows):
    """Measured compliance with the objective and throughput against the offered arrivals."""
    result = {}
    for profile in sorted({r["profile"] for r in rows}):
        own = [r for r in rows if r["profile"] == profile and r["evaluable"]]
        p95 = [r["targets"]["p95_ttft_ms"] for r in own]
        result[profile] = {
            "evaluable_windows": len(own),
            "planned_windows": sum(r["profile"] == profile for r in rows),
            "within_objective": sum(v <= SLO_P95_TTFT_MS for v in p95),
            "p95_ttft_ms": {"median": median(p95), "maximum": max(p95)} if p95 else None,
            "throughput_to_arrivals": [
                r["targets"]["completed_requests_per_second"] / r["oracle"]["arrival_rate"]
                for r in own
            ],
        }
    return result


def late(events, start_ns, index, width, objective_ms=SLO_P95_TTFT_MS):
    """Observable at the boundary: sends of the closing window already past the objective."""
    cutoff = start_ns + index * width * 10**9
    cohort = [
        e
        for e in events
        if e.get("sent_ns") is not None and cutoff - width * 10**9 <= e["sent_ns"] < cutoff
    ]
    waited = [
        (e["first_output_ns"] if (e.get("first_output_ns") or cutoff) < cutoff else cutoff)
        - e["sent_ns"]
        for e in cohort
    ]
    return bool(cohort) and sum(w > objective_ms * 1e6 for w in waited) > LATE_FRACTION * len(
        cohort
    )


def decide(policy, model, run, index, held, width):
    if policy == "reactive":
        return (
            "concurrent" if late(run["events"], run["start_ns"], index, width) else "serial"
        ), None
    forecast = next_window(model, run["events"], run["start_ns"], index, held)
    advice = forecast["recommendation"]
    return (advice["profile"] if advice["decision"] == "change" else held), forecast


def simulate_policy(policy, model, pair, pause_seconds):
    """Each window takes the paired measurement of the profile the policy holds at that time.

    The paired runs keep their own queue across the boundary; the live runs measure the drain
    and empty restart that a real change produces.
    """
    width = model["protocol"]["window_seconds"]
    held = "concurrent" if policy == "fixed-concurrent" else "serial"
    windows = []
    # Planned windows only; the trailing drain window never takes part.
    for index in range(int(pair[held]["duration_seconds"]) // width):
        forecast, changed, outstanding = None, False, None
        if index and policy in ("reactive", "twin"):
            run = pair[held]
            outstanding = outstanding_at(run["events"], run["start_ns"] + index * width * 10**9)
            target, forecast = decide(policy, model, run, index, held, width)
            changed, held = target != held, target
        window = pair[held]["windows"][index]
        own = forecast and forecast["profiles"][held]
        observed = window["p95_ttft_ms"] if window["evaluable"] else None
        windows.append(
            {
                "index": index,
                "profile": held,
                "changed": changed,
                "evaluable": window["evaluable"],
                "p95_ttft_ms": observed,
                "completed_requests_per_second": window["completed_requests_per_second"]
                if window["evaluable"]
                else None,
                "over_objective": observed > SLO_P95_TTFT_MS if observed is not None else None,
                "forecast_p95_ttft_ms": own["values"]["p95_ttft_ms"]
                if own and own["evaluable"]
                else None,
                "decision": forecast["recommendation"] if forecast else None,
                "outstanding_at_decision": outstanding,
            }
        )
    for w in windows:
        w["false_compliance"] = (
            w["forecast_p95_ttft_ms"] <= SLO_P95_TTFT_MS and w["over_objective"]
            if w["forecast_p95_ttft_ms"] is not None and w["over_objective"] is not None
            else None
        )
    changes = sum(w["changed"] for w in windows)
    return {"windows": windows, "changes": changes, "unavailable_seconds": changes * pause_seconds}


def policies(model, pairs, pause_seconds):
    """Fixed profiles, a reactive rule and the twin's rule over the same paired loads."""
    result = {}
    for policy in POLICIES:
        loads = {
            name: simulate_policy(policy, model, pair, pause_seconds)
            for name, pair in pairs.items()
        }
        windows = [w for load in loads.values() for w in load["windows"]]
        measured = [w for w in windows if w["evaluable"]]
        compliance = [w["false_compliance"] for w in windows if w["false_compliance"] is not None]
        decisions = [w["outstanding_at_decision"] for w in windows]
        decisions = [d for d in decisions if d is not None]
        result[policy] = {
            "windows": len(windows),
            "evaluable_windows": len(measured),
            "over_objective": sum(w["over_objective"] for w in measured),
            "false_compliance": sum(compliance) if compliance else None,
            "forecast_windows": len(compliance),
            "changes": sum(load["changes"] for load in loads.values()),
            "unavailable_seconds": sum(load["unavailable_seconds"] for load in loads.values()),
            "p95_ttft_ms": {
                "mean": mean(w["p95_ttft_ms"] for w in measured),
                "maximum": max(w["p95_ttft_ms"] for w in measured),
            }
            if measured
            else None,
            "completed_requests_per_second": mean(
                w["completed_requests_per_second"] for w in measured
            )
            if measured
            else None,
            "outstanding_at_decisions": {"mean": mean(decisions), "maximum": max(decisions)}
            if decisions
            else None,
            "loads": loads,
        }
    return result


def live(record, change, forecasts, pair):
    """The live policy run against the fixed runs of the same load, transition included."""
    replay = record["replay"]
    windows = replay["summary"]["windows"]
    decision = next((f for f in forecasts if f["segment"] == 0 and f["index"] == 1), None)
    applied = change is not None and change["state"] == "completed"
    after = (
        next((w for w in windows if w["segment"] == 1 and w["segment_index"] == 0), None)
        if applied
        else next((w for w in windows if w.get("segment", 0) == 0 and w["index"] == 1), None)
    )

    def measured(window):
        return {k: window[k] for k in TARGETS} if window and window["evaluable"] else None

    pause = replay["pauses"][0] if applied else None
    elapsed = replay["summary"]["elapsed_seconds"]
    fixed = {
        profile: {
            "second_window": measured(run["windows"][1]),
            "completed_per_second_overall": run["completed"] / run["elapsed_seconds"],
        }
        for profile, run in pair.items()
    }
    observed = measured(after)
    return {
        "decision": decision and decision["recommendation"],
        "forecast": decision
        and {p: f["values"] for p, f in decision["profiles"].items() if f["evaluable"]},
        "change": change
        and {
            k: change[k] for k in ("id", "state", "previous", "profile", "forecast_index", "result")
        },
        "after_decision": observed,
        "transition": pause
        and {
            "paused_seconds": (pause["resumed_ns"] - pause["paused_ns"]) / 1e9,
            "in_flight_at_pause": pause["in_flight_at_pause"],
            "deferred_arrivals": pause["deferred_arrivals"],
        },
        "completed_per_second_overall": replay["summary"]["completed"] / elapsed,
        "fixed": fixed,
        "p95_gain_over_serial": (
            1 - observed["p95_ttft_ms"] / fixed["serial"]["second_window"]["p95_ttft_ms"]
        )
        if observed and fixed["serial"]["second_window"]
        else None,
        "valid_replay": replay["summary"]["valid_replay"],
    }
