# LLM Inference Twin

[![CI](https://github.com/alanslzrr/llm-inference-twin/actions/workflows/ci.yml/badge.svg)](https://github.com/alanslzrr/llm-inference-twin/actions/workflows/ci.yml)

**Know what a configuration change will do to a language model service before you apply it.**

[Live simulator](https://alanslzrr.github.io/llm-inference-twin/) · [Project presentation](https://alansalazar.com/projects/llm-inference-twin/1)

LLM Inference Twin comes from the need to adjust a service that cannot be changed without interrupting it. Its main value is to replace trial and error with a prediction: it estimates how the response time would change, and only then does an operator decide whether the interruption is worth it.

The project is a digital twin of a local LLM inference service. It replays the public Azure LLM inference traces against Qwen3-8B (4-bit) on vLLM-Metal, predicts the P95 time to first token (TTFT) under two engine configurations, and lets an authorised operator apply the change and compare the outcome with the prediction.

**Problem.** The number of sequences the engine serves at once is a start-up parameter. Changing it means draining the queue and restarting, about 51 s without admitting requests. The twin estimates the effect before the service is touched.

**Result.** On a reserved test split, with the request schedule known in advance, the maximum error of the predicted P95 TTFT is 8.3 % for the `serial` profile and 10.2 % for `concurrent`, within the 15 % acceptance limit. The live causal forecast, which only sees past traffic, **does not meet that limit**: its maximum error is 88.7 % and 105.4 %. The service itself never reached its 800 ms objective in the test.

![Flow view replaying a recorded run: five requests wait in the queue while the serial profile serves one](docs/entrega/galeria/04-flujo.png)

*Flow view replaying a recorded run with the `serial` profile: one request in the engine, five waiting, P95 TTFT of 22 s over the last 30 s. The interface is in Spanish.*

## Live simulator

<a href="https://alanslzrr.github.io/llm-inference-twin/"><picture><source media="(prefers-color-scheme: dark)" srcset="demo/preview-dark.gif"><img src="demo/preview-light.gif" width="640" alt="One minute of a recorded load with both profiles. Up to nine requests wait with one sequence, and fewer with four."></picture></a>

The [live simulator](https://alanslzrr.github.io/llm-inference-twin/) runs the calibrated twin in the browser. It replays ten minutes of the queue with both profiles, changes the arrival rate and applies the same abstention and recommendation rules as the application. On the 16 windows of the calibration campaign, its P95 TTFT differs from the measured one by 3.1 % in the median and 8.9 % at most.

The page is in [`demo/`](demo/). [`export_demo_loads.py`](scripts/export_demo_loads.py) writes its loads from the trace, and [a test](backend/tests/test_demo_page.py) checks that the JavaScript simulator gives the same results as the Python one. The queues are drawn with [three.js](https://threejs.org).

## Results

The twin was calibrated on 12 May 2024 traffic, checked on 16 May and then frozen. The test replayed traffic from 17 and 18 May once: 16 paired runs (eight loads, both profiles) and 2 live runs, measured on a MacBook Pro M4 Pro with 24 GB. The acceptance criterion, fixed beforehand, requires coverage of at least 80 %, a maximum P95 TTFT error of 15 % and a maximum throughput error of 10 %.

![Maximum error of the predicted P95 TTFT by mode and profile, against the 15 % limit](docs/assets/test-p95-error.svg)

| Mode | Profile | Windows predicted | Coverage | P95 TTFT error, median / max | Throughput error, max | Criterion |
|---|---|---:|---:|---:|---:|---|
| Known load | `serial` | 14 / 16 | 87.5 % | 3.6 % / 8.3 % | 0.9 % | Met |
| Known load | `concurrent` | 15 / 16 | 93.8 % | 3.8 % / 10.2 % | 1.6 % | Met |
| Causal forecast | `serial` | 6 / 8 | 75.0 % | 41.6 % / 88.7 % | 62.4 % | **Not met** |
| Causal forecast | `concurrent` | 7 / 8 | 87.5 % | 20.9 % / 105.4 % | 62.4 % | **Not met** |
| Persistence baseline | `serial` | 3 / 8 | 37.5 % | 28.7 % / 105.8 % | 61.5 % | **Not met** |
| Persistence baseline | `concurrent` | 3 / 8 | 37.5 % | 20.4 % / 87.4 % | 61.5 % | **Not met** |

- **Known load** simulates the actual schedule of requests. It measures how well the twin models the service, not its ability to anticipate traffic.
- **Causal forecast** repeats the previous 600 s window at each boundary. Its error rises when the load level changes between windows. Its median error is not lower than that of persistence, although the two cover different windows.
- **Persistence** reuses the last observed values and lacked enough past data in five of eight windows.

**No test window met the 800 ms objective.** The median P95 TTFT was 14.24 s with `serial` and 9.69 s with `concurrent`. The twin produced 0 false passes, but this carries little weight: a predictor that always answered "not met" would have scored the same.

**Live switching did not pay off.** Over the paired test windows, each policy gives:

| Policy | P95 TTFT, mean / max | Changes | Time without admissions |
|---|---:|---:|---:|
| Fixed `concurrent` | 9.89 s / 12.54 s | 0 | 0.0 s |
| Reactive rule | 12.78 s / 22.29 s | 8 | 406.9 s |
| Twin, causal forecast | 13.23 s / 22.29 s | 6 | 305.2 s |
| Fixed `serial` | 14.59 s / 22.29 s | 0 | 0.0 s |

`concurrent` was better in every measured regime, so running it permanently beats starting from `serial` and switching. What the test supports is the use of the twin to compare configurations under a known load.

Source: [final test and acceptance](docs/desarrollo/test-final-y-aceptacion.md) and [test protocol](config/test-protocol.json). The figure is generated from that document by [plot_test_errors.py](scripts/plot_test_errors.py).

## How it works

```mermaid
flowchart LR
    Operator([Operator]) --> Web
    Trace[(Azure trace<br/>arrivals and lengths)] --> Worker
    subgraph App["Application"]
        Web["Next.js<br/>interface, session, permissions"] --> API["FastAPI<br/>queries and commands"]
        API --> Coordinator["Persistent coordinator<br/>SQLite"]
        API --> Twin["Twin<br/>scheduler simulator"]
        Coordinator --> Worker["Experiment worker<br/>replay and profile change"]
        Worker -->|"forecast at each<br/>window boundary"| Twin
    end
    subgraph Asset["Observed service"]
        Engine["vLLM-Metal / MLX<br/>Qwen3-8B 4-bit"]
    end
    Worker -->|"start, load, restart"| Engine
    API -->|observe| Engine
    Prometheus -->|scrape| Engine
    Prometheus -->|scrape| API
```

1. **Replay.** The worker sends requests at the times and lengths of the trace without waiting for earlier responses, and records every event. Runs with late or missing requests, or with engine counters that do not match, are marked invalid.
2. **Simulate.** The twin reproduces the scheduler step by step: each running sequence produces one token and the rest of the 512-token budget goes to prefill in arrival order. Two parameters are fitted per profile: the time per step and the time per prefill token.
3. **Abstain.** Outside the calibrated range of arrivals, tokens or pending requests, the twin gives no estimate and reports the reason; the scenario simulator also names the variables that are out of range.
4. **Decide and verify.** The operator confirms a recommendation. The worker pauses arrivals, drains the queue, restarts the engine, checks the arguments it declares and resumes. The next complete window is compared with the prediction.

The profiles differ only in `max_num_seqs`: 1 for `serial` and 4 for `concurrent`.

## Interface

| Scenario simulator | Forecast and authorisation of a change |
|---|---|
| ![Scenario with 40 % more arrivals and the recommended profile](docs/entrega/galeria/06-gemelo.png) | ![Forecast for the next window with the confirmation of the profile change](docs/evaluacion/capturas/03-prevision-y-autorizacion.png) |
| **Measured results by window** | **Audit log of a profile change** |
| ![TTFT per request, P95 per window and evaluation status](docs/entrega/galeria/02-resumen.png) | ![Activity log with the forecast, request, drain, restart and verification](docs/entrega/galeria/08-actividad.png) |

The captures come from real runs. The [gallery](docs/entrega/galeria.md) describes every section.

## Quick start

Required versions: Python 3.12.5, uv 0.11.13, Node 24.21.0 and pnpm 10.30.3.

### Checks, on macOS or Linux

```sh
uv sync --locked
pnpm --dir web install --frozen-lockfile
uv run --locked python scripts/check.py
pnpm --dir web exec playwright install chromium  # add --with-deps on Linux
pnpm --dir web test:e2e
```

`check.py` runs lint, tests, contract checks, type checks and the production build that the end-to-end suite then uses. That suite works on simulated data; the `*.native.ts` files need the engine and are run separately. [CI](.github/workflows/ci.yml) runs both commands on Ubuntu.

### Application, on Apple Silicon

After the steps above, on macOS 15 or later:

```sh
python3 scripts/setup.py
pnpm --dir web auth migrate
pnpm --dir web auth create operador@twin.local "Operador"
python3 scripts/stack.py
```

The application opens at `http://127.0.0.1:3000`; the initial credentials are in `.local/operator-initial.txt`. It starts without experiments: the measured state is not in Git. To run experiments, install the engine, the weights (4.6 GB) and the trace (1.1 GB):

```sh
python3 scripts/setup_inference.py
uv run --locked python scripts/download_models.py qwen3-8b
uv run --locked python scripts/download_trace.py
uv run --locked python scripts/prepare_traces.py --output data/prepared/azure-conversation-cp04-v1
```

The scenario simulator stays disabled until a [calibration campaign](docs/desarrollo/campana-y-calibracion.md#comandos) has been run and frozen.

### Read-only deployment, with Docker

`compose.yaml` serves recorded results without the engine and rejects any command that would start it. It needs a state archive created by `scripts/backup_state.py` on a native installation. The archive with the measurements shown here is not published. The steps are in [reproduction and delivery](docs/entrega/reproduccion-y-entrega.md#despliegue-de-consulta-con-docker).

## Limitations

- The live forecast is not accurate enough to drive automatic changes. Every change requires confirmation by an operator.
- Results hold for one machine, one model, a 2,048-token context and two profiles. Other hardware requires a new calibration and a new test.
- Requests above 2,048 total tokens are excluded: 34.4 % of the Conversation trace. The results do not extend to long requests.
- Each test load stretches 8 to 18 s of the trace to 20 minutes to fit the capacity of the machine. Sustained overload was not measured.
- The policy comparison combines paired windows with the mean pause of two live changes. Only one of the two live runs left an evaluable window after the change, with a prediction error of 22.2 %.
- The full installation with the engine has not been repeated on a second Mac. The raw evaluation report is kept outside Git; the repository holds the published tables and the JSON summaries of phases CP-03 to CP-08.

## Documentation

The documentation is written in Spanish. The [index](docs/README.md) lists every document; the main ones are:

| Topic | Document |
|---|---|
| Requirements, diagrams and scope | [planteamiento](docs/planteamiento/) |
| Decisions and their reasons | [decisiones.md](docs/desarrollo/decisiones.md) |
| Trace preparation and exclusions | [trazas-azure.md](docs/desarrollo/trazas-azure.md) |
| Replay protocol and measurement | [replay-y-medicion.md](docs/desarrollo/replay-y-medicion.md) |
| Calibration campaign and twin model | [campana-y-calibracion.md](docs/desarrollo/campana-y-calibracion.md) |
| Final test and acceptance | [test-final-y-aceptacion.md](docs/desarrollo/test-final-y-aceptacion.md) |
| Installation, recovery and demonstration | [reproduccion-y-entrega.md](docs/entrega/reproduccion-y-entrega.md) |
| Development history by phase | [historial-de-fases.md](docs/desarrollo/historial-de-fases.md) |

## Licence and attribution

The code and documentation are released under the [MIT licence](LICENSE). The workloads derive from the Azure LLM inference trace 2024, published under CC BY 4.0 (Stojkovic et al., [DynamoLLM](https://arxiv.org/abs/2408.00741), HPCA 2025). The Geist and Inter fonts are bundled under the SIL Open Font License 1.1. Details and changes are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
