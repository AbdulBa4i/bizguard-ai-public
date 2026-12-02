"""Artificial unit fixtures only: no database, business history, fitting or persistence."""
import copy
import json
import subprocess
import sys
import unittest
from decimal import Context, Decimal, ROUND_DOWN, localcontext
from pathlib import Path

from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from schemas.forecast_evaluation import EvaluationRequest, POLICY_VERSION
from services.forecast_evaluation import evaluate_baselines


def fixture(count):
    # The confirmation simulates supplied actuals for contract testing, never real financial evidence.
    rows = []
    for index in range(count):
        month = f"{2020 + index // 12:04d}-{index % 12 + 1:02d}"
        rows.append(dict(id=f"unit-{month}", business_id="UNIT-ONLY", reporting_month=month,
                         revision=1, source_reference="ARTIFICIAL UNIT FIXTURE ONLY", actuals_confirmed=True,
                         revenue=str(index + 1), total_expenses=str(2 * index),
                         net_profit=str(-index), net_cash_flow=str(-2 * index),
                         closing_cash_balance=str(100 + index)))
    return dict(business_id="UNIT-ONLY", currency_code="INR", accounting_basis="accrual",
                observation_revision=count, as_of_month=rows[-1]["reporting_month"] if rows else "2020-01",
                observations=rows)


def select(result, metric="revenue", horizon=3, baseline="last_observation"):
    return next(item for item in result.evaluations
                if (item.metric, item.horizon, item.baseline) == (metric, horizon, baseline))


