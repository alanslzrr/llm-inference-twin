"""Draw the README figure from the fidelity table published for the reserved test."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/desarrollo/test-final-y-aceptacion.md"
PROTOCOL = ROOT / "config/test-protocol.json"
OUTPUT = ROOT / "docs/assets/test-p95-error.svg"

MODES = {"Oráculo": "Known load", "Causal": "Causal forecast", "Persistencia": "Persistence"}
PROFILES = {"serial": "#257de0", "concurrent": "#f47230"}
ROW = re.compile(
    r"^\| `(?P<profile>\w+)` \| (?P<mode>\w+) \| (?P<predicted>\d+) / (?P<planned>\d+) "
    r"\| [\d,]+ % \| [\d,]+ % / (?P<maximum>[\d,]+) % \|",
    re.MULTILINE,
)

LEFT, RIGHT, WIDTH, HEIGHT = 200, 770, 840, 424
TOP, BAR, GROUP = 122, 20, 80
AXIS_MAXIMUM = 120
INK, MUTED, GRID = "#191919", "#666666", "#e6e6e6"


def read_rows(text):
    rows = {
        (row["mode"], row["profile"]): (
            float(row["maximum"].replace(",", ".")),
            f"{row['predicted']}/{row['planned']}",
        )
        for row in ROW.finditer(text)
    }
    expected = {(mode, profile) for mode in MODES for profile in PROFILES}
    if set(rows) != expected:
        raise ValueError(f"Unexpected fidelity table: {sorted(set(rows) ^ expected)}")
    return rows


def x(percent):
    return LEFT + (RIGHT - LEFT) * percent / AXIS_MAXIMUM


def text(left, top, content, size=13, fill=MUTED, anchor="start", weight=400):
    return (
        f'<text x="{left:g}" y="{top:g}" font-size="{size}" font-weight="{weight}" '
        f'fill="{fill}" text-anchor="{anchor}">{content}</text>'
    )


def bar(value, top, color):
    # Square at the baseline, 4 px corners at the data end.
    end = x(value)
    return (
        f'<path d="M{LEFT} {top}H{end - 4:.1f}a4 4 0 0 1 4 4V{top + BAR - 4}'
        f'a4 4 0 0 1 -4 4H{LEFT}z" fill="{color}"/>'
    )


def render(rows, limit):
    bottom = TOP + GROUP * len(MODES)
    summary = "; ".join(
        f"{MODES[mode]}, {profile}: {rows[mode, profile][0]:g} %"
        for mode in MODES
        for profile in PROFILES
    )
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" '
        f'width="{WIDTH}" height="{HEIGHT}" role="img" aria-labelledby="title summary" '
        'font-family="Inter, system-ui, Helvetica, Arial, sans-serif">',
        '<title id="title">Maximum relative error of the predicted P95 TTFT, reserved test</title>',
        f'<desc id="summary">{summary}. Acceptance limit: {limit:g} %.</desc>',
        f'<rect width="{WIDTH}" height="{HEIGHT}" fill="#ffffff"/>',
        text(24, 34, "Maximum error of the predicted P95 TTFT", 17, INK, weight=600),
        text(24, 56, "Relative error, worst predicted 600 s window of the test. Lower is better."),
    ]
    legend = 24
    for profile, color in PROFILES.items():
        parts.append(f'<rect x="{legend}" y="73" width="12" height="12" rx="3" fill="{color}"/>')
        parts.append(text(legend + 18, 84, profile, fill=INK))
        legend += 80
    for tick in range(0, AXIS_MAXIMUM + 1, 20):
        parts.append(f'<path d="M{x(tick):g} {TOP}V{bottom}" stroke="{GRID}"/>')
        parts.append(text(x(tick), bottom + 20, f"{tick} %", 12, anchor="middle"))
    for group, (mode, label) in enumerate(MODES.items()):
        top = TOP + GROUP * group + (GROUP - 2 * BAR - 2) // 2
        windows = " · ".join(rows[mode, profile][1] for profile in PROFILES)
        parts.append(text(LEFT - 14, top + 18, label, 14, INK, "end", 600))
        parts.append(text(LEFT - 14, top + 36, f"{windows} windows", 12, anchor="end"))
        for index, (profile, color) in enumerate(PROFILES.items()):
            value = rows[mode, profile][0]
            row = top + index * (BAR + 2)
            parts.append(bar(value, row, color))
            # Clear of the limit line when the bar ends just before it.
            left = x(limit if value < limit else value) + 8
            parts.append(text(left, row + 15, f"{value:.1f} %", 13, INK, weight=600))
    parts.append(
        f'<path d="M{x(limit):g} {TOP - 8}V{bottom}" stroke="{MUTED}" stroke-width="1.5" '
        'stroke-dasharray="6 4"/>'
    )
    parts.append(text(x(limit), TOP - 14, f"Acceptance limit: {limit:g} %", 12, INK, "middle"))
    parts.append(text(24, HEIGHT - 14, "Windows: predicted/planned, serial · concurrent.", 12))
    return "\n".join([*parts, "</svg>"]) + "\n"


def figure():
    limit = json.loads(PROTOCOL.read_text())["error_limits"]["p95_ttft_ms"] * 100
    return render(read_rows(SOURCE.read_text()), limit)


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(figure())
    print(OUTPUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
