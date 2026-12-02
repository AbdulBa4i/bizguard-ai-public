# BizGuard AI

AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.

BizGuard AI is an academic decision-support application. The React and TypeScript interface calls a FastAPI backend. The backend validates inputs, runs saved XGBoost models, explains model behavior with SHAP, and stores private records in SQLite.

| Workflow | Inputs and outputs |
| --- | --- |
| Synthetic Demonstration Mode | Financial and operational form inputs or a one-record USD assessment CSV yield a demonstration score, Health Score, SHAP factors and review suggestions. What-If changes are a sensitivity exercise. |
| Real Data Mode | The 95 source fields from UCI Taiwanese Bankruptcy Prediction feed the saved research pipeline. It uses 94 predictors, a saved calibration mapping and a fixed classification threshold. |
| Future Insights | Dated monthly financial observations support reconciliation, trends and readiness checks. Separate transaction CSV workflows support analytics, forecast evaluation on eligible transaction data, recommendations and executive reports. |

Authentication and server-side owner checks protect private records. Accounts, sessions and analysis history use the primary SQLite store. Future Insights monthly observations use a separate SQLite store. Transaction forecasts concern sales and transactions and have their own documented data requirements.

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

## Research methodology and limits

The research experiment uses a seed-42 stratified split with 4,091 training, 1,364 validation and 1,364 test records. On the held-out set, XGBoost reached average precision 0.550, compared with 0.332 for Logistic Regression. At the saved threshold of about 14.89%, the XGBoost confusion matrix had 1,267 true negatives, 53 false positives, 12 false negatives and 32 true positives. SHAP contributions explain the raw model margin. Calibration maps that margin to the reported score.

The UCI source describes historical Taiwanese company data from 1999–2009. The published fields do not establish a prospective failure horizon or a conversion from ordinary financial statements. The synthetic score has no validated real-world probability interpretation. Monthly readiness thresholds screen record coverage. Predictive accuracy and the effectiveness of business recommendations require separate evidence. See the [dataset attribution](ml/dataset/real/ATTRIBUTION.md) and the [saved research metrics](ml/saved_models/real/evaluation_metrics.json).

```bash
.venv/bin/python -B tests/run_nontraining.py
npm --prefix frontend test
npm --prefix frontend run build
```
