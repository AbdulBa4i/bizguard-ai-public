"""Read-only cohort summaries for the verified assessment models."""
import hashlib
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from ml.features import engineer_features
from ml.real_data import SOURCE_SHA, load_dataset, preprocess
from services.ml_service import FEATURE_LABELS

DEMO_DATA = Path(__file__).resolve().parents[2] / "ml/dataset/business_failure_dataset.csv"
ADDITIVITY_TOLERANCE = 1e-4


@lru_cache(maxsize=2)
def global_explanation(mode, service):
    if service.model is None or service.explainer is None:
        raise ValueError("Model unavailable")
    metadata = service.metadata
    if mode == "research":
        if metadata["dataset_sha256"] != SOURCE_SHA:
            raise ValueError("Research dataset provenance mismatch")
        inputs, _ = load_dataset()
        frame = preprocess(inputs, metadata["feature_names"])
    else:
        if hashlib.sha256(DEMO_DATA.read_bytes()).hexdigest() != metadata["dataset_sha256"]:
            raise ValueError("Demonstration dataset provenance mismatch")
        frame = engineer_features(pd.read_csv(DEMO_DATA))
    splits = metadata["split_indices"]
    indices = [index for key in ("train", "validation", "test") for index in splits[key]]
    test = splits["test"]
    if (sorted(indices) != list(range(len(frame))) or not test
            or len(test) != metadata["sample_counts"]["test_samples"]
            or list(frame.columns) != metadata["feature_names"]):
        raise ValueError("Held-out cohort or feature schema mismatch")

    rows = frame.iloc[test]
    attribution = service.explainer(rows)
    values = np.asarray(attribution.values, dtype=float)
    raw = service.model.predict(rows, output_margin=True)
    errors = np.abs(attribution.base_values + values.sum(axis=1) - raw)
    if (values.shape != rows.shape or not np.isfinite(values).all()
            or not np.isfinite(errors).all() or errors.max() > ADDITIVITY_TOLERANCE):
        raise ValueError("SHAP summaries did not reconstruct the raw output")

    importance = np.abs(values).mean(axis=0)
    percentiles = np.percentile(values, [5, 25, 50, 75, 95], axis=0)
    features = sorted([
        {
            "feature": name,
            "label": FEATURE_LABELS.get(name, name) if mode == "demonstration" else name,
            "mean_absolute_shap": float(importance[i]),
            "percentiles": percentiles[:, i].tolist(),
            "positive": int((values[:, i] > 0).sum()),
            "negative": int((values[:, i] < 0).sum()),
            "zero": int((values[:, i] == 0).sum()),
        }
        for i, name in enumerate(rows.columns)
    ], key=lambda row: -row["mean_absolute_shap"])
    return {
        "mode": mode,
        "model_version": metadata["model_version"],
        "dataset": metadata["dataset"]["name"],
        "dataset_sha256": metadata["dataset_sha256"],
        "sample_count": len(rows),
        "max_additivity_error": float(errors.max()),
        "features": features,
    }
