"""Synthetic A3 data. Representative wire examples do not ratify sector definitions."""
from backend.adaptive.contracts import (
    BusinessCreate, CalculationRequest, CompatibilityResponse, FieldDefinition,
    OwnedBusiness, Period, RawObservation, ReadinessResponse, ValidationIssue,
    ValidationResult, VersionRef,
)

ACTOR = "synthetic-owner"
OTHER_ACTOR = "synthetic-other-owner"
CALENDAR = VersionRef(id="synthetic-calendar", version=1)
PERIOD = Period(
    period_id="synthetic-period", calendar=CALENDAR, time_zone="UTC", frequency="MONTH",
    start="2026-01-01", end="2026-02-01", complete=True,
)
SECTORS = (
    ("restaurant", "F10", "completed_order_count", "orders", "FLOW"),
    ("ecommerce", "E03", "completed_order_count", "orders", "FLOW"),
    ("retail", "R08", "eligible_transaction_count", "transactions", "FLOW"),
    ("saas", "S04", "opening_paying_customers", "customers", "COHORT"),
    ("manufacturing", "M01", "completed_units", "units", "FLOW"),
    ("services", "V03", "billable_hours", "hours", "FLOW"),
)


def business_for(industry):
    return OwnedBusiness(
        business_id=f"synthetic-{industry}", owner_id=ACTOR, profile_revision=1,
        profile=BusinessCreate(
            name=f"SYNTHETIC FIXTURE: {industry}", template={"id": industry, "version": 1},
            currency="INR", calendar=CALENDAR,
            accounting_basis=VersionRef(id="synthetic-basis", version=1),
            scope_policy=VersionRef(id="synthetic-scope-policy", version=1),
        ),
    )


def sector_field(metric_id, unit, grain):
    return FieldDefinition(
        metric_id=metric_id, definition_version=1, kind="OPERATIONAL", grain=grain, unit=unit,
    )


def observation(business, definition, *, availability="PRESENT", value="0.000"):
    present = availability == "PRESENT"
    return RawObservation(
        business_id=business.business_id, revision_id=f"synthetic-revision-{definition.metric_id}",
        revision=1, supersedes=None, ingested_at="2026-02-03T00:00:00Z",
        metric_id=definition.metric_id, definition_version=definition.definition_version,
        kind=definition.kind, grain=definition.grain, period_id=PERIOD.period_id, scope_id="synthetic-scope",
        stock_as_of="2026-02-01T00:00:00Z" if definition.grain == "STOCK" else None,
        cohort={
            "cohort_id": "synthetic-opening-cohort", "population": {"id": "synthetic-population", "version": 1},
            "window_start": "2026-01-01T00:00:00Z", "window_end": "2026-02-01T00:00:00Z",
            "matures_at": "2026-02-02T00:00:00Z",
        } if definition.grain == "COHORT" else None,
        measurement={
            "value": value if present else None, "unit": definition.unit,
            "currency": "INR" if definition.unit == "currency" else None,
            "applicability": "APPLICABLE", "availability": availability,
            "origin": "SYNTHETIC" if present else None,
            "reason": None if present else "SYNTHETIC_ABSENCE",
        },
        source={
            "series_key": "synthetic-series", "source_revision": "synthetic-source-v1",
            "reference": "SYNTHETIC FIXTURE, no real business records",
            "collection_method": "SYNTHETIC_FIXTURE",
            "published_at": "2026-02-02T00:00:00Z", "rights_reference": "synthetic-only",
        } if present else None,
        validation=ValidationResult(status="VALID"),
    )


def calculation(*kpi_ids):
    return CalculationRequest(
        period_id=PERIOD.period_id, scope_id="synthetic-scope",
        kpis=tuple(VersionRef(id=kpi_id, version=1) for kpi_id in kpi_ids),
        source_cutoff="2026-02-02T12:00:00Z", ingestion_cutoff="2026-02-04T00:00:00Z",
    )


UNSUPPORTED_MAPPINGS = tuple(
    CompatibilityResponse(
        target=target, status="UNSUPPORTED", mapping=None,
        issues=(ValidationIssue(code="NO_APPROVED_MAPPING"),),
    )
    for target in ("demonstration", "research")
)

FORECAST_UNAVAILABLE = ReadinessResponse(
    data_quality=ValidationResult(
        status="PENDING", issues=(ValidationIssue(code="POLICY_APPROVAL_REQUIRED"),),
    ),
    forecast_eligibility="UNAVAILABLE", issues=(ValidationIssue(code="FORECAST_UNAVAILABLE"),),
)
