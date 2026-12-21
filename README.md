# BizGuard AI | Explaining business risk

[**Try the model explorer**](https://abdulba4i.github.io/bizguard-ai-public/) · [Model results](#research-results) · [Run the full application](#install-and-run) · [API guide](docs/explorer.md)

How many bankruptcies can a classifier catch before the review queue becomes too large? My final-year engineering project explores that trade-off and shows how individual inputs affect an XGBoost score.

[Watch the walkthrough](https://raw.githubusercontent.com/AbdulBa4i/abdulba4i/main/assets/bizguard.mp4)

## Try two experiments

1. **Synthetic scenario.** Select **Try a downturn**. Cash flow, working capital and annual sales growth fall together. The score rises from 7.78 to 33.98 out of 100. Reset the example and move one slider at a time to see how the largest SHAP contributions change.
2. **Research results.** Switch from the validation-selected cutoff to 50%. The review queue shrinks from 85 records to 22, but the model misses 17 more bankruptcies. Choose **Download both cutoffs (CSV)** to compare the confusion matrices, review counts, precision and recall in a spreadsheet. The file expresses cutoffs and rates as fractions and contains only aggregate test results.

![Synthetic downturn with a score of 33.98 and the five largest SHAP contributions](docs/scenario.png)

The explorer runs entirely in your browser. It uses 3,705 precomputed combinations of fictional inputs and aggregate counts from a separate historical study. The synthetic score has no validated probability interpretation. Neither experiment establishes how a business decision would change an outcome.

## Research results

The [UCI Taiwanese Bankruptcy Prediction dataset](ml/dataset/real/ATTRIBUTION.md) contains 6,819 records from 1999–2009. Only 44 of the 1,364 test cases were positive. Predicting no bankruptcies would score 96.8% accuracy and miss every positive case. That is why the comparison emphasizes average precision and recall.

| Model | Average precision | ROC AUC | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| XGBoost | 0.550 | 0.957 | 37.6% | 72.7% | 0.496 |
| Logistic regression | 0.332 | 0.929 | 26.1% | 65.9% | 0.374 |

Each model uses its own validation-selected threshold. For XGBoost, the following counts show the cost of changing the cutoff on the same test set.

| Cutoff | True positives | False positives | False negatives | True negatives |
| --- | ---: | ---: | ---: | ---: |
| 14.89% | 32 | 53 | 12 | 1,267 |
| 50% | 15 | 7 | 29 | 1,313 |

![Research view showing the selected threshold and confusion matrix](docs/research.png)

**Evaluation design.** A stratified split with seed 42 assigned 4,091 records to training, 1,364 to validation and 1,364 to testing. Training data determined which constant field to exclude. Out-of-fold training predictions supported calibration. Validation determined the model settings and the cutoff that maximized F2 at a minimum precision of 20%. This random split cannot establish performance on future years. The source provides no fixed prediction horizon.

[Training code](ml/train_real_model.py) · [Saved results](ml/saved_models/real/evaluation_metrics.json) · [Verification script](scripts/build_showcase.py)

## Architecture

```mermaid
flowchart LR
    UI[React and TypeScript] --> API[FastAPI]
    API --> A[Synthetic feature engineering]
    API --> B[UCI input validation]
    A --> C[Synthetic XGBoost]
    B --> D[Research XGBoost]
    C --> E[SHAP explanations]
    D --> E
    API --> F[(Local SQLite records)]
    C --> G[Offline export]
    D --> G
    G --> H[Static model explorer]
```

The full application supports local accounts, saved assessments, CSV imports, scenario comparisons and PDF reports. A separate transaction workflow evaluates sales forecasts. Only the static explorer is deployed to GitHub Pages.

## Install and run

Use Bash, Python 3.12, Node 22 and npm. Install the platform runtime required by XGBoost. On macOS this may include OpenMP. Use the directory name shown below because the existing Future Insights SQLite isolation check requires it.

Clone into the required directory name and run:

```bash
git clone https://github.com/AbdulBa4i/bizguard-ai-public.git bizguard-ai-future-insights
cd bizguard-ai-future-insights
./setup_bizguard.sh
./run_bizguard.sh --production
```

Start the Vite development server by omitting `--production`. The loopback production-style launcher defaults to port 8000. If Python 3.12 is outside PATH, set `BIZGUARD_PYTHON_BASE` to its executable when running setup. Setup installs dependencies, builds the frontend and runs the non-training suite against the included saved artifacts. See the [operating guide](docs/project-management/PHASE_7_OPERATIONS.md) for ports, origins and database configuration.

## Demonstrate the project

Open the loopback URL printed by the launcher. Use a built-in synthetic sample to inspect a model result and its explanation. To save a case, create a local test account and import an assessment CSV using the template in Business Input. Confirm the import to populate the form, then run the analysis. Examine a SHAP contributor, review the associated recommendation, and print the report to verify its inputs. For transaction analytics, download the separate transaction template. Keep test account and business data local.

## Application tests

```bash
.venv/bin/python -B tests/run_nontraining.py
npm --prefix frontend test
npm --prefix frontend run build
```

The [release manifest](PUBLIC_RELEASE_FILE_MANIFEST.md) and [security audit](PUBLIC_RELEASE_SECURITY_AUDIT.md) describe the release candidate and its verification. The GitHub Actions workflow runs the non-training backend suite, frontend tests and production build on public repositories. The local application stores private records in SQLite. The model explorer is the static public demonstration.
