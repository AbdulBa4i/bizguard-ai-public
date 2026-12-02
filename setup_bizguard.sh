#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJECT_DIR"
for artifact in \
  ml/saved_models/{metadata.json,evaluation_metrics.json,xgboost_bizguard_model.json} \
  ml/saved_models/real/{metadata.json,evaluation_metrics.json,xgboost.json,examples.json}; do
  if [ ! -s "$artifact" ]; then
    printf 'Missing saved artifact: %s. Restore it from the verified BizGuard package.\n' "$artifact" >&2
    exit 1
  fi
done
PYTHON_BASE="${BIZGUARD_PYTHON_BASE:-python3.12}"
"$PYTHON_BASE" -c 'import sys; assert sys.version_info[:2] == (3, 12), "Use Python 3.12"'
if [ ! -x .venv/bin/python ]; then "$PYTHON_BASE" -m venv .venv; fi
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -c 'import xgboost, shap; print("Native XGBoost", xgboost.__version__, "SHAP", shap.__version__)'
(cd frontend && npm ci && npm run build)
.venv/bin/python tests/run_nontraining.py
printf 'Setup passed. Start with ./run_bizguard.sh or ./run_bizguard.sh --production\n'
