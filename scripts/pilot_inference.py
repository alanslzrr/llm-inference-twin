"""Run one CP-03 candidate/profile with the application alive; persist raw evidence."""

import argparse
import json
import math
import random
import re
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import httpx
from common import ROOT
from inference import CANDIDATES, PROTOCOL, command, environment
from stack import stop

BASE = "http://127.0.0.1:8000"


def prompt_tokens(length, index=0):
    rng = random.Random(PROTOCOL["synthetic_prompt_seed"] + index)
    low, high = PROTOCOL["synthetic_token_range"]
    return [rng.randrange(low, high) for _ in range(length)]


def host_memory():
    swap = subprocess.check_output(["sysctl", "-n", "vm.swapusage"], text=True)
    pressure = subprocess.check_output(["memory_pressure", "-Q"], text=True)
    return {
        "swap_used_mib": float(re.search(r"used = ([\d.]+)M", swap)[1]),
        "free_percent": int(re.search(r"free percentage: (\d+)%", pressure)[1]),
    }


def application_health(client):
    endpoints = {
        "web": "http://127.0.0.1:3000/api/health",
        "python": "http://127.0.0.1:8001/healthz",
        "prometheus": "http://127.0.0.1:9090/-/ready",
    }
    result = {key: client.get(url, timeout=3).status_code for key, url in endpoints.items()}
    if any(code != 200 for code in result.values()):
        raise RuntimeError(f"Application not healthy: {result}")
    return result


def sample_metrics(client):
    response = client.get(BASE + "/metrics", timeout=2)
    response.raise_for_status()
    gauges = {}
    for line in response.text.splitlines():
        if line.startswith(("vllm:num_requests_running", "vllm:num_requests_waiting")):
            name, value = line.rsplit(" ", 1)
            gauges[name.split("{")[0]] = float(value)
    return response.text, gauges


def completion(client, prompt, output_tokens, *, chat=False, ignore_eos=True):
    body = {
        "model": "twin-pilot",
        "max_tokens": output_tokens,
        "temperature": 0,
        "n": 1,
        "stream": True,
        "stream_options": {"include_usage": True},
        "ignore_eos": ignore_eos,
    }
    if chat:
        body.update(
            messages=[{"role": "user", "content": prompt}],
            chat_template_kwargs={"enable_thinking": False},
        )
        endpoint = "/v1/chat/completions"
    else:
        body.update(prompt=prompt, add_special_tokens=False)
        endpoint = "/v1/completions"
    start = time.monotonic()
    result = {
        "ttft_ms": None,
        "first_content_ms": None,
        "text": "",
        "reasoning": "",
        "usage": None,
        "done": False,
        "error": None,
        "status": None,
    }
    try:
        with client.stream("POST", BASE + endpoint, json=body, timeout=180) as response:
            result["status"] = response.status_code
            response.raise_for_status()
            for line in response.iter_lines():
                if not line.startswith("data: "):
                    continue
                payload = line[6:]
                if payload == "[DONE]":
                    result["done"] = True
                    break
                event = json.loads(payload)
                if event.get("usage"):
                    result["usage"] = event["usage"]
                for choice in event.get("choices", []):
                    delta = choice.get("delta", {})
                    content = delta.get("content") or choice.get("text") or ""
                    reasoning = delta.get("reasoning") or delta.get("reasoning_content") or ""
                    elapsed = (time.monotonic() - start) * 1000
                    if (content or reasoning) and result["ttft_ms"] is None:
                        result["ttft_ms"] = elapsed
                    if content and result["first_content_ms"] is None:
                        result["first_content_ms"] = elapsed
                    result["text"] += content
                    result["reasoning"] += reasoning
                    if choice.get("finish_reason"):
                        result["finish_reason"] = choice["finish_reason"]
        if not result["done"] or result["usage"] is None or result["ttft_ms"] is None:
            raise ValueError(
                "Incomplete streaming contract: first generation, usage or DONE missing"
            )
        if not chat and (
            result["usage"]["prompt_tokens"] != len(prompt)
            or result["usage"]["completion_tokens"] != output_tokens
        ):
            raise ValueError("Observed token counts do not match requested lengths")
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        result["error"] = str(exc)
    result["duration_s"] = time.monotonic() - start
    return result


def summarize(requests, elapsed):
    good = [r for r in requests if not r["error"]]
    times = sorted(r["ttft_ms"] for r in good)
    return {
        "requests": len(requests),
        "completed": len(good),
        "errors": len(requests) - len(good),
        "p95_ttft_ms": times[math.ceil(0.95 * len(times)) - 1] if times else None,
        "completed_per_s": len(good) / elapsed,
        "output_tokens_per_s": sum(r["usage"]["completion_tokens"] for r in good) / elapsed,
        "duration_s": elapsed,
    }


