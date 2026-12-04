"""Run an isolated native replay trial with the application up and retained failures."""

import argparse
import ast
import asyncio
import json
import math
import signal
import subprocess
import sys
import threading
import time
from contextlib import closing, suppress
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import httpx
from common import ROOT
from inference import PYTHON, command, environment
from pilot_inference import application_health, completion, host_memory, sample_metrics
from prometheus_client.parser import text_string_to_metric_families
from stack import stop

sys.path.insert(0, str(ROOT / "backend"))
from twin.experiment_coordinator import port_free  # noqa: E402
from twin.lifecycle import FILE as LIFECYCLE  # noqa: E402
from twin.lifecycle import LifecycleLog  # noqa: E402
from twin.replay import load_prepared, prompts_for, replay  # noqa: E402
from twin.traces import sha256  # noqa: E402

BASE = "http://127.0.0.1:8000"
PROTOCOL = json.loads((ROOT / "config/replay-protocol.json").read_text())
CHANGE = json.loads((ROOT / "config/profile-change.json").read_text())


def counters(text):
    result = {}
    for family in text_string_to_metric_families(text):
        for sample in family.samples:
            result[sample.name] = result.get(sample.name, 0) + sample.value
    return result


def engine_arguments(log):
    """Arguments the engine itself reports at startup; the launch command alone is no proof."""
    for line in log.read_text(errors="replace").splitlines():
        if "non-default args:" in line:
            return ast.literal_eval(line.split("non-default args:", 1)[1].strip())
    return {}


def drain(client, seconds):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        metrics, gauges = sample_metrics(client)
        if (
            gauges.get("vllm:num_requests_running") == 0
            and gauges.get("vllm:num_requests_waiting") == 0
        ):
            return metrics
        time.sleep(0.2)
    raise TimeoutError("Server queue did not drain; client completion does not prove drain")


