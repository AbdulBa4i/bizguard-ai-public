"""Pure A3 guards for synthetic contract fixtures. Never invokes ML or writes data."""
from .contracts import (
    CalculationRequest, CalculationResponse, FieldDefinition, IssueCode, Key,
    KPIResult, OwnedBusiness, Period, RawObservation, ValidationIssue, ValidationResult,
)
from .catalog import Catalog


class ResourceNotFound(Exception):
    """Identical outcome for an absent or inaccessible business or child."""


def require_owned_business(
    actor_id: Key, requested_business_id: Key, business: OwnedBusiness | None,
) -> OwnedBusiness:
    """Actor comes from the session and business ownership from trusted metadata."""
    if (business is None or business.business_id != requested_business_id
            or business.owner_id != actor_id):
        raise ResourceNotFound("Resource not found.")
    return business


def require_owned_child(business: OwnedBusiness, child_business_id: Key | None) -> None:
    if child_business_id != business.business_id:
        raise ResourceNotFound("Resource not found.")


def validate_fixture_preview(
    actor_id: Key,
    business: OwnedBusiness,
    period: Period,
    request: CalculationRequest,
    observations: tuple[RawObservation, ...],
    fields: tuple[FieldDefinition, ...],
    catalog: Catalog,
) -> CalculationResponse:
    """Flag unsafe inputs and withhold output pending approved formula policies."""
    require_owned_business(actor_id, business.business_id, business)
    # Reject the complete request before examining any foreign child data.
    for obs in observations:
        require_owned_child(business, obs.business_id)

    issues: set[tuple[IssueCode, tuple[str, ...]]] = set()
    template = next((item for item in catalog.templates if item.ref == business.profile.template), None)
    definitions = catalog.shared_kpis + (template.kpis if template else ())
    supported_kpis = {(kpi.id, kpi.version) for kpi in definitions}
    if template is None or request.period_id != period.period_id or period.calendar != business.profile.calendar:
        issues.add(("INPUT_CONTEXT_MISMATCH", ("period_id",)))
    if not period.complete:
        issues.add(("INCOMPLETE_PERIOD", ("period_id",)))
    for kpi in request.kpis:
        if (kpi.id, kpi.version) not in supported_kpis:
            issues.add(("UNKNOWN_KPI", ("kpis", kpi.id)))
    if not observations:
        issues.add(("MISSING_INPUT", ("observations",)))

    accepted = {(item.metric_id, item.definition_version): item for item in fields}
    seen = set()
    for obs in observations:
        location = ("observations", obs.metric_id)
        key = (obs.metric_id, obs.definition_version)
        if key in seen:
            issues.add(("CONFLICTING_INPUT", location))
        seen.add(key)
        if obs.period_id != request.period_id or obs.scope_id != request.scope_id:
            issues.add(("INPUT_CONTEXT_MISMATCH", location))
        definition = accepted.get(key)
        if not definition or (obs.kind, obs.grain) != (definition.kind, definition.grain):
            issues.add(("INVALID_INPUT", location))
        elif (obs.measurement.unit != definition.unit
              or (obs.measurement.currency is not None and obs.measurement.currency != business.profile.currency)):
            issues.add(("INCOMPATIBLE_UNIT", location))

        if obs.measurement.applicability == "NOT_APPLICABLE":
            issues.add(("INPUT_NOT_APPLICABLE", location))
        elif obs.measurement.applicability == "UNKNOWN":
            issues.add(("APPLICABILITY_UNKNOWN", location))
        if obs.measurement.availability == "MISSING":
            issues.add(("MISSING_INPUT", location))
        elif obs.measurement.availability == "UNAVAILABLE":
            issues.add(("INPUT_UNAVAILABLE", location))
        elif obs.measurement.origin != "SYNTHETIC":
            issues.add(("UNSUPPORTED_ORIGIN", location))
        if obs.validation.status != "VALID":
            issues.add(("INVALID_INPUT", location))
        if obs.source and obs.source.rights_reference is None:
            issues.add(("MISSING_PROVENANCE", location))
        if request.source_cutoff is not None:
            published = obs.source.published_at if obs.source else None
            if published is None:
                issues.add(("MISSING_PROVENANCE", location))
            elif published > request.source_cutoff:
                issues.add(("AFTER_CUTOFF", location))
        if request.ingestion_cutoff is not None and obs.ingested_at > request.ingestion_cutoff:
            issues.add(("AFTER_CUTOFF", location))

    invalid_input_codes = {
        "INPUT_CONTEXT_MISMATCH", "UNKNOWN_KPI", "CONFLICTING_INPUT", "INVALID_INPUT",
        "INCOMPATIBLE_UNIT", "UNSUPPORTED_ORIGIN", "AFTER_CUTOFF",
    }
    status = "INVALID" if any(code in invalid_input_codes for code, _ in issues) else "PENDING"
    issues.add(("POLICY_APPROVAL_REQUIRED", ()))
    validation = ValidationResult(
        status=status, issues=tuple(ValidationIssue(code=code, field_path=path) for code, path in sorted(issues))
    )
    return CalculationResponse(
        business_id=business.business_id, period_id=request.period_id, scope_id=request.scope_id,
        input_validation=validation,
        results=tuple(KPIResult(
            kpi=kpi, status="UNAVAILABLE", measurement=None, input_revision_ids=(),
            leaf_origins=(), issues=validation.issues, versions=None,
        ) for kpi in request.kpis),
    )
