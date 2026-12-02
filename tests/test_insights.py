"""All financial and auth fixtures live in disposable development-only databases."""
from secrets import token_hex
import importlib
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from decimal import Decimal, localcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from database.insights_db import (Base, InsightBusiness, MonthlyObservation, DataReadiness,
                                  create_session_factory, resolve_database_path, DB_PATH)
from schemas.insights import BusinessCreate, ObservationCreate, METRICS, AMOUNTS
from services.insights_service import assess, minor_units, month_index, month_text


def temporary():
    folder = ROOT / ".runtime/insights-tests"
    folder.mkdir(parents=True, exist_ok=True)
    return tempfile.TemporaryDirectory(dir=folder)


def payload(**changes):
    return {"reporting_month": "2025-01", "source_type": "accounting_ledger",
            "source_reference": "UNIT TEST FIXTURE ONLY", "actuals_confirmed": True,
            "revenue": "100.00", "total_expenses": "90.00", "net_profit": "7.00",
            "net_cash_flow": None, "closing_cash_balance": "0.00", "opening_cash_balance": None} | changes


class SchemaTests(unittest.TestCase):
    def test_required_source_month_and_actual_attestation(self):
        for field in ("reporting_month", "source_reference", "source_type", "actuals_confirmed"):
            data = payload(); del data[field]
            with self.subTest(field=field), self.assertRaises(ValidationError):
                ObservationCreate(**data)
        for value in (False, 1, "true", None):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                ObservationCreate(**payload(actuals_confirmed=value))

    def test_calendar_and_uncompleted_months(self):
        current = datetime.now(timezone.utc).strftime("%Y-%m")
        for value in ("2025-13", "2025-00", "2025-1", "0000-01", "2025-01-01", current, "9999-12"):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                ObservationCreate(**payload(reporting_month=value))
        self.assertEqual(ObservationCreate(**payload(reporting_month="2024-02")).reporting_month, "2024-02")

    def test_money_syntax_finite_zero_negative_and_null(self):
        input_types = {choice["type"] for choice in ObservationCreate.model_json_schema()["properties"]["revenue"]["anyOf"]}
        self.assertEqual(input_types, {"string", "integer", "null"})
        for value in (True, 1.25, float("nan"), float("inf"), "NaN", "Infinity", "1e3", "1,000", "", " 1.2 ", "9" * 41):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                ObservationCreate(**payload(revenue=value))
        for key in ("revenue", "total_expenses"):
            with self.assertRaises(ValidationError):
                ObservationCreate(**payload(**{key: "-0.01"}))
        row = ObservationCreate(**payload(revenue=0, net_profit="-2", net_cash_flow="-5", closing_cash_balance="-1"))
        self.assertEqual(row.revenue, Decimal(0)); self.assertEqual(row.net_profit, Decimal(-2))
        self.assertEqual(row.closing_cash_balance, Decimal(-1))
        self.assertIsNone(ObservationCreate(**payload()).net_cash_flow)
        with self.assertRaises(ValidationError):
            ObservationCreate(**payload(**{key: None for key in METRICS}))

    def test_currency_precision_and_integer_range(self):
        for code, precision in (("INR", 2), ("JPY", 0), ("KWD", 3)):
            business = SimpleNamespace(currency_code=code, currency_precision=precision)
            valid = ObservationCreate(**payload(**({key: None for key in METRICS} | {"revenue": "0"})))
            self.assertEqual(minor_units(valid, business)["revenue"], 0)
            valid.revenue = Decimal(1).scaleb(-precision)
            self.assertEqual(minor_units(valid, business)["revenue"], 1)
            valid.revenue = Decimal(1).scaleb(-precision - 1)
            with self.assertRaises(HTTPException): minor_units(valid, business)
            valid.revenue = Decimal(2**63).scaleb(-precision)
            with self.assertRaises(HTTPException): minor_units(valid, business)
        with self.assertRaises(ValidationError):
            BusinessCreate(name="A", currency_code="ABC", accounting_basis="cash")
        with self.assertRaises(ValidationError):
            BusinessCreate(name="A", currency_code="INR", accounting_basis="cash", currency_precision=3)

    def test_exact_minor_units_ignore_context_and_allow_trailing_zeros(self):
        cases = (
            ("JPY", 0, 42, "42.000000000000000000000000000000", "42.000000000000000000000000000001"),
            ("INR", 2, 4201, "42.010000000000000000000000000000", "42.010000000000000000000000000001"),
            ("KWD", 3, 42001, "42.001000000000000000000000000000", "42.001000000000000000000000000001"),
        )
        with localcontext() as context:
            context.prec = 5
            for code, precision, expected, exact, inexact in cases:
                business = SimpleNamespace(currency_code=code, currency_precision=precision)
                with self.subTest(currency=code):
                    row = ObservationCreate(**payload(revenue=exact, total_expenses=42, net_profit="-" + exact))
                    values = minor_units(row, business)
                    self.assertEqual(values["revenue"], expected)
                    self.assertEqual(values["total_expenses"], 42 * 10**precision)
                    self.assertEqual(values["net_profit"], -expected)
                    self.assertEqual(values["closing_cash_balance"], 0)
                    self.assertIsNone(values["net_cash_flow"])
                    row = ObservationCreate(**payload(net_profit="-" + inexact))
                    with self.assertRaises(HTTPException) as caught:
                        minor_units(row, business)
                    self.assertEqual(caught.exception.status_code, 422)
                    self.assertIn(f"{code} supports {precision} decimal places", caught.exception.detail)

    def test_exact_signed_storage_boundary(self):
        for code, precision, largest, outside in (
            ("JPY", 0, "9223372036854775807", "9223372036854775808"),
            ("INR", 2, "92233720368547758.07", "92233720368547758.08"),
            ("KWD", 3, "9223372036854775.807", "9223372036854775.808"),
        ):
            business = SimpleNamespace(currency_code=code, currency_precision=precision)
            for sign in ("", "-"):
                with self.subTest(currency=code, sign=sign):
                    row = ObservationCreate(**payload(net_profit=sign + largest + ("0" if precision else ".0")))
                    self.assertEqual(minor_units(row, business)["net_profit"],
                                     (2**63 - 1) * (-1 if sign else 1))
                    for amount in (outside, "9" * 39):
                        row = ObservationCreate(**payload(net_profit=sign + amount))
                        with self.assertRaises(HTTPException) as caught:
                            minor_units(row, business)
                        self.assertIn("storage range", caught.exception.detail)


