"""Isolated research inference: actual UCI fields, native SHAP, explicit calibration."""
import hashlib
import json
import logging
import uuid
from datetime import datetime, timezone
import pandas as pd
import shap
from xgboost import XGBClassifier
from ml.real_data import FEATURES, SAVED, SOURCE_SHA, preprocess, calibrated_probability, health_score


class RealMLService:
    def __init__(self):
        self.model = self.explainer = None
        self.metadata, self.metrics, self.examples = {}, {}, []
        try:
            meta = json.loads((SAVED/'metadata.json').read_text())
            if meta['dataset_sha256'] != SOURCE_SHA or meta['dataset']['synthetic'] or meta['input_features'] != FEATURES:
                raise ValueError('Research provenance/schema mismatch')
            if hashlib.sha256((SAVED/'xgboost.json').read_bytes()).hexdigest() != meta['model_sha256']:
                raise ValueError('Research model integrity mismatch')
            metrics = json.loads((SAVED/'evaluation_metrics.json').read_text())
            if metrics['model_version'] != meta['model_version']:
                raise ValueError('Research evaluation version mismatch')
            model = XGBClassifier();model.load_model(SAVED/'xgboost.json')
            if list(model.get_booster().feature_names) != meta['feature_names']:
                raise ValueError('Research model input mismatch')
            examples = json.loads((SAVED/'examples.json').read_text())
            for example in examples:
                if int(example['id']) not in meta['split_indices']['train']:
                    raise ValueError('Published example is not a training record')
                preprocess(pd.DataFrame([example['data']]), meta['feature_names'])
            self.model, self.explainer = model, shap.TreeExplainer(model, feature_perturbation="tree_path_dependent", model_output="raw")
            self.metadata, self.metrics, self.examples = meta, metrics, examples
        except Exception:
            logging.exception('Research model initialization failed; synthetic mode remains available')

    def analyze(self, data):
        if self.model is None or self.explainer is None:
            raise RuntimeError('Research model unavailable')
        row = preprocess(pd.DataFrame([data.features]), self.metadata['feature_names'])
        raw = float(self.model.predict(row, output_margin=True)[0])
        uncal = float(self.model.predict_proba(row)[0,1])
        mapping = self.metadata['calibration']
        probability = float(calibrated_probability(raw, mapping)) if mapping['applied'] else uncal
        explanation = self.explainer(row)
        base = float(explanation.base_values[0])
        values = explanation.values[0]
        error = abs(base + float(values.sum()) - raw)
        if error > 1e-4:
            raise RuntimeError('Research SHAP does not reconstruct the native model')
        factors = [{'feature':f, 'label':f, 'shap_value':float(v), 'feature_value':data.features[f],
            'direction':'increases_risk' if v > 0 else 'reduces_risk', 'impact_magnitude':abs(float(v)),
            'explanation':f'{float(v):+.4f} raw log-odds contribution; model association, not a causal effect.'}
            for f,v in zip(self.metadata['feature_names'],values)]
        factors.sort(key=lambda f:-f['impact_magnitude'])
        score = health_score(probability)
        predicted = int(probability >= self.metadata['threshold'])
        warnings = ['Research classifier for the original Taiwanese bankruptcy label; no validated forecast horizon.',
            'Use supplied dataset units. Original scaling parameters and dates/company identifiers are unavailable; fresh statement entry is not validated.',
            'Health Score = round(100 × (1 − calibrated score)); a model-derived analytical indicator, not an official credit score, regulated financial rating, independent accounting assessment or guarantee of financial health.',
            'SHAP explains raw XGBoost log-odds before sigmoid calibration; recommendations are review rules with no measured preventive effect.']
        outside = [f for f,r in self.metadata['training_ranges'].items() if not r['min'] <= data.features[f] <= r['max']]
        if outside:
            warnings.append('Outside observed training ranges: '+', '.join(outside))
        # Review guides from training quantiles; source units do not support conventional ratio cutoffs.
        rules = [('Debt ratio %','high','Leverage','Review liabilities and debt maturities'),
            ('Borrowing dependency','high','Leverage','Review reliance on borrowed funding'),
            ('Cash/Total Assets','low','Liquidity','Review cash availability and short-term commitments'),
            ('Net Income to Total Assets','low','Profitability','Review earnings and asset returns'),
            ('Working Capital to Total Assets','low','Liquidity','Review working capital needs')]
        recs = []
        for feature, direction, category, title in rules:
            guide = self.metadata['training_ranges'][feature]['q90' if direction == 'high' else 'q10']
            value = data.features[feature]
            if (direction == 'high' and value >= guide) or (direction == 'low' and value <= guide):
                recs.append({'id':str(uuid.uuid4()), 'priority':'MEDIUM', 'category':category, 'title':title,
                    'risk_factor':feature, 'detection_rule':f'{feature} {">=" if direction == "high" else "<="} training {"90th" if direction == "high" else "10th"} percentile ({guide:.6g})',
                    'description':f'Rule: supplied {feature} = {value:.6g}, {direction} relative to the training '+
                        f'{"90th" if direction == "high" else "10th"} percentile ({guide:.6g}). This is a dataset review guide, not an industry benchmark.',
                    'actionable_steps':['Verify the underlying statements and source scaling before interpreting this value.',
                        'Review the relevant financing, liquidity or profitability records with a qualified adviser.'],
                    'expected_impact':'Review suggestion only; no risk reduction or causal benefit is estimated.'})
        recs.append({'id':str(uuid.uuid4()),'priority':'LOW','category':'Model review','title':'Review the explanation and data quality',
            'risk_factor':'Positive model contributions and input applicability',
            'detection_rule':'Always show a data-quality review; list up to five largest strictly positive raw SHAP contributors.',
            'description':'Largest positive raw SHAP contributors: '+(', '.join([f['feature'] for f in factors if f['shap_value'] > 0][:5]) or 'none for this record'),
            'actionable_steps':['Check the supplied values and their original definitions.', 'Treat this historical dataset model as research evidence; assess applicability before any business decision.'],
            'expected_impact':'No preventive benefit has been measured.'})
        return {'id':str(uuid.uuid4()),'timestamp':datetime.now(timezone.utc).isoformat(),
            'company_name':data.record_name,'industry':'UCI research record; sector unavailable',
            'mode':'research','dataset_kind':'verified real-world research', 'model_version':self.metadata['model_version'],
            'model_sha256':self.metadata['model_sha256'], 'explanation_contract':'uci-572/source-94/tree-path/v1',
            'failure_probability':probability,'failure_probability_percent':round(probability*100,1),
            'uncalibrated_probability':uncal,'calibration':mapping, 'classification_threshold':self.metadata['threshold'],
            'predicted_class':predicted,'risk_level':'BANKRUPTCY CLASS FLAGGED' if predicted else 'NON-BANKRUPTCY CLASS',
            'risk_color':'red' if predicted else 'green','health_score':score,'health_status':'Model-derived indicator',
            'ratios':[], 'inputs':data.model_dump(), 'base_value':base, 'raw_model_output':raw,
            'shap_output':'raw_log_odds_before_calibration', 'shap_additivity_error':error,
            'shap_factors':factors,'recommendations':recs,'warnings':warnings}
