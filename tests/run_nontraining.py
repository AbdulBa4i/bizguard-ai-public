"""Run the application regression suite using the existing saved models."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TRAINING_ENTRY_TESTS = {
    "test_ml.MachineLearningTests.test_training_rejects_malformed_csv_and_invalid_schema",
    "test_real_ml.RealMLTests.test_preprocessing_has_no_invented_values_and_baseline_training_only",
    "test_sales_forecast_training.SalesForecastTrainingTests.test_train_candidates_for_matched_chronological_origins",
    "test_sales_forecast_training.SalesForecastTrainingTests.test_train_and_load_each_artifact_without_refitting",
    "test_sales_forecast_training.SalesForecastTrainingTests.test_train_monthly_and_horizon_90_when_history_allows",
}


def test_cases(suite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from test_cases(item)
        else:
            yield item


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
    cases = list(test_cases(unittest.defaultTestLoader.discover(str(ROOT / "tests"))))
    excluded = {case.id() for case in cases} & TRAINING_ENTRY_TESTS
    if excluded != TRAINING_ENTRY_TESTS:
        raise SystemExit(f"Training test inventory changed: {sorted(TRAINING_ENTRY_TESTS - excluded)}")
    for test_id in sorted(excluded):
        print(f"EXCLUDED (training entry point): {test_id}", flush=True)
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.TestSuite(case for case in cases if case.id() not in excluded)
    )
    raise SystemExit(0 if result.wasSuccessful() else 1)