class ReadinessTests(unittest.TestCase):
    def setUp(self):
        self.business = SimpleNamespace(observation_revision=4, currency_precision=2, currency_code="INR")

    def rows(self, count, end="2026-09"):
        return [SimpleNamespace(reporting_month=month_text(i), **{k: 0 for k in AMOUNTS})
                for i in range(month_index(end) - count + 1, month_index(end) + 1)]

    def test_empty_history_has_distinct_dimensions_and_no_forecasts(self):
        result = assess(self.business, [], "2026-09")
        self.assertEqual(result["completeness"]["observations"], 0)
        self.assertFalse(result["recency"]["is_current"])
        self.assertFalse(result["eventual_forecast_eligibility"]["established"])
        self.assertFalse(result["forecasting_implemented"])
        self.assertIn("Forecasting is not implemented", result["message"])

    def test_all_threshold_boundaries_are_provisional_and_per_metric(self):
        for horizon, required in ((3, 12), (6, 24), (12, 36)):
            for count, passed in ((required - 1, False), (required, True)):
                result = assess(self.business, self.rows(count), "2026-09")
                for key in METRICS:
                    screen = result["provisional_horizon_screens"][key][str(horizon)]
                    self.assertEqual(screen["data_screen_passed"], passed)
                    self.assertFalse(screen["forecast_eligible"])
                self.assertFalse(result["forecasting_implemented"])

    def test_missing_metric_is_not_zero_filled_or_substituted(self):
        rows = self.rows(36)
        for row in rows: row.net_cash_flow = None
        result = assess(self.business, rows, "2026-09")
        self.assertTrue(result["provisional_horizon_screens"]["revenue"]["12"]["data_screen_passed"])
        self.assertFalse(result["provisional_horizon_screens"]["net_cash_flow"]["3"]["data_screen_passed"])
        self.assertEqual(result["metric_coverage"]["net_cash_flow"]["supplied_months"], 0)
        self.assertEqual(result["completeness"]["partially_measured_months"], 36)
        self.assertTrue(all(row.net_cash_flow is None for row in rows))

    def test_gaps_and_recency_are_separate(self):
        rows = self.rows(36); del rows[-4]
        result = assess(self.business, rows, "2026-09")
        self.assertEqual(result["history_continuity"]["missing_reporting_months"], ["2026-06"])
        self.assertTrue(result["recency"]["is_current"])
        self.assertEqual(result["metric_coverage"]["revenue"]["contiguous_months_through_latest_observation"], 3)
        old = assess(self.business, self.rows(36, "2026-08"), "2026-09")
        self.assertFalse(old["history_continuity"]["has_gaps"])
        self.assertEqual(old["recency"]["months_lag"], 1)
        self.assertFalse(old["provisional_horizon_screens"]["revenue"]["12"]["data_screen_passed"])

    def test_reconciliation_retains_independent_profit_flow_and_balances(self):
        row = self.rows(1)[0]
        row.revenue, row.total_expenses, row.net_profit = 10000, 9000, 700
        row.opening_cash_balance, row.net_cash_flow, row.closing_cash_balance = 100, -500, -100
        result = assess(self.business, [row], "2026-09")
        self.assertEqual(len(result["reconciliation_warnings"]), 3)
        self.assertEqual((row.net_profit, row.net_cash_flow, row.closing_cash_balance), (700, -500, -100))


