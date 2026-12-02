import json
import uuid
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from database.insights_db import InsightBusiness, MonthlyObservation, DataReadiness, now
from schemas.insights import AMOUNTS, METRICS, CURRENCY_PRECISION, completed_month

POLICY_VERSION = "monthly-readiness-v1"
SCREENING_MONTHS = {3: 12, 6: 24, 12: 36}
DISCLAIMER = "Forecasting is not implemented. History thresholds are provisional screening rules, not evidence of forecast accuracy."


def timestamp(value):
    from datetime import timezone
    return value.replace(tzinfo=timezone.utc).isoformat()


def owned_business(session, business_id, owner_id):
    business = session.scalar(select(InsightBusiness).filter_by(id=business_id, owner_id=owner_id))
    if business is None:
        raise HTTPException(404, "Business not found.")
    return business


def business_view(business):
    return {key: getattr(business, key) for key in ("id", "name", "currency_code", "currency_precision", "accounting_basis", "observation_revision")} | {"created_at": timestamp(business.created_at)}


def amount_text(value, precision):
    return None if value is None else f"{Decimal(value).scaleb(-precision):.{precision}f}"


def observation_view(observation, business):
    return {key: getattr(observation, key) for key in ("id", "business_id", "reporting_month", "source_type", "source_reference", "revision")} | {
        key: amount_text(getattr(observation, key), business.currency_precision) for key in AMOUNTS
    } | {"actuals_confirmed": True, "created_at": timestamp(observation.created_at), "updated_at": timestamp(observation.updated_at)}


def minor_units(data, business):
    amounts = {}
    scale = 10 ** business.currency_precision
    for key in AMOUNTS:
        value = getattr(data, key)
        if value is None:
            amounts[key] = None
            continue
        # Integer arithmetic keeps every input digit independent of the Decimal context.
        numerator, denominator = value.as_integer_ratio()
        minor_numerator = numerator * scale
        if abs(minor_numerator) > (2**63 - 1) * denominator:
            raise HTTPException(422, f"{key}: amount exceeds the supported integer storage range.")
        amount, remainder = divmod(minor_numerator, denominator)
        if remainder:
            raise HTTPException(422, f"{key}: {business.currency_code} supports {business.currency_precision} decimal places.")
        amounts[key] = amount
    return amounts


def save_observation(session, business, data, observation_id=None):
    values = minor_units(data, business) | {key: getattr(data, key) for key in ("reporting_month", "source_type", "source_reference")}
    try:
        if observation_id:
            result = session.execute(update(MonthlyObservation).where(
                MonthlyObservation.id == observation_id, MonthlyObservation.business_id == business.id,
                MonthlyObservation.revision == data.expected_revision
            ).values(**values, revision=MonthlyObservation.revision + 1, updated_at=now()))
            if result.rowcount != 1:
                exists = session.scalar(select(MonthlyObservation.id).filter_by(id=observation_id, business_id=business.id))
                raise HTTPException(409 if exists else 404, "Observation changed; reload before editing." if exists else "Observation not found.")
        else:
            observation_id = str(uuid.uuid4())
            session.add(MonthlyObservation(id=observation_id, business_id=business.id, **values))
        session.execute(update(InsightBusiness).where(InsightBusiness.id == business.id).values(
            observation_revision=InsightBusiness.observation_revision + 1))
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(409, "An observation already exists for this business and reporting month.") from None
    session.expire_all()
    return session.get(MonthlyObservation, observation_id)


def month_index(month):
    return int(month[:4]) * 12 + int(month[5:]) - 1


def month_text(index):
    year, month = divmod(index, 12)
    return f"{year:04d}-{month + 1:02d}"


