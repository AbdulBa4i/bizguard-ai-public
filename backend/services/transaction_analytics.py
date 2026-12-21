"""Aggregate persisted transaction lines using explicit coverage and currency rules."""

import re
from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

CURRENCIES = {"₹": "INR", "€": "EUR", "£": "GBP", "$": "$", "¥": "¥"}
CODE = r"(?:INR|USD|EUR|GBP|AUD|CAD|JPY|CNY|CHF|NZD|SGD|AED|ZAR|BRL|HKD|SEK|NOK|DKK|MXN|KRW|[₹€£$¥])"
AMOUNT = re.compile(
    rf"(?P<sign>[+-])?\s*(?P<prefix>{CODE})?\s*(?P<after_sign>[+-])?\s*"
    rf"(?P<amount>[0-9][0-9,]*(?:\.[0-9]{{1,4}})?)\s*(?P<suffix>{CODE})?",
    re.IGNORECASE,
)
GROUPED = re.compile(r"(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3})")
DIMENSIONS = ("product", "category", "region")
GRAINS = ("daily", "weekly", "monthly")
ZERO = Decimal(0)
DISPLAY_PRECISION = Decimal("0.0001")
DAY = timedelta(days=1)


def parse_amount(text):
    value = text.strip().replace("−", "-")
    if len(value) > 48:
        return None, None
    negative = value.startswith("(") and value.endswith(")")
    matched = AMOUNT.fullmatch(value[1:-1].strip() if negative else value)
    if matched is None:
        return None, None
    sign, prefix, after_sign, number, suffix = matched.groups()
    integer = number.partition(".")[0]
    if (prefix and suffix or sign and after_sign or negative and (sign or after_sign)
            or len(integer.replace(",", "")) > 12 or "," in integer and not GROUPED.fullmatch(integer)):
        return None, None
    marker = (prefix or suffix or "").upper()
    amount = Decimal(number.replace(",", ""))
    return (-amount if negative or (sign or after_sign) == "-" else amount), CURRENCIES.get(marker, marker)


def parse_units(text):
    number = text.strip().replace("−", "-")
    if not re.fullmatch(r"[+-]?[0-9]{1,12}", number):
        return None
    return int(number)


def parse_date(text):
    text = text.strip()
    try:
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", text):
            return date.fromisoformat(text)
        if re.fullmatch(r"[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}", text):
            day, month, year = map(int, text.split("/"))
            return date(year, month, day)
    except ValueError:
        pass
    return None


@dataclass(frozen=True)
class Line:
    transaction_id: str
    day: date | None
    product: str | None
    category: str | None
    units: int | None
    revenue: Decimal | None
    currency: str | None
    region: str | None


@dataclass(frozen=True)
class DatasetLines:
    rows: tuple[Line, ...]
    duplicate_rows: int
    first_day: date | None
    last_day: date | None
    options: dict[str, list[str]]


def normalize_records(records):
    lines = []
    seen = set()
    duplicate_rows = 0
    options = {name: set() for name in DIMENSIONS}
    days = []
    for record in records:
        cells = tuple(value.strip() for value in record)
        # Exclude only identical source lines. A repeated ID can represent different products in one order.
        if cells in seen:
            duplicate_rows += 1
            continue
        seen.add(cells)
        transaction, raw_date, product, category, quantity, _price, revenue, region = cells
        day = parse_date(raw_date)
        amount, currency = parse_amount(revenue)
        line = Line(transaction, day, product or None, category or None, parse_units(quantity), amount, currency, region or None)
        lines.append(line)
        if day:
            days.append(day)
        for name in options:
            value = getattr(line, name)
            if value:
                options[name].add(value)
    return DatasetLines(tuple(lines), duplicate_rows, min(days, default=None), max(days, default=None),
                        {name: sorted(values, key=lambda value: (value.casefold(), value))
                         for name, values in options.items()})


@dataclass
class Totals:
    count: int = 0
    revenue_rows: int = 0
    revenue: Decimal = ZERO
    units: int = 0
    unit_rows: int = 0

    def add(self, line):
        self.count += 1
        if line.revenue is not None:
            self.revenue_rows += 1
            self.revenue += line.revenue
        if line.units is not None:
            self.unit_rows += 1
            self.units += line.units

    def view(self, label, comparable):
        return {
            "label": label, "revenue": decimal_text(self.revenue) if comparable and self.revenue_rows else None,
            "units": self.units if self.unit_rows else None, "lines": self.count, "revenue_rows": self.revenue_rows,
        }