class DatabaseTests(unittest.TestCase):
    def test_isolation_foreign_keys_and_no_automatic_migration(self):
        with temporary() as directory:
            path = Path(directory) / "future_insights.db"
            factory = create_session_factory(path)
            engine = factory.kw["bind"]
            try:
                with factory() as session:
                    self.assertEqual(session.connection().exec_driver_sql("PRAGMA foreign_keys").scalar(), 1)
                    session.add(MonthlyObservation(id="fixture", business_id="missing", reporting_month="2025-01",
                                                   source_type="accounting_ledger", source_reference="UNIT FIXTURE"))
                    with self.assertRaises(IntegrityError): session.commit()
                    session.rollback()
                self.assertEqual(set(inspect(engine).get_table_names()), set(Base.metadata.tables))
                self.assertNotIn("analysis_history", Base.metadata.tables)
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            finally: engine.dispose()
        with temporary() as directory:
            path = Path(directory) / "future_insights.db"
            with sqlite3.connect(path) as db: db.execute("CREATE TABLE unrelated (id INTEGER)")
            with self.assertRaises(ValueError): create_session_factory(path)
            with sqlite3.connect(path) as db:
                self.assertEqual(db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(), [("unrelated",)])

    def test_original_outside_symlink_hardlink_and_legacy_paths_rejected(self):
        for path in (ROOT.parent / "bizguard-ai/backend/database/future_insights.db", Path("/private/tmp/future_insights.db"), ROOT / "backend/database/bizguard.db"):
            with self.assertRaises(ValueError): resolve_database_path(path)
        with temporary() as directory:
            path = Path(directory) / "future_insights.db"
            path.symlink_to(ROOT / "backend/database/bizguard.db")
            with self.assertRaises(ValueError): resolve_database_path(path)
            path.unlink()
            seed = Path(directory) / "seed"; seed.touch(); os.link(seed, path)
            with self.assertRaises(ValueError): resolve_database_path(path)


class ApiOwnershipTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = temporary(); cls.addClassCleanup(cls.temp.cleanup)
        # Bootstrap auth imports against a disposable path even when this file runs alone.
        with patch.dict(os.environ, {"BIZGUARD_DB_PATH": str(Path(cls.temp.name) / "bootstrap-auth.db")}):
            cls.auth = importlib.import_module("auth")
            auth_db = importlib.import_module("database.db")
            cls.module = importlib.import_module("insights")
        cls.auth_db = auth_db
        cls.auth_engine = create_engine("sqlite:///" + str(Path(cls.temp.name) / "auth-fixture.db"), connect_args={"check_same_thread": False})
        cls.addClassCleanup(cls.auth_engine.dispose)
        auth_db.Base.metadata.create_all(cls.auth_engine)
        cls.auth_factory = sessionmaker(bind=cls.auth_engine)
        auth_patch = patch.object(cls.auth, "SessionLocal", cls.auth_factory)
        auth_patch.start(); cls.addClassCleanup(auth_patch.stop)
        cls.factory = create_session_factory(Path(cls.temp.name) / "future_insights.db")
        cls.addClassCleanup(cls.factory.kw["bind"].dispose)
        cls.app = FastAPI(); cls.app.include_router(cls.auth.router); cls.app.include_router(cls.module.router)
        def sessions():
            with cls.factory() as session: yield session
        cls.app.dependency_overrides[cls.module.insights_session] = sessions
        cls.default_db_existed = DB_PATH.exists()

    def setUp(self):
        with self.factory() as session:
            for model in (DataReadiness, MonthlyObservation, InsightBusiness): session.query(model).delete()
            session.commit()
        with self.auth_factory() as session:
            for model in (self.auth_db.AuthSession, self.auth_db.AnalysisRecord, self.auth_db.User): session.query(model).delete()
            session.commit()
        self.auth._attempts.clear()
        self.alice = TestClient(self.app); self.bob = TestClient(self.app); self.guest = TestClient(self.app)
        for client, email in ((self.alice, "alice@fixture.test"), (self.bob, "bob@fixture.test")):
            response = client.post("/api/auth/signup", json={"name": "Unit Fixture", "email": email, "password": token_hex(18) + "!Aa1", "organization": "TEST ONLY"})
            self.assertEqual(response.status_code, 201)
        response = self.alice.post("/api/insights/businesses", json={"name": "UNIT TEST BUSINESS", "currency_code": "INR", "accounting_basis": "accrual"})
        self.assertEqual(response.status_code, 201)
        self.business = response.json(); self.path = "/api/insights/businesses/" + self.business["id"]

    def tearDown(self):
        self.assertEqual(DB_PATH.exists(), self.default_db_existed)
        with self.auth_factory() as session: self.assertEqual(session.query(self.auth_db.AnalysisRecord).count(), 0)

    def add(self, **changes):
        response = self.alice.post(self.path + "/observations", json=payload(**changes))
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_guest_denial_on_every_route(self):
        for method, path, data in [("get", "/api/insights/businesses", None), ("post", "/api/insights/businesses", {"name": "X", "currency_code": "INR", "accounting_basis": "cash"}),
                ("get", self.path, None), ("get", self.path + "/observations", None), ("post", self.path + "/observations", payload()),
                ("post", self.path + "/observations/missing/update", payload(expected_revision=1)),
                ("get", self.path + "/readiness", None), ("post", self.path + "/readiness", {})]:
            response = getattr(self.guest, method)(path, **({"json": data} if data is not None else {}))
            self.assertEqual(response.status_code, 401, response.text)

    def test_two_user_ownership_and_nested_identifier_scoping(self):
        row = self.add()
        self.assertEqual(self.bob.get("/api/insights/businesses").json(), [])
        for suffix in ("", "/observations", "/readiness"):
            denied = self.bob.get(self.path + suffix)
            missing = self.bob.get("/api/insights/businesses/missing" + suffix)
            self.assertEqual(denied.status_code, 404)
            self.assertEqual(denied.json(), missing.json())
            self.assertEqual(self.alice.get(self.path + suffix).status_code, 200)
        self.assertEqual(self.bob.post(self.path + "/observations", json=payload()).status_code, 404)
        self.assertEqual(self.bob.post(self.path + "/readiness", json={}).status_code, 404)
        self.assertEqual(self.bob.post(self.path + f"/observations/{row['id']}/update", json=payload(expected_revision=1)).status_code, 404)
        self.assertEqual(self.alice.get(self.path + "/observations").json(), [row])
        another = self.alice.post("/api/insights/businesses", json={"name": "OTHER FIXTURE", "currency_code": "INR", "accounting_basis": "cash"}).json()
        self.assertEqual(self.alice.post(f"/api/insights/businesses/{another['id']}/observations/{row['id']}/update", json=payload(expected_revision=1)).status_code, 404)

    def test_forged_fields_and_precision_fail_without_writes(self):
        self.assertEqual(self.alice.post("/api/insights/businesses", json={"name": "X", "currency_code": "INR", "accounting_basis": "cash", "owner_id": "forged"}).status_code, 422)
        for extra in ({"owner_id": "forged"}, {"business_id": "forged"}, {"mode": "research"}, {"revenue": "0.001"}, {"revenue": "92233720368547758.08"}):
            self.assertEqual(self.alice.post(self.path + "/observations", json=payload(**extra)).status_code, 422)
        self.assertEqual(self.alice.get(self.path + "/observations").json(), [])

    def test_sub_minor_tail_does_not_create_or_change_observations(self):
        observations = self.path + "/observations"
        long_amount = "1.000000000000000000000000000001"
        create = self.alice.post(observations, json=payload(revenue=long_amount))
        self.assertEqual(create.status_code, 422)
        self.assertIn("revenue: INR supports 2 decimal places", create.json()["detail"])
        self.assertEqual(self.alice.get(observations).json(), [])
        self.assertEqual(self.alice.get(self.path).json()["observation_revision"], 0)
        row = self.add()
        update = self.alice.post(observations + f"/{row['id']}/update",
                                 json=payload(net_profit="-" + long_amount, expected_revision=row["revision"]))
        self.assertEqual(update.status_code, 422)
        self.assertIn("net_profit: INR supports 2 decimal places", update.json()["detail"])
        self.assertEqual(self.alice.get(observations).json(), [row])
        self.assertEqual(self.alice.get(self.path).json()["observation_revision"], 1)

    def test_duplicate_update_conflict_and_exact_amount_roundtrip(self):
        row = self.add()
        self.assertIsNone(row["net_cash_flow"]); self.assertEqual(row["closing_cash_balance"], "0.00")
        self.assertEqual(row["net_profit"], "7.00")
        self.assertEqual(self.alice.post(self.path + "/observations", json=payload()).status_code, 409)
        incomplete = payload(expected_revision=1); del incomplete["closing_cash_balance"]
        self.assertEqual(self.alice.post(self.path + f"/observations/{row['id']}/update", json=incomplete).status_code, 422)
        self.assertEqual(self.alice.get(self.path + "/observations").json()[0]["closing_cash_balance"], "0.00")
        response = self.alice.post(self.path + f"/observations/{row['id']}/update", json=payload(expected_revision=1, net_profit="-0.01"))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["net_profit"], "-0.01"); self.assertEqual(response.json()["revision"], 2)
        self.assertEqual(self.alice.post(self.path + f"/observations/{row['id']}/update", json=payload(expected_revision=1)).status_code, 409)
        self.assertEqual(self.alice.get(self.path).json()["observation_revision"], 2)

    def test_readiness_records_and_all_staleness_reasons(self):
        self.assertEqual(self.alice.get(self.path + "/readiness").json()["stale_reasons"], ["not_assessed"])
        first = self.alice.post(self.path + "/readiness", json={}).json()
        self.assertFalse(first["stale"]); self.assertFalse(first["forecasting_implemented"])
        self.assertEqual(first["assessment"]["observation_revision"], 0)
        row = self.add()
        self.assertIn("observations_changed", self.alice.get(self.path + "/readiness").json()["stale_reasons"])
        checked = self.alice.post(self.path + "/readiness", json={}).json()
        self.assertEqual(checked["assessment"]["observation_revision"], 1)
        self.assertTrue(checked["assessment"]["reconciliation_warnings"])
        with patch("services.insights_service.POLICY_VERSION", "next-policy"):
            self.assertIn("policy_changed", self.alice.get(self.path + "/readiness").json()["stale_reasons"])
        with patch.dict("services.insights_service.SCREENING_MONTHS", {3: 13}):
            self.assertIn("policy_changed", self.alice.get(self.path + "/readiness").json()["stale_reasons"])
        with patch("services.insights_service.completed_month", return_value="2099-12"):
            self.assertIn("reporting_month_rollover", self.alice.get(self.path + "/readiness").json()["stale_reasons"])
        self.alice.post(self.path + f"/observations/{row['id']}/update", json=payload(expected_revision=1, closing_cash_balance=None))
        self.assertIn("observations_changed", self.alice.get(self.path + "/readiness").json()["stale_reasons"])

    def test_logout_revokes_financial_access(self):
        self.assertEqual(self.alice.post("/api/auth/logout", json={}).status_code, 200)
        self.assertEqual(self.alice.get(self.path).status_code, 401)


if __name__ == "__main__":
    unittest.main()
