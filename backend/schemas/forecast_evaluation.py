"""Offline evaluation contract; amounts are major currency units, never DB minor units.

Callers supply one already owner-scoped snapshot. No authentication, database access,
source verification or historical-vintage reconstruction is performed here.
"""
import re
from datetime import date
from decimal import Context, Decimal, ROUND_HALF_EVEN, localcontext
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from schemas.insights import CURRENCY_PRECISION, METRICS, ObservationCreate

POLICY_VERSION = "monthly-baseline-evaluation-v1"
HORIZONS = (3, 6, 12)
BASELINES = ("last_observation", "historical_mean", "seasonal_naive")
MIN_TRAINING_MONTHS = 12
SEASONAL_TRAINING_MONTHS = 24
PROVISIONAL_ORIGINS = 12
ARITHMETIC_PRECISION = 50
Metric = Literal["revenue", "total_expenses", "net_profit", "net_cash_flow", "closing_cash_balance"]
Baseline = Literal["last_observation", "historical_mean", "seasonal_naive"]
Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Revision = Annotated[int, Field(strict=True, ge=1)]


def calendar_month(value):
    if not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value):
        raise ValueError("Use an explicit YYYY-MM calendar month.")
    date(int(value[:4]), int(value[5:]), 1)
    return value


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, revalidate_instances="always")


class EvaluationObservation(Contract):
    id: Identifier
    business_id: Identifier
    reporting_month: str
    revision: Revision
    source_reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
    actuals_confirmed: bool
    revenue: Decimal | None = None
    total_expenses: Decimal | None = None
    net_profit: Decimal | None = None
    net_cash_flow: Decimal | None = None
    closing_cash_balance: Decimal | None = None

    _month = field_validator("reporting_month")(calendar_month)

    @field_validator("actuals_confirmed", mode="before")
    @classmethod
    def actuals(cls, value):
        return ObservationCreate.confirm_actuals(value)

    @field_validator(*METRICS, mode="before", json_schema_input_type=str | int | None)
    @classmethod
    def money(cls, value):
        return ObservationCreate.decimal_amount(value)

    @model_validator(mode="after")
    def nonnegative_flows(self):
        if any(getattr(self, key) is not None and getattr(self, key) < 0
               for key in ("revenue", "total_expenses")):
            raise ValueError("Revenue and expenses must be nonnegative; profit and cash may be signed.")
        return self


class EvaluationRequest(Contract):
    business_id: Identifier
    currency_code: Literal["INR", "USD", "EUR", "GBP", "JPY", "KWD"]
    accounting_basis: Literal["cash", "accrual"]
    observation_revision: Annotated[int, Field(strict=True, ge=0)]
    as_of_month: str = Field(description="Explicit last completed reporting month supplied by the caller; no wall-clock inference.")
    holdout_start_month: str | None = Field(default=None, description="This month and all later months are excluded, including targets crossing this boundary.")
    observations: tuple[EvaluationObservation, ...] = ()

    _as_of = field_validator("as_of_month")(calendar_month)

    @field_validator("holdout_start_month")
    @classmethod
    def holdout_month(cls, value):
        return None if value is None else calendar_month(value)

    @model_validator(mode="after")
    def snapshot(self):
        if self.holdout_start_month is not None and not "0001-01" < self.holdout_start_month <= self.as_of_month:
            raise ValueError("Holdout must follow 0001-01 and not exceed the reporting cutoff.")
        if len({row.reporting_month for row in self.observations}) != len(self.observations):
            raise ValueError("Duplicate reporting month.")
        if len({row.id for row in self.observations}) != len(self.observations):
            raise ValueError("Duplicate observation identifier.")
        with localcontext(Context(prec=ARITHMETIC_PRECISION, rounding=ROUND_HALF_EVEN)):
            precision = CURRENCY_PRECISION[self.currency_code]
            maximum = Decimal(2**63 - 1).scaleb(-precision)
            for row in self.observations:
                if row.business_id != self.business_id:
                    raise ValueError("All observations must belong to the supplied business.")
                if row.reporting_month > self.as_of_month:
                    raise ValueError("Observation exceeds the explicit reporting cutoff.")
                if row.revision > self.observation_revision:
                    raise ValueError("Observation revision exceeds the business snapshot revision.")
                for key in METRICS:
                    value = getattr(row, key)
                    if value is not None:
                        scaled = value.scaleb(precision)
                        if abs(value) > maximum or scaled != scaled.to_integral_value():
                            raise ValueError(f"{key}: unsupported {self.currency_code} precision or storage range.")
        return self


class SourceRevision(Contract):
    observation_id: str
    reporting_month: str
    revision: int


class ForecastError(Contract):
    lead: int
    target_month: str
    source_observation_revision: SourceRevision
    forecast: Decimal
    actual: Decimal
    error: Decimal


class OriginEvaluation(Contract):
    training_start_month: str
    training_cutoff: str
    forecast_origin: str
    training_observation_revisions: tuple[SourceRevision, ...]
    predictions: tuple[ForecastError, ...]


class ErrorMetrics(Contract):
    sample_count: int
    mae: Decimal | None
    rmse: Decimal | None
    bias: Decimal | None


class LeadMetrics(ErrorMetrics):
    lead: int


class EvaluationSummary(Contract):
    origin_count: int
    distinct_target_month_count: int
    forecast_target_pair_count: int
    by_lead: tuple[LeadMetrics, ...]
    flow_total_metrics: ErrorMetrics | None = Field(description="Errors of cumulative h-month flows; always null for stocks.")


class BaselineEvaluation(Contract):
    metric: Metric
    metric_kind: Literal["flow", "stock"]
    baseline: Baseline
    horizon: int
    minimum_training_months: int
    eligible_complete_origin_count: int
    status: Literal["insufficient_history", "insufficient_origins", "provisional_screen_passed"]
    origins: tuple[OriginEvaluation, ...]
    summary: EvaluationSummary
    non_overlapping_origin_months: tuple[str, ...]
    non_overlapping_summary: EvaluationSummary
    seasonal_comparison_summary: EvaluationSummary = Field(description="Matched L>=24 origins for comparing all three baselines; empty if unavailable.")


class EvaluationResult(Contract):
    evaluation_policy_version: Literal["monthly-baseline-evaluation-v1"] = POLICY_VERSION
    business_id: str
    currency_code: str
    accounting_basis: str
    observation_revision: int
    as_of_month: str
    evaluation_end_month: str
    holdout_start_month: str | None
    retrospective: Literal[True] = True
    forecast_release_enabled: Literal[False] = False
    model_selection_performed: Literal[False] = False
    uncertainty_intervals_implemented: Literal[False] = False
    provisional_origin_threshold: int = PROVISIONAL_ORIGINS
    arithmetic_precision: int = ARITHMETIC_PRECISION
    limitations: tuple[str, ...] = (
        "Retrospective evaluation of the latest corrected snapshot; historical revisions and source-availability dates are unavailable.",
        "Reporting month is not proof that accounts were available at that month's end. Historical information sets are not reconstructed.",
        "Windows expand within uninterrupted non-null metric runs and restart after gaps or nulls; missing months are never compressed or imputed.",
        "Twelve complete origins are a provisional screen, not proof of accuracy or reliable uncertainty intervals; overlapping errors are dependent.",
        "Compare all three baselines on seasonal_comparison_summary; last/mean primary summaries share L>=12 origins. No automatic model selection occurs.",
        "Any holdout is reserved and unscored. Fixture results establish software behavior only; no forecast, distress or prevention benefits are established.",
    )
    evaluations: tuple[BaselineEvaluation, ...]
