"""One native worker per host; a held descriptor survives API restarts."""

import fcntl
import json
import os
import socket
import subprocess
import sys
import threading
from pathlib import Path

from twin.experiment_store import Conflict, Store
from twin.replay import load_prepared
from twin.traces import sha256

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LOAD = "calibration-smoke"
CAMPAIGN = ROOT / "data/prepared/azure-cp08"
TEST = ROOT / "data/prepared/azure-cp11"
TEST_PROTOCOL = ROOT / "config/test-protocol.json"
# Reviewed loads the operator may replay; of the test, only the live policy runs.
LOADS = {
    DEFAULT_LOAD: ROOT / "data/prepared/azure-conversation-cp04-v1/calibration-smoke",
    **{
        name: CAMPAIGN / name
        for name in (
            "calibration-low",
            "calibration-medium",
            "calibration-high",
            "calibration-high-low",
            "tuning-low",
            "tuning-medium",
            "tuning-high",
            "tuning-high-low",
        )
    },
    **{name: TEST / name for name in json.loads(TEST_PROTOCOL.read_text())["live_policy"]["loads"]},
}
PARTITIONS = ("calibration", "tuning", "test")


def reserved(manifest):
    """A test load only runs against the reference frozen before the test."""
    if manifest.get("load", {}).get("partition") == "test":
        from twin.campaign import verify_reference

        try:
            verify_reference(json.loads(TEST_PROTOCOL.read_text()))
        except ValueError:
            raise Conflict(
                "test_requires_frozen_reference",
                "El test solo se ejecuta con la referencia congelada antes de él.",
            ) from None


LEASE = ROOT / ".local/runtime/inference-job.lock"


def acquire(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    file = path.open("a+")
    try:
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        file.close()
        raise Conflict("service_busy", "El motor está reservado por una ejecución") from None
    return file


def port_free(port=8000):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


class Coordinator:
    def __init__(self, directory, *, lease=LEASE, loads=LOADS, launcher=None, read_only=False):
        self.directory = Path(directory)
        # A read-only deployment has no engine to reserve or reconcile.
        self.read_only = read_only
        self.store = Store(self.directory / "experiments.sqlite")
        self.lease, self.loads = lease, loads
        self.launcher = launcher or self.launch
        self.mutex = threading.Lock()
        self.closed = threading.Event()
        self.children = []

    def start(self):
        if self.read_only:
            return
        self.owner = acquire(self.directory / "coordinator.lock")
        self.reconcile()
        self.thread = threading.Thread(target=self.poll, daemon=True)
        self.thread.start()

    def close(self):
        if self.read_only:
            return
        self.closed.set()
        self.thread.join(timeout=3)
        self.owner.close()
        # Workers retain their lease and keep draining; API shutdown is not stop.

    def poll(self):
        while not self.closed.wait(1):
            self.children = [child for child in self.children if child.poll() is None]
            self.reconcile()

    def reconcile(self):
        with self.mutex:
            try:
                lease = acquire(self.lease)
            except Conflict:
                return
            with lease:
                self.store.close_changes(
                    "interrupted", "Worker absent during the change; engine state reconciled"
                )
                for row in self.store.active():
                    if port_free():
                        self.store.finish(
                            row["id"],
                            "interrupted",
                            "Worker absent; engine port verified free. No automatic replay.",
                        )
                    else:
                        self.store.finish(
                            row["id"],
                            "awaiting_reconciliation",
                            "Worker absent but engine still reachable; admissions remain blocked.",
                        )

    def prepare(self, actor, name=DEFAULT_LOAD):
        directory = self.loads[name]
        try:
            m = json.loads((directory / "manifest.json").read_text())
            manifest, _ = load_prepared(
                directory,
                ROOT / "config/inference-selection.json",
                m["artifacts"]["exclusions.jsonl"]["sha256"],
                allowed_partitions=PARTITIONS,
            )
            reserved(manifest)
            return self.store.preview(actor, manifest, sha256(directory / "manifest.json"), name)
        except (OSError, ValueError, KeyError):
            raise Conflict(
                "load_unavailable",
                "La carga preparada no está disponible o no supera la verificación",
                503,
            ) from None

    def submit(self, actor, key, payload):
        with self.mutex:
            # Check the durable key before occupancy, files or spawning any process.
            with self.store.connect() as db:
                old = self.store._repeated(
                    db, actor, "experiment", key, json.dumps(payload, sort_keys=True)
                )
            if old:
                return self.store.operation(old)
            with acquire(self.lease) as lease:
                if not port_free():
                    raise Conflict(
                        "service_busy",
                        "El puerto de inferencia está ocupado; no se detuvo ningún proceso",
                    )

                def validate(manifest, digest, name):
                    directory = self.loads[name or DEFAULT_LOAD]
                    if sha256(directory / "manifest.json") != digest:
                        raise Conflict("load_changed", "La carga cambió; vuelve a prepararla")
                    if (
                        payload["accepted_exclusions_sha256"]
                        != manifest["artifacts"]["exclusions.jsonl"]["sha256"]
                    ):
                        raise Conflict(
                            "exclusions_not_accepted",
                            "Confirma el hash de las exclusiones revisadas",
                            422,
                        )
                    load_prepared(
                        directory,
                        ROOT / "config/inference-selection.json",
                        payload["accepted_exclusions_sha256"],
                        allowed_partitions=PARTITIONS,
                    )
                    reserved(manifest)

                try:
                    id = self.store.accept(actor, key, payload, validate)
                except (OSError, ValueError, KeyError):
                    raise Conflict(
                        "load_changed",
                        "La carga cambió o no está disponible; vuelve a prepararla",
                        503,
                    ) from None
                try:
                    self.launcher(id, lease.fileno())
                except Exception:
                    self.store.finish(id, "failed", "Worker launch failed; no engine started")
                return self.store.operation(id)

    def launch(self, id, fd):
        logs = self.directory / "logs"
        logs.mkdir(exist_ok=True)
        with (logs / f"{id}.log").open("a") as log:
            child = subprocess.Popen(
                [
                    sys.executable,
                    str(ROOT / "scripts/experiment_worker.py"),
                    "--directory",
                    str(self.directory.resolve()),
                    "--id",
                    id,
                    "--lease-fd",
                    str(fd),
                ],
                cwd=ROOT,
                env=os.environ.copy(),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
                pass_fds=(fd,),
            )
        self.children.append(child)
