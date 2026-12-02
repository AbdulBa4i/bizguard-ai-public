"""Actual monthly amounts, not classifier ratios or generated time series."""
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

CURRENCY_PRECISION = {"INR": 2, "USD": 2, "EUR": 2, "GBP": 2, "JPY": 0, "KWD": 3}
METRICS = ("revenue", "total_expenses", "net_profit", "net_cash_flow", "closing_cash_balance")
AMOUNTS = METRICS + ("opening_cash_balance",)


def completed_month(today=None):
    today = today or datetime.now(timezone.utc).date()
    return (today.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")


class BusinessCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    currency_code: Literal["INR", "USD", "EUR", "GBP", "JPY", "KWD"]
    accounting_basis: Literal["accrual", "cash"]


class ObservationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reporting_month: str = Field(description="Explicit YYYY-MM for a completed calendar month in UTC.")
    source_type: Literal["financial_statement", "accounting_ledger", "bank_statement"]
    source_reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
    actuals_confirmed: bool
    revenue: Decimal | None = Field(default=None, description="Nonnegative reported revenue on the business accounting basis; exact decimal string/integer, or null if unavailable.")
    total_expenses: Decimal | None = Field(default=None, description="Nonnegative total reported expenses on the same basis; exact decimal string/integer, or null.")
    net_profit: Decimal | None = Field(default=None, description="Signed reported net profit, stored independently of revenue minus expenses; exact decimal string/integer, or null.")
    net_cash_flow: Decimal | None = Field(default=None, description="Signed net cash flow across operating, investing and financing activities; not an opening or closing balance. Exact decimal string/integer, or null.")
    closing_cash_balance: Decimal | None = Field(default=None, description="Reported cash balance at month end, including overdraft if reported by the source; never inferred. Exact decimal string/integer, or null.")
    opening_cash_balance: Decimal | None = Field(default=None, description="Optional reported cash balance at month start, used only for reconciliation. Exact decimal string/integer, or null.")

    @field_validator("actuals_confirmed", mode="before")
    @classmethod
    def confirm_actuals(cls, value):
        if value is not True:
            raise ValueError("Confirm these are actual observations from the named source, not estimates.")
        return value

    @field_validator("reporting_month")
    @classmethod
    def valid_month(cls, value):
        if not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value):
            raise ValueError("Use an explicit YYYY-MM reporting month.")
        date(int(value[:4]), int(value[5:]), 1)
        if value > completed_month():
            raise ValueError("Only completed calendar months in UTC are accepted.")
        return value

    @field_validator(*AMOUNTS, mode="before", json_schema_input_type=str | int | None)
    @classmethod
    def decimal_amount(cls, value):
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
            raise ValueError("Supply an exact decimal string or integer; use null for unavailable amounts.")
        text = str(value)
        if len(text) > 40 or not re.fullmatch(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?", text):
            raise ValueError("Use a finite plain decimal amount without separators or exponent notation.")
        return Decimal(text)

    @model_validator(mode="after")
    def measured_values(self):
        if not any(getattr(self, key) is not None for key in METRICS):
            raise ValueError("Supply at least one monthly measurement; unavailable metrics remain null.")
        if any(getattr(self, key) is not None and getattr(self, key) < 0 for key in ("revenue", "total_expenses")):
            raise ValueError("Revenue and total expenses use nonnegative amounts; profit and cash measures may be signed.")
        return self


class ObservationUpdate(ObservationCreate):
    # Corrections replace a record; require explicit nulls rather than silently clearing omissions.
    revenue: Decimal | None = Field(...)
    total_expenses: Decimal | None = Field(...)
    net_profit: Decimal | None = Field(...)
    net_cash_flow: Decimal | None = Field(...)
    closing_cash_balance: Decimal | None = Field(...)
    opening_cash_balance: Decimal | None = Field(...)
    expected_revision: Annotated[int, Field(strict=True, ge=1)]