def run(key, profile, output):
    output.mkdir(parents=True, exist_ok=False)
    record = {
        "protocol": PROTOCOL,
        "candidate": key,
        "profile": profile,
        "started_at": datetime.now(UTC).isoformat(),
        "state": "running",
    }
    resources, monitor_errors = [], []
    finished = threading.Event()
    engine_ready = threading.Event()
    process = None

    def save():
        (output / "result.json").write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n")

    try:
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("127.0.0.1", 8000))
        with httpx.Client() as client, (output / "engine.log").open("w") as log:
            record["application_before"] = application_health(client)
            baseline = record["memory_before"] = host_memory()
            argv = record["command"] = command(key, profile)
            save()
            started = time.monotonic()
            process = subprocess.Popen(
                argv,
                env=environment(),
                cwd=ROOT,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )

            def monitor():
                with httpx.Client() as metrics_client:
                    last_memory = -1.0
                    while not finished.wait(0.25):
                        sample = {"elapsed_s": time.monotonic() - started}
                        if engine_ready.is_set():
                            try:
                                _, sample["scheduler"] = sample_metrics(metrics_client)
                            except httpx.HTTPError:
                                pass
                        if sample["elapsed_s"] - last_memory >= 1:
                            last_memory = sample["elapsed_s"]
                            sample.update(host_memory())
                            sample["process_rss"] = subprocess.check_output(
                                ["ps", "-axo", "pid,ppid,rss,comm"], text=True
                            )
                            if (
                                sample["swap_used_mib"] - baseline["swap_used_mib"]
                                > PROTOCOL["max_swap_growth_mib"]
                                or sample["free_percent"] < PROTOCOL["minimum_free_memory_percent"]
                            ):
                                monitor_errors.append(
                                    "Resource guard: memory pressure or swap growth"
                                )
                                stop(process)
                                resources.append(sample)
                                return
                        resources.append(sample)

            monitor_thread = threading.Thread(target=monitor, daemon=True)
            monitor_thread.start()
            deadline = started + 360
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f"Engine exited before ready: {process.returncode}")
                try:
                    response = client.get(BASE + "/health", timeout=2)
                    if response.status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                if time.monotonic() > deadline:
                    raise TimeoutError("Engine readiness exceeded 360 seconds")
                time.sleep(0.5)
            record["startup_s"] = time.monotonic() - started
            engine_ready.set()
            record["models"] = client.get(BASE + "/v1/models").json()
            metrics, _ = sample_metrics(client)
            (output / "metrics-before.txt").write_text(metrics)
            record["warmup"] = [completion(client, prompt_tokens(128, i), 16) for i in range(2)]
            if any(item["error"] for item in record["warmup"]):
                raise RuntimeError("Warmup streaming contract failed")
            record["low_load"] = {}
            for length in PROTOCOL["low_load_prompt_tokens"]:
                batch_start = time.monotonic()
                requests = [
                    completion(client, prompt_tokens(length, i), PROTOCOL["low_load_output_tokens"])
                    for i in range(PROTOCOL["low_load_repetitions"])
                ]
                record["low_load"][str(length)] = {
                    "requests": requests,
                    "summary": summarize(requests, time.monotonic() - batch_start),
                }
                save()
            batch_start = time.monotonic()
            with ThreadPoolExecutor(max_workers=PROTOCOL["burst_requests"]) as pool:
                requests = list(
                    pool.map(
                        lambda i: completion(
                            client,
                            prompt_tokens(PROTOCOL["burst_prompt_tokens"], i),
                            PROTOCOL["burst_output_tokens"],
                        ),
                        range(PROTOCOL["burst_requests"]),
                    )
                )
            record["burst"] = {
                "requests": requests,
                "summary": summarize(requests, time.monotonic() - batch_start),
            }
            save()
            # Rejected input must not crash the process or silently truncate.
            record["contract_probes"] = {}
            for name, extra in {
                "over_context": {"prompt": [100] * (PROTOCOL["max_model_len"] + 1)},
                "unsupported_min_tokens": {"min_tokens": 1},
            }.items():
                body = {"model": "twin-pilot", "prompt": [100] * 8, "max_tokens": 2, **extra}
                response = client.post(BASE + "/v1/completions", json=body, timeout=30)
                record["contract_probes"][name] = {
                    "status": response.status_code,
                    "body": response.text,
                }
            if profile == "serial":
                record["quality"] = []
                for task in PROTOCOL["quality_tasks"]:
                    result = completion(
                        client,
                        task["prompt"],
                        PROTOCOL["quality_max_tokens"],
                        chat=True,
                        ignore_eos=False,
                    )
                    record["quality"].append({"task": task["id"], "result": result})
                    save()
            metrics, _ = sample_metrics(client)
            (output / "metrics-after.txt").write_text(metrics)
            record["application_after"] = application_health(client)
            targets = client.get("http://127.0.0.1:9090/api/v1/targets").json()
            record["prometheus_target"] = next(
                target
                for target in targets["data"]["activeTargets"]
                if target["labels"].get("job") == "twin-inference"
            )
            if record["prometheus_target"]["health"] != "up":
                raise RuntimeError("Prometheus did not scrape the inference target")
            measured = [
                item for group in record["low_load"].values() for item in group["requests"]
            ] + record["burst"]["requests"]
            if any(item["error"] for item in measured):
                raise RuntimeError("One or more measured requests failed; retain raw results")
            if any(probe["status"] != 400 for probe in record["contract_probes"].values()):
                raise RuntimeError("Context or unsupported-generation rejection changed")
            record["state"] = "measured"
    except Exception as exc:
        record["state"] = "failed"
        record["failure"] = f"{type(exc).__name__}: {exc}"
    finally:
        finished.set()
        if "monitor_thread" in locals():
            monitor_thread.join(timeout=10)
        if process is not None:
            stop(process)
            record["engine_exit_code"] = process.returncode
            with socket.socket() as sock:
                record["port_released"] = sock.connect_ex(("127.0.0.1", 8000)) != 0
            if not record["port_released"]:
                record["state"] = "failed"
                record["failure"] = "Engine listener survived shutdown"
        record["resource_guard"] = monitor_errors
        record["memory_after_stop"] = host_memory()
        record["finished_at"] = datetime.now(UTC).isoformat()
        (output / "resources.json").write_text(json.dumps(resources, indent=2) + "\n")
        save()
    print(f"{key}/{profile}: {record['state']} — {output}", flush=True)
    if record["state"] != "measured":
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("candidate", choices=[item["key"] for item in CANDIDATES])
    parser.add_argument("--profile", choices=PROTOCOL["profiles"], default="serial")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    run(args.candidate, args.profile, args.output)


if __name__ == "__main__":
    main()