def assess(business, observations, as_of_month=None):
    as_of_month = as_of_month or completed_month()
    observations = sorted(observations, key=lambda row: row.reporting_month)
    rows = {month_index(row.reporting_month): row for row in observations}
    latest = observations[-1].reporting_month if observations else None
    expected = month_index(as_of_month)
    gaps = [month_text(i) for i in range(min(rows), max(rows) + 1) if i not in rows] if rows else []
    complete = sum(all(getattr(row, key) is not None for key in METRICS) for row in observations)
    coverage, screens, warnings = {}, {}, []
    for key in METRICS:
        streak = 0
        if rows:
            cursor = max(rows)
            while cursor in rows and getattr(rows[cursor], key) is not None:
                streak += 1
                cursor -= 1
        coverage[key] = {"supplied_months": sum(getattr(row, key) is not None for row in observations),
                         "missing_value_months": [row.reporting_month for row in observations if getattr(row, key) is None],
                         "contiguous_months_through_latest_observation": streak}
        screens[key] = {}
        for horizon, required in SCREENING_MONTHS.items():
            reasons = []
            if streak < required:
                reasons.append(f"Requires {required} contiguous measured months; available {streak}.")
            if latest != as_of_month:
                reasons.append(f"Most recent completed month {as_of_month} is not supplied.")
            screens[key][str(horizon)] = {"required_months": required, "data_screen_passed": not reasons,
                                         "unsupported_by_history": streak < required, "reasons": reasons,
                                         "forecast_eligible": False}
    for row in observations:
        if all(getattr(row, k) is not None for k in ("revenue", "total_expenses", "net_profit")):
            difference = row.net_profit - (row.revenue - row.total_expenses)
            if difference:
                warnings.append({"month": row.reporting_month, "message":
                    f"Reported net profit differs from revenue minus total expenses by {amount_text(difference, business.currency_precision)} {business.currency_code}. Review source definitions and other income/taxes/adjustments; reported profit is retained."})
        if all(getattr(row, k) is not None for k in ("opening_cash_balance", "net_cash_flow", "closing_cash_balance")):
            difference = row.closing_cash_balance - row.opening_cash_balance - row.net_cash_flow
            if difference:
                warnings.append({"month": row.reporting_month, "message":
                    f"Closing minus opening cash differs from reported net cash flow by {amount_text(difference, business.currency_precision)} {business.currency_code}. Review reconciliation/FX adjustments; no balance or flow is inferred."})
        if any(getattr(row, k) is not None and getattr(row, k) < 0 for k in ("opening_cash_balance", "closing_cash_balance")):
            warnings.append({"month": row.reporting_month, "message": "Negative reported cash balance retained as an overdraft; verify the source's cash definition."})
        previous = rows.get(month_index(row.reporting_month) - 1)
        if previous and previous.closing_cash_balance is not None and row.opening_cash_balance is not None and previous.closing_cash_balance != row.opening_cash_balance:
            warnings.append({"month": row.reporting_month, "message": "Opening cash differs from the previous reported closing balance; review source reconciliation."})
    return {"forecasting_implemented": False, "message": DISCLAIMER, "policy_version": POLICY_VERSION,
            "screening_thresholds": {str(horizon): required for horizon, required in SCREENING_MONTHS.items()},
            "observation_revision": business.observation_revision, "as_of_month": as_of_month,
            "completeness": {"observations": len(observations), "fully_measured_months": complete,
                             "partially_measured_months": len(observations) - complete},
            "metric_coverage": coverage,
            "history_continuity": {"missing_reporting_months": gaps, "has_gaps": bool(gaps)},
            "recency": {"latest_reporting_month": latest, "latest_completed_month": as_of_month,
                        "is_current": latest == as_of_month,
                        "months_lag": expected - month_index(latest) if latest else None},
            "provisional_horizon_screens": screens,
            "eventual_forecast_eligibility": {"established": False, "reason": "No forecasting model or forecast validation exists."},
            "reconciliation_warnings": warnings,
            "provenance": "Actuals and source references are user-declared, not independently audited."}


def readiness_view(session, business):
    saved = session.get(DataReadiness, business.id)
    result = json.loads(saved.result_json) if saved else None
    reasons = []
    if saved is None:
        reasons.append("not_assessed")
    else:
        if saved.observation_revision != business.observation_revision:
            reasons.append("observations_changed")
        if saved.policy_version != POLICY_VERSION or result.get("screening_thresholds") != {str(h): n for h, n in SCREENING_MONTHS.items()}:
            reasons.append("policy_changed")
        if saved.as_of_month != completed_month():
            reasons.append("reporting_month_rollover")
    return {"forecasting_implemented": False, "message": DISCLAIMER, "stale": bool(reasons),
            "stale_reasons": reasons, "assessment": result}


def record_readiness(session, business):
    # Serialize against observation writes so a recorded revision matches the measured rows.
    session.execute(update(InsightBusiness).where(InsightBusiness.id == business.id).values(
        observation_revision=InsightBusiness.observation_revision))
    session.refresh(business)
    rows = session.scalars(select(MonthlyObservation).filter_by(business_id=business.id)).all()
    result = assess(business, rows)
    assessed_at = now()
    result["assessed_at"] = timestamp(assessed_at)
    saved = session.get(DataReadiness, business.id)
    if saved is None:
        saved = DataReadiness(business_id=business.id)
        session.add(saved)
    saved.observation_revision = business.observation_revision
    saved.policy_version = POLICY_VERSION
    saved.as_of_month = result["as_of_month"]
    saved.assessed_at = assessed_at
    saved.result_json = json.dumps(result, allow_nan=False)
    session.commit()
    return readiness_view(session, business)
