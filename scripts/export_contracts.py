"""Export implemented HTTP routes and planned domain schemas without starting services."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from pydantic.json_schema import models_json_schema  # noqa: E402
from twin.api import app  # noqa: E402
from twin.contracts import DOMAIN_CONTRACTS  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
schema = app.openapi()
_, domain = models_json_schema(
    [(model, "validation") for model in DOMAIN_CONTRACTS],
    ref_template="#/components/schemas/{model}",
)
for name, definition in domain["$defs"].items():
    definition["x-implementation"] = (
        "implemented" if name in {"Operation", "OperationState"} else "planned-domain-contract"
    )
    schema["components"]["schemas"][name] = definition
payload = json.dumps(schema, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
path = ROOT / "contracts/openapi.json"
if args.check:
    if not path.exists() or path.read_text() != payload:
        raise SystemExit("Contract drift: run scripts/export_contracts.py and pnpm contracts")
    print("OpenAPI matches Python contracts")
else:
    path.write_text(payload)
    print("Exported contracts/openapi.json")
