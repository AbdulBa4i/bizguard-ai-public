"""Reproduce Experiment B test results from frozen metadata and native XGBoost."""
import hashlib
import json
import numpy as np
import pandas as pd
import shap
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler, FunctionTransformer
from sklearn.metrics import roc_curve, precision_recall_curve, log_loss, brier_score_loss
from xgboost import XGBClassifier
from ml.evaluate_model import measurements
from ml.real_data import load_dataset, preprocess, SAVED, OUTPUT, calibrated_probability, write_json


def signed_log(values):
    return np.sign(values) * np.log1p(np.abs(values))


def baseline(c=1.):
    return make_pipeline(FunctionTransformer(signed_log), StandardScaler(),
        LogisticRegression(C=c, class_weight='balanced', max_iter=3000, random_state=42))


def calibration_metrics(y, probabilities):
    p, target = np.asarray(probabilities), np.asarray(y)
    bins, ece = [], 0.
    assigned = np.minimum((p * 10).astype(int), 9)
    for b in range(10):
        mask = assigned == b
        if not mask.any():
            continue
        mean, rate = float(p[mask].mean()), float(target[mask].mean())
        count = int(mask.sum())
        bins.append({'bin_low': b/10, 'bin_high': (b+1)/10, 'count': count,
                     'mean_probability': mean, 'fraction_positive': rate})
        ece += count/len(p) * abs(mean-rate)
    return {'brier': float(brier_score_loss(y, p)), 'log_loss': float(log_loss(y, p)),
            'ece_10_uniform_bins': float(ece), 'reliability': bins}


def evaluate():
    meta = json.loads((SAVED/'metadata.json').read_text())
    x, y = load_dataset()
    x = preprocess(x, meta['feature_names'])
    train, test = (meta['split_indices'][k] for k in ('train', 'test'))
    if hashlib.sha256((SAVED/'xgboost.json').read_bytes()).hexdigest() != meta['model_sha256']:
        raise ValueError('Research model hash differs from frozen metadata.')
    model = XGBClassifier(); model.load_model(SAVED/'xgboost.json')
    raw = model.predict(x.iloc[test], output_margin=True)
    uncal = model.predict_proba(x.iloc[test])[:, 1]
    cal = calibrated_probability(raw, meta['calibration'])
    prob = cal if meta['calibration']['applied'] else uncal
    lr = baseline(meta['baseline_C']).fit(x.iloc[train], y.iloc[train])
    lr_prob = lr.predict_proba(x.iloc[test])[:, 1]
    explanation = shap.TreeExplainer(model)(x.iloc[test])
    error = float(np.max(np.abs(explanation.base_values + explanation.values.sum(axis=1) - raw)))
    if error > 1e-4:
        raise ValueError(f'Research SHAP additivity failed: {error}')
    fpr, tpr, _ = roc_curve(y.iloc[test], prob)
    precision, recall, _ = precision_recall_curve(y.iloc[test], prob)
    result = measurements(y.iloc[test], prob, meta['threshold'])
    result.update({'model_name': 'XGBoost Classifier', 'model_version': meta['model_version'],
        'dataset': meta['dataset'], 'sample_counts': meta['sample_counts'], 'class_counts': meta['class_counts'],
        'algorithm_params': meta['algorithm_params'], 'validation_search': meta['validation_search'],
        'threshold_method': meta['threshold_method'], 'calibration': meta['calibration'],
        'calibration_comparison': {'uncalibrated': calibration_metrics(y.iloc[test], uncal),
            'sigmoid': calibration_metrics(y.iloc[test], cal), 'logistic_baseline': calibration_metrics(y.iloc[test], lr_prob)},
        'threshold_analysis': [{'threshold': t, **measurements(y.iloc[test], prob, t)} for t in [meta['threshold'], .5]],
        'shap_additivity_max_error': error,
        'model_comparison': [{'name': 'XGBoost', **measurements(y.iloc[test], prob, meta['threshold'])},
            {'name': 'Logistic Regression', **measurements(y.iloc[test], lr_prob, meta['baseline_threshold'])}],
        'roc_curve': [{'fpr': float(a), 'tpr': float(b)} for a,b in zip(fpr,tpr)],
        'pr_curve': [{'precision': float(a), 'recall': float(b)} for a,b in zip(precision,recall)],
        'global_shap': [{'feature': f, 'importance': float(v)} for f,v in
            sorted(zip(meta['feature_names'], np.abs(explanation.values).mean(axis=0)), key=lambda z:-z[1])]})
    write_json(SAVED/'evaluation_metrics.json',result)
    OUTPUT.mkdir(parents=True,exist_ok=True)
    pd.DataFrame({'row_index':test, 'target':y.iloc[test].values, 'raw_probability':uncal,
        'sigmoid_probability':cal, 'probability':prob, 'prediction':(prob>=meta['threshold']).astype(int)}).to_csv(OUTPUT/'test_predictions.csv',index=False)
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(1,3,figsize=(15,4))
    axes[0].plot(fpr,tpr);axes[0].set(xlabel='False positive rate',ylabel='True positive rate',title='Test ROC')
    axes[1].plot(recall,precision);axes[1].axhline(float(y.iloc[test].mean()),linestyle='--');axes[1].set(xlabel='Recall',ylabel='Precision',title='Test PR (dashed prevalence)')
    for label in ('uncalibrated','sigmoid'):
        bins=result['calibration_comparison'][label]['reliability']
        axes[2].plot([b['mean_probability'] for b in bins],[b['fraction_positive'] for b in bins],'.-',label=label)
    axes[2].plot([0,1],[0,1],'--');axes[2].legend();axes[2].set(xlabel='Mean prediction',ylabel='Observed fraction',title='Reliability; sparse positive labels')
    fig.suptitle('Experiment B · UCI Taiwanese Bankruptcy Prediction');fig.tight_layout();fig.savefig(OUTPUT/'evaluation.png',dpi=180);plt.close(fig)
    for name in ('bar','beeswarm'):
        getattr(shap.plots,name)(explanation,max_display=12,show=False);plt.tight_layout();plt.savefig(OUTPUT/f'shap_{name}.png',dpi=180);plt.close()
    shap.plots.waterfall(explanation[0],max_display=12,show=False);plt.tight_layout();plt.savefig(OUTPUT/'shap_local.png',dpi=180);plt.close()
    print(json.dumps({k:result[k] for k in ('model_version','precision','recall','f1_score','roc_auc','pr_auc','threshold','confusion_matrix','calibration','shap_additivity_max_error','model_comparison')},indent=2))
    return result


if __name__ == '__main__':
    evaluate()
