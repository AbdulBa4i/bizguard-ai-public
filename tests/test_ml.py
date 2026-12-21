import json
import sys
import unittest
import tempfile
from unittest.mock import patch
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from ml.features import engineer_features, health_score, FEATURES
from ml.train_model import choose_threshold
from schemas.business import BusinessInput, Recommendation, ShapFactor
from services.recommendation_engine import generate_recommendations
from services.ml_service import MLService


class MachineLearningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frame = pd.read_csv(ROOT / "ml/dataset/business_failure_dataset.csv")
        cls.data = BusinessInput(**cls.frame.iloc[0].drop("failed").to_dict())
        cls.service = MLService()

    def test_shared_transformation_and_prediction_additivity(self):
        expected = engineer_features(self.frame.iloc[:1])
        actual = self.service._engineer_row(self.data)
        np.testing.assert_allclose(expected.values, actual.values)
        self.assertEqual(list(actual.columns), FEATURES)
        result = self.service.analyze(self.data)
        self.assertEqual(len(result.shap_factors), 22)
        self.assertLess(result.shap_additivity_error, 1e-4)
        reconstructed = 1 / (1 + np.exp(-(result.base_value + sum(f.shap_value for f in result.shap_factors))))
        self.assertAlmostEqual(reconstructed, result.failure_probability, places=5)
        self.assertEqual(result.predicted_class, int(result.failure_probability >= result.classification_threshold))

    def test_zero_denominators_are_finite_and_disclosed(self):
        data = self.data.model_copy(update={"revenue": 0.0, "total_debt": 0.0, "operating_expenses": 0.0})
        result = self.service.analyze(data)
        self.assertTrue(np.isfinite([r.value for r in result.ratios]).all())
        self.assertTrue(any("floors" in warning for warning in result.warnings))

    def test_invalid_inputs(self):
        for update in ({"revenue": -1}, {"revenue": float("inf")}, {"net_profit": float("nan")},
                       {"employee_count": 1.5}, {"total_assets": 0}, {"sales_growth_yoy": -101}, {"revenue": 1e20}):
            with self.subTest(update=update), self.assertRaises(ValueError):
                BusinessInput(**(self.data.model_dump() | update))
        with self.assertRaises(ValueError):
            engineer_features(pd.DataFrame({"revenue": [1]}))
        with self.assertRaises(ValueError):
            engineer_features(self.frame.iloc[:1].assign(revenue="not-a-number"))

    def test_training_rejects_malformed_csv_and_invalid_schema(self):
        from ml.train_model import train_and_evaluate
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "invalid.csv"
            with patch("ml.train_model.DATASET", path):
                with self.assertRaises(FileNotFoundError):
                    train_and_evaluate()
                for content in ('revenue\n1\n', 'revenue,failed\n"unterminated,1\n'):
                    path.write_text(content)
                    with self.assertRaises(ValueError):
                        train_and_evaluate()
                self.frame.iloc[:2].assign(failed=2).to_csv(path, index=False)
                with self.assertRaises(ValueError):
                    train_and_evaluate()
                pd.concat([self.frame.iloc[:2], self.frame.iloc[:1]]).to_csv(path, index=False)
                with self.assertRaises(ValueError):
                    train_and_evaluate()

    def test_health_score_status_and_bounds(self):
        self.assertEqual(health_score(0.0, 10), (98, "Healthy"))
        self.assertEqual(health_score(1.0, -10), (5, "Critical"))
        self.assertEqual(health_score(0.3, 1.8), (70, "Stable"))
        self.assertEqual(health_score(0.5, 1.8), (50, "Warning"))
        with self.assertRaises(ValueError):
            health_score(1.1, 1.8)

    def test_missing_model_fails_closed(self):
        model = self.service.model
        try:
            self.service.model = None
            with self.assertRaises(RuntimeError):
                self.service.analyze(self.data)
        finally:
            self.service.model = model

    def test_split_isolation_and_threshold(self):
        metadata = json.loads((ROOT / "ml/saved_models/metadata.json").read_text())
        train, validation, test = (set(metadata["split_indices"][key]) for key in ("train", "validation", "test"))
        self.assertFalse(train & validation or train & test or test & validation)
        self.assertEqual(len(train | validation | test), len(self.frame))
        self.assertGreater(choose_threshold([0, 0, 1, 1], np.array([0.1, 0.2, 0.7, 0.8])), 0)

    def test_recommendations_vary_and_are_not_guarantees(self):
        weak = self.data.model_copy(update={"net_profit": -100000, "operating_cash_flow": -50000, "sales_growth_yoy": -10})
        strong = self.data.model_copy(update={"net_profit": self.data.revenue * 0.2,
            "operating_cash_flow": self.data.total_debt * 0.5, "sales_growth_yoy": 20})
        a, b = self.service.analyze(weak), self.service.analyze(strong)
        self.assertNotEqual([r.title for r in a.recommendations], [r.title for r in b.recommendations])
        self.assertFalse(any("15-25%" in r.expected_impact or "3-6 months" in r.expected_impact for r in a.recommendations))

    def test_recommendations_record_only_the_conditions_that_matched(self):
        profile = self.data.model_copy(update={
            "total_assets": 10_000, "total_liabilities": 9_000, "total_debt": 2200,
            "revenue": 1000, "net_profit": 20, "operating_cash_flow": 220,
            "inventory": 2500, "sales_growth_yoy": 0, "working_capital": 2000,
        })
        contribution = ShapFactor(
            feature="debt_to_equity", label="Debt-to-equity", shap_value=0.125, feature_value=2.2,
            direction="increases_risk", impact_magnitude=0.125, explanation="Fixture",
        )

        def reviews(data, factors=()):
            return {r.category: r for r in generate_recommendations(data, 0, [], list(factors))}

        leverage = "Liquidity & Debt Restructuring"
        cash = "Cash Flow & Working Capital"
        profit = "Cost Optimization & Margin Protection"
        self.assertEqual(list(reviews(profile)), ["Strategic Governance"])
        for debt, factors, condition_starts in (
            (2201, [], ["Debt-to-equity proxy"]),
            (2200, [contribution], ["Debt-to-equity was a positive"]),
            (2201, [contribution], ["Debt-to-equity proxy", "Debt-to-equity was a positive"]),
        ):
            with self.subTest(debt=debt, factors=factors):
                matched = reviews(profile.model_copy(update={"total_debt": debt}), factors)[leverage].matched_conditions
                self.assertEqual(len(matched), len(condition_starts))
                self.assertTrue(all(text.startswith(prefix) for text, prefix in zip(matched, condition_starts)))
        self.assertNotIn(leverage, reviews(profile, [contribution.model_copy(
            update={"feature": "inventory"})] * 3 + [contribution]))
        weak = reviews(profile.model_copy(update={"operating_cash_flow": -1.125, "net_profit": -0.125}))
        self.assertEqual(len(weak[cash].matched_conditions), 2)
        self.assertEqual(len(weak[profit].matched_conditions), 2)
        self.assertIn("-1.125 USD", weak[cash].matched_conditions[0])
        self.assertIn("-0.125 USD", weak[profit].matched_conditions[0])

    def test_legacy_recommendation_can_be_loaded_without_recorded_conditions(self):
        original = self.service.analyze(self.data).recommendations[0].model_dump()
        original.pop("matched_conditions")
        self.assertEqual(Recommendation.model_validate(original).matched_conditions, [])

    def test_zero_revenue_and_debt_do_not_trigger_ratio_only_recommendations(self):
        profile = self.data.model_copy(update={
            "revenue": 0, "total_debt": 0, "net_profit": 0, "operating_cash_flow": 0,
        })
        cards = generate_recommendations(profile, 0, [], [])
        self.assertFalse(any(r.category in {"Cash Flow & Working Capital", "Cost Optimization & Margin Protection"}
                             for r in cards))
        loss = profile.model_copy(update={"net_profit": -10, "operating_cash_flow": -20})
        evidence = [line for r in generate_recommendations(loss, 0, [], []) for line in r.matched_conditions]
        self.assertTrue(any(line.startswith("Reported operating cash flow was negative") for line in evidence))
        self.assertTrue(any(line.startswith("Reported net profit was negative") for line in evidence))
        self.assertFalse(any("below 10%" in line or "below 2%" in line for line in evidence))


if __name__ == "__main__":
    unittest.main()
