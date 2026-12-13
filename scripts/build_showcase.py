"""Export synthetic examples and verify the published held-out counts. No server or user data."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, confusion_matrix, roc_auc_score
from xgboost import XGBClassifier, DMatrix

from ml.features import engineer_features
from ml.real_data import load_dataset, preprocess, calibrated_probability

BASE = Path("ml/saved_models")


def load(path):
    meta = json.loads((path.parent / "metadata.json").read_text())
    assert hashlib.sha256(path.read_bytes()).hexdigest() == meta["model_sha256"]
    model = XGBClassifier()
    model.load_model(path)
    return model, meta


def cases():
    model, _ = load(BASE / "xgboost_bizguard_model.json")
    # Change one input at a time or combine them. All amounts are fictional USD.
    inputs = [dict(revenue=500000, operating_expenses=450000, net_profit=20000,
                   total_assets=600000, total_liabilities=420000, total_debt=300000,
                   operating_cash_flow=cash*1000, working_capital=capital*1000,
                   employee_count=15, sales_growth_yoy=growth, inventory=65000,
                   business_age=5, ar_turnover=5)
              for cash in range(-60, 121, 10) for capital in range(-90, 121, 15)
              for growth in range(-30, 31, 5)]
    X = engineer_features(pd.DataFrame(inputs))
    booster = model.get_booster()
    if model.get_params().get("booster") != "gblinear" and hasattr(model, "best_iteration"):
        booster = booster[:model.best_iteration+1]
    parts = booster.predict(DMatrix(X), pred_contribs=True)
    scores = model.predict_proba(X)[:, 1]
    np.testing.assert_allclose(parts.sum(axis=1), model.predict(X, output_margin=True), atol=1e-4)
    print(len(scores), scores.min(), scores.max(), scores[7*195+5*13+4])
    return dict(features=list(X.columns), rows=[
        [round(float(score)*100, 3), *[round(float(n), 5) for n in row]]
        for score, row in zip(scores, parts)])


def research():
    folder = BASE / "real"
    model, meta = load(folder / "xgboost.json")
    metrics = json.loads((folder / "evaluation_metrics.json").read_text())
    x, y = load_dataset()
    splits = list(meta["split_indices"].values())
    assert sorted(sum(splits, [])) == list(range(len(y)))
    test = meta["split_indices"]["test"]
    X = preprocess(x, meta["feature_names"]).iloc[test]
    labels = y.iloc[test]
    p = calibrated_probability(model.predict(X, output_margin=True), meta["calibration"])
    if not meta["calibration"]["applied"]:
        p = model.predict_proba(X)[:, 1]
    for key, fn in [("pr_auc", average_precision_score), ("roc_auc", roc_auc_score)]:
        np.testing.assert_allclose(fn(labels, p), metrics[key], atol=1e-6)
    result = []
    for row in metrics["threshold_analysis"]:
        counts = confusion_matrix(labels, p >= row["threshold"]).ravel().tolist()
        assert counts == [row["confusion_matrix"][k] for k in
                          ("true_negatives","false_positives","false_negatives","true_positives")]
        result.append([row["threshold"], *counts])
    print(result)
    return result


if __name__ == "__main__":
    payload = dict(synthetic=cases(), research=research())
    Path("showcase/data.js").write_text("const data = "+json.dumps(payload, separators=(",",":"))+";\n")
