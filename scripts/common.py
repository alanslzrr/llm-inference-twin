import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSIONS = json.loads((ROOT / "config/runtime-versions.json").read_text())
PROMETHEUS = ROOT / ".local/tools" / f"prometheus-{VERSIONS['prometheus']['version']}.darwin-arm64"


def read_environment() -> dict[str, str]:
    path = ROOT / ".env"
    if not path.exists():
        raise RuntimeError("Run python3 scripts/setup.py first")
    # Deliberately plain KEY=VALUE, no shell execution or variable expansion.
    result = {}
    for line in path.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator:
            raise RuntimeError("Invalid .env line; expected KEY=VALUE")
        result[key.strip()] = value.strip()
    token = result.get("TWIN_INTERNAL_TOKEN", "")
    if len(token) < 32 or not token.isascii():
        raise RuntimeError("TWIN_INTERNAL_TOKEN requires at least 32 ASCII characters")
    if result.get("TWIN_BACKEND_URL") != "http://127.0.0.1:8001":
        raise RuntimeError("CP-01 uses fixed loopback backend port 8001")
    return result
