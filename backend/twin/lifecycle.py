"""Request lifecycle: transitions written while a replay runs, rebuilt from stored records after.

Times are milliseconds from the replay start on the worker's monotonic clock. The engine does not
report which sequence serves a request, nor where queueing ends and prefill begins, so neither is
recorded: sent → first token covers both, first token → finished is decoding."""

import json
import threading
import time
from datetime import UTC, datetime, timedelta

from pydantic import AwareDatetime

from twin.contracts import Contract
from twin.experiment_store import TERMINAL, Conflict

FILE = "lifecycle.jsonl"
STAMPS = {"sent": "sent_ns", "first_token": "first_output_ns", "finished": "finished_ns"}
ORDER = {"start": 0, "profile": 1, "resumed": 2, "scheduled": 3, "finished": 4}
ORDER |= {"first_token": 5, "sent": 6, "paused": 7}
MAX_RECONSTRUCTED = 20_000


class LifecycleEntry(Contract):
    seq: int
    kind: str
    t_ms: float
    row: int | None = None
    at: AwareDatetime | None = None
    profile: str | None = None
    slots: int | None = None
    requests: int | None = None
    duration_ms: float | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    state: str | None = None
    ttft_ms: float | None = None
    emission_delay_ms: float | None = None
    shift_ms: float | None = None
    engine_changed: bool | None = None


class Lifecycle(Contract):
    experiment_id: str
    state: str
    phase: str | None
    source: str
    observed_at: AwareDatetime
    start_at: AwareDatetime | None
    now_ms: float | None
    total: int
    next_after: int
    complete: bool
    items: list[LifecycleEntry]


def ms(value):
    return round(value / 1e6, 3)


class LifecycleLog:
    """Appends one JSON line per transition. Replay callbacks and profile changes run on
    different threads, so writes are serialized."""

    def __init__(self, path, slots, profile):
        self.slots, self.profile_name = slots, profile
        self.stream = path.open("a")
        self.lock = threading.Lock()
        self.start_ns = None

    def write(self, entry):
        with self.lock:
            self.stream.write(json.dumps(entry, separators=(",", ":"), allow_nan=False) + "\n")
            self.stream.flush()

    def start(self, start_ns, anchor_ns, anchor_utc, events, duration_ns):
        self.start_ns = start_ns
        at = anchor_utc + timedelta(microseconds=(start_ns - anchor_ns) / 1000)
        self.write(
            {
                "kind": "start",
                "t_ms": 0,
                "at": at.isoformat(),
                "profile": self.profile_name,
                "slots": self.slots[self.profile_name],
                "requests": len(events),
                "duration_ms": ms(duration_ns),
            }
        )
        for event in events:
            self.write(
                {
                    "kind": "scheduled",
                    "t_ms": ms(event["scheduled_ns"] - start_ns),
                    "row": event["source_row"],
                    "input_tokens": event["input_tokens"],
                    "output_tokens": event["output_tokens"],
                }
            )

    def transition(self, kind, event):
        stamp = event.get(STAMPS[kind]) or time.monotonic_ns()
        entry = {"kind": kind, "t_ms": ms(stamp - self.start_ns), "row": event["source_row"]}
        if kind == "sent":
            entry["emission_delay_ms"] = event.get("emission_delay_ms")
        if kind == "finished":
            entry |= {
                "state": event["state"],
                "ttft_ms": event.get("ttft_ms"),
                "duration_ms": event.get("duration_ms"),
            }
        self.write(entry)

    def pause(self, paused_ns):
        self.write({"kind": "paused", "t_ms": ms(paused_ns - self.start_ns)})

    def resume(self, resumed_ns, shift_ns, engine_changed):
        self.write(
            {
                "kind": "resumed",
                "t_ms": ms(resumed_ns - self.start_ns),
                "shift_ms": ms(shift_ns),
                "engine_changed": bool(engine_changed),
            }
        )

    def profile(self, name):
        """The engine that serves from now on, once it is verified and warmed."""
        if self.start_ns is not None:
            self.write(
                {
                    "kind": "profile",
                    "t_ms": ms(time.monotonic_ns() - self.start_ns),
                    "profile": name,
                    "slots": self.slots[name],
                }
            )

    def close(self):
        self.stream.close()


def recorded(path):
    """Complete lines only: the last one may still be half written."""
    text = path.read_text()
    lines = text.split("\n")[:-1]
    return [json.loads(line) for line in lines if line]


