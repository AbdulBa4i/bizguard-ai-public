# Working with BizGuard AI

## Run the explorer

Open `showcase/index.html` in a browser. The four files in that folder are the entire public site. No database, credentials, user records or server connections are required.

To rebuild with the project's Python 3.12 environment, run these commands from the repository root.

```sh
python -m scripts.build_showcase
python -m pip install playwright
python -m playwright install chromium
python scripts/check_showcase.py
```

The exporter checks model hashes, compares the sum of TreeSHAP contributions plus the base value with the raw margin for every scenario, and verifies split coverage. It recomputes the research ROC AUC, average precision and both confusion matrices against the saved test indices. It does not retrain either model. The logistic regression row in the README comes from the published evaluation file.

The browser test checks both screen widths, the baseline, a downturn, reset, boundary values and both cutoffs. It refreshes the two README screenshots.

## Inspect the local API

Follow the [setup instructions](../README.md#install-and-run) first. The default local server listens on port 8000. Use a local test account for protected workflows.

| Request | Purpose |
| --- | --- |
| GET /api/health | Check the local service |
| GET /api/presets | List fictional businesses for the demonstration model |
| POST /api/predict | Validate business inputs and score a demonstration case |
| POST /api/simulate | Compare changed inputs with a starting scenario |
| GET /api/research/schema | Inspect the 95 original research fields |
| GET /api/research/metrics | Read the historical study results |
| POST /api/research/predict | Score a record in the research schema |

```sh
curl --fail http://127.0.0.1:8000/api/health
curl --fail http://127.0.0.1:8000/api/research/schema
```

See [route definitions](../backend/main.py) and [request schemas](../backend/schemas). Keep business records local. The research ratios have no documented conversion from ordinary financial statements.
