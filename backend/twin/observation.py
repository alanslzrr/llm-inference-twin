"""Direct engine observations and historical windows; never invent absent metrics."""

import json
import math
import platform
from datetime import UTC, datetime

import httpx
from prometheus_client.parser import text_string_to_metric_families

from twin.experiment_coordinator import ROOT, acquire
from twin.experiment_store import TERMINAL, Conflict
from twin.traces import sha256

METRICS = {
    "running": ("vllm:num_requests_running", "requests"),
    "waiting": ("vllm:num_requests_waiting", "requests"),
    "kv_cache": ("vllm:kv_cache_usage_perc", "ratio"),
    # Cumulative counters; throughput is their difference between two observations.
    "prompt_tokens": ("vllm:prompt_tokens_total", "tokens"),
    "generation_tokens": ("vllm:generation_tokens_total", "tokens"),
    "preemptions": ("vllm:num_preemptions_total", "requests"),
}
VERIFIED = json.loads((ROOT / "config/profile-change.json").read_text())[
    "verified_engine_arguments"
]


def profile_mismatch(selection, engine):
    """Why the engine serving now is not its declared profile, or None when every argument matches.

    The engine's own startup report decides; runs recorded before it was kept only have the
    launch command, which is checked flag by flag.
    """
    profile = engine["profile"]
    expected = {
        name: selection["profiles"][profile].get(name, selection["configuration"].get(name))
        for name in VERIFIED
    }
    reported = engine.get("engine_arguments")
    if reported is None:
        command = engine["command"]
        reported = {
            name: int(command[command.index(flag) + 1])
            for name in VERIFIED
            if (flag := "--" + name.replace("_", "-")) in command
        }
        if "max_num_seqs" not in reported:
            return "Launch command does not declare max_num_seqs"
    for name in VERIFIED:
        wanted = expected[name]
        if reported.get(name, wanted) != wanted:
            return f"Engine reports {name}={reported[name]}; profile {profile} expects {wanted}"
    return None


def observe(coordinator, client=None):
    selection = json.loads((ROOT / "config/inference-selection.json").read_text())
    active = coordinator.store.active()
    active_job = coordinator.store.get(active[0]["id"]) if active else None
    pending = coordinator.store.pending_change(active_job["id"]) if active_job else None
    result = {
        "observed_at": datetime.now(UTC).isoformat(),
        "stale_after_seconds": 15,
        "host": {
            "name": platform.node(),
            "system": platform.system(),
            "architecture": platform.machine(),
        },
        "selection": {
            k: selection[k]
            for k in [
                "candidate",
                "repo",
                "revision",
                "quantization",
                "runtime",
                "configuration",
                "profiles",
                "calibrated",
                "slo_validated",
            ]
        },
        "engine": {
            "connected": False,
            "model_verified": False,
            "effective_profile": None,
            "profile_source": None,
            "profile_reason": None,
        },
        "active_experiment_id": active_job["id"] if active_job else None,
        "pending_change_id": pending["id"] if pending else None,
        "signals": {},
    }
    own = client is None
    client = client or httpx.Client(timeout=1)
    try:
        models = client.get("http://127.0.0.1:8000/v1/models")
        models.raise_for_status()
        data = models.json()["data"]
        result["engine"]["connected"] = True
        verified = (
            isinstance(data, list)
            and len(data) == 1
            and isinstance(data[0], dict)
            and data[0].get("id") == "twin-pilot"
            and data[0].get("root") == str(ROOT / "models" / selection["candidate"])
            and data[0].get("max_model_len") == selection["configuration"]["max_model_len"]
        )
        result["engine"]["model_verified"] = verified
        lease_held = False
        try:
            with acquire(coordinator.lease):
                pass
        except Conflict:
            lease_held = True
        if (
            active_job
            and verified
            and lease_held
            and active_job["phase"] in {"warming", "replaying", "draining"}
        ):
            try:
                record = json.loads(
                    (coordinator.directory / "runs" / active_job["id"] / "run.json").read_text()
                )
                # After an authorized change only the verified engine that serves now counts.
                engines = record.get("engines") or [
                    {"profile": active_job["input"]["profile"], "command": record["command"]}
                ]
                if record["selection_sha256"] != sha256(ROOT / "config/inference-selection.json"):
                    reason = "Run selection differs from config/inference-selection.json"
                else:
                    reason = profile_mismatch(selection, engines[-1])
                if reason:
                    result["engine"]["profile_reason"] = reason
                else:
                    result["engine"].update(
                        effective_profile=engines[-1]["profile"],
                        profile_source="owned worker launch manifest + live model identity",
                    )
            except (OSError, ValueError, KeyError, IndexError):
                pass
        response = client.get("http://127.0.0.1:8000/metrics")
        response.raise_for_status()
        samples = [
            sample
            for family in text_string_to_metric_families(response.text)
            for sample in family.samples
            if sample.labels.get("model_name") == "twin-pilot"
        ]
        for key, (name, unit) in METRICS.items():
            matching = [sample.value for sample in samples if sample.name == name]
            value = matching[0] if len(matching) == 1 else None
            valid = (
                verified
                and value is not None
                and math.isfinite(value)
                and value >= 0
                and (unit != "ratio" or value <= 1)
            )
            result["signals"][key] = {
                "value": value if valid else None,
                "unit": unit,
                "source": name,
                "observed_at": result["observed_at"] if valid else None,
                "quality": "valid" if valid else "missing",
                "reason": None if valid else "Metric absent, invalid or engine identity unverified",
            }
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        pass
    finally:
        if own:
            client.close()
    for key, (name, unit) in METRICS.items():
        result["signals"].setdefault(
            key,
            {
                "value": None,
                "unit": unit,
                "source": name,
                "observed_at": None,
                "quality": "disconnected" if not result["engine"]["connected"] else "missing",
                "reason": "No verified live observation",
            },
        )
    return result


def window_results(store, id, from_s=0, to_s=None):
    if to_s is not None and to_s <= from_s:
        raise Conflict("invalid_interval", "El final debe ser posterior al inicio", 422)
    run = store.get(id)
    summary = run["result"]
    return {
        "experiment_id": id,
        "observed_at": run["updated_at"],
        "source": "persisted replay summary",
        "ready": summary is not None,
        "valid_replay": bool(summary and summary.get("valid_replay")),
        "reason": None
        if summary
        else (
            "Ejecución terminada sin resumen de ventanas; "
            "consulta el motivo y las peticiones conservadas"
            if run["state"] in TERMINAL
            else "Esperando cierre y resolución de las peticiones; "
            "no se agregan solo las completadas"
        ),
        "items": [
            w
            for w in (summary or {}).get("windows", [])
            if w["end_offset_s"] > from_s and (to_s is None or w["start_offset_s"] < to_s)
        ],
    }
