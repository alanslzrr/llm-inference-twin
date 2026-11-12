"""Run an isolated native replay trial with the application up and retained failures."""

import argparse
import asyncio
import json
import math
import signal
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

import httpx
from common import ROOT
from inference import PYTHON, command, environment
from pilot_inference import application_health, completion, host_memory, sample_metrics
from prometheus_client.parser import text_string_to_metric_families
from stack import stop

sys.path.insert(0, str(ROOT / "backend"))
from twin.experiment_coordinator import port_free  # noqa: E402
from twin.replay import load_prepared, prompts_for, replay  # noqa: E402
from twin.traces import sha256  # noqa: E402

BASE = "http://127.0.0.1:8000"
PROTOCOL = json.loads((ROOT / "config/replay-protocol.json").read_text())


def counters(text):
    result = {}
    for family in text_string_to_metric_families(text):
        for sample in family.samples:
            result[sample.name] = result.get(sample.name, 0) + sample.value
    return result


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
    args, *, observe=None, on_request=None, should_stop=None, allowed_partitions=("calibration",)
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
    process = None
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
        with httpx.Client() as client, (args.output / "engine.log").open("w") as log:
            record["application_before"] = application_health(client)
            baseline = record["memory_before"] = host_memory()
            argv = record["command"] = command(selection["candidate"], args.profile)
            record["state"] = "starting"
            save()
            started = time.monotonic()
            process = subprocess.Popen(
                argv,
                cwd=ROOT,
                env=environment(),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )

            def monitor():
                with httpx.Client() as mc:
                    while not finished.wait(1):
                        try:
                            if should_stop and should_stop():
                                abort.set()
                            sample = {"elapsed_s": time.monotonic() - started, **host_memory()}
                            resources.append(sample)
                            if (
                                sample["swap_used_mib"] - baseline["swap_used_mib"]
                                > PROTOCOL["max_swap_growth_mib"]
                                or sample["free_percent"] < PROTOCOL["minimum_free_memory_percent"]
                            ):
                                monitor_errors.append("resource_guard")
                                abort.set()
                                stop(process)
                                return
                            if ready.is_set():
                                try:
                                    _, sample["scheduler"] = sample_metrics(mc)
                                except httpx.HTTPError:
                                    sample["metrics_missing"] = True
                        except Exception as exc:
                            monitor_errors.append(f"monitor_failed: {exc}")
                            abort.set()
                            stop(process)
                            return

            thread = threading.Thread(target=monitor, daemon=True)
            thread.start()
            while True:
                if process.poll() is not None:
                    raise RuntimeError("Engine exited before ready")
                try:
                    if client.get(BASE + "/health", timeout=2).status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                if time.monotonic() - started > 360:
                    raise TimeoutError("Readiness deadline")
                time.sleep(0.5)
            record["startup_s"] = time.monotonic() - started
            ready.set()
            record["models"] = client.get(BASE + "/v1/models").json()
            record["state"] = "warming"
            save()
            record["warmup"] = [completion(client, prompt[:128], 16) for prompt in tokens[:2]]
            if any(r["error"] for r in record["warmup"]):
                raise RuntimeError("Warmup failed")
            before = drain(client, 10)
            (args.output / "metrics-before.txt").write_text(before)
            record["state"] = "replaying"
            save()
            with (args.output / "events.jsonl").open("w") as event_file:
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
                    )
                )
            record["replay"] = result
            record["state"] = "draining"
            save()
            after = drain(client, PROTOCOL["drain_timeout_seconds"])
            record["server_drained"] = True
            (args.output / "metrics-after.txt").write_text(after)
            a, b = counters(before), counters(after)
            delta = {
                key: b.get(key, 0) - a.get(key, 0) for key in b if not key.endswith("_created")
            }
            expected = {
                "vllm:request_success_total": len(records),
                "vllm:prompt_tokens_total": sum(r["input_tokens"] for r in records),
                "vllm:generation_tokens_total": sum(r["output_tokens"] for r in records),
            }
            record["counter_check"] = {
                key: {
                    "expected": value,
                    "observed": delta.get(key),
                    "matches": delta.get(key) == value,
                }
                for key, value in expected.items()
            }
            ttfts = [e["ttft_ms"] for e in result["events"] if e["ttft_ms"] is not None]
            count = delta.get("vllm:time_to_first_token_seconds_count", 0)
            record["ttft_contrast"] = {
                "client_mean_ms": sum(ttfts) / len(ttfts) if ttfts else None,
                "server_mean_ms": delta.get("vllm:time_to_first_token_seconds_sum", 0)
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
        if process is not None:
            stop(process)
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
