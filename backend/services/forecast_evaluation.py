"""Deterministic offline baseline backtests. No I/O, fitting, selection or release.

Use evaluate_baselines with a validated, owner-scoped major-unit snapshot, not ORM
minor-unit rows. All inputs are revalidated; holdout labels are never scored.
"""
from decimal import Context, Decimal, ROUND_HALF_EVEN, localcontext

from schemas.insights import METRICS
from schemas.forecast_evaluation import (
    ARITHMETIC_PRECISION, BASELINES, HORIZONS, MIN_TRAINING_MONTHS,
    PROVISIONAL_ORIGINS, SEASONAL_TRAINING_MONTHS, BaselineEvaluation,
    ErrorMetrics, EvaluationRequest, EvaluationResult, EvaluationSummary,
    ForecastError, LeadMetrics, OriginEvaluation, SourceRevision,
)


def _month_index(month):
    return int(month[:4]) * 12 + int(month[5:]) - 1


def _month_text(index):
    year, month = divmod(index, 12)
    return f"{year:04d}-{month + 1:02d}"


def _runs(rows, metric):
    runs, run = [], []
    for row in rows:
        if run and _month_index(row.reporting_month) != _month_index(run[-1].reporting_month) + 1:
            runs.append(run)
            run = []
        if getattr(row, metric) is None:
            if run:
                runs.append(run)
                run = []
        else:
            run.append(row)
    if run:
        runs.append(run)
    return runs


def _reference(row):
    return SourceRevision(observation_id=row.id, reporting_month=row.reporting_month, revision=row.revision)


def _errors(errors):
    count = len(errors)
    if not count:
        return ErrorMetrics(sample_count=0, mae=None, rmse=None, bias=None)
    return ErrorMetrics(sample_count=count,
                        mae=sum(abs(error) for error in errors) / count,
                        rmse=(sum(error * error for error in errors) / count).sqrt(),
                        bias=sum(errors) / count)


def _summarize(origins, horizon, kind):
    points = [point for origin in origins for point in origin.predictions]
    by_lead = tuple(LeadMetrics(lead=lead, **_errors(
        [point.error for point in points if point.lead == lead]).model_dump())
        for lead in range(1, horizon + 1))
    # Cumulative targets are meaningful for flows only, never cash-balance stocks.
    totals = None if kind == "stock" else _errors([
        sum(point.forecast for point in origin.predictions)
        - sum(point.actual for point in origin.predictions) for origin in origins])
    return EvaluationSummary(origin_count=len(origins),
                             distinct_target_month_count=len({point.target_month for point in points}),
                             forecast_target_pair_count=len(points), by_lead=by_lead,
                             flow_total_metrics=totals)


def _origins(runs, metric, baseline, horizon, minimum):
    origins = []
    for run in runs:
        for size in range(minimum, len(run) - horizon + 1):
            training = run[:size]
            values = [getattr(row, metric) for row in training]
            level = sum(values) / len(values) if baseline == "historical_mean" else values[-1]
            predictions = []
            for lead in range(1, horizon + 1):
                target = run[size + lead - 1]
                forecast = values[len(values) + lead - 13] if baseline == "seasonal_naive" else level
                actual = getattr(target, metric)
                predictions.append(ForecastError(lead=lead, target_month=target.reporting_month,
                                                 source_observation_revision=_reference(target),
                                                 forecast=forecast, actual=actual, error=forecast - actual))
            origins.append(OriginEvaluation(training_start_month=training[0].reporting_month,
                                            training_cutoff=training[-1].reporting_month,
                                            forecast_origin=training[-1].reporting_month,
                                            training_observation_revisions=tuple(_reference(row) for row in training),
                                            predictions=tuple(predictions)))
    return tuple(origins)


def evaluate_baselines(request: EvaluationRequest | dict) -> EvaluationResult:
    """Evaluate all five metrics and fixed horizons; no request or observation is mutated.

    Training/target paths must fit wholly inside one contiguous measured run and
    precede the holdout. Selection of a best baseline is deliberately unsupported.
    """
    request = EvaluationRequest.model_validate(request)
    end = (_month_text(_month_index(request.holdout_start_month) - 1)
           if request.holdout_start_month else request.as_of_month)
    rows = sorted((row for row in request.observations if row.reporting_month <= end),
                  key=lambda row: row.reporting_month)
    evaluations = []
    with localcontext(Context(prec=ARITHMETIC_PRECISION, rounding=ROUND_HALF_EVEN)):
        for metric in METRICS:
            kind = "stock" if metric == "closing_cash_balance" else "flow"
            runs = _runs(rows, metric)
            for horizon in HORIZONS:
                for baseline in BASELINES:
                    minimum = SEASONAL_TRAINING_MONTHS if baseline == "seasonal_naive" else MIN_TRAINING_MONTHS
                    eligible = sum(max(0, len(run) - minimum - horizon + 1) for run in runs)
                    origins = _origins(runs, metric, baseline, horizon, minimum)
                    non_overlapping = []
                    next_origin = -1
                    for origin in origins:
                        index = _month_index(origin.forecast_origin)
                        if index >= next_origin:
                            non_overlapping.append(origin)
                            next_origin = index + horizon
                    matched = tuple(origin for origin in origins
                                    if len(origin.training_observation_revisions) >= SEASONAL_TRAINING_MONTHS)
                    status = ("insufficient_history" if not eligible else "insufficient_origins"
                              if eligible < PROVISIONAL_ORIGINS else "provisional_screen_passed")
                    evaluations.append(BaselineEvaluation(
                        metric=metric, metric_kind=kind, baseline=baseline, horizon=horizon,
                        minimum_training_months=minimum, eligible_complete_origin_count=eligible,
                        status=status, origins=origins, summary=_summarize(origins, horizon, kind),
                        non_overlapping_origin_months=tuple(origin.forecast_origin for origin in non_overlapping),
                        non_overlapping_summary=_summarize(non_overlapping, horizon, kind),
                        seasonal_comparison_summary=_summarize(matched, horizon, kind)))
    return EvaluationResult(business_id=request.business_id, currency_code=request.currency_code,
                            accounting_basis=request.accounting_basis,
                            observation_revision=request.observation_revision,
                            as_of_month=request.as_of_month, evaluation_end_month=end,
                            holdout_start_month=request.holdout_start_month, evaluations=tuple(evaluations))
