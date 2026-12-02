"""Train Experiment B; train-only OOF sigmoid calibration, isolated validation/test."""
import hashlib
from datetime import datetime, timezone
import numpy as np
import sklearn
import xgboost
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split, StratifiedKFold
from sklearn.metrics import average_precision_score, brier_score_loss, precision_recall_curve
from xgboost import XGBClassifier
from ml.real_data import (load_dataset, preprocess, FEATURES, DATASET, SAVED, SOURCE_SHA,
                          SOURCE_URL, calibrated_probability, write_json)
from ml.evaluate_real_model import baseline, evaluate


def choose_threshold(y, probabilities):
    precision, recall, thresholds = precision_recall_curve(y, probabilities)
    f2 = 5 * precision[:-1] * recall[:-1] / np.maximum(4 * precision[:-1] + recall[:-1], 1e-12)
    # Predeclared screening tradeoff; not a measured economic optimum.
    eligible = precision[:-1] >= .20
    if not eligible.any():
        raise ValueError('No validation threshold satisfies the predeclared 20% precision floor.')
    return float(thresholds[np.argmax(np.where(eligible, f2, -1))])


def train():
    x, y = load_dataset()
    rest, test = train_test_split(np.arange(len(x)), test_size=.2, stratify=y, random_state=42)
    train, val = train_test_split(rest, test_size=.25, stratify=y.iloc[rest], random_state=42)
    retained = [key for key in FEATURES if x.iloc[train][key].nunique() > 1]
    model_x = preprocess(x, retained)
    weight = float((y.iloc[train] == 0).sum() / (y.iloc[train] == 1).sum())
    search, selected, best = [], None, -1
    for depth in (3, 5):
        for imbalance in (1., weight):
            params = dict(n_estimators=300, max_depth=depth, learning_rate=.04,
                          subsample=.85, colsample_bytree=.85, min_child_weight=3,
                          reg_lambda=2, scale_pos_weight=imbalance, tree_method='hist',
                          eval_metric='logloss', random_state=42, n_jobs=2)
            candidate = XGBClassifier(**params).fit(model_x.iloc[train], y.iloc[train])
            ap = float(average_precision_score(y.iloc[val], candidate.predict_proba(model_x.iloc[val])[:, 1]))
            search.append({'params': params, 'validation_pr_auc': ap})
            if ap > best:
                selected, best, selected_params = candidate, ap, params
    oof = np.empty(len(train))
    folds = []
    for fit, held in StratifiedKFold(5, shuffle=True, random_state=42).split(model_x.iloc[train], y.iloc[train]):
        # Recompute positive weight inside each fit fold, not using its held-out labels.
        fold_params = selected_params.copy()
        if selected_params['scale_pos_weight'] != 1:
            fold_params['scale_pos_weight'] = float((y.iloc[train[fit]] == 0).sum() / (y.iloc[train[fit]] == 1).sum())
        estimator = XGBClassifier(**fold_params).fit(model_x.iloc[train[fit]], y.iloc[train[fit]])
        oof[held] = estimator.predict(model_x.iloc[train[held]], output_margin=True)
        folds.append({'fit': train[fit].tolist(), 'calibration': train[held].tolist()})
    calibrator = LogisticRegression(C=1e6, max_iter=2000, random_state=42).fit(oof.reshape(-1, 1), y.iloc[train])
    calibration = {'slope': float(calibrator.coef_[0, 0]), 'intercept': float(calibrator.intercept_[0]),
                   'method': 'Unweighted sigmoid logistic mapping of five-fold training OOF raw margins'}
    if calibration['slope'] <= 0:
        raise ValueError('Calibration reverses ranking; investigate before publishing.')
    raw_val = selected.predict(model_x.iloc[val], output_margin=True)
    p_val = selected.predict_proba(model_x.iloc[val])[:, 1]
    cal_val = calibrated_probability(raw_val, calibration)
    calibration['validation_uncalibrated_brier'] = float(brier_score_loss(y.iloc[val], p_val))
    calibration['validation_calibrated_brier'] = float(brier_score_loss(y.iloc[val], cal_val))
    calibration['applied'] = calibration['validation_calibrated_brier'] < calibration['validation_uncalibrated_brier']
    threshold = choose_threshold(y.iloc[val], cal_val if calibration['applied'] else p_val)
    lr_search, best_lr = [], -1
    for c in (.1, 1.):
        lr = baseline(c).fit(model_x.iloc[train], y.iloc[train])
        prob = lr.predict_proba(model_x.iloc[val])[:, 1]
        ap = float(average_precision_score(y.iloc[val], prob))
        lr_search.append({'C': c, 'validation_pr_auc': ap})
        if ap > best_lr:
            best_lr, lr_c, lr_threshold = ap, c, choose_threshold(y.iloc[val], prob)
    SAVED.mkdir(parents=True, exist_ok=True)
    selected.save_model(SAVED / 'xgboost.json')
    model_hash = hashlib.sha256((SAVED / 'xgboost.json').read_bytes()).hexdigest()
    metadata = {'model_version': model_hash[:12], 'model_sha256': model_hash,
        'trained_at': datetime.now(timezone.utc).isoformat(), 'dataset_sha256': SOURCE_SHA,
        'dataset': {'name': 'UCI Taiwanese Bankruptcy Prediction', 'synthetic': False,
            'source': SOURCE_URL, 'license': 'CC BY 4.0', 'doi': '10.24432/C5004D',
            'target': 'Bankrupt? (original 0/1): company bankruptcy under Taiwan Stock Exchange business regulations',
            'prediction_horizon': None, 'period': '1999–2009; Taiwan Economic Journal'},
        'input_features': FEATURES, 'feature_names': retained,
        'dropped_constants': [f for f in FEATURES if f not in retained],
        'threshold': threshold, 'baseline_threshold': lr_threshold, 'baseline_C': lr_c,
        'threshold_method': 'Maximize validation F2 subject to precision >= 0.20; no test tuning',
        'algorithm_params': selected_params, 'validation_search': search, 'baseline_search': lr_search,
        'calibration': calibration, 'calibration_folds': folds,
        'sample_counts': {'total_samples': len(x), 'train_samples': len(train),
            'validation_samples': len(val), 'test_samples': len(test), 'positive_rate_percent': float(y.mean()*100)},
        'split_indices': {'train': train.tolist(), 'validation': val.tolist(), 'test': test.tolist()},
        'class_counts': {name: {'0': int((y.iloc[ix] == 0).sum()), '1': int((y.iloc[ix] == 1).sum())}
            for name, ix in [('all', np.arange(len(x))), ('train', train), ('validation', val), ('test', test)]},
        'training_ranges': {f: {'min': float(x.iloc[train][f].min()), 'max': float(x.iloc[train][f].max()),
            'q10': float(x.iloc[train][f].quantile(.1)), 'q90': float(x.iloc[train][f].quantile(.9))} for f in FEATURES},
        'versions': {'xgboost': xgboost.__version__, 'sklearn': sklearn.__version__}}
    write_json(SAVED / 'metadata.json', metadata)
    # Deterministic training examples, not selected by test performance or synthetic labels.
    examples = []
    for label in (0, 1):
        index = next(int(i) for i in sorted(train) if y.iloc[i] == label)
        examples.append({'id': str(index), 'title': f'UCI training record {index}',
            'observed_target': int(y.iloc[index]), 'data': x.iloc[index].to_dict(), 'partition': 'training'})
    write_json(SAVED / 'examples.json', examples)
    print('Real model trained; validation selected parameters/calibration/threshold before test evaluation.', flush=True)
    evaluate()


if __name__ == '__main__':
    train()
