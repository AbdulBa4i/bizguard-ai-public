import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from services.business_recommendations import forecast_cards, observed_cards, recommend
from services.transaction_analytics import normalize_records


def rows(first=100, second=100):
    return [[str(i), (date(2026, 1, 1) + timedelta(days=i)).isoformat(),
             "Desk", "Office", "2", "50", str(first if i < 7 else second), "North"] for i in range(14)]


def evidence(card, label):
    return next(entry["value"] for entry in card["evidence"] if entry["label"] == label)


class BusinessRecommendationTests(unittest.TestCase):
    def test_growth_decline_and_stable_revenue_use_the_same_length_window(self):
        for after, expected, title, alert in (
            (150, "Revenue increased", "Review recorded revenue growth", False),
            (50, "Revenue declined", "Investigate the revenue decline", True),
            (100, "Revenue broadly stable", None, False),
        ):
            with self.subTest(after=after):
                cards, view = observed_cards(normalize_records(rows(100, after)), 7)
                self.assertEqual(view["trend"], expected)
                self.assertEqual(view["period"], {"start": "2026-01-08", "end": "2026-01-14"})
                self.assertEqual(view["previous_period"], {"start": "2026-01-01", "end": "2026-01-07"})
                revenue = [card for card in cards if card["category"] == "Revenue"]
                if title:
                    self.assertEqual(len(revenue), 1)
                    self.assertEqual((revenue[0]["title"], revenue[0]["alert"]), (title, alert))
                    self.assertEqual(evidence(revenue[0], "Prior period"), "700")
                    self.assertEqual(evidence(revenue[0], "Current period"), str(7 * after))
                else:
                    self.assertEqual(cards, [])

    def test_product_changes_are_bounded_and_keep_units_separate(self):
        data = rows()
        for i, row in enumerate(data):
            row[4] = "2" if i < 7 else "1"
        second = [[row[0] + "B", row[1], "Chair", "Furniture", "1" if i < 7 else "3",
                   "30", "30" if i < 7 else "75", "South"] for i, row in enumerate(data)]
        cards, _ = observed_cards(normalize_records(data + second), 7)
        products = {entry["title"]: entry for entry in cards if entry["category"] == "Product"}
        self.assertEqual(len(products), 2)
        down = products["Recorded product sales fell"]
        up = products["Recorded product sales rose"]
        self.assertEqual((evidence(down, "Prior period"), evidence(down, "Current period")), ("14", "7"))
        self.assertEqual((evidence(up, "Prior period"), evidence(up, "Current period")), ("7", "21"))
        self.assertTrue(down["alert"])
        self.assertIn("unmet demand", down["limitation"])
        self.assertEqual({entry["category"] for entry in cards if entry["category"] in ("Region", "Category")},
                         {"Region", "Category"})

    def test_empty_short_or_gapped_history_cannot_trigger_comparison(self):
        for data in ([], rows()[:5], rows()[:7] + rows()[8:]):
            cards, view = observed_cards(normalize_records(data), 7)
            self.assertEqual(view["trend"], "Comparison unavailable")
            self.assertTrue(all(card["category"] == "Data quality" for card in cards))
        broken = rows()
        broken[7][6] = "NaN"
        broken[2][1] = "wrong"
        cards, _ = observed_cards(normalize_records(broken), 7)
        self.assertEqual([card["category"] for card in cards], ["Data quality"])

    def test_activity_flags_only_an_observed_anomaly_and_volume_change(self):
        base = rows()
        latest = base[-1]
        latest[6] = "600"
        extras = [[row[0] + "B", *row[1:]] for row in base[7:]]
        cards, _ = observed_cards(normalize_records(base + extras), 7)
        anomaly = next(card for card in cards if card["title"] == "Unusual daily sales movement")
        self.assertEqual(anomaly["period"]["start"], "2026-01-14")
        self.assertTrue(anomaly["alert"])
        self.assertTrue(any(card["title"] == "Review the change in order volume" for card in cards))

    def test_forecast_change_uses_matching_projection_and_historical_is_limited(self):
        def forecast(identifier, total, horizon="7d"):
            return {
                "settings": {"horizon": horizon},
                "version": {"id": identifier, "target": "revenue", "method": "linear", "product": None},
                "insights": [{"prior_start": "2026-01-01", "prior_end": "2026-01-07",
                              "forecast_start": "2026-01-08", "forecast_end": "2026-01-14", "observed": 100, "percent": 10}],
                "evaluation": {"final_test": {"mae": 1.0, "count": 7}},
                "source": {"currency": "", "grain": "daily"}, "forecast_total": total, "future": [{"date": "2026-01-08"}],
            }

        later = forecast("later", 120)
        previous = forecast("earlier", 100)
        matches = forecast_cards(later, previous, date(2026, 1, 8))
        self.assertEqual(len(matches), 2)
        self.assertTrue(matches[1]["alert"])
        self.assertEqual(evidence(matches[1], "Change"), "20")
        self.assertEqual(len(forecast_cards(later, forecast("earlier", 100, "30d"), date(2026, 1, 8))), 1)
        historic = forecast_cards(later, previous, date(2026, 1, 15))
        self.assertEqual((len(historic), historic[0]["strength"]), (1, "Limited"))
        later["source"]["grain"] = "weekly"
        later["insights"][0].update(forecast_start="2026-01-05", forecast_end="2026-01-12",
                                    prior_start="2025-12-22", prior_end="2025-12-29")
        weekly = forecast_cards(later, None, date(2026, 1, 15))[0]
        self.assertEqual(weekly["period"]["end"], "2026-01-18")
        self.assertEqual(weekly["title"], "Compare the saved projection with recent actuals")

    def test_assessment_uses_actual_shap_direction_value_and_selected_context(self):
        assessment = {"id": "owned-id", "timestamp": "2026-01-20T10:00:00+00:00", "company_name": "Selected",
                      "model_version": "verified", "health_score": 45, "risk_level": "HIGH RISK",
                      "failure_probability_percent": 43.5,
                      "shap_factors": [{"label": "Negative", "shap_value": -3},
                                       {"label": "Cash", "shap_value": 1.2, "feature_value": 65}]}
        result = recommend(normalize_records(rows()), 7, None, None, assessment, date(2026, 1, 20))
        entry = result["recommendations"][0]
        self.assertEqual(result["assessment"]["id"], "owned-id")
        self.assertEqual(evidence(entry, "Leading positive SHAP contribution · Cash"), "1.2")
        self.assertIn("synthetic demonstration", entry["limitation"])
        self.assertFalse(result["forecast_included"])
