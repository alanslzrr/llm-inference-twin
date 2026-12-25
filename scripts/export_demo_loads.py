"""Write the calibration loads and their measurements for the browser simulator in demo/."""

import argparse
import json
import re
import sys
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))
from twin.load_timing import offset_ns  # noqa: E402
from twin.traces import exclusion, rows, utc_us  # noqa: E402

PLAN = ROOT / "config/campaign-loads-v1.json"
REFERENCE = ROOT / "config/calibration-reference.json"
PROTOCOL = ROOT / "config/campaign-protocol-v1.json"
MEASURED = ROOT / "docs/desarrollo/campana-y-calibracion.md"
OUTPUT = ROOT / "demo/loads.json"

# Fitted values published in MEASURED; the frozen reference stays outside Git.
PARAMETERS = {
    "serial": {"step_seconds": 0.02, "prefill_seconds_per_token": 0.0021},
    "concurrent": {"step_seconds": 0.01, "prefill_seconds_per_token": 0.0024},
}
ROW = re.compile(
    r"^\| (low|medium|high|high-low) \| ([\d,]+) s, ([\d,]+) s \| ([\d,]+) s, ([\d,]+) s \|$",
    re.MULTILINE,
)


def measurements(text):
    """P95 TTFT in seconds per window, first repetition of the calibration campaign."""
    found = {}
    for regime, *values in ROW.findall(text):
        numbers = [float(v.replace(",", ".")) for v in values]
        found[regime] = {"serial": numbers[:2], "concurrent": numbers[2:]}
    if list(found) != ["low", "medium", "high", "high-low"]:
        raise ValueError("Unexpected table of measurements")
    return found


def requests(csv_path, specs, context):
    """Eligible requests of each load as [arrival seconds, input tokens, output tokens]."""
    intervals = {name: (utc_us(s["start"]), utc_us(s["end"])) for name, s in specs.items()}
    last = max(end for _, end in intervals.values())
    found = {name: [] for name in specs}
    for _, _, timestamp, inputs, outputs in rows(csv_path):
        if timestamp >= last:
            return found
        if exclusion(inputs, outputs, context):
            continue
        for name, (start, end) in intervals.items():
            if start <= timestamp < end:
                arrival = round(offset_ns(timestamp, specs[name]) / 1e9, 4)
                found[name].append([arrival, inputs, outputs])
    raise ValueError("The trace ends before the last calibration load")


def export(csv_path):
    plan, reference, protocol = (json.loads(p.read_text()) for p in (PLAN, REFERENCE, PROTOCOL))
    specs = {
        item["name"].removeprefix("calibration-"): item
        for item in plan["loads"]
        if item["name"].startswith("calibration-")
    }
    measured = measurements(MEASURED.read_text())
    traces = requests(csv_path, specs, plan["max_model_len"])
    return {
        "attribution": "Azure LLM inference trace 2024, CC BY 4.0, excluding requests over "
        "2,048 tokens and with stretched arrival times",
        "window_seconds": protocol["window_seconds"],
        "minimum_window_samples": protocol["minimum_window_samples"],
        "domain_margin_fraction": protocol["domain_margin_fraction"],
        "tolerance": protocol["error_limits"]["p95_ttft_ms"],
        "token_budget": reference["max_num_batched_tokens"],
        "profiles": {
            name: {"sequences": reference["max_num_seqs"][name], **PARAMETERS[name]}
            for name in protocol["profiles"]
        },
        "loads": {
            name: {"requests": traces[name], "measured_p95_ttft_seconds": measured[name]}
            for name in specs
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path, help="AzureLLMInferenceTrace_conv_1week.csv")
    value = export(parser.parse_args().trace)
    OUTPUT.write_text(json.dumps(value, separators=(",", ":")) + "\n")
    print(f"{OUTPUT.relative_to(ROOT)}: {OUTPUT.stat().st_size} bytes")
