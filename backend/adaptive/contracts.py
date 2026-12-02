"""A3 wire and evidence contracts. This module has no application or persistence imports."""
from datetime import date
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

Key = Annotated[str, StringConstraints(strict=True, pattern=r'^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$')]
Text = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1)]
PositiveVersion = Annotated[int, Field(strict=True, ge=1)]
DecimalText = Annotated[str, StringConstraints(strict=True, pattern=r'^-?[0-9]+(?:\.[0-9]+)?$')]
Currency = Annotated[str, StringConstraints(strict=True, pattern=r'^[A-Z]{3}$')]
Industry = Literal["restaurant", "ecommerce", "retail", "saas", "manufacturing", "services"]
Frequency = Literal["MONTH", "QUARTER", "YEAR"]
MetricKind = Literal["FINANCIAL", "OPERATIONAL"]
Grain = Literal["FLOW", "STOCK", "COHORT"]
Origin = Literal["ACTUAL", "ESTIMATED", "SYNTHETIC", "DERIVED"]
Applicability = Literal["APPLICABLE", "NOT_APPLICABLE", "UNKNOWN"]
Availability = Literal["PRESENT", "MISSING", "UNAVAILABLE"]
ValidationStatus = Literal["VALID", "WARNING", "INVALID", "PENDING"]
CompatibilityState = Literal["VERIFIED", "PARTIALLY VERIFIED", "UNSUPPORTED", "INVALID"]
ModelTarget = Literal["demonstration", "research"]
IssueCode = Literal[
    "POLICY_APPROVAL_REQUIRED", "UNKNOWN_KPI", "MISSING_INPUT", "INPUT_UNAVAILABLE",
    "INPUT_NOT_APPLICABLE", "APPLICABILITY_UNKNOWN", "INVALID_INPUT",
    "INPUT_CONTEXT_MISMATCH", "INCOMPATIBLE_UNIT", "INCOMPLETE_PERIOD",
    "CONFLICTING_INPUT", "MISSING_PROVENANCE", "AFTER_CUTOFF", "UNSUPPORTED_ORIGIN",
    "ZERO_DENOMINATOR", "NO_APPROVED_MAPPING", "FORECAST_UNAVAILABLE",
]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, allow_inf_nan=False)


class VersionRef(Contract):
    id: Key
    version: PositiveVersion


class TemplateRef(Contract):
    id: Industry
    version: PositiveVersion


class BusinessCreate(Contract):
    name: Text
    template: TemplateRef
    currency: Currency
    calendar: VersionRef
    accounting_basis: VersionRef
    scope_policy: VersionRef


class OwnedBusiness(Contract):
    """Resolved from an authorized store in a future phase, never a create payload."""

    business_id: Key
    owner_id: Key
    profile_revision: PositiveVersion
    profile: BusinessCreate


class Period(Contract):
    period_id: Key
    calendar: VersionRef
    time_zone: Text
    frequency: Frequency
    start: date
    end: date
    complete: bool

    @model_validator(mode="after")
    def check_interval(self):
        if self.start >= self.end:
            raise ValueError("Reporting periods use a nonempty half-open interval.")
        return self


class Cohort(Contract):
    cohort_id: Key
    population: VersionRef
    window_start: AwareDatetime
    window_end: AwareDatetime
    matures_at: AwareDatetime

    @model_validator(mode="after")
    def check_window(self):
        if not self.window_start < self.window_end <= self.matures_at:
            raise ValueError("Cohort maturity must follow a nonempty observation window.")
        return self


class Quantity(Contract):
    value: DecimalText | None
    unit: Key
    currency: Currency | None

    @model_validator(mode="after")
    def check_currency_dimension(self):
        monetary = self.unit == "currency" or self.unit.startswith("currency_per_")
        if monetary != (self.currency is not None):
            raise ValueError("Currency is required exactly for monetary quantities.")
        return self


class ObservationValue(Quantity):
    applicability: Applicability
    availability: Availability
    origin: Origin | None
    reason: Key | None

    @model_validator(mode="after")
    def check_state(self):
        if self.availability == "PRESENT":
            if self.applicability == "NOT_APPLICABLE" or self.value is None or self.origin is None:
                raise ValueError("Present observations require a value, an origin and no exclusion.")
        elif self.value is not None or self.origin is not None or not self.reason:
            raise ValueError("Absent observations require null value and origin and an explicit reason.")
        if self.applicability == "NOT_APPLICABLE" and self.availability != "UNAVAILABLE":
            raise ValueError("Not-applicable observations use UNAVAILABLE.")
        return self


