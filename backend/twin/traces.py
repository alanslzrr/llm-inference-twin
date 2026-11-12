"""Streaming Azure validation and load summaries; no inference is performed here."""

import csv
import hashlib
import math
import re
from bisect import bisect_left
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from twin.load_timing import timeline

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)

COLUMNS = ["TIMESTAMP", "ContextTokens", "GeneratedTokens"]
TOKEN_BOUNDS = [0, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768]


def utc_us(value):
    timestamp = datetime.fromisoformat(value)
    if timestamp.tzinfo is None or timestamp.utcoffset().total_seconds() != 0:
        raise ValueError("Timestamp must explicitly use UTC")
    delta = timestamp - EPOCH
    return (delta.days * 86400 + delta.seconds) * 1_000_000 + delta.microseconds


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def rows(path):
    """Strict schema, UTC, nonnegative integers, nondecreasing time; retain ties."""
    previous = None
    with Path(path).open(newline="", encoding="utf-8-sig") as stream:
        reader = csv.reader(stream)
        if next(reader, None) != COLUMNS:
            raise ValueError("Unexpected Azure CSV schema")
        for number, row in enumerate(reader, 1):
            try:
                if len(row) != 3 or not all(re.fullmatch(r"[0-9]+", v) for v in row[1:]):
                    raise ValueError("Expected timestamp and two nonnegative integer lengths")
                timestamp = utc_us(row[0])
                if previous is not None and timestamp < previous:
                    raise ValueError("Timestamps are not in nondecreasing order")
                previous = timestamp
                yield number, row[0], timestamp, int(row[1]), int(row[2])
            except (ValueError, OverflowError) as exc:
                raise ValueError(f"Source row {number}: {exc}") from exc


def exclusion(input_tokens, output_tokens, context):
    if input_tokens == 0:
        return "zero_input"
    if output_tokens == 0:
        return "zero_output"
    if input_tokens + output_tokens > context:
        return "over_context"
    return None


@dataclass
class Rates:
    duration_us: int
    width_us: int
    current: int = 0
    count: int = 0
    frequencies: Counter = field(default_factory=Counter)
    peak: int = 0

    def add(self, offset_us):
        bucket = offset_us // self.width_us
        if bucket != self.current:
            self.frequencies[self.count] += 1
            self.frequencies[0] += bucket - self.current - 1
            self.current, self.count = bucket, 0
        self.count += 1
        self.peak = max(self.peak, self.count)

    def summary(self):
        buckets = math.ceil(self.duration_us / self.width_us)
        counts = self.frequencies.copy()
        counts[self.count] += 1
        counts[0] += buckets - self.current - 1
        rank = math.ceil(0.95 * buckets)
        accumulated = 0
        p95 = 0
        for count, frequency in sorted(counts.items()):
            accumulated += frequency
            if accumulated >= rank:
                p95 = count
                break
        return {
            "width_seconds": self.width_us / 1e6,
            "buckets": buckets,
            "peak_requests": self.peak,
            "p95_requests": p95,
            "includes_empty_buckets": True,
        }


