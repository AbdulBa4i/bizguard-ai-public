"""A3 contract checks. Neither the live app nor any model or store is imported."""
import unittest

from pydantic import ValidationError

from adaptive_fixtures import (
    ACTOR, FORECAST_UNAVAILABLE, OTHER_ACTOR, PERIOD, SECTORS, UNSUPPORTED_MAPPINGS,
    business_for, calculation, observation, sector_field,
)
from backend.adaptive.catalog import UNIVERSAL_FIELDS, Catalog, load_catalog
from backend.adaptive.contracts import (
    BusinessCreate, CalculationResponse, CompatibilityRequest, CompatibilityResponse,
    ErrorResponse, KPIResult, NormalizedFact, ObservationCreate, RawObservation, ReadinessResponse,
)
from backend.adaptive.validation import ResourceNotFound, require_owned_business, require_owned_child, validate_fixture_preview


def changed(model, **values):
    return type(model).model_validate(model.model_dump() | values)


class AdaptiveContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = load_catalog()

    def setUp(self):
        self.business = business_for("restaurant")
        self.revenue = next(item for item in UNIVERSAL_FIELDS if item.metric_id == "revenue")
        self.observations = (observation(self.business, self.revenue),)
        self.request = calculation("net_margin")

    def preview(self, observations, period=PERIOD, request=None):
        result = validate_fixture_preview(
            ACTOR, self.business, period, request or self.request, observations,
            UNIVERSAL_FIELDS, self.catalog,
        )
        self.assertTrue(all(item.measurement is None for item in result.results))
        self.assertTrue(all(item.status == "UNAVAILABLE" for item in result.results))
        return result

    def reasons(self, result):
        return {issue.code for issue in result.input_validation.issues}

    def test_templates_cover_six_sectors_and_eighty_three_draft_kpis(self):
        self.assertEqual([len(item.kpis) for item in self.catalog.templates], [14, 13, 11, 12, 13, 12])
        self.assertEqual(len(self.catalog.shared_kpis), 8)
        self.assertEqual(len(UNIVERSAL_FIELDS), 20)
        self.assertEqual(Catalog.model_validate_json(self.catalog.model_dump_json()), self.catalog)

    def test_synthetic_sector_and_shared_inputs_are_accepted_but_not_evaluated(self):
        for industry, kpi, metric, unit, grain in SECTORS:
            with self.subTest(industry=industry):
                business = business_for(industry)
                field = sector_field(metric, unit, grain)
                observations = (observation(business, self.revenue), observation(business, field, value="1.25"))
                preview = validate_fixture_preview(
                    ACTOR, business, PERIOD, calculation(kpi, "net_margin"), observations,
                    UNIVERSAL_FIELDS + (field,), self.catalog,
                )
                self.assertEqual(observations[0].measurement.value, "0.000")
                self.assertEqual(self.reasons(preview), {"POLICY_APPROVAL_REQUIRED"})
                self.assertEqual(preview.input_validation.status, "PENDING")
                self.assertEqual([item.measurement for item in preview.results], [None, None])
                self.assertEqual(CalculationResponse.model_validate_json(preview.model_dump_json()), preview)

    def test_amount_requires_exact_decimal_text_and_preserves_signed_scale(self):
        initial = self.observations[0].measurement
        self.assertEqual(changed(initial, value="-0.01000").value, "-0.01000")
        for value in (0, 1.5, "1e3", "NaN", "1,000", " 1"):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                changed(initial, value=value)

    def test_missing_unavailable_and_not_applicable_are_distinct_from_explicit_zero(self):
        missing = observation(self.business, self.revenue, availability="MISSING")
        unavailable = observation(self.business, self.revenue, availability="UNAVAILABLE")
        excluded = changed(unavailable, measurement=changed(unavailable.measurement, applicability="NOT_APPLICABLE"))
        self.assertIn("MISSING_INPUT", self.reasons(self.preview((missing,))))
        self.assertIn("INPUT_UNAVAILABLE", self.reasons(self.preview((unavailable,))))
        self.assertIn("INPUT_NOT_APPLICABLE", self.reasons(self.preview((excluded,))))
        self.assertNotIn("MISSING_INPUT", self.reasons(self.preview(self.observations)))
        with self.assertRaises(ValidationError):
            changed(missing.measurement, value="0")

    def test_invalid_unit_currency_and_grain_are_rejected_without_conversion(self):
        obs = self.observations[0]
        wrong_unit = changed(obs, measurement=changed(obs.measurement, unit="hours", currency=None))
        foreign_currency = changed(obs, measurement=changed(obs.measurement, currency="USD"))
        for item in (wrong_unit, foreign_currency):
            with self.subTest(item=item):
                result = self.preview((item,))
                self.assertEqual(result.input_validation.status, "INVALID")
                self.assertIn("INCOMPATIBLE_UNIT", self.reasons(result))
        with self.assertRaises(ValidationError):
            changed(obs, grain="STOCK")

    def test_period_scope_and_revision_conflicts_withhold_results(self):
        obs = self.observations[0]
        self.assertIn("INPUT_CONTEXT_MISMATCH", self.reasons(self.preview((changed(obs, period_id="other"),))))
        self.assertIn("INPUT_CONTEXT_MISMATCH", self.reasons(self.preview((changed(obs, scope_id="other"),))))
        self.assertIn("INCOMPLETE_PERIOD", self.reasons(self.preview((obs,), changed(PERIOD, complete=False))))
        self.assertIn("CONFLICTING_INPUT", self.reasons(self.preview((obs, obs))))
        with self.assertRaises(ValidationError):
            changed(PERIOD, end=PERIOD.start)
        with self.assertRaises(ValidationError):
            changed(obs, revision=2)
        with self.assertRaises(ValidationError):
            changed(obs, revision=2, supersedes=obs.revision_id)

    def test_stock_times_and_cohort_maturity_are_required(self):
        stock = next(item for item in UNIVERSAL_FIELDS if item.metric_id == "cash_balance")
        obs = observation(self.business, stock)
        self.assertIsNotNone(obs.stock_as_of)
        with self.assertRaises(ValidationError):
            changed(obs, stock_as_of=None)
        cohort = observation(business_for("saas"), sector_field("customers", "customers", "COHORT")).cohort
        with self.assertRaises(ValidationError):
            changed(cohort, matures_at=cohort.window_start)

    def test_missing_provenance_and_cutoffs_fail_closed(self):
        obs = self.observations[0]
        with self.assertRaises(ValidationError):
            changed(obs, source=None)
        for field in ("published_at", "rights_reference"):
            self.assertIn("MISSING_PROVENANCE", self.reasons(self.preview((
                changed(obs, source=changed(obs.source, **{field: None})),
            ))))
        late = changed(obs, ingested_at="2026-02-05T00:00:00Z")
        self.assertIn("AFTER_CUTOFF", self.reasons(self.preview((late,))))
        self.assertIn("AFTER_CUTOFF", self.reasons(self.preview((obs,), request=changed(
            self.request, source_cutoff="2026-02-01T00:00:00Z",
        ))))

    def test_estimated_actual_and_derived_values_cannot_leak_into_fixture_results(self):
        obs = self.observations[0]
        for origin in ("ACTUAL", "ESTIMATED"):
            input_row = changed(obs, measurement=changed(obs.measurement, origin=origin, reason="SYNTHETIC_TEST"))
            self.assertIn("UNSUPPORTED_ORIGIN", self.reasons(self.preview((input_row,))))
        with self.assertRaises(ValidationError):
            changed(obs, measurement=changed(obs.measurement, origin="DERIVED"))

    def test_unbound_inputs_never_produce_a_numeric_result(self):
        self.assertIn("MISSING_INPUT", self.reasons(self.preview(())))
        wrong_sector = self.preview(self.observations, request=calculation("S04"))
        self.assertIn("UNKNOWN_KPI", self.reasons(wrong_sector))
        self.assertIn("POLICY_APPROVAL_REQUIRED", self.reasons(self.preview(self.observations)))

    def test_actor_and_nested_scope_rejections_match_missing_resources(self):
        self.assertIs(require_owned_business(ACTOR, self.business.business_id, self.business), self.business)
        require_owned_child(self.business, self.business.business_id)
        for actor, business_id, business in (
            (OTHER_ACTOR, self.business.business_id, self.business),
            (ACTOR, "synthetic-absent", self.business),
            (ACTOR, self.business.business_id, None),
        ):
            with self.assertRaisesRegex(ResourceNotFound, "^Resource not found\\.$"):
                require_owned_business(actor, business_id, business)
        for child_business in (None, "synthetic-foreign"):
            with self.assertRaisesRegex(ResourceNotFound, "^Resource not found\\.$"):
                require_owned_child(self.business, child_business)
        foreign = changed(self.observations[0], business_id="synthetic-foreign")
        with self.assertRaises(ResourceNotFound):
            self.preview((foreign,))

    def test_owner_business_and_verification_state_cannot_be_set_by_clients(self):
        for model, payload in (
            (BusinessCreate, self.business.profile.model_dump() | {"owner_id": OTHER_ACTOR}),
            (ObservationCreate, self.observations[0].model_dump()),
            (CompatibilityRequest, {"target": "research", "status": "VERIFIED"}),
        ):
            with self.subTest(model=model.__name__), self.assertRaises(ValidationError):
                model.model_validate(payload)

    def test_compatibility_and_readiness_are_non_executable(self):
        self.assertEqual({item.target for item in UNSUPPORTED_MAPPINGS}, {"demonstration", "research"})
        for status in UNSUPPORTED_MAPPINGS:
            self.assertEqual(status.status, "UNSUPPORTED")
            with self.assertRaises(ValidationError):
                changed(status, inference_enabled=True)
            with self.assertRaises(ValidationError):
                changed(status, status="VERIFIED")
        self.assertEqual(FORECAST_UNAVAILABLE.forecast_eligibility, "UNAVAILABLE")
        with self.assertRaises(ValidationError):
            changed(FORECAST_UNAVAILABLE, forecast_enabled=True)

    def test_normalized_currency_changes_require_fx_provenance(self):
        obs = self.observations[0]
        initial = obs.measurement.model_dump(include={"value", "unit", "currency"})
        fields = {
            "business_id": obs.business_id, "period_id": obs.period_id, "scope_id": obs.scope_id,
            "raw_revision_id": obs.revision_id, "measurement": initial,
            "native_measurement": initial, "policy": {"id": "synthetic-policy", "version": 1},
            "fx_quote": None, "validation": obs.validation,
        }
        result = NormalizedFact.model_validate(fields)
        with self.assertRaises(ValidationError):
            changed(result, measurement=initial | {"currency": "USD"})
        with self.assertRaises(ValidationError):
            changed(result, fx_quote={"id": "synthetic-impossible-quote", "version": 1})

    def test_result_invariants_require_lineage_for_ready_status(self):
        blocked = self.preview(self.observations).results[0]
        with self.assertRaises(ValidationError):
            changed(blocked, status="READY", measurement={"value": "0", "unit": "percent", "currency": None})
        with self.assertRaises(ValidationError):
            changed(blocked, measurement={"value": "0", "unit": "percent", "currency": None})

    def test_api_envelope_and_schema_export(self):
        payload = {
            "error": {"code": "NOT_FOUND", "message": "Resource not found.", "field_paths": [],
                      "request_id": "synthetic-request"},
        }
        self.assertEqual(ErrorResponse.model_validate(payload).model_dump(mode="json"), payload)
        for model in (BusinessCreate, ObservationCreate, RawObservation, CalculationResponse,
                      ErrorResponse, CompatibilityResponse, ReadinessResponse, KPIResult):
            with self.subTest(model=model.__name__):
                self.assertEqual(model.model_json_schema()["additionalProperties"], False)


if __name__ == "__main__":
    unittest.main()
