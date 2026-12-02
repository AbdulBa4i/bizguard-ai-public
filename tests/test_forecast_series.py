import sys
import unittest
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from services.forecast_series import Point, future_dates, prepare
from services.sales_forecast import eligible_models, error_metrics, predict
from services.transaction_analytics import normalize_records


def line(identifier, day, product="Desk", quantity="2", revenue="20 GBP"):
    return identifier, day, product, "Furniture", quantity, "10 GBP", revenue, "North"


class ForecastSeriesTests(unittest.TestCase):
    def test_preserves_known_zero_and_requires_attestation_for_missing_periods(self):
        records = [line("1", "2026-01-01"), line("3", "2026-01-03", quantity="0", revenue="0 GBP")]
        lines = normalize_records([records[0], *records])
        uncertain = prepare(lines, "revenue", "7d", None, False)
        self.assertEqual([(point.value, point.coverage) for point in uncertain.history],
                         [(Decimal(20), "observed"), (None, "unknown"), (Decimal(0), "observed")])
        self.assertEqual(len(uncertain.run), 1)
        self.assertIn("Excluded 1 identical CSV lines", uncertain.warnings[0])
        confirmed = prepare(lines, "revenue", "7d", None, True)
        self.assertEqual(confirmed.history[1], Point(date(2026, 1, 2), Decimal(0), "confirmed_zero"))
        self.assertEqual(len(confirmed.run), 3)
        self.assertFalse(confirmed.ready)

    def test_invalid_values_and_dates_are_not_replaced_by_zero(self):
        records = normalize_records([line("1", "2026-01-01"), line("2", "2026-01-02", revenue="n/a"),
                                     line("3", "31/99/2026"), line("4", "2026-01-04")])
        result = prepare(records, "revenue", "7d", None, True)
        self.assertIn("missing or invalid dates", result.reason)
        self.assertIsNone(result.history[1].value)
        self.assertIsNone(result.history[2].value)
        self.assertFalse(result.ready)
        mixed = normalize_records([line("1", "2026-01-01"), line("2", "2026-01-02", revenue="30 USD")])
        self.assertIn("one currency", prepare(mixed, "revenue", "7d", None, True).reason)
        self.assertFalse(prepare(mixed, "units", "7d", None, True).ready)

    def test_calendar_edges_and_unseen_product(self):
        first = date(2024, 2, 1)
        samples = [line(str(index), (first + timedelta(days=index)).isoformat()) for index in range(29)]
        lines = normalize_records(samples)
        month = prepare(lines, "revenue", "1m", None, False)
        self.assertEqual(month.history, (Point(first, Decimal(580), "observed"),))
        self.assertEqual(future_dates(first, "monthly", 1), (date(2024, 3, 1),))
        week = prepare(lines, "units", "4w", None, True)
        self.assertEqual(week.history[0].coverage, "partial")
        self.assertEqual(week.history[-1].coverage, "partial")
        self.assertEqual(week.history[1].value, Decimal(14))
        self.assertIn("incomplete", week.reason)
        self.assertEqual(prepare(lines, "units", "7d", "Unseen", True).history, ())
        self.assertIn("no recorded sales", prepare(lines, "units", "7d", "Unseen", True).reason)

    def test_missing_days_within_months_and_weeks_require_coverage(self):
        lines = normalize_records([line("1", "2026-02-01"), line("2", "2026-02-28")])
        self.assertIsNone(prepare(lines, "revenue", "1m", None, False).history[0].value)
        self.assertEqual(prepare(lines, "revenue", "1m", None, True).history[0].value, Decimal(40))

    def test_counts_distinct_orders_and_excludes_ambiguous_cross_period_ids(self):
        lines = normalize_records([line("a", "2026-01-01"), line("a", "2026-01-01", product="Chair"),
                                   line("b", "2026-01-01"), line("b", "2026-01-02"), line("c", "2026-01-03")])
        result = prepare(lines, "transactions", "7d", None, True)
        self.assertEqual([point.value for point in result.history], [None, None, Decimal(1)])
        only_same_period = prepare(normalize_records([line("a", "2026-01-01"), line("a", "2026-01-01", product="Chair")]),
                                   "transactions", "7d", None, False)
        self.assertEqual(only_same_period.history[0].value, Decimal(1))

    def test_1000_rows_split_by_calendar_and_gate_model_capacity(self):
        start = date(2023, 1, 1)
        records = normalize_records([
            line(str(i), (start + timedelta(days=i % 400)).isoformat()) for i in range(1000)
        ])
        ninety = prepare(records, "revenue", "90d", None, False)
        self.assertEqual(len(ninety.run), 400)
        self.assertEqual(ninety.minimum_periods, 291)
        self.assertEqual(ninety.initial_size, 130)
        self.assertEqual(eligible_models(ninety), ("naive", "mean", "linear", "forest", "xgboost"))
        twenty_eight = normalize_records([
            line(str(i), (start + timedelta(days=i % 28)).isoformat()) for i in range(1000)
        ])
        self.assertFalse(prepare(twenty_eight, "revenue", "7d", None, False).ready)
        self.assertEqual(eligible_models(prepare(twenty_eight, "revenue", "7d", None, False)), ())

    def test_error_metrics_preserve_zero_actual_and_signed_errors(self):
        metrics = error_metrics([(0, 2), (-2, -1), (5, 0)])
        self.assertEqual(metrics["count"], 3)
        self.assertEqual(metrics["mape_count"], 1)
        self.assertEqual(metrics["mape"], 100)
        self.assertEqual(metrics["mae"], 8 / 3)
        self.assertAlmostEqual(metrics["rmse"], (30 / 3) ** 0.5)
        self.assertIsNone(error_metrics([(0, 1)])["mape"])
        self.assertEqual(predict("linear", {"slope": -1, "intercept": 1}, [2, 1], "daily", 2, "transactions"), [0, 0])