def decimal_text(value):
    number = value.quantize(DISPLAY_PRECISION)
    return format(number, "f").rstrip("0").rstrip(".") if number else "0"


def change_percent(current, previous):
    return decimal_text((current - previous) / previous * 100) if previous > 0 else None


def period(start, end):
    return {"start": start.isoformat(), "end": end.isoformat()} if start and end and start <= end else None


def month_end(start):
    return start.replace(day=monthrange(start.year, start.month)[1])


def month_ordinal(value):
    return value.year * 12 + value.month - 1


def summarize(lines, start=None, end=None, product=None, category=None, region=None):
    selectors = {"product": product, "category": category, "region": region}
    matching = [
        line for line in lines.rows
        if all(value is None or getattr(line, name) == value for name, value in selectors.items())
    ]
    selected = [
        line for line in matching
        if (not start or line.day and line.day >= start) and (not end or line.day and line.day <= end)
    ]
    currencies = {line.currency for line in selected if line.revenue is not None}
    comparable = len(currencies) == 1
    currency = next(iter(currencies)) if comparable else None
    groups = {name: defaultdict(Totals) for name in (*DIMENSIONS, *GRAINS)}
    orders = defaultdict(Totals)
    overview = Totals()
    priced_units = Totals()
    for line in selected:
        overview.add(line)
        if line.transaction_id:
            orders[line.transaction_id].add(line)
        if line.units and line.revenue is not None:
            priced_units.add(line)
        for name in DIMENSIONS:
            groups[name][getattr(line, name)].add(line)
        if line.day:
            groups["daily"][line.day].add(line)
            groups["weekly"][line.day - timedelta(days=line.day.weekday())].add(line)
            groups["monthly"][line.day.replace(day=1)].add(line)

    complete_orders = [item for item in orders.values() if item.revenue_rows == item.count]
    current_start, current_end = start or lines.first_day, end or lines.last_day
    current_period = period(current_start, current_end)
    comparison, prior_products, current_products = compare_periods(
        matching, lines, current_start, current_end, currency,
    )
    reporting_period = current_period or {"start": None, "end": None}
    metrics = {
        "revenue": decimal_text(overview.revenue) if comparable else None,
        "transactions": len(orders),
        "units": overview.units if overview.unit_rows else None,
        "average_order_value": decimal_text(sum(item.revenue for item in complete_orders) / len(complete_orders))
        if comparable and complete_orders else None,
        "average_selling_price": decimal_text(priced_units.revenue / priced_units.units)
        if comparable and priced_units.units > 0 else None,
        "growth_percent": comparison["growth_percent"] if comparison else None,
    }
    quality = {
        "lines": overview.count, "revenue_rows": overview.revenue_rows, "quantity_rows": overview.unit_rows,
        "complete_orders": len(complete_orders), "lines_without_id": sum(not row.transaction_id for row in selected),
        "undated_matching_rows": sum(row.day is None for row in matching), "duplicate_rows": lines.duplicate_rows,
        "mixed_currency": len(currencies) > 1,
    }
    breakdowns = {
        name: [total.view(label, comparable) for label, total in sorted(
            groups[name].items(), key=lambda item: (
                -item[1].revenue if comparable and item[1].revenue_rows else ZERO,
                not item[1].revenue_rows, item[0] is None, item[0] or "",
            ),
        )]
        for name in DIMENSIONS
    }
    trends = {name: [total.view(label.isoformat(), comparable) for label, total in sorted(groups[name].items())]
              for name in GRAINS}
    findings = business_findings(
        groups, comparable, reporting_period, comparison, prior_products, current_products,
        quality["undated_matching_rows"],
    )
    return {
        "metrics": metrics, "quality": quality, "currency": currency, "period": current_period,
        "comparison": comparison, "breakdowns": breakdowns, "trends": trends, "insights": findings,
        "options": lines.options,
    }


def compare_periods(matching, lines, start, end, currency):
    if currency is None or not (start and end and lines.first_day and start <= end <= lines.last_day):
        return None, {}, {}
    span = (end - start).days + 1
    if span >= start.toordinal():
        return None, {}, {}
    prior_start = start - timedelta(days=span)
    if prior_start < lines.first_day:
        return None, {}, {}
    current = [line for line in matching if line.day and start <= line.day <= end]
    prior = [line for line in matching if line.day and prior_start <= line.day < start]
    if (len({line.day for line in current}) != span
            or len({line.day for line in prior}) != span
            or any(line.day is None for line in matching)):
        return None, {}, {}
    if any(line.revenue is None or line.currency != currency for line in (*current, *prior)):
        return None, {}, {}
    totals = [sum(line.revenue for line in rows) for rows in (current, prior)]
    products = []
    for rows in (current, prior):
        by_product = defaultdict(Decimal)
        for line in rows:
            if line.product:
                by_product[line.product] += line.revenue
        products.append(by_product)
    return {
        "previous": period(prior_start, start - DAY),
        "current_revenue": decimal_text(totals[0]), "previous_revenue": decimal_text(totals[1]),
        "growth_percent": change_percent(*totals),
    }, products[1], products[0]