def run(
    args,
    *,
    observe=None,
    on_request=None,
    should_stop=None,
    change_request=None,
    on_change=None,
    on_boundary=None,
    allowed_partitions=("calibration",),
):
    if (
        not math.isfinite(args.speed_multiplier)
        or not 0 < args.speed_multiplier <= PROTOCOL["max_speed_multiplier"]
    ):
        raise ValueError("Speed multiplier outside protocol range")
    selected_path = ROOT / "config/inference-selection.json"
    selection = json.loads(selected_path.read_text())
    for file, digest in [
        (selection["runtime"]["lock"], selection["runtime"]["lock_sha256"]),
        (selection["configuration"]["source"], selection["configuration"]["source_sha256"]),
    ]:
        if sha256(ROOT / file) != digest:
            raise ValueError("Selected runtime or profile configuration changed")
    prepared, records = load_prepared(
        args.load,
        selected_path,
        args.accept_exclusions_sha256,
        allowed_partitions=allowed_partitions,
    )
    source = json.loads((ROOT / "config/azure-trace-source.json").read_text())
    if prepared["source_sha256"] != source["files"][0]["sha256"]:
        raise ValueError("Trace source mismatch")
    args.output.mkdir(parents=True, exist_ok=False)
    record = {
        "schema_version": 1,
        "started_at": datetime.now(UTC).isoformat(),
        "state": "preparing",
        "protocol": PROTOCOL,
        "profile": args.profile,
        "selection_sha256": sha256(selected_path),
        "prepared_manifest_sha256": sha256(args.load / "manifest.json"),
        "prepared_manifest": prepared,
        "accepted_exclusions_sha256": args.accept_exclusions_sha256,
        "acceptance_channel": "local CLI; no web-session identity asserted",
        "speed_multiplier": args.speed_multiplier,
        "effective_time_scale": prepared["load"]["time_scale"] * args.speed_multiplier
        if "segments" not in prepared["load"]
        else None,
        "timeline_segments": prepared["load"].get("segments"),
    }
    engine = {}  # the process serving now; an authorized change replaces it
    resources = []
    abort, finished, ready = threading.Event(), threading.Event(), threading.Event()
    monitor_errors = []

    def save():
        tmp = args.output / "run.json.tmp"
        tmp.write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n")
        tmp.replace(args.output / "run.json")
        if observe:
            observe(record)

    try:
        implementation = args.output / "implementation"
        implementation.mkdir()
        record["implementation_sha256"] = {}
        for name in [
            "backend/twin/replay.py",
            "backend/twin/replay_stream.py",
            "backend/twin/replay_metrics.py",
            "backend/twin/load_timing.py",
            "scripts/replay_experiment.py",
            "config/replay-protocol.json",
            "config/profile-change.json",
        ]:
            path = ROOT / name
            record["implementation_sha256"][name] = sha256(path)
            (implementation / name.replace("/", "__")).write_bytes(path.read_bytes())
        record["python_version"] = sys.version
        if not port_free():
            raise RuntimeError("Inference port is occupied; no process was stopped")
        # Validate token IDs against the actual pinned tokenizer before making prompts.
        pool_program = (
            "import json,sys; from transformers import AutoTokenizer; "
            "t=AutoTokenizer.from_pretrained(sys.argv[1],local_files_only=True); "
            "valid=set(t.get_vocab().values()); special=set(t.all_special_ids); "
            "print(json.dumps([i for i in range(int(sys.argv[2]),int(sys.argv[3])) "
            "if i in valid and i not in special]))"
        )
        token_pool = json.loads(
            subprocess.check_output(
                [
                    str(PYTHON),
                    "-c",
                    pool_program,
                    str(ROOT / "models" / selection["candidate"]),
                    str(PROTOCOL["allowed_token_id_min"]),
                    str(PROTOCOL["allowed_token_id_max_exclusive"]),
                ],
                env=environment(),
                text=True,
            )
        )
        tokens = prompts_for(records, prepared["seed"], token_pool)
        (args.output / "token-pool.json").write_text(json.dumps(token_pool) + "\n")
        record["token_pool_sha256"] = sha256(args.output / "token-pool.json")
        with (args.output / "prompts.jsonl").open("w") as f:
            for row, prompt in zip(records, tokens, strict=True):
                f.write(json.dumps({"source_row": row["source_row"], "tokens": prompt}) + "\n")
        engines, texts = [], []  # one entry per engine process; counters restart with each

        with httpx.Client() as client:

            def launch(profile):
                suffix = f"-{len(engines)}" if engines else ""
                argv = command(selection["candidate"], profile)
                began = time.monotonic()
                with (args.output / f"engine{suffix}.log").open("w") as log:
                    engine["process"] = subprocess.Popen(
                        argv,
                        cwd=ROOT,
                        env=environment(),
                        stdout=log,
                        stderr=subprocess.STDOUT,
                        start_new_session=True,
                    )
                while True:
                    if engine["process"].poll() is not None:
                        raise RuntimeError("Engine exited before ready")
                    try:
                        if client.get(BASE + "/health", timeout=2).status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    if time.monotonic() - began > CHANGE["readiness_timeout_seconds"]:
                        raise TimeoutError("Readiness deadline")
                    time.sleep(0.5)
                return {
                    "profile": profile,
                    "command": argv,
                    "log": f"engine{suffix}.log",
                    "suffix": suffix,
                    "startup_s": time.monotonic() - began,
                }

            def verify(entry):
                """The live model identity and the arguments the engine reports must match."""
                entry["models"] = client.get(BASE + "/v1/models").json()
                data = entry["models"]["data"]
                reported = engine_arguments(args.output / entry["log"])
                expected = {
                    "max_num_seqs": selection["profiles"][entry["profile"]]["max_num_seqs"],
                    "max_num_batched_tokens": selection["configuration"]["max_num_batched_tokens"],
                    "max_model_len": selection["configuration"]["max_model_len"],
                }
                entry["engine_arguments"] = {k: reported.get(k) for k in expected}
                if (
                    len(data) != 1
                    or data[0].get("id") != "twin-pilot"
                    or data[0].get("root") != str(ROOT / "models" / selection["candidate"])
                    or entry["engine_arguments"] != expected
                ):
                    raise RuntimeError("Engine identity or reported configuration differs")

            def warm(entry):
                entry["warmup"] = [completion(client, prompt[:128], 16) for prompt in tokens[:2]]
                if any(r["error"] for r in entry["warmup"]):
                    raise RuntimeError("Warmup failed")
                before = drain(client, 10)
                (args.output / f"metrics-before{entry['suffix']}.txt").write_text(before)
                texts.append([before, None])

            def close(entry):
                after = drain(client, PROTOCOL["drain_timeout_seconds"])
                (args.output / f"metrics-after{entry['suffix']}.txt").write_text(after)
                texts[-1][1] = after

            def change_profile(drained):
                """Runs while admissions are held; raising keeps them stopped."""
                change, report = switch.change, on_change
                switch.wanted.clear()
                switch.count += 1
                if not drained:
                    report(change["id"], "cancelled", "drain_timeout")
                    return False
                if should_stop and should_stop():
                    report(change["id"], "cancelled", "experiment_stopping")
                    return False
                timings, began = {}, time.monotonic()
                record["state"] = "changing_profile"
                save()
                try:
                    close(engines[-1])
                    timings["server_drain_s"] = time.monotonic() - began
                    report(change["id"], "restarting")
                    ready.clear()
                    stop(engine["process"])
                    released = time.monotonic()
                    while not port_free():
                        if time.monotonic() - released > CHANGE["port_release_seconds"]:
                            raise RuntimeError("Inference port not released")
                        time.sleep(0.2)
                    entry = launch(change["profile"])
                    timings["restart_s"] = time.monotonic() - released
                    report(change["id"], "verifying")
                    verify(entry)
                    engines.append(entry)
                    ready.set()
                    report(change["id"], "warming")
                    mark = time.monotonic()
                    warm(entry)
                    timings["warmup_s"] = time.monotonic() - mark
                    with suppress(Exception):  # the live view never decides a change
                        lifecycle.profile(change["profile"])
                except Exception as exc:
                    report(change["id"], "failed", f"{type(exc).__name__}: {exc}")
                    raise
                record["state"] = "replaying"
                save()
                report(
                    change["id"],
                    "completed",
                    "Perfil verificado y calentado",
                    result={"timings": timings, "engine_arguments": entry["engine_arguments"]},
                )
                return True

            switch = SimpleNamespace(
                wanted=threading.Event(),
                change=None,
                count=0,
                drain_seconds=CHANGE["drain_timeout_seconds"],
                requested=lambda: switch.wanted.is_set(),
                apply=change_profile,
            )
            record["application_before"] = application_health(client)
            baseline = record["memory_before"] = host_memory()
            record["command"] = command(selection["candidate"], args.profile)
            record["state"] = "starting"
            record["engines"] = engines
            save()
            started = time.monotonic()

            def monitor():
                with httpx.Client() as mc:
                    while not finished.wait(1):
                        try:
                            if should_stop and should_stop():
                                abort.set()
                            if (
                                change_request
                                and record["state"] == "replaying"
                                and not switch.wanted.is_set()
                            ):
                                pending = change_request()
                                if pending and pending["state"] == "accepted":
                                    switch.change = pending
                                    # Admissions stop at the next scheduled arrival.
                                    on_change(
                                        pending["id"],
                                        "draining",
                                        result={"segment": switch.count + 1},
                                    )
                                    switch.wanted.set()
                            sample = {"elapsed_s": time.monotonic() - started, **host_memory()}
                            resources.append(sample)
                            if (
                                sample["swap_used_mib"] - baseline["swap_used_mib"]
                                > PROTOCOL["max_swap_growth_mib"]
                                or sample["free_percent"] < PROTOCOL["minimum_free_memory_percent"]
                            ):
                                monitor_errors.append("resource_guard")
                                abort.set()
                                if engine:
                                    stop(engine["process"])
                                return
                            if ready.is_set():
                                try:
                                    _, sample["scheduler"] = sample_metrics(mc)
                                except httpx.HTTPError:
                                    sample["metrics_missing"] = True
                        except Exception as exc:
                            monitor_errors.append(f"monitor_failed: {exc}")
                            abort.set()
                            if engine:
                                stop(engine["process"])
                            return

            thread = threading.Thread(target=monitor, daemon=True)
            thread.start()
            first = launch(args.profile)
            record["startup_s"] = first["startup_s"]
            verify(first)
            engines.append(first)
            ready.set()
            record["models"] = first["models"]
            record["state"] = "warming"
            save()
            warm(first)
            record["warmup"] = first["warmup"]
            record["state"] = "replaying"
            save()
            lifecycle = LifecycleLog(
                args.output / LIFECYCLE,
                {name: p["max_num_seqs"] for name, p in selection["profiles"].items()},
                args.profile,
            )
            with (args.output / "events.jsonl").open("w") as event_file, closing(lifecycle):
                completed = 0

                def event_done(event):
                    nonlocal completed
                    event_file.write(json.dumps(event, ensure_ascii=False) + "\n")
                    event_file.flush()
                    if on_request:
                        on_request(event)
                    completed += 1
                    if completed % 10 == 0:
                        print(f"{completed}/{len(records)} client requests resolved", flush=True)

                result = asyncio.run(
                    replay(
                        records,
                        tokens,
                        prepared["duration_ns"],
                        BASE,
                        "twin-pilot",
                        speed_multiplier=args.speed_multiplier,
                        max_in_flight=PROTOCOL["max_client_in_flight"],
                        timeout_s=PROTOCOL["request_timeout_seconds"],
                        p95_limit_ms=PROTOCOL["p95_emission_delay_limit_ms"],
                        max_limit_ms=PROTOCOL["max_emission_delay_limit_ms"],
                        window_seconds=PROTOCOL["window_seconds"],
                        minimum_samples=PROTOCOL["minimum_window_samples"],
                        abort=abort,
                        on_event=event_done,
                        pause=switch,
                        lifecycle=lifecycle,
                        # The forecast is made for the profile serving at the boundary.
                        on_boundary=(
                            lambda events, start, segment, index: on_boundary(
                                events, start, segment, index, engines[-1]["profile"]
                            )
                        )
                        if on_boundary
                        else None,
                    )
                )
            record["replay"] = result
            if any(
                r.startswith("profile_change_failed") for r in result["summary"]["invalid_reasons"]
            ):
                raise RuntimeError("Profile change failed; admissions stayed stopped")
            record["state"] = "draining"
            save()
            close(engines[-1])
            record["server_drained"] = True
            # Each engine answers only for the requests scheduled while it was serving.
            cuts = [p["next_index"] for p in result["pauses"] if p["engine_changed"]]
            spans = list(zip([0, *cuts], [*cuts, len(records)], strict=True))
            checks, deltas = [], []
            for (left, right), (before, after) in zip(spans, texts, strict=True):
                a, b = counters(before), counters(after)
                delta = {
                    key: b.get(key, 0) - a.get(key, 0) for key in b if not key.endswith("_created")
                }
                expected = {
                    "vllm:request_success_total": right - left,
                    "vllm:prompt_tokens_total": sum(r["input_tokens"] for r in records[left:right]),
                    "vllm:generation_tokens_total": sum(
                        r["output_tokens"] for r in records[left:right]
                    ),
                }
                checks.append({k: (v, delta.get(k)) for k, v in expected.items()})
                deltas.append(delta)
            record["counter_check"] = {
                key: {
                    "expected": sum(c[key][0] for c in checks),
                    "observed": sum(c[key][1] or 0 for c in checks),
                    "matches": all(c[key][0] == c[key][1] for c in checks),
                }
                for key in checks[0]
            }
            ttfts = [e["ttft_ms"] for e in result["events"] if e["ttft_ms"] is not None]
            count = sum(d.get("vllm:time_to_first_token_seconds_count", 0) for d in deltas)
            record["ttft_contrast"] = {
                "client_mean_ms": sum(ttfts) / len(ttfts) if ttfts else None,
                "server_mean_ms": sum(
                    d.get("vllm:time_to_first_token_seconds_sum", 0) for d in deltas
                )
                * 1000
                / count
                if count
                else None,
                "server_count": count,
                "client_count": len(ttfts),
                "same_definition": False,
            }
            record["application_after"] = application_health(client)
            targets = client.get("http://127.0.0.1:9090/api/v1/targets").json()["data"][
                "activeTargets"
            ]
            record["prometheus_target"] = next(
                t for t in targets if t["labels"].get("job") == "twin-inference"
            )
            valid = (
                result["summary"]["valid_replay"]
                and all(c["matches"] for c in record["counter_check"].values())
                and count == len(ttfts)
                and not monitor_errors
                and record["prometheus_target"]["health"] == "up"
            )
            record["state"] = "validated" if valid else "invalid"
    except (Exception, KeyboardInterrupt) as exc:
        abort.set()
        record.update(state="failed", failure=f"{type(exc).__name__}: {exc}")
    finally:
        finished.set()
        if "thread" in locals():
            thread.join(timeout=5)
        if engine:
            stop(engine["process"])
        record["port_released"] = port_free()
        if not record["port_released"]:
            record["state"] = "failed"
        record["resource_guard"] = monitor_errors
        if monitor_errors and record["state"] == "validated":
            record["state"] = "invalid"
        if record["state"] != "validated" and "replay" in record:
            summary = record["replay"]["summary"]
            summary["valid_replay"] = False
            summary["invalid_reasons"].append("engine_verification_failed")
            for window in summary["windows"]:
                window["evaluable"] = False
                if "invalid_replay" not in window["reasons"]:
                    window["reasons"].append("invalid_replay")
        record["memory_after_stop"] = host_memory()
        record["finished_at"] = datetime.now(UTC).isoformat()
        (args.output / "resources.json").write_text(json.dumps(resources, indent=2) + "\n")
        save()
    print(f"Replay {record['state']}: {args.output}", flush=True)
    if record["state"] != "validated":
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--load",
        type=Path,
        default=ROOT / "data/prepared/azure-conversation-cp04-v1/calibration-smoke",
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--profile", choices=["serial", "concurrent"], default="serial")
    parser.add_argument("--speed-multiplier", type=float, default=1)
    parser.add_argument("--accept-exclusions-sha256", required=True)
    args = parser.parse_args()
    from twin.experiment_coordinator import LEASE, acquire

    with acquire(LEASE):
        run(args)


if __name__ == "__main__":

    def terminate(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, terminate)
    main()