class ForecastEvaluationTests(unittest.TestCase):
    def test_exact_horizon_dates_calendar_order_and_expanding_prefixes(self):
        data = fixture(48)
        result = evaluate_baselines(data)
        for horizon, final_month in ((3, "2021-03"), (6, "2021-06"), (12, "2021-12")):
            item = select(result, horizon=horizon)
            origin = item.origins[0]
            self.assertEqual(origin.training_start_month, "2020-01")
            self.assertEqual(origin.training_cutoff, "2020-12")
            self.assertEqual(origin.forecast_origin, "2020-12")
            self.assertEqual(origin.predictions[0].target_month, "2021-01")
            self.assertEqual(origin.predictions[-1].target_month, final_month)
            self.assertEqual([point.lead for point in origin.predictions], list(range(1, horizon + 1)))
            self.assertEqual(item.origins[1].forecast_origin, "2021-01")
            self.assertEqual(len(item.origins[1].training_observation_revisions), 13)
            self.assertTrue(all(reference.reporting_month <= origin.training_cutoff
                                for reference in origin.training_observation_revisions))
            self.assertTrue(all(point.target_month > origin.training_cutoff for point in origin.predictions))

    def test_last_and_mean_use_only_the_expanding_training_prefix(self):
        result = evaluate_baselines(fixture(30))
        last = select(result).origins
        mean = select(result, baseline="historical_mean").origins
        self.assertEqual(last[0].predictions[0].forecast, Decimal(12))
        self.assertEqual(mean[0].predictions[0].forecast, Decimal("6.5"))
        self.assertEqual(mean[1].predictions[0].forecast, Decimal(7))
        self.assertEqual([o.forecast_origin for o in last], [o.forecast_origin for o in mean])

    def test_future_perturbation_cannot_change_earlier_forecasts_or_candidate_set(self):
        data = fixture(48)
        changed = copy.deepcopy(data)
        for row in changed["observations"]:
            if row["reporting_month"] > "2021-12":
                for key in ("revenue", "total_expenses", "net_profit", "net_cash_flow", "closing_cash_balance"):
                    row[key] = "999999"
        first, second = evaluate_baselines(data), evaluate_baselines(changed)
        for a, b in zip(first.evaluations, second.evaluations):
            self.assertEqual(a.eligible_complete_origin_count, b.eligible_complete_origin_count)
            early_a = [(o.forecast_origin, o.training_observation_revisions,
                        tuple(p.forecast for p in o.predictions)) for o in a.origins if o.forecast_origin <= "2021-12"]
            early_b = [(o.forecast_origin, o.training_observation_revisions,
                        tuple(p.forecast for p in o.predictions)) for o in b.origins if o.forecast_origin <= "2021-12"]
            self.assertEqual(early_a, early_b)
        self.assertFalse(first.model_selection_performed)

    def test_missing_calendar_month_restarts_run_without_compression(self):
        data = fixture(36)
        del data["observations"][12]  # January 2021: runs of 12 and 23 months.
        item = select(evaluate_baselines(data))
        self.assertEqual(item.eligible_complete_origin_count, 9)
        self.assertEqual(item.origins[0].training_start_month, "2021-02")
        self.assertEqual(item.origins[0].forecast_origin, "2022-01")
        self.assertEqual(item.origins[0].predictions[0].target_month, "2022-02")
        self.assertTrue(all(o.training_start_month == "2021-02" for o in item.origins))

    def test_nulls_are_unavailable_per_metric_and_never_zero_filled(self):
        data = fixture(36)
        data["observations"][12]["net_cash_flow"] = None
        result = evaluate_baselines(data)
        self.assertEqual(select(result).eligible_complete_origin_count, 22)
        self.assertEqual(select(result, "net_cash_flow").eligible_complete_origin_count, 9)
        self.assertIsNone(data["observations"][12]["net_cash_flow"])
        for row in data["observations"]:
            row["net_cash_flow"] = None
        absent = select(evaluate_baselines(data), "net_cash_flow")
        self.assertEqual(absent.summary.origin_count, 0)
        self.assertIsNone(absent.summary.by_lead[0].mae)
        for row in data["observations"]:
            row["net_cash_flow"] = "0"
        zeros = select(evaluate_baselines(data), "net_cash_flow")
        self.assertEqual(zeros.summary.origin_count, 22)
        self.assertEqual(zeros.summary.by_lead[0].mae, Decimal(0))

    def test_seasonal_naive_requires_24_prior_contiguous_measurements(self):
        self.assertEqual(select(evaluate_baselines(fixture(26)), baseline="seasonal_naive").summary.origin_count, 0)
        first = select(evaluate_baselines(fixture(27)), baseline="seasonal_naive")
        self.assertEqual(first.summary.origin_count, 1)
        self.assertEqual(first.origins[0].forecast_origin, "2021-12")
        data = fixture(36)
        data["observations"][12]["revenue"] = None
        self.assertEqual(select(evaluate_baselines(data), baseline="seasonal_naive").summary.origin_count, 0)

    def test_seasonal_lags_use_same_calendar_month_in_prior_year(self):
        result = evaluate_baselines(fixture(36))
        origin = select(result, horizon=12, baseline="seasonal_naive").origins[0]
        self.assertEqual(origin.training_cutoff, "2021-12")
        self.assertEqual([p.target_month for p in origin.predictions], [f"2022-{m:02d}" for m in range(1, 13)])
        self.assertEqual([p.forecast for p in origin.predictions], [Decimal(i) for i in range(13, 25)])
        self.assertTrue(all(p.error == -12 for p in origin.predictions))

    def test_matched_seasonal_comparisons_use_identical_origins(self):
        result = evaluate_baselines(fixture(48))
        for horizon in (3, 6, 12):
            items = [select(result, horizon=horizon, baseline=b) for b in ("last_observation", "historical_mean", "seasonal_naive")]
            count = 48 - 24 - horizon + 1
            self.assertTrue(all(item.seasonal_comparison_summary.origin_count == count for item in items))
            self.assertEqual(items[0].seasonal_comparison_summary.distinct_target_month_count,
                             items[2].summary.distinct_target_month_count)

    def test_mae_rmse_bias_are_forecast_minus_actual_by_lead(self):
        data = fixture(15)
        for i, row in enumerate(data["observations"]):
            row["revenue"] = "4" if i < 12 else str(i - 11)
        item = select(evaluate_baselines(data))
        self.assertEqual([p.error for p in item.origins[0].predictions], [Decimal(3), Decimal(2), Decimal(1)])
        for lead, error in zip(item.summary.by_lead, (3, 2, 1)):
            self.assertEqual((lead.sample_count, lead.mae, lead.rmse, lead.bias), (1, error, error, error))
        # Two lead-1 errors of -1 and +2: MAE1.5, RMSEsqrt2.5, bias+.5.
        data = fixture(16)
        data["observations"][11]["revenue"] = "3"
        data["observations"][12]["revenue"] = "4"
        data["observations"][13]["revenue"] = "2"
        scores = select(evaluate_baselines(data)).summary.by_lead[0]
        self.assertEqual(scores.sample_count, 2)
        self.assertEqual(scores.mae, Decimal("1.5"))
        self.assertEqual(scores.bias, Decimal("0.5"))
        self.assertAlmostEqual(float(scores.rmse), 2.5**0.5, places=14)

    def test_signed_profit_and_cash_flow_remain_independent(self):
        data = fixture(15)
        for i, row in enumerate(data["observations"]):
            row["net_profit"] = "-4" if i < 12 else str(-(i - 11))
            row["net_cash_flow"] = "-9"
        result = evaluate_baselines(data)
        profit = select(result, "net_profit")
        self.assertEqual([p.forecast for p in profit.origins[0].predictions], [Decimal(-4)] * 3)
        self.assertEqual(profit.summary.by_lead[0].bias, Decimal(-3))
        self.assertEqual(select(result, "net_cash_flow").origins[0].predictions[0].forecast, Decimal(-9))
        self.assertNotEqual(profit.origins[0].predictions[0].forecast,
                            select(result).origins[0].predictions[0].forecast - select(result, "total_expenses").origins[0].predictions[0].forecast)

    def test_stock_is_not_summed_and_flow_totals_are_separate(self):
        data = fixture(15)
        for i, row in enumerate(data["observations"]):
            row["net_cash_flow"] = row["closing_cash_balance"] = "4" if i < 12 else str(i - 11)
        result = evaluate_baselines(data)
        flow, stock = select(result, "net_cash_flow"), select(result, "closing_cash_balance")
        self.assertEqual(flow.metric_kind, "flow")
        self.assertEqual(stock.metric_kind, "stock")
        self.assertEqual(flow.summary.by_lead, stock.summary.by_lead)
        self.assertEqual(flow.summary.flow_total_metrics.mae, Decimal(6))
        self.assertEqual(flow.summary.flow_total_metrics.bias, Decimal(6))
        self.assertIsNone(stock.summary.flow_total_metrics)
        self.assertIsNone(stock.non_overlapping_summary.flow_total_metrics)

    def test_origins_pairs_unique_months_and_nonoverlapping_sensitivity(self):
        for horizon, count in ((3, 38), (6, 41), (12, 47)):
            with self.subTest(horizon=horizon):
                item = select(evaluate_baselines(fixture(count)), horizon=horizon, baseline="seasonal_naive")
                self.assertEqual(item.eligible_complete_origin_count, 12)
                self.assertEqual(item.summary.origin_count, 12)
                self.assertEqual(item.summary.forecast_target_pair_count, 12 * horizon)
                self.assertEqual(item.summary.distinct_target_month_count, 11 + horizon)
                sensitivity = item.non_overlapping_summary
                self.assertEqual(sensitivity.origin_count, (11 // horizon) + 1)
                self.assertEqual(sensitivity.distinct_target_month_count, sensitivity.forecast_target_pair_count)
                selected = [o for o in item.origins if o.forecast_origin in item.non_overlapping_origin_months]
                targets = [p.target_month for o in selected for p in o.predictions]
                self.assertEqual(len(targets), len(set(targets)))

    def test_holdout_excludes_crossing_origins_and_all_its_labels(self):
        data = fixture(60)
        data["holdout_start_month"] = "2024-01"
        result = evaluate_baselines(data)
        self.assertEqual(result.evaluation_end_month, "2023-12")
        for item in result.evaluations:
            self.assertTrue(all(p.target_month < "2024-01" for o in item.origins for p in o.predictions))
            for origin in item.origins:
                self.assertLess(origin.training_cutoff, "2024-01")
        self.assertEqual(select(result).summary.origin_count, 34)
        changed = copy.deepcopy(data)
        for row in changed["observations"]:
            if row["reporting_month"] >= "2024-01":
                row.update(revenue="9999999", net_profit="-9999999", revision=2)
        self.assertEqual(result, evaluate_baselines(changed))

    def test_empty_insufficient_history_and_provisional_screen_boundary(self):
        empty = evaluate_baselines(fixture(0))
        self.assertTrue(all(item.status == "insufficient_history" and not item.origins for item in empty.evaluations))
        self.assertTrue(all(score.mae is None for item in empty.evaluations for score in item.summary.by_lead))
        for count, origins, status in ((14, 0, "insufficient_history"), (15, 1, "insufficient_origins"),
                                       (25, 11, "insufficient_origins"), (26, 12, "provisional_screen_passed")):
            result = evaluate_baselines(fixture(count))
            item = select(result)
            self.assertEqual((item.summary.origin_count, item.status), (origins, status))
            self.assertFalse(result.forecast_release_enabled)
            self.assertFalse(result.uncertainty_intervals_implemented)
            self.assertEqual(result.provisional_origin_threshold, 12)

    def test_traceability_and_retrospective_limitation_are_explicit(self):
        data = fixture(15)
        data["observations"][0]["revision"] = 2
        result = evaluate_baselines(data)
        self.assertEqual(result.evaluation_policy_version, POLICY_VERSION)
        self.assertEqual(result.observation_revision, 15)
        self.assertTrue(result.retrospective)
        origin = select(result).origins[0]
        self.assertEqual(origin.training_observation_revisions[0].revision, 2)
        self.assertEqual(origin.predictions[0].source_observation_revision.observation_id, "unit-2021-01")
        self.assertEqual(origin.predictions[0].source_observation_revision.revision, 1)
        self.assertTrue(any("source-availability" in text for text in result.limitations))
        self.assertNotIn("mape", result.model_dump_json().lower())

    def test_order_independence_determinism_no_mutation_and_context_isolation(self):
        data = fixture(27)
        original = copy.deepcopy(data)
        expected = evaluate_baselines(data)
        self.assertEqual(data, original)
        data["observations"].reverse()
        self.assertEqual(expected.model_dump_json(), evaluate_baselines(data).model_dump_json())
        with localcontext(Context(prec=3, rounding=ROUND_DOWN)):
            self.assertEqual(expected, evaluate_baselines(data))
        self.assertEqual(json.loads(expected.model_dump_json())["evaluations"][0]["origins"][0]["predictions"][0]["forecast"], "12")

    def test_invalid_calendar_duplicates_ownership_and_snapshot_boundaries(self):
        for field, value in (("reporting_month", "2020-1"), ("reporting_month", "2020-13"),
                             ("reporting_month", "0000-01"), ("reporting_month", "2021-04"),
                             ("business_id", "ANOTHER-BUSINESS"), ("revision", True),
                             ("revision", 0), ("revision", 16), ("actuals_confirmed", 1),
                             ("source_reference", "")):
            with self.subTest(field=field, value=value):
                data = fixture(15); data["observations"][0][field] = value
                with self.assertRaises(ValidationError): evaluate_baselines(data)
        for field, value in (("holdout_start_month", "2022-01"), ("holdout_start_month", "0001-01"),
                             ("as_of_month", "2020-02-01"), ("observation_revision", True),
                             ("currency_code", "ABC"), ("forecast_release_enabled", True)):
            with self.subTest(field=field, value=value):
                data = fixture(15); data[field] = value
                with self.assertRaises(ValidationError): evaluate_baselines(data)
        for key in ("id", "reporting_month"):
            data = fixture(15); data["observations"][1][key] = data["observations"][0][key]
            with self.assertRaises(ValidationError): evaluate_baselines(data)

    def test_invalid_money_and_currency_precision_rejected_without_coercion(self):
        for value in (True, 1.5, float("inf"), float("nan"), "NaN", "Infinity", "1e2", "1,000", " 1 ",
                      "-1", "0.001", "92233720368547758.08"):
            with self.subTest(value=value):
                data = fixture(15); data["observations"][0]["revenue"] = value
                with self.assertRaises(ValidationError): evaluate_baselines(data)
        for currency, valid, invalid in (("JPY", "1", "0.1"), ("KWD", "0.001", "0.0001")):
            data = fixture(15); data["currency_code"] = currency; data["observations"][0]["net_profit"] = valid
            evaluate_baselines(data)
            data["observations"][0]["net_profit"] = invalid
            with self.assertRaises(ValidationError): evaluate_baselines(data)

    def test_model_instances_are_revalidated_and_contract_is_immutable(self):
        request = EvaluationRequest.model_validate(fixture(15))
        with self.assertRaises(ValidationError): request.observation_revision = 99
        invalid = request.model_copy(update={"observation_revision": -1})
        with self.assertRaises(ValidationError): evaluate_baselines(invalid)

    def test_import_and_evaluation_have_no_database_network_or_file_writes(self):
        script = '''import sys,os,json
sys.path.insert(0,sys.argv[1])
def audit(event,args):
    if event == "open":
        mode,flags=args[1:3]
        assert not (isinstance(mode,str) and any(c in mode for c in "wax+")),args
        assert not (flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND)),args
    assert event not in ("sqlite3.connect","socket.__new__","os.mkdir","os.remove","os.rename"),event
sys.addaudithook(audit)
from services.forecast_evaluation import evaluate_baselines
evaluate_baselines(json.loads(sys.argv[2]))
assert not any(name.startswith(("database.","sqlalchemy","xgboost","shap")) for name in sys.modules)
'''
        result = subprocess.run([sys.executable, "-I", "-B", "-c", script, str(ROOT / "backend"),
                                 json.dumps(fixture(15))], capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
