"""Calendar-aligned targets prepared from the same normalized lines as Business Analytics."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from services.transaction_analytics import DAY, decimal_text, month_end

HORIZONS = {
    "7d": ("daily", 7), "30d": ("daily", 30), "90d": ("daily", 90),
    "4w": ("weekly", 4), "1m": ("monthly", 1),
}
MIN_TRAIN = {"daily": 21, "weekly": 12, "monthly": 12}
MAX_PERIODS = 1200


@dataclass(frozen=True)
class Point:
    start: date
    value: Decimal | None
    coverage: str

    def view(self):
        return {"date": self.start.isoformat(), "value": decimal_text(self.value) if self.value is not None else None,
                "coverage": self.coverage}


@dataclass(frozen=True)
class ForecastSeries:
    grain: str
    steps: int
    currency: str | None
    history: tuple[Point, ...]
    run: tuple[Point, ...]
    reason: str | None
    warnings: tuple[str, ...]

    @property
    def validation_origins(self):
        return 3 if self.steps == 1 else 2

    @property
    def holdout_origins(self):
        return 3 if self.steps == 1 else 1

    @property
    def initial_size(self):
        return len(self.run) - self.steps * (self.validation_origins + self.holdout_origins)

    @property
    def minimum_periods(self):
        return MIN_TRAIN[self.grain] + self.steps * (self.validation_origins + self.holdout_origins)

    @property
    def ready(self):
        return self.reason is None and len(self.run) >= self.minimum_periods

    def view(self):
        return {
            "grain": self.grain, "steps": self.steps, "currency": self.currency,
            "history": [point.view() for point in self.history], "contiguous_periods": len(self.run),
            "required_periods": self.minimum_periods, "ready": self.ready, "warnings": self.warnings,
            "reason": self.reason if self.reason else (
                None if self.ready else f"This horizon needs {self.minimum_periods} consecutive usable periods. "
                f"The latest run has {len(self.run)}."
            ),
        }


def bucket(day, grain):
    if grain == "monthly":
        return day.year * 12 + day.month - 1
    if grain == "weekly":
        return (day.toordinal() - 1) // 7
    return day.toordinal()


def bucket_start(key, grain):
    if grain == "monthly":
        year, month = divmod(key, 12)
        return date(year, month + 1, 1)
    return date.fromordinal(key * 7 + 1 if grain == "weekly" else key)


def bucket_end(start, grain):
    if grain == "weekly":
        return date.fromordinal(min(start.toordinal() + 6, date.max.toordinal()))
    return month_end(start) if grain == "monthly" else start


def period_end_text(start, grain):
    return bucket_end(date.fromisoformat(start), grain).isoformat()


def future_dates(last, grain, steps):
    key = bucket(last, grain)
    return tuple(bucket_start(key + lead, grain) for lead in range(1, steps + 1))


def bucket_value(rows, metric, ambiguous):
    if metric == "transactions":
        ids = {row.transaction_id for row in rows}
        return None if "" in ids or ids & ambiguous else Decimal(len(ids))
    metric_field = "units" if metric == "units" else "revenue"
    values = [getattr(row, metric_field) for row in rows]
    return None if None in values else sum(values, Decimal(0))


def prepare(lines, target, horizon, product, complete_history):
    grain, steps = HORIZONS[horizon]
    warnings = []
    reason = None
    relevant = [line for line in lines.rows if product is None or line.product == product]
    if not relevant or lines.first_day is None or lines.last_day is None:
        reason = "The selected product has no recorded sales." if product and not relevant else "This dataset has no usable dates."
        return ForecastSeries(grain, steps, None, (), (), reason, ())
    if lines.duplicate_rows:
        warnings.append(f"Excluded {lines.duplicate_rows} identical CSV lines before aggregation.")
    undated = sum(line.day is None for line in relevant)
    if undated:
        reason = f"Correct {undated} missing or invalid dates in the selected records before training."
    currencies = {line.currency for line in relevant if line.revenue is not None} if target == "revenue" else set()
    currency = next(iter(currencies)) if len(currencies) == 1 else None
    mixed = len(currencies) > 1
    if mixed:
        reason = "Revenue forecasting requires one currency or consistently unmarked source amounts."

    groups = defaultdict(list)
    occurrences = defaultdict(set)
    for line in relevant:
        if line.day is None:
            continue
        key = bucket(line.day, grain)
        groups[key].append(line)
        if target == "transactions":
            occurrences[line.transaction_id].add(key)
    ambiguous = {identifier for identifier, keys in occurrences.items() if len(keys) > 1}
    if ambiguous:
        warnings.append(f"{len(ambiguous)} transaction IDs span different periods. Affected counts are unavailable.")

    first = bucket(lines.first_day, grain)
    last = bucket(lines.last_day, grain)
    floor = max(first, last - MAX_PERIODS + 1)
    if floor > first:
        warnings.append(f"Analysis uses the most recent {MAX_PERIODS} calendar periods.")
    history = []
    for key in range(floor, last + 1):
        start = bucket_start(key, grain)
        end = bucket_end(start, grain)
        rows = groups[key]
        # Boundary periods outside the observed date span cannot be declared complete.
        stub = start < lines.first_day or end > lines.last_day or grain == "weekly" and (end - start).days < 6
        if stub:
            history.append(Point(start, None, "partial"))
        elif rows and not mixed:
            value = bucket_value(rows, target, ambiguous)
            observed_days = len({row.day for row in rows})
            complete = complete_history or observed_days == (end - start + DAY).days
            history.append(Point(start, value if complete else None,
                                 "observed" if value is not None and complete else "unknown"))
        elif not rows and complete_history and not undated and not mixed:
            history.append(Point(start, Decimal(0), "confirmed_zero"))
        else:
            history.append(Point(start, None, "unknown"))

    unknown = sum(item.coverage == "unknown" for item in history)
    if unknown:
        warnings.append(f"{unknown} calendar periods have missing coverage or unusable values.")
    zeros = sum(item.coverage == "confirmed_zero" for item in history)
    if zeros:
        warnings.append(f"{zeros} unrecorded periods count as zero based on your coverage confirmation.")
    if history[-1].coverage == "partial" and reason is None:
        reason = "The latest calendar period is incomplete. Use a daily horizon or a CSV that ends at a complete period."
    try:
        future_dates(history[-1].start, grain, steps)
    except (OverflowError, ValueError):
        reason = "The dataset dates leave no room for this forecast on the supported calendar."

    run = []
    for point in reversed(history):
        if point.value is None:
            break
        run.append(point)
    return ForecastSeries(grain, steps, currency, tuple(history), tuple(reversed(run)), reason, tuple(warnings))
