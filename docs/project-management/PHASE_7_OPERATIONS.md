# BizGuard AI operating guide

## Install and start

Use Python 3.12, Node 22 and npm. Keep both verified model directories and the bundled PDF fonts in the application copy. XGBoost needs its platform-native runtime. On the audited Mac, the installed OpenMP runtime satisfied that dependency.

~~~bash
bash setup_bizguard.sh
BIZGUARD_PYTHON_BASE=/absolute/path/to/python3.12 bash setup_bizguard.sh
~~~

Use the second form if Python 3.12 is available outside PATH. Run one setup command. It creates a virtual environment, installs pinned direct Python requirements, installs npm packages from the lockfile, builds the web app and runs the non-training tests.

Choose an explicit database path in a private directory for local testing. The example serves the compiled app on one loopback origin.

~~~bash
BIZGUARD_DEPLOYMENT=local \
BIZGUARD_DB_PATH=/absolute/private/path/auth.db \
BIZGUARD_BACKEND_PORT=8088 \
bash run_bizguard.sh --production
~~~

The launcher flag --production selects the built UI. BIZGUARD_DEPLOYMENT controls HTTPS policy. Run the launcher without the flag for the Vite development server. Rebuild after UI changes. The shell environment supplies configuration. There is no automatic dotenv loading or default account.

## Architecture and API

React calls FastAPI on the same origin. Authentication uses salted scrypt and database-backed cookies. The browser account header detects a stale workspace after session changes. The cookie remains the identity credential. Private queries also check ownership on the server.

| Area | API under /api | Data and dependencies |
| --- | --- | --- |
| Transactions | POST /transactions/csv-preview, GET and POST /transactions/datasets, GET /transactions/datasets/{id}, POST its /delete | UTF-8 CSV, 64 KiB limit, eight required columns, metadata and rows in a single commit. Dataset IDs use UUID validation. |
| Analytics | POST /transactions/datasets/{id}/analytics | Owned dataset and normalized dated records. Counts are distinct recorded IDs. Currency and missing-value checks govern monetary totals. |
| Forecasts | POST /transactions/datasets/{id}/forecast-preview, GET and POST its /forecasts, GET a version, POST its /delete | Versions record source and artifact checksums. GET replays a saved projection. POST fits a model and requires separate authorization during maintenance. |
| Assessments and SHAP | POST /predict, /simulate and /research/predict. GET /history, /research/history and /explanations/history. GET a private explanation or cohort. POST /explanations/compare. | Assessment rows store the prediction, model version, inputs and signed SHAP data. Cohorts use pinned held-out records. |
| Recommendations | GET and POST /transactions/datasets/{id}/recommendations and GET a saved snapshot | Rules use observed evidence with optional saved model context. Alerts are entries in the saved snapshot. |
| Executive report | POST /transactions/datasets/{id}/executive-report | JSON selects dates, sections and optional saved records. A successful response is a private PDF attachment. Identical data and selections reconstruct the report. |
| Monthly actuals | /insights/businesses and its observations and readiness routes | Separate Future Insights SQLite store. Business ownership scopes child records. Transaction imports can link to an owned business. |

Use the local /docs page for methods, required fields and response shapes. Health, static assets and published demo/research examples are public by design. The API caps write bodies at 128 KiB. The CSV parser remains capped at 64 KiB. Executive exports use a single render slot per worker. HTTP 429 with Retry-After means the slot is busy.

## Databases, backup and recovery

BIZGUARD_DB_PATH selects the primary store for users, sessions, assessments, datasets, records, forecasts and recommendation snapshots. Foreign keys remove transaction rows, forecasts and recommendations if an owned dataset is deleted. Analysis history and session ownership are enforced by application queries. Historical analysis columns are additive, and unowned legacy records stay private. Future Insights keeps a separate backend/database/future_insights.db inside the development copy and rejects an unrecognized schema.

Quiesce writes across both stores before making a companion pair. Protect the backup directory and keep matching application and model hashes. The helper reads sources in read-only mode, validates integrity and foreign keys and refuses existing destinations.

~~~bash
umask 077
python3 scripts/backup_sqlite.py /service/private/auth.db /private/backup/auth.db
python3 scripts/backup_sqlite.py /service/worktree/backend/database/future_insights.db /private/backup/future_insights.db
python3 scripts/backup_sqlite.py /private/backup/auth.db /private/recovery/auth.db
python3 scripts/backup_sqlite.py /private/backup/future_insights.db /private/recovery/bizguard-ai-future-insights/backend/database/future_insights.db
~~~

Create the private destination directories first. Point a new application copy and loopback listener at the restored files. Verify integrity, accounts, records, saved forecast hashes and report output. The files contain private account data and hashed session tokens. Set access, retention and session-revocation policy before production recovery. Preserve originals until an authorized cutover.

## Model methodology

- Demonstration XGBoost version 9be2a3bf1d35 evaluates a synthetic distress label. Its score has no validated interpretation as real-world failure probability.
- Research XGBoost version 485e60d7be1a uses historical Taiwanese bankruptcy data. It keeps the source scaling, applies its saved calibration and lacks a verified prospective prediction horizon. Ordinary financial statement amounts are incompatible with the research form.
- Tree SHAP reconstructs the raw margin. Positive and negative contributions describe model behavior. The research score applies calibration after this margin. SHAP cannot establish real-world causes.
- Forecasts use chronological validation and holdout. MAE and RMSE compare observed and predicted outcomes. MAPE covers eligible nonzero actuals. Missing history stays unknown unless the user confirms complete coverage for zero filling. Forecasts do not guarantee future results.

## User workflow

Sign in and import a CSV from **Business inputs**. Choose **Transactions** to save sales rows or **Business assessment** to populate the financial form. Open **Dataset history** to verify the upload. Use **Business Analytics** for date filters and **Predictive Analytics** to reopen saved forecast versions. Generate a recommendation snapshot from the selected dataset. Use **Explainability** for saved analyses. In **Executive Report**, choose the dates and optional evidence, generate the report and download the PDF.

The executive PDF embeds DejaVu Sans and bundled Noto fallbacks for Devanagari, Bengali and Tamil. The app retains submitted text in its original language. Other scripts and extraction order for complex glyph clusters remain outside the verified scope.

## Private deployment and security

Use a private Uvicorn listener behind a trusted edge that terminates TLS, validates hostnames, sets request-size and timeout policy and overwrites forwarded headers. Set one exact HTTPS origin in BIZGUARD_ALLOWED_ORIGINS with BIZGUARD_DEPLOYMENT=production. Trust only the configured proxy peer. Configure HSTS at the HTTPS edge. Verify TLS, forwarded headers, logging and Chrome behavior on the intended environment before exposure. Restrict operational endpoints and logs.

Application login throttling is process-local. Account recovery, email verification, SQLite encryption, log aggregation and multi-worker throttling require separate deployment or product work. Protect backups and originals from public assets. Review installed dependency advisories before opening access.

## Verification commands

~~~bash
.venv/bin/python -B tests/run_nontraining.py
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend audit --package-lock-only --json
~~~

The non-training runner identifies the five tests that enter model fitting. Browser suites use Playwright with the actual Chrome executable and a disposable database. See the public release audit for the verification results and limits.