@dataclass
class Stats:
    start: int
    end: int
    count: int = 0
    input_sum: int = 0
    output_sum: int = 0
    input_max: int = 0
    output_max: int = 0
    input_bins: list = field(default_factory=lambda: [0] * (len(TOKEN_BOUNDS) + 1))
    output_bins: list = field(default_factory=lambda: [0] * (len(TOKEN_BOUNDS) + 1))
    first: int | None = None
    last: int | None = None
    ties: int = 0

    def __post_init__(self):
        if self.end <= self.start:
            raise ValueError("Interval must have positive duration")
        self.rates = [Rates(self.end - self.start, width * 1_000_000) for width in (1, 300)]

    def add(self, timestamp, input_tokens, output_tokens):
        if not self.start <= timestamp < self.end:
            raise ValueError("Row outside declared source period")
        self.count += 1
        self.input_sum += input_tokens
        self.output_sum += output_tokens
        self.input_max = max(self.input_max, input_tokens)
        self.output_max = max(self.output_max, output_tokens)
        self.input_bins[bisect_left(TOKEN_BOUNDS, input_tokens)] += 1
        self.output_bins[bisect_left(TOKEN_BOUNDS, output_tokens)] += 1
        self.ties += timestamp == self.last
        self.first = timestamp if self.first is None else self.first
        self.last = timestamp
        for rates in self.rates:
            rates.add(timestamp - self.start)

    def summary(self):
        duration = (self.end - self.start) / 1e6
        return {
            "requests": self.count,
            "duration_seconds": duration,
            "requests_per_second": self.count / duration,
            "input_tokens": self.input_sum,
            "output_tokens": self.output_sum,
            "mean_input_tokens": self.input_sum / self.count if self.count else None,
            "mean_output_tokens": self.output_sum / self.count if self.count else None,
            "max_input_tokens": self.input_max,
            "max_output_tokens": self.output_max,
            "input_histogram": self.input_bins,
            "output_histogram": self.output_bins,
            "first_timestamp_us": self.first,
            "last_timestamp_us": self.last,
            "equal_timestamp_pairs": self.ties,
            "arrival_buckets": [r.summary() for r in self.rates],
        }


class Population:
    def __init__(self, start, end):
        self.groups = {name: Stats(start, end) for name in ("original", "eligible", "excluded")}
        self.reasons = Counter()

    def add(self, timestamp, input_tokens, output_tokens, reason):
        self.groups["original"].add(timestamp, input_tokens, output_tokens)
        self.groups["excluded" if reason else "eligible"].add(
            timestamp, input_tokens, output_tokens
        )
        if reason:
            self.reasons[reason] += 1

    def summary(self):
        result = {name: group.summary() for name, group in self.groups.items()}
        total = result["original"]["requests"]
        result["excluded_fraction"] = result["excluded"]["requests"] / total if total else None
        result["exclusion_reasons"] = dict(sorted(self.reasons.items()))
        return result


def validate_plan(plan):
    start, end = utc_us(plan["source_start"]), utc_us(plan["source_end"])
    context = plan["max_model_len"]
    if type(context) is not int or context <= 0 or end <= start:
        raise ValueError("Invalid context or source interval")
    seed = plan["seed"]
    if type(seed) is not int or not 0 <= seed <= 2**32 - 1:
        raise ValueError("Invalid seed")
    previous = start
    partitions = {}
    for item in plan["partitions"]:
        a, b = utc_us(item["start"]), utc_us(item["end"])
        if a != previous or not a < b <= end or item["name"] in partitions:
            raise ValueError("Partitions must cover source chronologically without overlap or gaps")
        partitions[item["name"]] = (a, b)
        previous = b
    if previous != end or list(partitions) != ["calibration", "tuning", "test"]:
        raise ValueError("Expected calibration, tuning, test chronological partitions")
    limits = plan["limits"]
    for key in ("max_requests_per_load", "max_duration_seconds"):
        if type(limits[key]) is not int or limits[key] <= 0:
            raise ValueError("Limits must be positive integers")
    names, loads = set(), []
    for item in plan["loads"]:
        name = item["name"]
        if not re.fullmatch(r"[a-z0-9-]{1,80}", name) or name in names:
            raise ValueError("Invalid or duplicate load name")
        names.add(name)
        timeline(item)
        a, b = utc_us(item["start"]), utc_us(item["end"])
        left, right = partitions[item["partition"]]
        scale = Decimal(str(item["time_scale"]))
        if not scale.is_finite() or scale <= 0 or not left <= a < b <= right:
            raise ValueError("Invalid scale or load interval")
        duration_ns = int((Decimal((b - a) * 1000) / scale).to_integral_value(ROUND_HALF_UP))
        if duration_ns <= 0 or duration_ns > limits["max_duration_seconds"] * 1_000_000_000:
            raise ValueError("Transformed duration exceeds limit or rounds to zero")
        if any(a < old[2] and old[1] < b for old in loads):
            raise ValueError("Selected intervals must not overlap")
        loads.append((item, a, b, scale, duration_ns))
    if not loads:
        raise ValueError("At least one load is required")
    return partitions, loads
