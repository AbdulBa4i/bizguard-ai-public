"""Recompute held-out metrics from native model and recorded split, not cached scores."""
import hashlib
import json
from pathlib import Path
import numpy as np
import pandas as pd
import shap
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import (accuracy_score, precision_score, recall_score, f1_score,
    roc_auc_score, average_precision_score, confusion_matrix, classification_report,
    balanced_accuracy_score, brier_score_loss, roc_curve, precision_recall_curve)
from xgboost import XGBClassifier
from ml.features import engineer_features, FEATURES

ROOT = Path(__file__).resolve().parent
DATASET = ROOT / "dataset/business_failure_dataset.csv"
SAVED = ROOT / "saved_models"


def baseline():
    return make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=2000, random_state=42))


def measurements(y, probabilities, threshold):
    predicted = (probabilities >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, predicted, labels=[0, 1]).ravel()
    return {
        "accuracy": float(accuracy_score(y, predicted)),
        "precision": float(precision_score(y, predicted, zero_division=0)),
        "recall": float(recall_score(y, predicted, zero_division=0)),
        "f1_score": float(f1_score(y, predicted, zero_division=0)),
        "roc_auc": float(roc_auc_score(y, probabilities)),
        "pr_auc": float(average_precision_score(y, probabilities)),
        "balanced_accuracy": float(balanced_accuracy_score(y, predicted)),
        "specificity": float(tn / (tn + fp)),
        "brier_score": float(brier_score_loss(y, probabilities)),
        "threshold": float(threshold),
        "confusion_matrix": {"true_negatives": int(tn), "false_positives": int(fp),
                             "false_negatives": int(fn), "true_positives": int(tp)},
        "classification_report": classification_report(y, predicted, output_dict=True, zero_division=0),
    }


def evaluate():
    metadata = json.loads((SAVED / "metadata.json").read_text())
    if hashlib.sha256(DATASET.read_bytes()).hexdigest() != metadata["dataset_sha256"]:
        raise ValueError("Dataset changed: retrain before evaluation.")
    frame = pd.read_csv(DATASET)
    x, y = engineer_features(frame), frame.failed.astype(int)
    train, test = metadata["split_indices"]["train"], metadata["split_indices"]["test"]
    model = XGBClassifier()
    model.load_model(SAVED / "xgboost_bizguard_model.json")
    if hashlib.sha256((SAVED / "xgboost_bizguard_model.json").read_bytes()).hexdigest() != metadata["model_sha256"]:
        raise ValueError("Model does not match evaluation metadata.")
    probabilities = model.predict_proba(x.iloc[test])[:, 1]
    result = measurements(y.iloc[test], probabilities, metadata["threshold"])
    lr = baseline().fit(x.iloc[train], y.iloc[train])
    lr_result = measurements(y.iloc[test], lr.predict_proba(x.iloc[test])[:, 1], metadata["baseline_threshold"])
    fpr, tpr, _ = roc_curve(y.iloc[test], probabilities)
    precision, recall, _ = precision_recall_curve(y.iloc[test], probabilities)
    explanation = shap.TreeExplainer(model)(x.iloc[test])
    raw_margin = model.predict(x.iloc[test], output_margin=True)
    error = float(np.max(np.abs(explanation.base_values + explanation.values.sum(axis=1) - raw_margin)))
    if error > 1e-4:
        raise ValueError(f"SHAP additivity failed: {error}")
    result.update({
        "model_name": "XGBoost Classifier", "model_version": metadata["model_version"],
        "dataset": metadata["dataset"], "algorithm_params": metadata["algorithm_params"],
        "sample_counts": metadata["sample_counts"], "validation_search": metadata["validation_search"],
        "threshold_method": metadata["threshold_method"], "shap_additivity_max_error": error,
        "model_comparison": [{"name": "XGBoost", **measurements(y.iloc[test], probabilities, metadata["threshold"])},
                             {"name": "Logistic Regression", **lr_result}],
        "roc_curve": [{"fpr": float(a), "tpr": float(b)} for a, b in zip(fpr, tpr)],
        "pr_curve": [{"precision": float(a), "recall": float(b)} for a, b in zip(precision, recall)],
        "feature_importances": [{"feature": f, "importance": float(v)} for f, v in
                                sorted(zip(FEATURES, model.feature_importances_), key=lambda item: -item[1])],
        "global_shap": [{"feature": f, "importance": float(v)} for f, v in
                        sorted(zip(FEATURES, np.abs(explanation.values).mean(axis=0)), key=lambda item: -item[1])],
    })
    (SAVED / "evaluation_metrics.json").write_text(json.dumps(result, indent=2, allow_nan=False))
    output = ROOT.parent / "reports/evaluation"
    output.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"row_index": test, "target": y.iloc[test].values, "probability": probabilities,
                  "prediction": (probabilities >= metadata["threshold"]).astype(int)}).to_csv(output / "test_predictions.csv", index=False)
    plot_results(result, explanation, output)
    print(json.dumps({key: result[key] for key in ("model_name", "dataset", "accuracy", "precision", "recall", "f1_score", "roc_auc", "pr_auc", "threshold", "confusion_matrix", "shap_additivity_max_error")}, indent=2))
    return result


def plot_results(result, explanation, output):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(1, 3, figsize=(14, 4))
    axes[0].plot([p["fpr"] for p in result["roc_curve"]], [p["tpr"] for p in result["roc_curve"]])
    axes[0].plot([0, 1], [0, 1], "--", color="grey")
    axes[0].set(xlabel="False positive rate", ylabel="True positive rate", title="Held-out ROC")
    axes[1].plot([p["recall"] for p in result["pr_curve"]], [p["precision"] for p in result["pr_curve"]])
    axes[1].set(xlabel="Recall", ylabel="Precision", title="Held-out precision–recall")
    cm = result["confusion_matrix"]
    values = np.array([[cm["true_negatives"], cm["false_positives"]], [cm["false_negatives"], cm["true_positives"]]])
    axes[2].imshow(values, cmap="Blues")
    for row in range(2):
        for col in range(2):
            axes[2].text(col, row, str(values[row, col]), ha="center", va="center")
    axes[2].set(xticks=[0, 1], yticks=[0, 1], xlabel="Predicted label", ylabel="True label", title="Confusion matrix")
    fig.suptitle("Synthetic demonstration · not real business outcomes")
    fig.tight_layout()
    fig.savefig(output / "evaluation.png", dpi=180)
    plt.close(fig)
    shap.plots.bar(explanation, max_display=12, show=False)
    plt.title("Global SHAP · synthetic held-out records")
    plt.tight_layout()
    plt.savefig(output / "shap_global.png", dpi=180)
    plt.close()
    shap.plots.beeswarm(explanation, max_display=12, show=False)
    plt.tight_layout()
    plt.savefig(output / "shap_beeswarm.png", dpi=180)
    plt.close()
    shap.plots.waterfall(explanation[0], max_display=12, show=False)
    plt.tight_layout()
    plt.savefig(output / "shap_local.png", dpi=180)
    plt.close()


if __name__ == "__main__":
    evaluate()