class Provenance(Contract):
    series_key: Key
    source_revision: Key
    reference: Text
    collection_method: Key
    published_at: AwareDatetime | None
    rights_reference: Key | None


class ObservationCreate(Contract):
    """Raw write shape for contract review. A3 exposes no HTTP writes."""

    metric_id: Key
    definition_version: PositiveVersion
    kind: MetricKind
    grain: Grain
    period_id: Key
    scope_id: Key
    stock_as_of: AwareDatetime | None
    cohort: Cohort | None
    measurement: ObservationValue
    source: Provenance | None

    @model_validator(mode="after")
    def check_raw_shape(self):
        if (self.grain == "STOCK") != (self.stock_as_of is not None):
            raise ValueError("Stock observations require a separate observation time.")
        if (self.grain == "COHORT") != (self.cohort is not None):
            raise ValueError("Cohort observations require a separate cohort window.")
        if self.measurement.origin == "DERIVED":
            raise ValueError("Derived values cannot be submitted as raw observations.")
        if self.measurement.availability == "PRESENT" and self.source is None:
            raise ValueError("Present observations require source provenance.")
        if self.measurement.origin == "ESTIMATED" and not self.measurement.reason:
            raise ValueError("Estimates require a method or reason reference.")
        return self


class ObservationCorrection(Contract):
    expected_revision: PositiveVersion
    reason: Text
    replacement: ObservationCreate


class ValidationIssue(Contract):
    code: IssueCode
    field_path: tuple[Key, ...] = ()


class ValidationResult(Contract):
    status: ValidationStatus
    issues: tuple[ValidationIssue, ...] = ()

    @model_validator(mode="after")
    def check_issues(self):
        if (self.status == "VALID") == bool(self.issues):
            raise ValueError("Only non-valid states carry validation issues.")
        return self


class RawObservation(ObservationCreate):
    business_id: Key
    revision_id: Key
    revision: PositiveVersion
    supersedes: Key | None
    ingested_at: AwareDatetime
    validation: ValidationResult

    @model_validator(mode="after")
    def check_revision_link(self):
        if (self.revision == 1) != (self.supersedes is None):
            raise ValueError("Corrections require a superseded revision.")
        if self.supersedes == self.revision_id:
            raise ValueError("A revision cannot supersede itself.")
        return self


class NormalizedFact(Contract):
    """Derived server-side representation; no FX selection or conversion is supplied."""

    business_id: Key
    period_id: Key
    scope_id: Key
    raw_revision_id: Key
    measurement: Quantity
    policy: VersionRef
    native_measurement: Quantity
    fx_quote: VersionRef | None
    validation: ValidationResult

    @model_validator(mode="after")
    def check_conversion_reference(self):
        if (self.native_measurement.currency != self.measurement.currency) != (self.fx_quote is not None):
            raise ValueError("A currency change requires an FX quote reference.")
        if (self.native_measurement.currency is None) != (self.measurement.currency is None):
            raise ValueError("Normalization cannot change a currency dimension.")
        return self


class FieldDefinition(Contract):
    metric_id: Key
    definition_version: PositiveVersion
    kind: MetricKind
    grain: Grain
    unit: Key


class KPIDefinition(Contract):
    id: Key
    version: PositiveVersion
    name: Text
    industry: Industry | None
    definition_and_operands: Text
    unit_and_period: Text
    applicability_and_limits: Text
    category: Literal["DESCRIPTIVE", "DIAGNOSTIC"]
    review_candidate: bool
    # A2 does not authorize executable formulas, thresholds or final dependency bindings.
    status: Literal["POLICY_APPROVAL_REQUIRED"] = "POLICY_APPROVAL_REQUIRED"


class IndustryTemplate(Contract):
    ref: TemplateRef
    name: Text
    dashboard_sections: Annotated[tuple[Text, ...], Field(min_length=1)]
    context_and_dashboard: Text
    kpis: tuple[KPIDefinition, ...]
    field_binding_status: Literal["POLICY_APPROVAL_REQUIRED"] = "POLICY_APPROVAL_REQUIRED"