def business_findings(groups, comparable, window, comparison, prior_products, current_products, undated_rows):
    findings = []
    if not comparable:
        return findings
    for dimension, finding, action in (
        ("product", "Highest observed product revenue", "Check stock availability for this product."),
        ("region", "Highest observed regional revenue", "Check fulfilment capacity in this region."),
    ):
        candidates = [(name, total.revenue) for name, total in groups[dimension].items()
                      if name and total.revenue_rows]
        if candidates:
            top = max(value for _, value in candidates)
            leaders = sorted(name for name, value in candidates if value == top)
            findings.append({"finding": finding, "labels": leaders, "value": decimal_text(top), "unit": "money",
                             "metric": "reported revenue", "period": window, "previous": None, "action": action})
    if comparison and comparison["growth_percent"] is not None:
        percent = Decimal(comparison["growth_percent"])
        if abs(percent) >= 10:
            findings.append({"finding": "Revenue rose" if percent > 0 else "Revenue fell", "labels": [],
                             "value": decimal_text(percent), "unit": "percent", "metric": "change in reported revenue", "period": window,
                             "previous": comparison["previous"], "action": "Review sales line items across the two periods."})
    declines = [(name, change_percent(revenue, prior_products[name])) for name, revenue in current_products.items()
                if name in prior_products and prior_products[name] > 0 and revenue < prior_products[name]]
    if declines:
        name, decline = min(declines, key=lambda item: (Decimal(item[1]), item[0]))
        findings.append({"finding": "Largest observed product revenue decline", "labels": [name],
                         "value": decline, "unit": "percent", "metric": "change in product revenue",
                         "period": window, "previous": comparison["previous"],
                         "action": "Review the product's pricing, sales volume and any returns across the two periods."})

    if not window["start"] or undated_rows:
        return findings
    start, end = date.fromisoformat(window["start"]), date.fromisoformat(window["end"])
    observed_days = defaultdict(int)
    for day in groups["daily"]:
        observed_days[day.replace(day=1)] += 1
    months = {month: total.revenue for month, total in groups["monthly"].items()
              if total.count == total.revenue_rows and start <= month and month_end(month) <= end
              and observed_days[month] == month_end(month).day}
    observed = sorted(months)
    recent = observed[-4:]
    if len(recent) == 4 and month_ordinal(recent[-1]) - month_ordinal(recent[0]) == 3:
        baseline = sum(months[month] for month in recent[:-1]) / 3
        shift = change_percent(months[recent[-1]], baseline)
        if shift is not None and abs(Decimal(shift)) >= 50:
            findings.append({"finding": "Unusual monthly revenue movement", "labels": [], "value": shift,
                             "unit": "percent", "metric": "vs the prior three-month average",
                             "period": period(recent[-1], month_end(recent[-1])),
                             "previous": period(recent[0], month_end(recent[-2])),
                             "action": "Check the latest month's line items against the preceding three-month average."})

    years = defaultdict(list)
    for month in observed:
        years[month.year].append(month)
    pairs = [(year, year + 1) for year in years if len(years[year]) == len(years.get(year + 1, [])) == 12]
    if pairs:
        earlier, later = pairs[-1]
        peaks = []
        for year in (earlier, later):
            peak = max(years[year], key=months.get)
            average = sum(months[month] for month in years[year]) / 12
            lift = change_percent(months[peak], average)
            if lift is not None and Decimal(lift) >= 20 and sum(months[m] == months[peak] for m in years[year]) == 1:
                peaks.append((peak, lift))
        if len(peaks) == 2 and peaks[0][0].month == peaks[1][0].month:
            findings.append({"finding": "The same month led revenue in two consecutive years", "labels": [],
                             "value": peaks[1][1], "unit": "percent", "metric": "above the latest year's monthly average",
                             "period": period(peaks[1][0], month_end(peaks[1][0])),
                             "previous": period(peaks[0][0], month_end(peaks[0][0])),
                             "action": "Use the latest month's lift over its annual monthly average as a planning input."})
    return findings
