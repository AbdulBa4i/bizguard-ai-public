"""Native XGBoost with stratified 60/20/20 split and validation-only selection."""
import hashlib
import json
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import sklearn
import xgboost
from sklearn.model_selection import train_test_split
from sklearn.metrics import average_precision_score, precision_recall_curve
from xgboost import XGBClassifier
from ml.features import engineer_features, FEATURES, RAW_FEATURES
from ml.evaluate_model import DATASET, SAVED, baseline, evaluate


def choose_threshold(y, probabilities):
    precision, recall, thresholds = precision_recall_curve(y, probabilities)
    f2 = 5 * precision[:-1] * recall[:-1] / np.maximum(4 * precision[:-1] + recall[:-1], 1e-12)
    eligible = precision[:-1] >= 0.5
    if not eligible.any():
        raise ValueError("No validation threshold reaches the documented precision floor.")
    return float(thresholds[np.argmax(np.where(eligible, f2, -1))])


def train_and_evaluate():
    if not DATASET.exists():
        raise FileNotFoundError("Dataset missing. Obtain documented data; no silent generation.")
    frame = pd.read_csv(DATASET)
    if set(frame.columns) != set(RAW_FEATURES + ["failed"]):
        raise ValueError("Dataset must contain the 13 documented inputs and failed target only.")
    if frame.duplicated().any() or frame[RAW_FEATURES].duplicated().any():
        raise ValueError("Duplicate input records must be resolved before splitting.")
    if not frame.failed.isin([0, 1]).all() or frame.failed.nunique() != 2:
        raise ValueError("Target must have both binary classes, without missing labels.")
    x, y = engineer_features(frame), frame.failed.astype(int)
    rest, test = train_test_split(np.arange(len(frame)), test_size=0.2, random_state=42, stratify=y)
    train, validation = train_test_split(rest, test_size=0.25, random_state=42, stratify=y.iloc[rest])
    weight = float((y.iloc[train] == 0).sum() / (y.iloc[train] == 1).sum())
    search = []
    selected, best_ap = None, -1
    for depth in (3, 5):
        for imbalance in (1.0, weight):
            params = dict(n_estimators=240, max_depth=depth, learning_rate=0.04,
                          subsample=0.85, colsample_bytree=0.85, scale_pos_weight=imbalance,
                          min_child_weight=3, reg_lambda=2, eval_metric="logloss",
                          tree_method="hist", random_state=42, n_jobs=2)
            model = XGBClassifier(**params).fit(x.iloc[train], y.iloc[train])
            ap = float(average_precision_score(y.iloc[validation], model.predict_proba(x.iloc[validation])[:, 1]))
            search.append({"params": params, "validation_pr_auc": ap})
            if ap > best_ap:
                selected, best_ap, selected_params = model, ap, params
    threshold = choose_threshold(y.iloc[validation], selected.predict_proba(x.iloc[validation])[:, 1])
    lr = baseline().fit(x.iloc[train], y.iloc[train])
    lr_threshold = choose_threshold(y.iloc[validation], lr.predict_proba(x.iloc[validation])[:, 1])
    SAVED.mkdir(parents=True, exist_ok=True)
    model_path = SAVED / "xgboost_bizguard_model.json"
    selected.save_model(model_path)
    model_hash = hashlib.sha256(model_path.read_bytes()).hexdigest()
    metadata = {
        "model_version": model_hash[:12], "model_sha256": model_hash,
        "trained_at": datetime.now(timezone.utc).isoformat(), "feature_names": FEATURES,
        "dataset_sha256": hashlib.sha256(DATASET.read_bytes()).hexdigest(),
        "dataset": {"name": "BizGuard synthetic demonstration", "synthetic": True,
                    "target": "Noisy generated financial-distress rule; 0/1, not observed failures",
                    "prediction_horizon": None, "source": "ml/dataset_generator.py; seed 42"},
        "threshold": threshold, "baseline_threshold": lr_threshold,
        "threshold_method": "Maximize validation F2 subject to precision >= 0.50; untouched test set",
        "algorithm_params": selected_params, "validation_search": search,
        "versions": {"xgboost": xgboost.__version__, "sklearn": sklearn.__version__},
        "sample_counts": {"total_samples": len(frame), "train_samples": len(train),
                          "validation_samples": len(validation), "test_samples": len(test),
                          "positive_rate_percent": float(y.mean() * 100)},
        "split_indices": {"train": train.tolist(), "validation": validation.tolist(), "test": test.tolist()},
        "training_ranges": {key: {"min": float(x.iloc[train][key].min()), "max": float(x.iloc[train][key].max())} for key in RAW_FEATURES},
    }
    (SAVED / "metadata.json").write_text(json.dumps(metadata, indent=2, allow_nan=False))
    (SAVED / "feature_names.json").write_text(json.dumps(FEATURES, indent=2))
    print("Parameters chosen on validation PR-AUC; threshold chosen on validation F2.")
    evaluate()


if __name__ == "__main__":
    train_and_evaluate()
