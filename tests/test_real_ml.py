import hashlib
import json
import unittest
from unittest.mock import patch
import numpy as np
import pandas as pd
from ml.real_data import load_dataset, validate_dataset, validate_inputs, preprocess, health_score, calibrated_probability, SAVED, FEATURES, ROOT
from ml.evaluate_real_model import baseline, signed_log, calibration_metrics
from backend.schemas.research import ResearchInput
from backend.services.real_ml_service import RealMLService


class RealMLTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.x, cls.y = load_dataset()
        cls.meta = json.loads((SAVED/'metadata.json').read_text())
        cls.service = RealMLService()
        cls.input = ResearchInput(mode='research', features=cls.x.iloc[0].to_dict())

    def test_source_target_missing_duplicates_and_schema(self):
        self.assertEqual(len(self.x),6819);self.assertEqual(int(self.y.sum()),220)
        self.assertEqual(len(FEATURES),95)
        frame = self.x.iloc[:10].assign(**{'Bankrupt?':self.y.iloc[:10]})
        for bad in [frame.assign(**{'Bankrupt?':2}),frame.assign(**{'Bankrupt?':np.nan}),
                    frame.assign(**{'Bankrupt?':0}),frame.rename(columns={'Bankrupt?':'failed'}),
                    pd.concat([frame,frame.iloc[:1]]),frame.assign(**{FEATURES[0]:np.nan}),
                    frame.assign(**{'Liability-Assets Flag':.5})]:
            with self.subTest(),self.assertRaises(ValueError):validate_dataset(bad)
        with self.assertRaises(ValueError):validate_inputs(self.x.iloc[:1].assign(revenue=100))
        with self.assertRaises(ValueError):validate_inputs(self.x.iloc[:1].drop(columns=FEATURES[0]))

    def test_preprocessing_has_no_invented_values_and_baseline_training_only(self):
        processed = preprocess(self.x.iloc[:2],self.meta['feature_names'])
        pd.testing.assert_frame_equal(processed,self.x.iloc[:2][self.meta['feature_names']])
        self.assertEqual(self.meta['dropped_constants'],['Net Income Flag'])
        np.testing.assert_allclose(signed_log(np.array([-10,0,10])),[-np.log(11),0,np.log(11)])
        train=self.meta['split_indices']['train']
        pipe=baseline().fit(preprocess(self.x.iloc[train],self.meta['feature_names']),self.y.iloc[train])
        expected=signed_log(self.x.iloc[train][self.meta['feature_names']]).mean(axis=0)
        np.testing.assert_allclose(pipe.named_steps['standardscaler'].mean_,expected)

    def test_test_isolation_calibration_folds_and_validation_threshold(self):
        splits={k:set(v) for k,v in self.meta['split_indices'].items()}
        self.assertFalse(splits['train']&splits['test'] or splits['train']&splits['validation'] or splits['test']&splits['validation'])
        self.assertEqual(len(set.union(*splits.values())),6819)
        all_held=[]
        for fold in self.meta['calibration_folds']:
            fit,held=set(fold['fit']),set(fold['calibration'])
            self.assertFalse(fit&held);self.assertEqual(fit|held,splits['train']);all_held.extend(held)
        self.assertEqual(len(all_held),len(set(all_held)));self.assertEqual(set(all_held),splits['train'])
        from ml.train_real_model import choose_threshold
        val=self.meta['split_indices']['validation']
        x=preprocess(self.x.iloc[val],self.meta['feature_names'])
        m=self.service.model
        p=calibrated_probability(m.predict(x,output_margin=True),self.meta['calibration']) if self.meta['calibration']['applied'] else m.predict_proba(x)[:,1]
        self.assertAlmostEqual(choose_threshold(self.y.iloc[val],p),self.meta['threshold'])
        self.assertTrue(all(int(e['id']) in splits['train'] for e in self.service.examples))

    def test_prediction_shap_calibration_health_and_rules(self):
        r=self.service.analyze(self.input)
        self.assertEqual(r['mode'],'research');self.assertEqual(len(r['shap_factors']),94)
        reconstructed=r['base_value']+sum(f['shap_value'] for f in r['shap_factors'])
        self.assertAlmostEqual(reconstructed,r['raw_model_output'],places=4)
        if r['calibration']['applied']:
            self.assertAlmostEqual(float(calibrated_probability(reconstructed,r['calibration'])),r['failure_probability'],places=5)
        self.assertEqual(r['health_score'],round(100*(1-r['failure_probability'])))
        self.assertEqual(r['predicted_class'],int(r['failure_probability']>=r['classification_threshold']))
        self.assertTrue(r['recommendations']);self.assertTrue(all('measured' in a['expected_impact'] or 'estimated' in a['expected_impact'] for a in r['recommendations']))
        outside=self.input.model_copy(update={'features':self.input.features | {FEATURES[0]:1e6}})
        self.assertTrue(any('Outside observed' in w for w in self.service.analyze(outside)['warnings']))
        with patch.object(self.service,'model',None),self.assertRaises(RuntimeError):self.service.analyze(self.input)

    def test_mode_contract_and_health_edges(self):
        for payload in [{'mode':'demonstration','features':self.input.features},
            {'mode':'research','features':self.input.features|{'Bankrupt?':1}},
            {'mode':'research','features':self.input.features|{FEATURES[0]:True}},
            {'mode':'research','features':self.input.features|{FEATURES[0]:'0.1'}},
            {'mode':'research','features':self.input.features|{FEATURES[0]:float('inf')}}]:
            with self.assertRaises(ValueError):ResearchInput(**payload)
        self.assertEqual(health_score(0),100);self.assertEqual(health_score(1),0)
        with self.assertRaises(ValueError):health_score(float('nan'))
        c=calibration_metrics([0,1],np.array([0.,1.]));self.assertEqual(c['brier'],0);self.assertEqual(sum(b['count'] for b in c['reliability']),2)

    def test_review_rule_boundaries_and_positive_contributors(self):
        rules=[('Debt ratio %','q90','Review liabilities and debt maturities'),
            ('Borrowing dependency','q90','Review reliance on borrowed funding'),
            ('Cash/Total Assets','q10','Review cash availability and short-term commitments'),
            ('Net Income to Total Assets','q10','Review earnings and asset returns'),
            ('Working Capital to Total Assets','q10','Review working capital needs')]
        for feature,quantile,title in rules:
            guide=self.meta['training_ranges'][feature][quantile]
            for value,triggered in [(guide,True),(np.nextafter(guide,-np.inf if quantile=='q90' else np.inf),False)]:
                data=ResearchInput(mode='research',features=self.input.features|{feature:float(value)})
                result=self.service.analyze(data)
                matching=[r for r in result['recommendations'] if r['title']==title]
                self.assertEqual(bool(matching),triggered)
                if matching:
                    self.assertEqual(matching[0]['risk_factor'],feature)
                    self.assertEqual(matching[0]['priority'],'MEDIUM')
                    self.assertIn('percentile',matching[0]['detection_rule'])
                positive=[f['feature'] for f in result['shap_factors'] if f['shap_value']>0][:5]
                self.assertEqual(result['recommendations'][-1]['description'],
                    'Largest positive raw SHAP contributors: '+(', '.join(positive) or 'none for this record'))

    def test_experiment_a_dataset_and_model_preserved(self):
        expected={'ml/dataset/business_failure_dataset.csv':'d908806aa0a5059fd6d1d4eac65d48727ddc450063ee2b81d8acf54b751b2890',
            'ml/saved_models/xgboost_bizguard_model.json':'9be2a3bf1d3581470341ef24553334887dd82e01bb6ee298e87e63d05793f596'}
        for p,digest in expected.items():self.assertEqual(hashlib.sha256((ROOT/p).read_bytes()).hexdigest(),digest)


if __name__=='__main__':unittest.main()
