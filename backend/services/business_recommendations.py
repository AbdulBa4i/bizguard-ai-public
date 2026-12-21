"""Bounded recommendations from observed sales, verified forecasts and saved assessments."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from services.sales_forecast import MODEL_LABELS
from services.forecast_series import period_end_text
from services.transaction_analytics import DAY, change_percent, decimal_text, period, summarize

OBSERVED_LIMIT = "These records describe observed sales. They do not establish the cause of the change."
REVENUE_LIMIT = OBSERVED_LIMIT + " Costs and margins are unavailable."
PRODUCT_LIMIT = OBSERVED_LIMIT + " Stock availability, returns beyond this export and unmet demand are unknown."
REVIEW = "Check the underlying transactions for returns, corrections and known calendar effects."


def metric(label, value, unit=""):
    if isinstance(value, (int, float, Decimal)):
        value = decimal_text(Decimal(str(value)))
    return {"label": label, "value": value, "unit": unit}


def item(category, section, priority, title, issue, evidence, dates, previous, action, limitation,
         alert=False, strength="Observed"):
    return {"category": category, "section": section, "priority": priority, "title": title, "issue": issue,
            "evidence": evidence, "period": dates, "previous_period": previous, "action": action,
            "limitation": limitation, "alert": alert, "strength": strength}


def movement(previous, current, threshold):
    change = change_percent(current, previous)
    return Decimal(change) if change is not None and abs(Decimal(change)) >= threshold else None


def pair_metrics(previous, current, change, unit):
    return [metric("Prior period", previous, unit), metric("Current period", current, unit),
            metric("Change", change, "%")]


def span_for(last, days):
    if last and last.toordinal() >= 2 * days:
        return last - timedelta(days=days - 1), last - timedelta(days=2 * days - 1)
    return None, None


def extremes(current, previous, dimension, field, minimum, threshold):
    past = {row["label"]: Decimal(row[field]) for row in previous["breakdowns"][dimension]
            if row["label"] and row[field] is not None}
    moves = []
    for row in current["breakdowns"][dimension]:
        name = row["label"]
        if name not in past or row[field] is None:
            continue
        number = Decimal(row[field])
        if past[name] >= minimum and number >= 0:
            change = movement(past[name], number, threshold)
            if change is not None:
                moves.append((change, name, past[name], number))
    return sorted(moves, key=lambda row: (row[0], row[1]))


def add_product_cards(cards, current, previous, dates, prior_dates):
    moves = extremes(current, previous, "product", "units", 5, 20)
    for candidates, up in ((moves, False), (reversed(moves), True)):
        match = next((row for row in candidates if (row[0] > 0) == up and abs(row[3] - row[2]) >= 3), None)
        if match:
            change, name, past, present = match
            cards.append(item("Product", "Opportunity" if up else "Risk", "Medium" if up else "High",
                              "Recorded product sales rose" if up else "Recorded product sales fell",
                              f"Net units sold changed materially for {name}.", pair_metrics(past, present, change, "units"),
                              dates, prior_dates, f"Reconcile the {name} order and return records for both windows and check availability records before planning.",
                              PRODUCT_LIMIT, alert=not up))


def add_breakdown_cards(cards, current, previous, dates, prior_dates, currency):
    for dimension, category in (("category", "Category"), ("region", "Region")):
        moves = extremes(current, previous, dimension, "revenue", 1, 20)
        if not moves:
            continue
        change, name, past, present = max(moves, key=lambda row: abs(row[0]))
        cards.append(item(category, "Opportunity" if change > 0 else "Risk", "Medium",
                          f"Review a change in {dimension} revenue", f"{name} had the largest comparable percentage movement.",
                          pair_metrics(past, present, change, currency), dates, prior_dates,
                          f"Check which recorded orders and returns contributed to the movement in {name}.",
                          REVENUE_LIMIT))


def add_anomaly(cards, daily, dates):
    candidates = []
    for label, points, unit in daily:
        latest = points[-1]
        baseline = sum(points[:-1]) / 7
        change = movement(baseline, latest, 50)
        if change is not None:
            candidates.append((abs(change), label, baseline, latest, change, unit))
    if candidates:
        _, label, baseline, latest, change, unit = max(candidates)
        end = date.fromisoformat(dates["end"])
        cards.append(item("Sales activity", "Risk", "Medium", "Unusual daily sales movement",
                          f"The latest day's {label} differed by at least 50% from the preceding seven-day mean.",
                          [metric("Prior seven-day mean", baseline, unit), metric("Latest day", latest, unit),
                           metric("Change", change, "%")], period(end, end), period(end - timedelta(days=7), end - DAY),
                          REVIEW, "A short rolling comparison cannot separate weekly patterns or exceptional events.", alert=True))


def observed_cards(lines, days):
    cards = []
    notes = []
    last = lines.last_day
    start, prior_start = span_for(last, days)
    dates = period(start, last)
    prior_dates = period(prior_start, start - DAY) if start else None
    if not dates:
        return cards, {"period": None, "previous_period": None, "covered_days": 0, "window_days": days, "metrics": [],
                       "trend": "Comparison unavailable", "notes": ["This dataset has no usable date range for comparison."]}

    current = summarize(lines, start, last)
    previous = summarize(lines, prior_start, start - DAY)
    recorded = [line for line in lines.rows if line.day and prior_start <= line.day <= last]
    observed_days = {row.day for row in recorded}
    covered = sum(day >= start for day in observed_days)
    undated = current["quality"]["undated_matching_rows"]
    sufficient_span = lines.first_day and lines.first_day <= prior_start
    observed = sufficient_span and len(observed_days) == days * 2 and not undated
    current_comparison = current["comparison"] if observed else None
    currency = current["currency"] or "source units"
    missing_revenue = sum(line.revenue is None for line in recorded)
    missing_units = sum(line.units is None for line in recorded)
    mixed = len({line.currency for line in recorded if line.revenue is not None}) > 1
    missing_ids = sum(not line.transaction_id for line in recorded)
    dated_ids = defaultdict(set)
    day_orders = defaultdict(set)
    for line in recorded:
        if line.transaction_id:
            dated_ids[line.transaction_id].add(line.day)
            day_orders[line.day].add(line.transaction_id)
    ambiguous = sum(len(dates_for_id) > 1 for dates_for_id in dated_ids.values())

    checks = [metric(label, value, unit) for label, value, unit in (
        ("Rows with invalid or missing date (whole dataset)", undated, "rows"),
        ("Rows without valid revenue", missing_revenue, "rows"),
        ("Rows without valid quantity", missing_units, "rows"),
        ("Rows without a transaction ID", missing_ids, "rows"),
        ("Transaction IDs spanning days", ambiguous, "IDs"),
        ("Identical rows excluded (whole dataset)", lines.duplicate_rows, "rows"),
        ("Calendar days without observations", days * 2 - len(observed_days) if sufficient_span else 0, "days"),
    ) if value]
    if mixed:
        checks.append(metric("Currency coverage", "Incompatible currency markers"))
    if checks:
        cards.append(item("Data quality", "Risk", "High", "Review transaction data quality",
                          "Coverage or validation issues limit what can be compared.", checks, dates, prior_dates,
                          "Check the source export for the listed issues and reconcile it against the original records.",
                          "Days without records remain unknown. Identical normalized rows are excluded.", alert=True,
                          strength="Limited"))
    if not observed:
        notes.append("Changes require two fully observed windows. Partial days and missing observations may limit conclusions.")
    elif not current_comparison:
        notes.append("Comparable revenue is unavailable for these windows.")
    if current_comparison and current_comparison["growth_percent"] is None:
        notes.append("A revenue-change percentage needs a positive prior revenue total.")

    overview_metrics = [
        metric("Recorded revenue", current["metrics"]["revenue"], currency),
        metric("Recorded transaction IDs", current["metrics"]["transactions"], "IDs"),
        metric("Recorded net units", current["metrics"]["units"], "units"),
    ]
    for dimension, label in (("product", "Product"), ("category", "Category"), ("region", "Region")):
        best = next((row for row in current["breakdowns"][dimension]
                     if row["label"] and row["revenue"] is not None and Decimal(row["revenue"]) > 0), None)
        if best and not undated and not current["quality"]["mixed_currency"] and current["quality"]["lines"] == current["quality"]["revenue_rows"]:
            overview_metrics.append(metric("Leading " + label.lower() + " by recorded revenue", best["label"]))

    trend = "Comparison unavailable"
    if current_comparison:
        value = current_comparison["growth_percent"]
        if value is not None:
            change = Decimal(value)
            overview_metrics.append(metric("Reported revenue change", change, "%"))
            trend = "Revenue increased" if change >= 10 else "Revenue declined" if change <= -10 else "Revenue broadly stable"
            if abs(change) >= 10:
                up = change > 0
                cards.append(item("Revenue", "Opportunity" if up else "Risk", "Medium" if up else "High",
                                  "Review recorded revenue growth" if up else "Investigate the revenue decline",
                                  "Reported revenue changed by at least 10% across the two windows.",
                                  pair_metrics(current_comparison["previous_revenue"], current_comparison["current_revenue"], change, currency),
                                  dates, prior_dates,
                                  "Identify which recorded orders contributed to the growth before deciding whether to repeat an approach."
                                  if up else REVIEW, REVENUE_LIMIT, alert=not up))
        add_breakdown_cards(cards, current, previous, dates, prior_dates, currency)
    volume_ready = observed and not missing_ids and not ambiguous
    if volume_ready:
        past, present = (Decimal(snapshot["metrics"]["transactions"]) for snapshot in (previous, current))
        change = movement(past, present, 20)
        overview_metrics.append(metric("Prior window transaction count", past, "transactions"))
        if change is not None and past >= 7:
            cards.append(item("Sales activity", "Opportunity" if change > 0 else "Risk", "Medium", "Review the change in order volume",
                              "Distinct recorded transactions changed by at least 20%.", pair_metrics(past, present, change, "transactions"),
                              dates, prior_dates, REVIEW, OBSERVED_LIMIT))
    if observed and not missing_units:
        add_product_cards(cards, current, previous, dates, prior_dates)

    daily = []
    if current_comparison:
        revenue_points = previous["trends"]["daily"] + current["trends"]["daily"]
        daily.append(("revenue", [Decimal(row["revenue"]) for row in revenue_points[-8:]], currency))
    if volume_ready:
        daily.append(("transaction volume", [Decimal(len(day_orders[day])) for day in sorted(day_orders)[-8:]], "transactions"))
    if daily:
        add_anomaly(cards, daily, dates)
    return cards, {"period": dates, "previous_period": prior_dates, "covered_days": covered, "window_days": days,
                   "metrics": overview_metrics, "trend": trend, "notes": notes}


def forecast_cards(result, earlier, today):
    version, evaluation = result["version"], result["evaluation"]
    projection = result["insights"][0]
    grain = result["source"]["grain"]
    dates = {"start": projection["forecast_start"], "end": period_end_text(projection["forecast_end"], grain)}
    prior_dates = {"start": projection["prior_start"], "end": period_end_text(projection["prior_end"], grain)}
    historical = date.fromisoformat(dates["end"]) < today
    target = version["target"]
    unit = (result["source"]["currency"] or "source units") if target == "revenue" else (
        "transactions" if target == "transactions" else "net units")
    test = evaluation["final_test"]
    data = [metric("Saved version", version["id"]), metric("Model", MODEL_LABELS[version["method"]]),
            metric("Projected total", result["forecast_total"], unit), metric("Latest matched observed total", projection["observed"], unit),
            metric("Holdout MAE per forecast period", test["mae"], unit), metric("Holdout observations", test["count"], "periods")]
    if projection["percent"] is not None:
        data.append(metric("Change versus matched history", projection["percent"], "%"))
    if version["product"]:
        data.append(metric("Product", version["product"]))
    limitation = ("The forecast period has ended. " if historical else "") + (
        "Holdout errors describe this historic dataset. The forecast cannot establish future demand, capacity or costs.")
    cards = [item("Forecast", "Forecast planning", "Low" if historical else "Medium",
                  "Review the historical projection" if historical else "Compare the saved projection with recent actuals",
                  "This projection comes from the selected verified model version.", data, dates, prior_dates,
                  "Compare the projection with later actuals and refresh the source before using it for planning." if historical
                  else "Compare the projected range with observed sales and operational constraints before making a plan.",
                  limitation, strength="Limited" if historical or test["count"] < 20 else "Model-based")]
    if not historical and earlier and result["settings"] == earlier["settings"] and [
        p["date"] for p in result["future"]
    ] == [p["date"] for p in earlier["future"]]:
        past = Decimal(str(earlier["forecast_total"]))
        latest = Decimal(str(result["forecast_total"]))
        change = movement(past, latest, 10)
        noise = max(test["mae"], earlier["evaluation"]["final_test"]["mae"]) * len(result["future"])
        if change is not None and abs(latest - past) > Decimal(str(noise)):
            cards.append(item("Forecast", "Forecast planning", "Medium", "Saved forecast changed materially",
                              "Two saved versions project different totals for the same scope and dates.",
                              pair_metrics(past, latest, change, unit) + [metric("Earlier version", earlier["version"]["id"]),
                                                                          metric("Selected version", version["id"])],
                              dates, dates, "Check the model choices and their holdout errors before updating the planning assumption.",
                              "Both forecasts use the same source. A change in model output does not establish a change in sales.",
                              alert=True, strength="Model-based"))
    return cards


def assessment_card(assessment):
    noted_at = assessment["timestamp"][:10]
    dates = {"start": noted_at, "end": noted_at}
    evidence = [metric("Assessment business", assessment["company_name"]),
                metric("Model version", assessment.get("model_version")),
                metric("Saved health score", assessment.get("health_score"), "/100"),
                metric("Saved model score", assessment.get("failure_probability_percent"), "%"),
                metric("Saved risk level", assessment.get("risk_level"))]
    factors = [factor for factor in assessment.get("shap_factors", []) if factor.get("shap_value", 0) > 0]
    if factors:
        leading = max(factors, key=lambda factor: factor["shap_value"])
        evidence.append(metric("Leading positive SHAP contribution · " + leading["label"], leading["shap_value"], "log-odds"))
        evidence.append(metric("Saved input feature value", leading.get("feature_value")))
    return item("Assessment", "Risk", "Medium", "Review the selected assessment risk factors",
                "The separate saved assessment adds evidence about model risk drivers.", evidence, dates, None,
                "Verify the recorded inputs and review the saved explanation before deciding whether any follow-up is warranted.",
                "The assessment uses a synthetic demonstration model. SHAP describes contributions to that model, while real-world risk and causation remain unverified.",
                strength="Model-based")


def recommend(lines, days, forecast, previous_forecast, assessment, today):
    cards, overview = observed_cards(lines, days)
    if forecast:
        cards.extend(forecast_cards(forecast, previous_forecast, today))
    if assessment:
        cards.append(assessment_card(assessment))
    rank = {"High": 0, "Medium": 1, "Low": 2}
    cards.sort(key=lambda card: rank[card["priority"]])
    return {"overview": overview, "recommendations": cards,
            "assessment": ({key: assessment.get(key) for key in ("id", "company_name", "health_score", "risk_level")}
                           if assessment else None),
            "forecast_included": forecast is not None}
