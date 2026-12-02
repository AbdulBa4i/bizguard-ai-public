"""These tests fit new forecasting models. Execute separately from non-training regression."""

import json
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from services.forecast_series import prepare
from services.sales_forecast import chronology, fit, future_view, predict
from services.transaction_analytics import normalize_records


def increasing(days=400, holdout_spike=0):
    start = date(2024, 1, 1)
    return normalize_records([
        (str(i), (start + timedelta(days=i)).isoformat(), "Desk", "Office", "2", "10",
         str(200 + i + (holdout_spike if i >= days - 30 else 0)), "North")
        for i in range(days)
    ])


class SalesForecastTrainingTests(unittest.TestCase):
    def test_train_candidates_for_matched_chronological_origins(self):
        regular = prepare(increasing(), "revenue", "30d", None, False)
        artifact, evaluation = chronology(regular, "revenue", "auto")
        self.assertEqual(evaluation["method"], "linear")
        self.assertEqual(len(evaluation["comparison"]), 5)
        self.assertLess(evaluation["final_test"]["mae"], 1e-8)
        self.assertEqual(evaluation["final_test"]["count"], 30)
        self.assertIsNotNone(evaluation["band_width"])
        split = evaluation["split"]
        self.assertLess(split["initial_train_end"], split["validation_start"])
        self.assertLess(split["validation_end"], split["holdout_start"])
        self.assertTrue(all(point["date"] > point["origin"] for point in evaluation["holdout"]))
        forecast = future_view(evaluation, artifact, regular, "revenue")
        self.assertEqual(len(forecast["future"]), 30)
        self.assertGreater(forecast["future"][0]["date"], split["holdout_end"])
        self.assertAlmostEqual(forecast["forecast_total"], sum(range(600, 630)))

        shifted = prepare(increasing(holdout_spike=1_000), "revenue", "30d", None, False)
        _, shifted_eval = chronology(shifted, "revenue", "auto")
        self.assertEqual(shifted_eval["comparison"], evaluation["comparison"])
        self.assertEqual(shifted_eval["recommended"], evaluation["recommended"])
        self.assertGreater(shifted_eval["final_test"]["mae"], 999)

    def test_train_and_load_each_artifact_without_refitting(self):
        values = [float(50 + (i % 7) * 8 + i // 5) for i in range(100)]
        for method in ("naive", "mean", "linear", "forest", "xgboost"):
            with self.subTest(method=method):
                fitted = fit(method, values, "daily")
                original = predict(method, fitted, values, "daily", 7, "revenue")
                restored = json.loads(json.dumps(fitted, allow_nan=False))
                self.assertEqual(predict(method, restored, values, "daily", 7, "revenue"), original)

    def test_train_monthly_and_horizon_90_when_history_allows(self):
        prepared = prepare(increasing(), "transactions", "90d", None, False)
        saved, result = chronology(prepared, "transactions", "naive")
        self.assertEqual(len(future_view(result, saved, prepared, "transactions")["future"]), 90)
        self.assertEqual(result["final_test"]["mae"], 0)

        lines = normalize_records([
            (f"{year}-{month}", f"{year}-{month:02d}-01", "Desk", "Office", "1", "10", "10", "North")
            for year in (2024, 2025) for month in range(1, 13)
        ] + [("end", "2025-12-31", "Desk", "Office", "0", "10", "0", "North")])
        monthly = prepare(lines, "revenue", "1m", None, True)
        model, evaluation = chronology(monthly, "revenue", "auto")
        future = future_view(evaluation, model, monthly, "revenue")
        self.assertEqual(future["future"][0]["date"], "2026-01-01")
        self.assertEqual(evaluation["final_test"]["count"], 3)
        self.assertIsNone(evaluation["band_width"])
