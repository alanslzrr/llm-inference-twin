import json
import shutil
import subprocess

import pytest
from common import ROOT
from twin.calibration_model import simulate, window_values
from twin.scenarios import scaled

DEMO = ROOT / "demo"
SCRIPT = """
import { readFileSync } from "node:fs";
import { scale, simulate } from "./simulator.js";
const data = JSON.parse(readFileSync("loads.json", "utf8")), result = {};
for (const [name, load] of Object.entries(data.loads)) {
  for (const [key, profile] of Object.entries(data.profiles)) {
    for (const factor of [null, 0.8, 1.6]) {
      const width = data.window_seconds;
      const requests = factor ? scale(load.requests, factor, width) : load.requests;
      const simulated = simulate(requests, profile, data.token_budget);
      result[`${name}/${key}/${factor}`] = simulated.map((r) => [r.first, r.finish]);
    }
  }
}
console.log(JSON.stringify(result));
"""


@pytest.fixture(scope="module")
def data():
    return json.loads((DEMO / "loads.json").read_text())


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
def test_the_browser_simulator_matches_the_python_one(data):
    command = ["node", "--input-type=module", "-e", SCRIPT]
    output = subprocess.run(command, cwd=DEMO, check=True, capture_output=True, text=True).stdout
    results = json.loads(output)
    assert len(results) == 24
    width = data["window_seconds"]
    for key, browser in results.items():
        name, profile, factor = key.split("/")
        requests = data["loads"][name]["requests"]
        if factor != "null":
            changed = scaled(requests, float(factor), 0, width)
            requests = [r for r in changed if r[0] < width]
        params = data["profiles"][profile]
        expected = simulate(requests, params["sequences"], params, data["token_budget"])
        assert len(browser) == len(expected)
        for ours, theirs in zip(browser, expected, strict=True):
            assert ours == pytest.approx(theirs, abs=1e-6)


def test_the_simulation_stays_within_the_error_limit_on_every_measured_window(data):
    for load in data["loads"].values():
        for profile, params in data["profiles"].items():
            simulated = simulate(
                load["requests"], params["sequences"], params, data["token_budget"]
            )
            for index, measured in enumerate(load["measured_p95_ttft_seconds"][profile]):
                values = window_values(load["requests"], simulated, index, data["window_seconds"])
                error = abs(values["p95_ttft_ms"] / 1000 / measured - 1)
                assert error <= data["tolerance"]