class APIResponse(Contract):
    schema_version: Literal[1] = 1


class ErrorDetail(Contract):
    code: Literal["AUTH_REQUIRED", "FORBIDDEN", "NOT_FOUND", "VALIDATION_ERROR",
                  "CONFLICT", "BAD_REQUEST", "RATE_LIMITED", "UNAVAILABLE"]
    message: Text
    field_paths: tuple[tuple[Key, ...], ...] = ()
    request_id: Key


class ErrorResponse(Contract):
    error: ErrorDetail


class BusinessResponse(APIResponse):
    """Private client projection, with ownership kept in the internal contract."""

    business_id: Key
    profile_revision: PositiveVersion
    profile: BusinessCreate


class ObservationResponse(APIResponse):
    observation: RawObservation


class CalculationRequest(Contract):
    period_id: Key
    scope_id: Key
    kpis: Annotated[tuple[VersionRef, ...], Field(min_length=1)]
    source_cutoff: AwareDatetime | None
    ingestion_cutoff: AwareDatetime | None

    @model_validator(mode="after")
    def check_unique_selection(self):
        keys = {(item.id, item.version) for item in self.kpis}
        if len(keys) != len(self.kpis):
            raise ValueError("KPI selections must be unique by ID and version.")
        return self


class CalculationVersions(Contract):
    template: TemplateRef
    normalization_policy: VersionRef
    calculation_policy: VersionRef
    engine: VersionRef
    fx_quotes: tuple[VersionRef, ...] = ()


class KPIResult(Contract):
    kpi: VersionRef
    status: Literal["READY", "UNAVAILABLE", "NOT_APPLICABLE"]
    measurement: Quantity | None
    input_revision_ids: tuple[Key, ...]
    leaf_origins: tuple[Literal["ACTUAL", "ESTIMATED", "SYNTHETIC"], ...]
    issues: tuple[ValidationIssue, ...]
    versions: CalculationVersions | None

    @model_validator(mode="after")
    def check_result_state(self):
        if self.status == "READY":
            if (self.measurement is None or self.measurement.value is None
                    or not self.input_revision_ids or not self.leaf_origins or self.versions is None):
                raise ValueError("Ready KPIs require a value, version pins and traceable input lineage.")
            if "SYNTHETIC" in self.leaf_origins and "ACTUAL" in self.leaf_origins:
                raise ValueError("Synthetic data cannot contribute to an actual result.")
        elif self.measurement is not None or not self.issues:
            raise ValueError("Unavailable KPIs require reasons and no measurement.")
        return self


class CalculationResponse(APIResponse):
    business_id: Key
    period_id: Key
    scope_id: Key
    input_validation: ValidationResult
    results: tuple[KPIResult, ...]


class AssessmentResponse(APIResponse):
    assessment_id: Key
    profile_revision: PositiveVersion
    recorded_at: AwareDatetime
    request: CalculationRequest
    calculation: CalculationResponse


class CompatibilityRequest(Contract):
    target: ModelTarget


class CompatibilityResponse(APIResponse):
    target: ModelTarget
    status: CompatibilityState
    mapping: VersionRef | None
    issues: tuple[ValidationIssue, ...]
    inference_enabled: Literal[False] = False

    @model_validator(mode="after")
    def check_mapping_evidence(self):
        if self.status in ("VERIFIED", "PARTIALLY VERIFIED") and self.mapping is None:
            raise ValueError("Verification states require a versioned mapping reference.")
        if self.status != "VERIFIED" and not self.issues:
            raise ValueError("Unverified compatibility requires explicit reasons.")
        return self


class ReadinessRequest(Contract):
    period_ids: Annotated[tuple[Key, ...], Field(min_length=1)]
    metric_ids: Annotated[tuple[Key, ...], Field(min_length=1)]
    target_horizon: PositiveVersion
    frequency: Frequency


class ReadinessResponse(APIResponse):
    data_quality: ValidationResult
    forecast_eligibility: Literal["UNAVAILABLE", "RESEARCH_ONLY"]
    issues: Annotated[tuple[ValidationIssue, ...], Field(min_length=1)]
    forecast_enabled: Literal[False] = False
