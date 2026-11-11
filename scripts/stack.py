"""Foreground supervisor. Ctrl-C stops only the process groups started here."""

import argparse
import fcntl
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import ExitStack

from common import PROMETHEUS, ROOT, read_environment

PORTS = (3000, 8001, 9090)


def request(url, token=None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=3) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def require_ports_free():
    for port in PORTS:
        with socket.socket() as sock:
            # Closed HTTP connections may remain in TIME_WAIT after the listener exits.
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError as exc:
                raise RuntimeError(
                    f"Port {port} is occupied; no existing service was stopped"
                ) from exc


def wait_ready(url, processes, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if any(p.poll() is not None for p in processes):
            raise RuntimeError("A service exited; inspect logs/stack-*.log")
        try:
            if request(url)[0] == 200:
                return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Readiness timeout: {url}")


def stop(process):
    # Each child owns a new session/process group, independent of the caller.
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def smoke(processes, token):
    for path in ("/api/v1/system", "/metrics"):
        assert request("http://127.0.0.1:8001" + path)[0] == 401
        assert request("http://127.0.0.1:8001" + path, "invalid")[0] == 401
    status, body = request("http://127.0.0.1:8001/api/v1/system", token)
    assert status == 200 and json.loads(body)["inference"] == "not_configured"
    assert request("http://127.0.0.1:3000/api/health") == (200, '{"status":"ok"}')
    assert request("http://127.0.0.1:3000/")[0] == 200
    duplicate = subprocess.run(
        [sys.executable, str(ROOT / "scripts/stack.py"), "--smoke"],
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert duplicate.returncode != 0 and "already running" in duplicate.stderr
    deadline = time.monotonic() + 20
    while True:
        _, targets_payload = request("http://127.0.0.1:9090/api/v1/targets")
        targets = json.loads(targets_payload)["data"]["activeTargets"]
        scraped = any(
            t["labels"].get("job") == "twin-backend" and t["health"] == "up" and not t["lastError"]
            for t in targets
        )
        _, payload = request("http://127.0.0.1:9090/api/v1/query?query=twin_backend_up")
        samples = json.loads(payload)["data"]["result"]
        if scraped and samples and samples[0]["value"][1] == "1":
            break
        if time.monotonic() > deadline:
            raise RuntimeError("Prometheus did not scrape backend metric")
        time.sleep(0.5)
    print(
        "PASS: internal authentication, web→Python, Prometheus scrape, duplicate refusal",
        flush=True,
    )
    # A missing dependency must not be reported healthy by Next.js.
    stop(processes[0])
    assert request("http://127.0.0.1:3000/api/health")[0] == 503
    print("PASS: web reports 503 after backend stops", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    environment = read_environment()
    lock_path = ROOT / ".local/runtime/stack.lock"
    with ExitStack() as files:
        lock = files.enter_context(lock_path.open("a"))
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Project stack already running") from None
        require_ports_free()
        env = {**os.environ, **environment, "NEXT_TELEMETRY_DISABLED": "1"}
        commands = [
            (
                "backend",
                [
                    str(ROOT / ".venv/bin/python"),
                    "-m",
                    "uvicorn",
                    "twin.api:app",
                    "--app-dir",
                    "backend",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "8001",
                ],
                ROOT,
            ),
            (
                "prometheus",
                [
                    str(PROMETHEUS / "prometheus"),
                    "--config.file=config/prometheus.yml",
                    "--storage.tsdb.path=storage/prometheus",
                    "--storage.tsdb.retention.time=7d",
                    "--storage.tsdb.retention.size=1GB",
                    "--web.listen-address=127.0.0.1:9090",
                ],
                ROOT,
            ),
            (
                "web",
                [
                    "node",
                    "node_modules/next/dist/bin/next",
                    "start",
                    "--hostname",
                    "127.0.0.1",
                    "--port",
                    "3000",
                ],
                ROOT / "web",
            ),
        ]
        processes = []
        try:
            for name, command, cwd in commands:
                log = files.enter_context((ROOT / f"logs/stack-{name}.log").open("a"))
                processes.append(
                    subprocess.Popen(
                        command,
                        cwd=cwd,
                        env=env,
                        stdout=log,
                        stderr=subprocess.STDOUT,
                        start_new_session=True,
                    )
                )
            for url in (
                "http://127.0.0.1:8001/healthz",
                "http://127.0.0.1:9090/-/ready",
                "http://127.0.0.1:3000/api/health",
            ):
                wait_ready(url, processes)
            print("Stack ready: http://127.0.0.1:3000 · Ctrl-C to stop", flush=True)
            if args.smoke:
                smoke(processes, environment["TWIN_INTERNAL_TOKEN"])
            else:
                while True:
                    if any(p.poll() is not None for p in processes):
                        raise RuntimeError("Service exited; stopping the remaining services")
                    time.sleep(0.5)
        finally:
            for process in reversed(processes):
                stop(process)
        require_ports_free()
        print("PASS: all three ports released", flush=True)


if __name__ == "__main__":

    def terminate(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, terminate)
    try:
        main()
    except KeyboardInterrupt:
        print("Stack stopped")
    except (RuntimeError, AssertionError) as exc:
        print(f"Stack failed: {exc}", file=sys.stderr)
        sys.exit(1)
