"""Continuous piecewise trace dilation; exclusions never compress the timeline."""

from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal


def micros(value):
    stamp = datetime.fromisoformat(value)
    if stamp.tzinfo is None or stamp.utcoffset().total_seconds() != 0:
        raise ValueError("Timeline requires UTC timestamps")
    delta = stamp - datetime(1970, 1, 1, tzinfo=UTC)
    return (delta.days * 86400 + delta.seconds) * 1_000_000 + delta.microseconds


def scaled_ns(delta_us, scale):
    scale = Decimal(str(scale))
    if not scale.is_finite() or scale <= 0:
        raise ValueError("Timeline scale must be positive and finite")
    return int((Decimal(delta_us * 1000) / scale).to_integral_value(ROUND_HALF_UP))


def timeline(spec):
    start, end = micros(spec["start"]), micros(spec["end"])
    segments = spec.get("segments", [spec])
    previous, offset, result = start, 0, []
    if not segments:
        raise ValueError("Timeline requires segments")
    for segment in segments:
        a, b = micros(segment["start"]), micros(segment["end"])
        if a != previous or not a < b <= end:
            raise ValueError("Timeline must cover the source interval without gaps or overlap")
        duration = scaled_ns(b - a, segment["time_scale"])
        if duration <= 0:
            raise ValueError("Timeline segment rounds to zero")
        result.append((a, b, offset, segment["time_scale"]))
        previous, offset = b, offset + duration
    if previous != end or offset != scaled_ns(end - start, spec["time_scale"]):
        raise ValueError("Timeline duration differs from the equivalent whole-interval scale")
    return result, offset


def offset_ns(timestamp_us, spec):
    segments, _ = timeline(spec)
    for a, b, offset, scale in segments:
        if a <= timestamp_us < b:
            return offset + scaled_ns(timestamp_us - a, scale)
    raise ValueError("Timestamp outside timeline")
