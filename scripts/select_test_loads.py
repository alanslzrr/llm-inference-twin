"""Choose the reserved test intervals with the tuning rule; reads arrivals and lengths only."""

import argparse
import bisect
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "backend"))
from twin.calibration_model import domain, outside  # noqa: E402
from twin.campaign import planned_windows  # noqa: E402
from twin.replay import load_prepared  # noqa: E402
from twin.traces import exclusion, rows, sha256, utc_us  # noqa: E402

KEYS = ("arrival_rate", "input_tokens_per_second", "output_tokens_per_second")
LENGTHS = [x / 2 for x in range(5, 21)]  # source seconds per 600 s window
ORDER = ("high-low", "high", "medium", "low")  # scarcest condition picks first
MINIMUM_SENDS = 105
MAXIMUM_DISTANCE = 0.15


def calibration_targets(prepared, protocol):
    """Planned features of each calibration condition, as the campaign reviewed them."""
    targets = {}
    for regime in ORDER:
        directory = prepared / f"calibration-{regime}"
        manifest = json.loads((directory / "manifest.json").read_text())
        _, records = load_prepared(
            directory,
            ROOT / "config/inference-selection.json",
            manifest["artifacts"]["exclusions.jsonl"]["sha256"],
        )
        windows = planned_windows(records, manifest["duration_ns"], protocol)
        targets[regime] = [{k: w["features"][k] for k in KEYS} for w in windows]
    return targets


class Day:
    """Prefix sums over one test day, so any interval's planned features cost O(log n)."""

    def __init__(self, start, rows):
        self.start, self.times = start, [t for t, _, _ in rows]
        self.inputs, self.outputs = [0], [0]
        for _, i, o in rows:
            self.inputs.append(self.inputs[-1] + i)
            self.outputs.append(self.outputs[-1] + o)

    def window(self, start_s, length_s, width):
        a = self.start + int(start_s * 1e6)
        left = bisect.bisect_left(self.times, a)
        right = bisect.bisect_left(self.times, a + int(length_s * 1e6))
        return right - left, {
            "arrival_rate": (right - left) / width,
            "input_tokens_per_second": (self.inputs[right] - self.inputs[left]) / width,
            "output_tokens_per_second": (self.outputs[right] - self.outputs[left]) / width,
        }


def search(day, targets, bounds, scales, width):
    """Closest non-overlapping intervals of the day, one per calibration condition."""

    def fits(start, length, target):
        sends, f = day.window(start, length, width)
        if sends < MINIMUM_SENDS or outside(f, bounds, scales, 0):
            return None
        d = max(abs(f[k] - target[k]) / scales[k] for k in KEYS)
        return d if d <= MAXIMUM_DISTANCE else None

    chosen, used = {}, []
    for regime in ORDER:
        target, best = targets[regime], None
        for start in range(86_400 - 20):
            for first in LENGTHS:
                d1 = fits(start, first, target[0])
                if d1 is None:
                    continue
                for second in LENGTHS if regime == "high-low" else [first]:
                    if any(start < e and start + first + second > s for s, e in used):
                        continue
                    d2 = fits(start + first, second, target[1])
                    if d2 is not None and (best is None or max(d1, d2) < best[0]):
                        best = (max(d1, d2), start, first, second)
        if best is None:
            raise ValueError(f"No test interval matches calibration-{regime}")
        chosen[regime] = best
        used.append((best[1], best[1] + best[2] + best[3]))
    return chosen


def iso(us):
    seconds, micros = divmod(us, 1_000_000)
    stamp = datetime.fromtimestamp(seconds, UTC).strftime("%Y-%m-%dT%H:%M:%S")
    return f"{stamp}.{micros:06d}Z" if micros else f"{stamp}Z"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepared", type=Path, default=ROOT / "data/prepared/azure-cp08")
    parser.add_argument(
        "--source-dir", type=Path, default=ROOT / "data/raw/azure-conversation-2024"
    )
    parser.add_argument("--output", type=Path, default=ROOT / "config/test-loads.json")
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError("The test plan is fixed once written")
    calibration_plan = json.loads((ROOT / "config/campaign-loads-v1.json").read_text())
    protocol = json.loads((ROOT / "config/campaign-protocol-v1.json").read_text())
    source = json.loads((ROOT / "config/azure-trace-source.json").read_text())
    csv_path = args.source_dir / source["files"][0]["name"]
    if sha256(csv_path) != source["files"][0]["sha256"]:
        raise ValueError("Pinned source verification failed")
    width = protocol["window_seconds"]
    targets = calibration_targets(args.prepared, protocol)
    bounds, scales = domain([w for ws in targets.values() for w in ws])
    test = next(p for p in calibration_plan["partitions"] if p["name"] == "test")
    days = [utc_us(test["start"]), utc_us(test["start"]) + 86_400_000_000]
    eligible = {day: [] for day in days}
    for _, _, timestamp, inputs, outputs in rows(csv_path):
        if timestamp >= days[-1] + 86_400_000_000:
            break
        day = next((d for d in days if d <= timestamp < d + 86_400_000_000), None)
        if day and not exclusion(inputs, outputs, calibration_plan["max_model_len"]):
            eligible[day].append((timestamp, inputs, outputs))
    loads = []
    for number, day in enumerate(days, 1):
        chosen = search(Day(day, eligible.pop(day)), targets, bounds, scales, width)
        for regime in reversed(ORDER):
            d, start, first, second = chosen[regime]
            a = day + start * 1_000_000
            middle = a + int(first * 1e6)
            b = middle + int(second * 1e6)
            load = {
                "name": f"test-day{number}-{regime}",
                "partition": "test",
                "start": iso(a),
                "end": iso(b),
                "time_scale": (first + second) / (2 * width),
            }
            if regime == "high-low":
                load["segments"] = [
                    {"start": iso(a), "end": iso(middle), "time_scale": first / width},
                    {"start": iso(middle), "end": iso(b), "time_scale": second / width},
                ]
            loads.append(load)
            print(f"{load['name']}: distance {d:.3f}, source {first}/{second} s")
    plan = calibration_plan | {
        "purpose": "CP-11 reserved test; intervals chosen by planned load only, as tuning was",
        "selection": {
            "rule": "Each whole test day; closest planned features to each calibration condition "
            "(L-infinity over calibration scales), both windows inside calibration planned bounds",
            "minimum_sends_per_window": MINIMUM_SENDS,
            "maximum_distance": MAXIMUM_DISTANCE,
            "source_seconds_grid": LENGTHS,
        },
        "loads": loads,
    }
    args.output.write_text(json.dumps(plan, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
