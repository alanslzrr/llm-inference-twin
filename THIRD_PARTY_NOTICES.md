# Third-party notices

The MIT licence in [LICENSE](LICENSE) covers the code and documentation of this project. The material below keeps its own licence.

## Azure LLM inference trace 2024

- **Source:** [AzurePublicDataset](https://github.com/Azure/AzurePublicDataset), *Azure LLM inference trace 2024*, Conversation variant, [description at the pinned revision](https://github.com/Azure/AzurePublicDataset/blob/829aa9b8d1eb47554f215c7702b3c53e95ff857b/AzureLLMInferenceDataset2024.md).
- **Licence:** [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://github.com/Azure/AzurePublicDataset/blob/829aa9b8d1eb47554f215c7702b3c53e95ff857b/LICENSE).
- **Attribution:** Jovan Stojkovic, Chaojie Zhang, Íñigo Goiri, Josep Torrellas and Esha Choukse, [*DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency*](https://arxiv.org/abs/2408.00741), HPCA 2025.
- **Changes made:** requests with more than 2,048 total tokens are excluded, short intervals are selected and their arrival times are stretched. Prompts are synthetic token sequences generated from the recorded lengths; the trace contains no text.
- **In this repository:** aggregate counts and histograms in [azure-trace-results.json](docs/desarrollo/resultados/azure-trace-results.json), interval definitions in [config](config), the arrival times and lengths of 1,204 requests in [demo/loads.json](demo/loads.json) and measurements obtained by replaying the trace. The original CSV is not redistributed; `scripts/download_trace.py` downloads it and verifies the SHA-256 recorded in [azure-trace-source.json](config/azure-trace-source.json).

## Bundled fonts

| Font | Copyright | Licence |
|---|---|---|
| [Geist](https://github.com/vercel/geist-font) (`web/app/fonts/geist-variable.woff2`) | 2024 The Geist Project Authors | [SIL Open Font License 1.1](web/app/fonts/geist-license.txt) |
| [Inter](https://github.com/rsms/inter) (`web/app/fonts/inter-variable.woff2`) | 2016 The Inter Project Authors | [SIL Open Font License 1.1](web/app/fonts/inter-license.txt) |

## Models and dependencies

Model weights, the inference engine, Prometheus and the Python and JavaScript packages are downloaded during installation from the versions pinned in `config/`, `uv.lock` and `web/pnpm-lock.yaml`. They are not part of this repository and are subject to the licences of their authors.