def rebuild(job, run, events, slots):
    """Transitions of a run recorded before the log existed, from its immutable request records."""
    replay = (run or {}).get("replay") or {}
    stamped = [e for e in events if isinstance(e.get("scheduled_ns"), int)]
    if not stamped:
        return []
    start_ns = replay.get("start_ns") or min(e["scheduled_ns"] for e in stamped)
    if replay.get("clock_anchor_utc") and replay.get("clock_anchor_ns"):
        anchor = datetime.fromisoformat(replay["clock_anchor_utc"])
        at = anchor + timedelta(microseconds=(start_ns - replay["clock_anchor_ns"]) / 1000)
    else:
        first = min(stamped, key=lambda e: e["scheduled_ns"])
        at = datetime.fromisoformat(first["scheduled_at"]) - timedelta(
            microseconds=(first["scheduled_ns"] - start_ns) / 1000
        )
    engines = (run or {}).get("engines") or [{"profile": job["input"]["profile"]}]
    profile = engines[0]["profile"]
    entries = [
        {
            "kind": "start",
            "t_ms": 0,
            "at": at.isoformat(),
            "profile": profile,
            "slots": slots.get(profile),
            "requests": len(stamped),
            "duration_ms": ms(replay["duration_ns"]) if replay.get("duration_ns") else None,
        }
    ]
    changed = iter(engines[1:])
    for pause in replay.get("pauses") or []:
        entries.append({"kind": "paused", "t_ms": ms(pause["paused_ns"] - start_ns)})
        resumed = ms(pause["resumed_ns"] - start_ns)
        entries.append(
            {
                "kind": "resumed",
                "t_ms": resumed,
                "shift_ms": ms(pause["resumed_ns"] - pause["paused_ns"]),
                "engine_changed": bool(pause["engine_changed"]),
            }
        )
        engine = next(changed, None) if pause["engine_changed"] else None
        if engine:
            entries.append(
                {
                    "kind": "profile",
                    "t_ms": resumed,
                    "profile": engine["profile"],
                    "slots": slots.get(engine["profile"]),
                }
            )
    for e in stamped:
        row = e["source_row"]
        entries.append(
            {
                "kind": "scheduled",
                "t_ms": ms(e["scheduled_ns"] - start_ns),
                "row": row,
                "input_tokens": e.get("input_tokens"),
                "output_tokens": e.get("output_tokens"),
            }
        )
        if e.get("sent_ns"):
            entries.append(
                {
                    "kind": "sent",
                    "t_ms": ms(e["sent_ns"] - start_ns),
                    "row": row,
                    "emission_delay_ms": e.get("emission_delay_ms"),
                }
            )
        if e.get("first_output_ns"):
            entries.append(
                {"kind": "first_token", "t_ms": ms(e["first_output_ns"] - start_ns), "row": row}
            )
        finished = e.get("finished_ns") or e.get("sent_ns") or e["scheduled_ns"]
        entries.append(
            {
                "kind": "finished",
                "t_ms": ms(finished - start_ns),
                "row": row,
                "state": e.get("state"),
                "ttft_ms": e.get("ttft_ms"),
                "duration_ms": e.get("duration_ms"),
            }
        )
    entries.sort(key=lambda entry: (entry["t_ms"], ORDER[entry["kind"]]))
    return entries


def read(coordinator, id, after=0, limit=500, slots=None):
    store = coordinator.store
    job = store.get(id)
    folder = coordinator.directory / "runs" / id
    path = folder / FILE
    if path.exists():
        entries = recorded(path)
        source = "recorded" if job["state"] in TERMINAL else "live"
    elif job["state"] not in TERMINAL:
        entries, source = [], "live"  # the log opens when admissions begin
    else:
        with store.connect() as db:
            rows = db.execute(
                "SELECT body FROM events WHERE experiment_id=? ORDER BY seq LIMIT ?",
                (id, MAX_RECONSTRUCTED),
            ).fetchall()
        try:
            run = json.loads((folder / "run.json").read_text())
        except (OSError, ValueError):
            run = None
        entries = rebuild(job, run, [json.loads(r["body"]) for r in rows], slots or {})
        source = "reconstructed"
    if after < 0 or after > len(entries):
        raise Conflict("invalid_cursor", "Posición fuera del registro", 422)
    start = next((e for e in entries if e["kind"] == "start"), None)
    start_at = datetime.fromisoformat(start["at"]) if start else None
    now = datetime.now(UTC)
    page = entries[after : after + limit]
    return {
        "experiment_id": id,
        "state": job["state"],
        "phase": job["phase"],
        "source": source,
        "observed_at": now.isoformat(),
        "start_at": start_at.isoformat() if start_at else None,
        "now_ms": round((now - start_at).total_seconds() * 1000, 3)
        if start_at and source == "live"
        else None,
        "total": len(entries),
        "next_after": after + len(page),
        "complete": job["state"] in TERMINAL and after + len(page) >= len(entries),
        "items": [{"seq": after + i + 1, **entry} for i, entry in enumerate(page)],
    }
