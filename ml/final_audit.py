"""Read-only frozen-model audit; validation sensitivity never selects a new model."""
import hashlib
import json
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import shap
from xgboost import XGBClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import brier_score_loss
from ml.real_data import load_dataset, preprocess, calibrated_probability, FEATURES, SAVED, OUTPUT, SOURCE_SHA, write_json
from ml.evaluate_model import measurements
from ml.evaluate_real_model import baseline, signed_log
from ml.train_real_model import choose_threshold


def audit():
    meta = json.loads((SAVED/'metadata.json').read_text())
    recorded = json.loads((SAVED/'evaluation_metrics.json').read_text())
    x, y = load_dataset()
    splits = {k: np.asarray(v) for k,v in meta['split_indices'].items()}
    sets = {k: set(v) for k,v in splits.items()}
    assert sum(map(len, sets.values())) == len(x) == len(set.union(*sets.values()))
    rest, expected_test = train_test_split(np.arange(len(x)), test_size=.2, stratify=y, random_state=42)
    expected_train, expected_val = train_test_split(rest, test_size=.25, stratify=y.iloc[rest], random_state=42)
    for name, expected in [('train',expected_train),('validation',expected_val),('test',expected_test)]:
        np.testing.assert_array_equal(splits[name],expected)
    train, val, test = (splits[k] for k in ('train','validation','test'))
    assert 'Bankrupt?' not in FEATURES and meta['input_features'] == FEATURES
    retained = [f for f in FEATURES if x.iloc[train][f].nunique()>1]
    assert retained == meta['feature_names'] and meta['dropped_constants'] == ['Net Income Flag']
    for f in FEATURES:
        r = meta['training_ranges'][f]
        np.testing.assert_allclose([r['min'],r['max'],r['q10'],r['q90']],
            [x.iloc[train][f].min(),x.iloc[train][f].max(),x.iloc[train][f].quantile(.1),x.iloc[train][f].quantile(.9)])
    held = []
    for fold in meta['calibration_folds']:
        fit, cal = set(fold['fit']),set(fold['calibration'])
        assert not fit & cal and fit | cal == sets['train']
        held.extend(cal)
    assert len(held)==len(set(held))==len(train) and set(held)==sets['train']
    for e in json.loads((SAVED/'examples.json').read_text()):
        i=int(e['id']);assert i in sets['train'] and e['observed_target']==int(y.iloc[i])
        pd.testing.assert_series_equal(pd.Series(e['data'])[FEATURES],x.iloc[i],check_names=False)
    digest=hashlib.sha256((SAVED/'xgboost.json').read_bytes()).hexdigest()
    assert digest==meta['model_sha256'] and meta['dataset_sha256']==SOURCE_SHA
    selected=max(meta['validation_search'],key=lambda s:s['validation_pr_auc'])
    assert selected['params']==meta['algorithm_params']
    assert meta['baseline_C']==max(meta['baseline_search'],key=lambda s:s['validation_pr_auc'])['C']
    model=XGBClassifier();model.load_model(SAVED/'xgboost.json')
    assert model.get_booster().feature_names==retained
    model_x=preprocess(x,retained)
    raw_val=model.predict(model_x.iloc[val],output_margin=True)
    uncal_val=model.predict_proba(model_x.iloc[val])[:,1]
    cal_val=calibrated_probability(raw_val,meta['calibration'])
    assert meta['calibration']['slope']>0
    before=float(brier_score_loss(y.iloc[val],uncal_val));after=float(brier_score_loss(y.iloc[val],cal_val))
    np.testing.assert_allclose([before,after],[meta['calibration']['validation_uncalibrated_brier'],meta['calibration']['validation_calibrated_brier']])
    assert meta['calibration']['applied']==(after<before)
    val_prob=cal_val if meta['calibration']['applied'] else uncal_val
    assert choose_threshold(y.iloc[val],val_prob)==meta['threshold']
    lr=baseline(meta['baseline_C']).fit(model_x.iloc[train],y.iloc[train])
    np.testing.assert_allclose(lr.named_steps['standardscaler'].mean_,signed_log(model_x.iloc[train]).mean(axis=0))
    assert choose_threshold(y.iloc[val],lr.predict_proba(model_x.iloc[val])[:,1])==meta['baseline_threshold']
    thresholds=sorted(set([.05,.10,.12,.14,meta['threshold'],.15,.16,.18,.20,.25,.30,.50]))
    rows=[]
    for t in thresholds:
        m=measurements(y.iloc[val],val_prob,t);cm=m['confusion_matrix']
        rows.append({'threshold':t,'precision':m['precision'],'recall':m['recall'],'f1':m['f1_score'],
                     'false_positives':cm['false_positives'],'false_negatives':cm['false_negatives']})
    raw_test=model.predict(model_x.iloc[test],output_margin=True)
    test_prob=calibrated_probability(raw_test,meta['calibration']) if meta['calibration']['applied'] else model.predict_proba(model_x.iloc[test])[:,1]
    final=measurements(y.iloc[test],test_prob,meta['threshold'])
    lr_test=measurements(y.iloc[test],lr.predict_proba(model_x.iloc[test])[:,1],meta['baseline_threshold'])
    for got, saved in [(final,recorded),(lr_test,recorded['model_comparison'][1])]:
        assert got['confusion_matrix']==saved['confusion_matrix']
        for key in ('precision','recall','f1_score','accuracy','roc_auc','pr_auc','brier_score'):
            np.testing.assert_allclose(got[key],saved[key],rtol=1e-10,atol=1e-10)
    predictions=pd.read_csv(OUTPUT/'test_predictions.csv')
    np.testing.assert_array_equal(predictions.row_index,test)
    np.testing.assert_array_equal(predictions.target,y.iloc[test])
    np.testing.assert_allclose(predictions.probability,test_prob,rtol=1e-10,atol=1e-10)
    np.testing.assert_array_equal(predictions.prediction,(test_prob>=meta['threshold']).astype(int))
    exp=shap.TreeExplainer(model)(model_x.iloc[test])
    error=float(np.max(np.abs(exp.base_values+exp.values.sum(axis=1)-raw_test)))
    assert error<1e-4
    output=OUTPUT/'finalization';output.mkdir(parents=True,exist_ok=True)
    pd.DataFrame(rows).to_csv(output/'validation_thresholds.csv',index=False)
    pd.DataFrame({'row_index':val,'target':y.iloc[val].values,'probability':val_prob}).to_csv(output/'validation_predictions.csv',index=False)
    result={'executed_at':datetime.now(timezone.utc).isoformat(),'model_version':meta['model_version'],
        'model_sha256':digest,'dataset_sha256':SOURCE_SHA,'audit_status':'PASS',
        'scope':'No implemented target/preprocessing/test-selection leakage identified; source/entity/time leakage cannot be excluded.',
        'threshold_frozen':meta['threshold'],'sensitivity_partition':'validation only','validation_thresholds':rows,
        'validation_brier':{'before':before,'after':after},'frozen_test':final,'baseline_test':lr_test,
        'shap_additivity_max_error':error,
        'checks':['source/model hashes','exact seed42 disjoint complete splits','target excluded','train-only constants/ranges/scaler',
                  'disjoint exhaustive training OOF folds','unchanged training examples','validation-only parameter/calibration/threshold selection',
                  'independent XGB/LR metrics and stored CSV parity','test SHAP raw-margin reconstruction']}
    write_json(output/'audit.json',result)
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig,axes=plt.subplots(1,2,figsize=(11,4))
    for key in ('precision','recall','f1'):
        axes[0].plot([r['threshold'] for r in rows],[r[key] for r in rows],'.-',label=key)
    for key in ('false_positives','false_negatives'):
        axes[1].plot([r['threshold'] for r in rows],[r[key] for r in rows],'.-',label=key)
    for ax in axes:
        ax.axvline(meta['threshold'],color='grey',linestyle='--',label='Frozen validation threshold')
        ax.set(xlabel='Calibrated score threshold');ax.legend(fontsize=8)
    axes[0].set(ylabel='Metric',ylim=(0,1));axes[1].set(ylabel='Number of records')
    fig.suptitle('Validation sensitivity only · no test-based threshold optimization');fig.tight_layout()
    fig.savefig(output/'validation_thresholds.png',dpi=180);plt.close(fig)
    print(json.dumps({'audit':'PASS','threshold':meta['threshold'],'validation_thresholds':rows,
                     'frozen_test':final['confusion_matrix'],'shap_max_error':error},indent=2))
    return result


if __name__=='__main__':
    audit()
