import unittest
from calendar import monthrange
from datetime import date
from decimal import Decimal

from backend.services.transaction_analytics import normalize_records, parse_amount, summarize


def line(order, day, product, quantity, revenue, region="North", category="Tools"):
    return order, day, product, category, str(quantity), "1", str(revenue), region


class TransactionAnalyticsTests(unittest.TestCase):
    def test_metrics_are_from_distinct_orders_and_source_revenue(self):
        first = line("A", "2026-01-01", "Widget", 2, 100)
        data = normalize_records([
            first, first, line("A", "2026-01-01", "Cable", 1, 20),
            line("B", "2026-01-02", "Widget", 1, 80, "South"),
            line("C", "2026-01-03", "Widget", 2, 120),
            line("C", "2026-01-03", "Cable", 1, 10),
            line("D", "2026-01-04", "Cable", 4, 120, "South", "Accessories"),
        ])
        full = summarize(data)
        self.assertEqual(full["metrics"], {
            "revenue": "450", "transactions": 4, "units": 11, "average_order_value": "112.5",
            "average_selling_price": "40.9091", "growth_percent": None,
        })
        self.assertEqual(full["quality"]["duplicate_rows"], 1)
        self.assertEqual([(x["label"], x["revenue"]) for x in full["breakdowns"]["region"]],
                         [("North", "250"), ("South", "200")])
        self.assertEqual([row["revenue"] for row in full["trends"]["daily"]], ["120", "80", "130", "120"])
        self.assertEqual(full["trends"]["weekly"][0]["label"], "2025-12-29")
        self.assertEqual(full["trends"]["monthly"][0]["revenue"], "450")

        current = summarize(data, date(2026, 1, 3), date(2026, 1, 4))
        self.assertEqual(current["comparison"], {
            "previous": {"start": "2026-01-01", "end": "2026-01-02"},
            "current_revenue": "250", "previous_revenue": "200", "growth_percent": "25",
        })
        decline = next(item for item in current["insights"] if "decline" in item["finding"])
        self.assertEqual((decline["labels"], decline["value"]), (["Widget"], "-33.3333"))
        only_north_cables = summarize(data, product="Cable", region="North", category="Tools")
        self.assertEqual(only_north_cables["metrics"]["revenue"], "30")
        self.assertEqual(summarize(data, product="Widget", category="Accessories")["quality"]["lines"], 0)

    def test_numeric_parsing_and_no_implicit_zeroes(self):
        self.assertEqual(parse_amount("₹ 1,00,000.1254"), (Decimal("100000.1254"), "INR"))
        self.assertEqual(parse_amount("(20.00 GBP)"), (Decimal("-20"), "GBP"))
        self.assertEqual(parse_amount("$-2.20"), (Decimal("-2.20"), "$"))
        for invalid in ("", "NaN", "Infinity", "1e8", "1,45", "1,234,56", "RUB 20", "€ 5 USD", "0.00123", "A" * 10000):
            self.assertEqual(parse_amount(invalid), (None, None), invalid[:20])
        data = normalize_records([
            line("A", "31/01/2026", "Widget", 2, "20.12 GBP"),
            line("A", "31/02/2026", "Widget", "oops", ""),
            line("B", "", "Cable", "", "3.05 GBP"),
            line("", "2026-02-02", "Cable", -1, "(-1 GBP)"),
            line("C", "2026-02-02", "Cable", "1.2", "(2.00 GBP)"),
        ])
        all_rows = summarize(data)
        self.assertEqual(all_rows["currency"], "GBP")
        self.assertEqual(all_rows["metrics"]["revenue"], "21.17")
        self.assertEqual(all_rows["metrics"]["average_order_value"], "0.525")
        self.assertEqual(all_rows["metrics"]["average_selling_price"], "10.06")
        self.assertEqual(all_rows["metrics"]["units"], 1)
        self.assertEqual(all_rows["quality"]["revenue_rows"], 3)
        self.assertEqual(all_rows["quality"]["quantity_rows"], 2)
        self.assertEqual(all_rows["quality"]["lines_without_id"], 1)
        self.assertEqual(all_rows["quality"]["undated_matching_rows"], 2)
        self.assertEqual([x["revenue"] for x in all_rows["trends"]["daily"]], ["20.12", "-2"])
        jan = summarize(data, end=date(2026, 1, 31))
        self.assertEqual(jan["metrics"]["average_order_value"], "20.12")
        self.assertEqual(jan["quality"]["lines"], 1)
        self.assertIsNone(jan["metrics"]["growth_percent"])

    def test_currency_and_empty_selections_keep_nonmonetary_metrics(self):
        data = normalize_records([
            line("1", "2026-01-01", "A", 1, "USD 15.01"),
            line("2", "2026-01-02", "A", 1, "$15.00"),
            line("3", "2026-01-03", "B", 0, "15.00"),
        ])
        full = summarize(data)
        self.assertTrue(full["quality"]["mixed_currency"])
        self.assertEqual(full["metrics"]["transactions"], 3)
        self.assertEqual(full["metrics"]["units"], 2)
        self.assertIsNone(full["metrics"]["revenue"])
        self.assertTrue(all(point["revenue"] is None for point in full["trends"]["daily"]))
        self.assertEqual(full["insights"], [])
        single = summarize(data, end=date(2026, 1, 1))
        self.assertEqual((single["currency"], single["metrics"]["revenue"]), ("USD", "15.01"))
        self.assertIsNone(summarize(data, product="B")["metrics"]["average_selling_price"])
        empty = summarize(normalize_records([]))
        self.assertEqual(empty["metrics"]["transactions"], 0)
        self.assertIsNone(empty["metrics"]["units"])
        self.assertIsNone(empty["metrics"]["revenue"])
        self.assertEqual(empty["breakdowns"]["product"], [])
        self.assertIsNone(summarize(data, start=date(2026, 1, 2), end=date(2026, 1, 2))["comparison"])

    def test_findings_require_calendar_coverage_and_available_prior_revenue(self):
        def calendar(years, complete):
            return [
                line(f"{year}-{month}-{day}", f"{year}-{month:02d}-{day:02d}", "A", 1,
                     (350 if month == 12 else 100) if day == 1 else 0)
                for year in years for month in range(1, 13)
                for day in (range(1, monthrange(year, month)[1] + 1) if complete else (1,))
            ]

        rows = normalize_records(calendar([2024, 2025], True))
        findings = {item["finding"]: item for item in summarize(rows)["insights"]}
        self.assertEqual(findings["Unusual monthly revenue movement"]["value"], "250")
        recurring = findings["The same month led revenue in two consecutive years"]
        self.assertEqual(recurring["period"], {"start": "2025-12-01", "end": "2025-12-31"})
        self.assertEqual(recurring["value"], "189.6552")
        one_year = summarize(rows, start=date(2025, 1, 1), end=date(2025, 12, 31))
        self.assertFalse(any("consecutive years" in item["finding"] for item in one_year["insights"]))
        partial = summarize(rows, start=date(2025, 8, 1), end=date(2025, 12, 30))
        self.assertFalse(any("Unusual" in item["finding"] for item in partial["insights"]))
        sparse = summarize(normalize_records(calendar([2024, 2025], False)),
                           start=date(2024, 1, 1), end=date(2025, 12, 31))
        self.assertFalse(any("Unusual" in item["finding"] or "consecutive years" in item["finding"]
                             for item in sparse["insights"]))

    def test_growth_requires_every_day_in_both_selected_windows(self):
        rows = [
            line("1", "2026-01-01", "A", 1, "100 USD"),
            line("2", "2026-01-14", "A", 1, "200 USD"),
        ]
        start, end = date(2026, 1, 8), date(2026, 1, 14)
        sparse = summarize(normalize_records(rows), start, end)
        self.assertEqual(sparse["metrics"]["revenue"], "200")
        self.assertIsNone(sparse["comparison"])
        self.assertIsNone(sparse["metrics"]["growth_percent"])
        self.assertFalse(any(item["finding"] in ("Revenue rose", "Revenue fell") for item in sparse["insights"]))

        complete = rows + [line(str(day + 2), f"2026-01-{day:02d}", "A", 0, "0 USD") for day in range(2, 14)]
        self.assertEqual(summarize(normalize_records(complete), start, end)["metrics"]["growth_percent"], "100")
        undated = complete + [line("unknown", "", "A", 1, "10 USD")]
        self.assertIsNone(summarize(normalize_records(undated), start, end)["comparison"])
        filtered = rows + [line(str(day + 2), f"2026-01-{day:02d}", "B", 0, "0 USD") for day in range(2, 14)]
        self.assertIsNone(summarize(normalize_records(filtered), start, end, product="A")["comparison"])
