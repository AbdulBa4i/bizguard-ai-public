import hashlib
import json
import os
from secrets import token_hex
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from urllib.parse import quote
from unittest.mock import patch
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.exc import OperationalError

ROOT = Path(__file__).resolve().parents[1]
TEMP = tempfile.TemporaryDirectory(prefix="bizguard-tests-")
os.environ["BIZGUARD_DB_PATH"] = str(Path(TEMP.name) / "test.db")
sys.path.insert(0, str(ROOT / "backend"))
from fastapi.testclient import TestClient
import main
import transaction_csv
from transaction_datasets import ensure_schema
from auth import COOKIE, SESSION_ACCOUNT_HEADER, SESSION_SECONDS, _attempts
from database.db import Base, SessionLocal, User, AuthSession, AnalysisRecord, engine, initialize_database
from database.migrations.transaction_datasets_v1 import upgrade
from database.transaction_db import TransactionDataset, TransactionRecord

TEST_PASSWORD = token_hex(18) + "!Aa1"

DATASETS = "/api/transactions/datasets"
CSV_HEADER = ",".join(transaction_csv.TRANSACTION_COLUMNS)


def dataset_csv(product="Café table"):
    return f"{CSV_HEADER}\n1,2026-01-01,{product},Office,1,30,30,North\n".encode()


def upload_dataset(client, content=None, name="Sales snapshot", business_id=None):
    metadata = json.dumps({"name": name, "business_id": business_id})
    return client.post(DATASETS, content=dataset_csv() if content is None else content,
                       headers={"Content-Type": "text/csv", "X-BizGuard-Dataset": quote(metadata, safe="")})


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from database.insights_db import create_session_factory

        scratch = ROOT / ".runtime"
        scratch.mkdir(exist_ok=True)
        isolated = tempfile.TemporaryDirectory(prefix="api-insights-", dir=scratch)
        cls.addClassCleanup(isolated.cleanup)
        factory = create_session_factory(Path(isolated.name) / "future_insights.db")
        cls.addClassCleanup(factory.kw["bind"].dispose)
        for reference in ("insights.default_session_factory", "transaction_datasets.default_session_factory"):
            override = patch(reference, return_value=factory)
            override.start()
            cls.addClassCleanup(override.stop)

    def setUp(self):
        ensure_schema()
        with SessionLocal() as db:
            for model in (TransactionDataset, AuthSession, AnalysisRecord, User):
                db.query(model).delete()
            db.commit()
        _attempts.clear()
        self.client = TestClient(main.app, raise_server_exceptions=False)
        self.data = main.PRESET_BUSINESSES[0].data.model_dump()

    def register(self, client=None, email="test@example.org"):
        client = client or self.client
        response = client.post("/api/auth/signup", json={"name": "Test Analyst", "email": email,
            "password": TEST_PASSWORD, "organization": "Test"})
        self.assertEqual(response.status_code, 201, response.text)
        return response

    def test_authentication_logout_and_password_storage(self):
        self.assertEqual(self.client.post("/api/predict", json=self.data).status_code, 401)
        self.register()
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        with SessionLocal() as db:
            stored = db.query(User).first().password_hash
        self.assertNotIn(TEST_PASSWORD, stored)
        self.assertIn(":", stored)
        self.assertIn("HttpOnly", self.client.cookies and self.client.post("/api/auth/login", json={
            "email": "test@example.org", "password": TEST_PASSWORD}).headers["set-cookie"])
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "test@example.org", "password": "wrong"}).status_code, 401)

    def test_signup_session_failure_rolls_back_account_and_preserves_prior_session(self):
        prior = self.register().json()["id"]
        registration = {"name": "Second test account", "email": "second@example.test",
                        "password": token_hex(18)}

        def fail_session_insert(_conn, _cursor, statement, parameters, _context, _many):
            if statement.startswith("INSERT INTO auth_sessions"):
                raise OperationalError(statement, parameters, Exception("Injected session-write failure"))

        event.listen(engine, "before_cursor_execute", fail_session_insert)
        try:
            failed = self.client.post("/api/auth/signup", json=registration)
        finally:
            event.remove(engine, "before_cursor_execute", fail_session_insert)

        self.assertEqual(failed.status_code, 503)
        with SessionLocal() as db:
            self.assertIsNone(db.query(User).filter_by(email=registration["email"]).first())
            self.assertEqual(db.query(AuthSession).filter_by(user_id=prior).count(), 1)
        self.assertEqual(self.client.get("/api/auth/me").json()["id"], prior)
        retry = self.client.post("/api/auth/signup", json=registration)
        self.assertEqual(retry.status_code, 201)
        self.assertEqual(self.client.get("/api/auth/me").json()["id"], retry.json()["id"])

    def test_transaction_analytics_uses_private_persisted_rows_and_reuses_the_record_scan(self):
        self.register()
        content = (CSV_HEADER + "\n" + "\n".join(
            f"{index},2026-01-{index % 28 + 1:02d},Widget,Tools,2,5,10,North"
            for index in range(1000)
        )).encode()
        created = upload_dataset(self.client, content).json()
        path = f'{DATASETS}/{created["id"]}/analytics'
        scans = []

        def count_scans(_conn, _cursor, statement, _parameters, _context, _many):
            if "FROM transaction_records" in statement:
                scans.append(statement)

        event.listen(engine, "before_cursor_execute", count_scans)
        try:
            all_rows = self.client.post(path, json={})
            self.assertEqual(all_rows.status_code, 200, all_rows.text)
            self.assertEqual((all_rows.json()["metrics"]["revenue"], all_rows.json()["metrics"]["units"]), ("10000", 2000))
            subset = self.client.post(path, json={"start": "2026-01-01", "end": "2026-01-01",
                                                  "product": "Widget", "category": "Tools", "region": "North"})
            self.assertEqual(subset.status_code, 200, subset.text)
            self.assertEqual(subset.json()["metrics"]["transactions"], 36)
            self.assertEqual(self.client.post(path, json={"region": "None"}).json()["quality"]["lines"], 0)
            self.assertEqual(len(scans), 1)
        finally:
            event.remove(engine, "before_cursor_execute", count_scans)

        self.assertEqual(self.client.post(path, json={"start": "bad"}).status_code, 422)
        self.assertEqual(self.client.post(path, json={"start": "2026-01-02", "end": "2026-01-01"}).status_code, 422)
        guest = TestClient(main.app)
        self.assertEqual(guest.post(path, json={}).status_code, 401)
        self.register(guest, email="analytics-other@example.org")
        self.assertEqual(guest.post(path, json={}).status_code, 404)
        self.assertEqual(guest.get(DATASETS).json()["items"], [])
        self.assertEqual(self.client.post(f'{DATASETS}/{created["id"]}/delete').status_code, 200)
        self.assertEqual(self.client.post(path, json={}).status_code, 404)

    def test_forecast_preview_and_version_catalog_are_private_and_gate_training(self):
        self.register()
        saved = upload_dataset(self.client).json()
        source = f'{DATASETS}/{saved["id"]}'
        preview = self.client.post(source + '/forecast-preview', json={})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["required_periods"], 42)
        self.assertEqual(preview.json()["contiguous_periods"], 1)
        self.assertEqual(preview.json()["eligible_models"], [])
        self.assertFalse(preview.json()["ready"])
        unseen = self.client.post(source + '/forecast-preview', json={"target": "units", "product": "Unseen"}).json()
        self.assertIn("no recorded sales", unseen["reason"])
        self.assertEqual(self.client.get(source + '/forecasts').json(), {"items": [], "total": 0})
        with patch("transaction_forecasts.chronology") as fit:
            self.assertEqual(self.client.post(source + '/forecasts', json={"confirm": False}).status_code, 422)
            self.assertEqual(self.client.post(source + '/forecasts', json={"confirm": True}).status_code, 422)
            fit.assert_not_called()

        other = TestClient(main.app)
        version = source + '/forecasts/00000000-0000-0000-0000-000000000001'
        self.assertEqual(other.get(source + '/forecasts').status_code, 401)
        self.register(other, email="forecast-other@example.org")
        self.assertEqual(other.post(source + '/forecast-preview', json={}).status_code, 404)
        self.assertEqual(other.post(source + '/forecasts', json={"confirm": True}).status_code, 404)
        self.assertEqual(other.get(source + '/forecasts').status_code, 404)
        self.assertEqual(other.get(version).status_code, 404)
        self.assertEqual(other.post(version + '/delete', json={}).status_code, 404)

    def test_recommendation_history_is_idempotent_private_and_cascades(self):
        self.register()
        dataset = upload_dataset(self.client).json()
        root = f'{DATASETS}/{dataset["id"]}'
        path = root + '/recommendations'
        self.assertEqual(self.client.get(path).json(), {"items": [], "total": 0})
        response = self.client.post(path, json={})
        self.assertEqual(response.status_code, 200, response.text)
        original = response.json()
        self.assertFalse(original["reused"])
        self.assertEqual(original["overview"]["trend"], "Comparison unavailable")
        second = self.client.post(path, json={}).json()
        self.assertTrue(second["reused"])
        self.assertEqual(second["run"], original["run"])
        detail = path + '/' + original["run"]["id"]
        self.assertEqual(self.client.get(detail).json(), original)
        self.assertEqual(self.client.get(path).json()["total"], 1)
        self.assertEqual(self.client.post(path, json={"days": 21}).status_code, 422)
        self.assertEqual(self.client.post(path, json={"assessment_id": "missing"}).status_code, 404)
        self.assertEqual(self.client.post(path, json={"forecast_id": "00000000-0000-0000-0000-000000000001"}).status_code, 404)

        stranger = TestClient(main.app)
        self.assertEqual(stranger.get(detail).status_code, 401)
        self.register(stranger, email="recommendation-other@example.org")
        self.assertEqual(stranger.get(path).status_code, 404)
        self.assertEqual(stranger.post(path, json={}).status_code, 404)
        self.assertEqual(stranger.get(detail).status_code, 404)
        self.assertEqual(self.client.post(root + '/delete').status_code, 200)
        self.assertEqual(self.client.get(detail).status_code, 404)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "test@example.org", "password": TEST_PASSWORD}).status_code, 200)

    def test_transaction_csv_returns_ordered_records_without_writing_history(self):
        path = "/api/transactions/csv-preview"
        headers = {"Content-Type": "text/csv; charset=utf-8"}
        header = "Transaction ID,Date,Product,Category,Quantity,Unit Price,Revenue,Region"
        row = '1001,31/01/2026,"Café, table",Furniture,2,"₹1,250.00","₹2,500.00",South'
        content = ("\ufeff" + header + "\r\n" + row + "\r\n").encode()
        self.assertEqual(self.client.post(path, headers=headers, content=content).status_code, 401)
        self.register()
        response = self.client.post(path, headers=headers, content=content)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json(), {
            "columns": list(transaction_csv.TRANSACTION_COLUMNS),
            "rows": [["1001", "31/01/2026", "Café, table", "Furniture", "2", "₹1,250.00", "₹2,500.00", "South"]],
        })
        self.assertEqual(self.client.post(path, headers=headers, content=content).json(), response.json())
        self.assertEqual(self.client.get("/api/history").json(), [])
        blocked = self.client.post(path, headers=headers | {"Origin": "https://untrusted.example"}, content=content)
        self.assertEqual(blocked.status_code, 403)

    def test_transaction_csv_validates_content_and_size(self):
        self.register()
        path = "/api/transactions/csv-preview"
        headers = {"Content-Type": "text/csv"}
        header = ",".join(transaction_csv.TRANSACTION_COLUMNS).encode() + b"\n"
        row = b"1,2026-01-01,Laptop,Electronics,2,500,1000,South\n"
        data = header + row * 1000
        result = self.client.post(path, headers=headers, content=data)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(len(result.json()["rows"]), 1000)
        padded = data.ljust(transaction_csv.MAX_CSV_BYTES, b"\n")
        self.assertEqual(self.client.post(path, headers=headers, content=padded).status_code, 200)
        chunks = iter([padded, b"\n"])
        self.assertEqual(self.client.post(path, headers=headers, content=chunks).status_code, 413)
        self.assertEqual(self.client.post(path, content=data).status_code, 415)
        for body, error in (
            (b"", "empty"),
            (b"%PDF-1.4\n", "unsupported transaction column"),
            (b"\xff\xfe", "UTF-8"),
            (header + b'"unterminated', "Malformed CSV"),
            (header + b"1,2026-01-01\n", "expected 8 cells, found 2"),
            (header + row.replace(b"Laptop", b""), "(product): enter a value"),
            (header.replace(b",region", b""), "missing required columns: region"),
            (header.replace(b",region", b",Product"), "must be unique"),
            (header, "at least one transaction"),
            (header + row.replace(b"Laptop", b"Lap\x00top"), "control characters"),
        ):
            with self.subTest(error=error):
                response = self.client.post(path, headers=headers, content=body)
                self.assertEqual(response.status_code, 422)
                self.assertIn(error, response.json()["detail"])

    def test_transaction_csv_sanitizes_unexpected_errors(self):
        self.register()
        with self.assertLogs(level="ERROR") as messages, patch.object(
            transaction_csv, "parse_transaction_csv", side_effect=RuntimeError("private-transaction-value"),
        ):
            response = self.client.post("/api/transactions/csv-preview", headers={"Content-Type": "text/csv"},
                                        content=b"fixture")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("private-transaction-value", response.text)
        self.assertNotIn("private-transaction-value", "\n".join(messages.output))

    def test_datasets_save_validate_page_and_keep_assessments_intact(self):
        self.register()
        analysis = self.client.post("/api/predict", json=self.data).json()
        self.assertEqual(upload_dataset(self.client, b"bad").status_code, 422)
        self.assertEqual(upload_dataset(self.client, name=" ").status_code, 422)
        self.assertEqual(self.client.get(DATASETS).json(), {"items": [], "total": 0})
        response = upload_dataset(self.client, name="Café январь")
        self.assertEqual(response.status_code, 201, response.text)
        first = response.json()
        self.assertEqual((first["name"], first["status"], first["business_id"]), ("Café январь", "ready", None))
        self.assertIsNotNone(first["imported_at"])
        large = (CSV_HEADER + "\n" + "".join(f"{n},2026-01-01,Desk,Office,1,30,30,North\n"
                                              for n in range(1, 1001))).encode()
        second = upload_dataset(self.client, large, "January").json()
        self.assertEqual(second["record_count"], 1000)
        self.assertEqual(self.client.get(DATASETS + "?offset=1&limit=1").json(), {"items": [first], "total": 2})
        view = self.client.get(f"{DATASETS}/{second['id']}?offset=975&limit=25").json()
        self.assertEqual(view["dataset"], second)
        self.assertEqual([int(row[0]) for row in view["rows"]], list(range(976, 1001)))
        self.assertEqual(self.client.get(f"{DATASETS}/{second['id']}?limit=101").status_code, 422)
        self.assertEqual(self.client.get("/api/history").json()[0]["id"], analysis["id"])

    def test_datasets_scope_every_operation_to_owner_and_selected_business(self):
        self.assertEqual(upload_dataset(self.client).status_code, 401)
        self.register()
        business = self.client.post("/api/insights/businesses",
                                    json={"name": "Branch", "currency_code": "USD", "accounting_basis": "cash"}).json()
        initial = upload_dataset(self.client, business_id=business["id"])
        self.assertEqual(initial.status_code, 201, initial.text)
        dataset = initial.json()
        self.assertEqual((dataset["business_id"], dataset["business_name"]), (business["id"], "Branch"))
        self.assertEqual(upload_dataset(self.client, business_id=business["id"]).status_code, 409)
        self.assertEqual(upload_dataset(self.client).status_code, 201)
        other = TestClient(main.app)
        self.register(other, "dataset-other@example.test")
        self.assertEqual(other.get(DATASETS).json()["total"], 0)
        self.assertEqual(other.get(f"{DATASETS}/{dataset['id']}").status_code, 404)
        self.assertEqual(other.post(f"{DATASETS}/{dataset['id']}/delete").status_code, 404)
        self.assertEqual(upload_dataset(other, business_id=business["id"]).status_code, 404)
        self.assertEqual(upload_dataset(other).status_code, 201)
        self.assertEqual(self.client.get(f"{DATASETS}/{dataset['id']}").status_code, 200)

    def test_dataset_duplicates_are_detected_after_normalization_and_concurrent_save(self):
        self.register()
        with ThreadPoolExecutor(max_workers=2) as executor:
            codes = sorted(executor.map(lambda _: upload_dataset(self.client).status_code, range(2)))
        self.assertEqual(codes, [201, 409])
        content = ("\ufeff" + ",".join(reversed(CSV_HEADER.upper().split(","))) + "\r\n"
                   + ",".join(reversed("1,2026-01-01,Café table,Office,1,30,30,North".split(","))) + "\r\n").encode()
        self.assertEqual(upload_dataset(self.client, content, "Renamed").status_code, 409)
        self.assertEqual(self.client.get(DATASETS).json()["total"], 1)

    def test_failed_dataset_write_rolls_back_and_retry_and_delete_work(self):
        self.register()
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TRIGGER fail_dataset_rows BEFORE INSERT ON transaction_records "
                                       "BEGIN SELECT RAISE(ABORT, 'private-fixture'); END")
        try:
            result = upload_dataset(self.client)
            self.assertEqual(result.status_code, 503, result.text)
            self.assertNotIn("private-fixture", result.text)
            self.assertEqual(self.client.get(DATASETS).json()["total"], 0)
        finally:
            with engine.begin() as connection:
                connection.exec_driver_sql("DROP TRIGGER fail_dataset_rows")
        result = upload_dataset(self.client)
        self.assertEqual(result.status_code, 201, result.text)
        dataset_id = result.json()["id"]
        self.assertEqual(self.client.post(f"{DATASETS}/{dataset_id}/delete").status_code, 200)
        self.assertEqual(self.client.get(f"{DATASETS}/{dataset_id}").status_code, 404)
        with SessionLocal() as db:
            self.assertEqual(db.query(TransactionRecord).filter_by(dataset_id=dataset_id).count(), 0)
        self.assertEqual(upload_dataset(self.client).status_code, 201)

    def test_transaction_migration_is_additive_and_repeatable(self):
        with tempfile.TemporaryDirectory() as directory:
            legacy = create_engine(f"sqlite:///{Path(directory) / 'legacy.db'}")
            try:
                Base.metadata.create_all(legacy, tables=[User.__table__, AuthSession.__table__, AnalysisRecord.__table__])
                with legacy.begin() as connection:
                    connection.exec_driver_sql("INSERT INTO users VALUES ('old', 'old@example.test', 'Existing', '', 'fixture')")
                    connection.exec_driver_sql("INSERT INTO analysis_history (id, owner_id, payload_json) VALUES ('a', 'old', '{}')")
                for _ in range(2):
                    upgrade(legacy)
                schema = inspect(legacy)
                self.assertIn("ix_transaction_datasets_owner_imported",
                              {item["name"] for item in schema.get_indexes("transaction_datasets")})
                self.assertEqual(schema.get_foreign_keys("transaction_records")[0]["options"]["ondelete"], "CASCADE")
                with legacy.connect() as connection:
                    self.assertEqual(connection.exec_driver_sql("SELECT name FROM users").scalar_one(), "Existing")
                    self.assertEqual(connection.exec_driver_sql("SELECT payload_json FROM analysis_history").scalar_one(), "{}")
            finally:
                legacy.dispose()

    def test_account_database_startup_serializes_legacy_upgrade_and_fresh_creation(self):
        with tempfile.TemporaryDirectory() as directory:
            for legacy in (True, False):
                with self.subTest(legacy=legacy):
                    path = Path(directory) / ('legacy.db' if legacy else 'fresh.db')
                    database = create_engine(f"sqlite:///{path}")
                    if legacy:
                        with database.begin() as connection:
                            connection.exec_driver_sql("CREATE TABLE analysis_history (id VARCHAR(64) PRIMARY KEY, payload_json TEXT)")
                            connection.exec_driver_sql("INSERT INTO analysis_history VALUES ('unowned', '{}')")
                    barrier = Barrier(4)

                    def start():
                        worker = create_engine(f"sqlite:///{path}")
                        try:
                            barrier.wait(timeout=5)
                            initialize_database(worker)
                        finally:
                            worker.dispose()

                    try:
                        with ThreadPoolExecutor(max_workers=4) as pool:
                            list(pool.map(lambda _: start(), range(4)))
                        initialize_database(database)
                        schema = inspect(database)
                        self.assertEqual(set(schema.get_table_names()), {"analysis_history", "users", "auth_sessions"})
                        self.assertTrue({"owner_id", "mode"} <= {c["name"] for c in schema.get_columns("analysis_history")})
                        self.assertIn("ix_analysis_history_owner_id", {i["name"] for i in schema.get_indexes("analysis_history")})
                        if legacy:
                            with database.connect() as connection:
                                row = connection.exec_driver_sql("SELECT id, owner_id, mode, payload_json FROM analysis_history").one()
                                self.assertEqual(tuple(row), ("unowned", None, "demonstration", "{}"))
                    finally:
                        database.dispose()

    def test_history_is_private_and_demo_does_not_write(self):
        self.register()
        self.assertEqual(self.client.get("/api/history").json(), [])
        response = self.client.post("/api/predict", json=self.data)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(self.client.get("/api/history").json()), 1)
        other = TestClient(main.app)
        self.register(other, "other@example.org")
        self.assertEqual(other.get("/api/history").json(), [])
        guest = TestClient(main.app)
        self.assertEqual(guest.get("/api/demo/preset_distressed_sme").status_code, 200)
        with SessionLocal() as db:
            self.assertEqual(db.query(AnalysisRecord).count(), 1)
        self.assertEqual(guest.get("/api/history").status_code, 401)

    def test_session_cookie_and_server_expiry_require_reauthentication(self):
        started = time.time()
        response = self.register()
        headers = {"Cookie": f"{COOKIE}={self.client.cookies.get(COOKIE)}"}
        cookie = response.headers["set-cookie"].lower()
        for setting in ("httponly", "samesite=strict", "path=/", f"max-age={SESSION_SECONDS}"):
            self.assertIn(setting, cookie)
        token = self.client.cookies.get(COOKIE)
        digest = hashlib.sha256(token.encode()).hexdigest()
        with SessionLocal() as db:
            stored = db.get(AuthSession, digest)
            self.assertGreaterEqual(stored.expires_at, started + SESSION_SECONDS)
            self.assertLessEqual(stored.expires_at, time.time() + SESSION_SECONDS)
        remaining = self.client.get("/api/auth/me").json()["session_remaining_ms"]
        self.assertTrue(0 < remaining <= SESSION_SECONDS * 1000)
        with SessionLocal() as db:
            db.get(AuthSession, digest).expires_at = time.time() - 1
            db.commit()
        replay = TestClient(main.app)
        for route in ("/api/auth/me", "/api/history", "/api/insights/businesses"):
            self.assertEqual(replay.get(route, headers=headers).status_code, 401)
        self.assertEqual(replay.post("/api/predict", headers=headers, json=self.data).status_code, 401)
        self.assertEqual(replay.get("/api/auth/me", headers={"Cookie": f"{COOKIE}=invalid"}).status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={
            "email": "test@example.org", "password": TEST_PASSWORD}).status_code, 200)
        self.assertEqual(self.client.get("/api/history").status_code, 200)
        renewed = self.client.cookies.get(COOKIE)
        self.assertNotEqual(renewed, token)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 200)
        self.assertEqual(replay.get("/api/history", headers={"Cookie": f"{COOKIE}={renewed}"}).status_code, 401)

    def test_sign_in_rotates_presented_session_and_rejects_a_stale_browser_account(self):
        alice = self.register().json()["id"]
        old_token = self.client.cookies.get(COOKIE)
        other = TestClient(main.app)
        self.register(other, "second-session@example.org")
        bob = self.register(self.client, "switch-account@example.org").json()["id"]
        self.assertNotEqual(alice, bob)
        self.assertEqual(other.get("/api/auth/me").status_code, 200)
        self.assertEqual(TestClient(main.app).get("/api/auth/me", headers={
            "Cookie": f"{COOKIE}={old_token}"}).status_code, 401)
        self.assertEqual(self.client.post("/api/predict", json=self.data,
            headers={SESSION_ACCOUNT_HEADER: alice}).status_code, 401)
        self.assertEqual(self.client.get("/api/history", headers={SESSION_ACCOUNT_HEADER: bob}).json(), [])

    def test_https_cookie_scope_matches_on_issue_and_delete(self):
        with patch.dict(os.environ, {"BIZGUARD_COOKIE_SECURE": "true"}):
            https = TestClient(main.app, base_url="https://testserver")
            response = self.register(https)
            logout = https.post("/api/auth/logout")
        for result in (response, logout):
            cookie = result.headers["set-cookie"].lower()
            for setting in ("httponly", "samesite=strict", "path=/", "secure"):
                self.assertIn(setting, cookie)
        self.assertIn("max-age=0", logout.headers["set-cookie"].lower())

    def test_auth_validation_never_echoes_submitted_password(self):
        invalid = "example-password-submitted-in-test-" * 5
        result = self.client.post("/api/auth/login", json={"email": "test@example.org", "password": invalid})
        self.assertEqual(result.status_code, 422)
        self.assertNotIn(invalid, result.text)
        self.assertNotIn("input", result.json())

    def test_production_rejects_plain_http_and_enforces_origin_on_all_writes(self):
        origin = "https://testserver"
        logout = "/api/auth/logout"
        with patch.object(main, "PRODUCTION", True), patch("auth.PRODUCTION", True), patch.object(
            main, "ALLOWED_ORIGINS", {origin}
        ):
            http = self.client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(http.status_code, 400)
            with TestClient(main.app, base_url=origin, headers={"Origin": origin}) as https:
                response = self.register(https)
                cookie = response.headers["set-cookie"].lower()
                for attribute in ("secure", "httponly", "samesite=strict", "path=/", f"max-age={SESSION_SECONDS}"):
                    self.assertIn(attribute, cookie)
                self.assertNotIn("domain=", cookie)
                https.headers.pop("Origin")
                writes = [path for path, operations in main.app.openapi()["paths"].items() if "post" in operations]
                self.assertGreaterEqual(len(writes), 10)
                for path in writes:
                    url = path.replace("{business_id}", "fixture").replace("{observation_id}", "fixture").replace(
                        "{preset_id}", "fixture")
                    self.assertEqual(https.post(url, json={}).status_code, 403, path)
                for origins in ([("Origin", "null")], [("Origin", "https://unexpected.testserver")],
                                [("Origin", origin), ("Origin", origin)]):
                    response = https.post(logout, headers=origins)
                    self.assertEqual(response.status_code, 403)
                    self.assertEqual(response.headers["cache-control"], "no-store")
                    self.assertNotIn("access-control-allow-origin", response.headers)
                    self.assertNotIn("set-cookie", response.headers)
                self.assertEqual(https.get("/api/auth/me").status_code, 200)
                response = https.post(logout, headers={"Origin": origin})
                self.assertEqual(response.status_code, 200)
                self.assertIn("max-age=0", response.headers["set-cookie"].lower())
                self.assertIn("secure", response.headers["set-cookie"].lower())
                self.assertEqual(https.get("/api/auth/me").status_code, 401)

    def test_production_allowed_origins_must_be_exact_https(self):
        self.assertEqual(main.allowed_origins(True, "https://app.example.org"), {"https://app.example.org"})
        for origin in (None, "*", "http://app.example.org", "https://*.example.org",
                       "https://app.example.org/", "https://app.example.org,https://other.example.org",
                       "https://username@app.example.org"):
            with self.subTest(origin=origin), self.assertRaises(RuntimeError):
                main.allowed_origins(True, origin)
        with self.assertRaises(RuntimeError):
            main.allowed_origins(False, "*")

    def test_stale_logout_preserves_replacement_session_and_repeated_logout_is_idempotent(self):
        alice = self.register().json()["id"]
        bob = self.register(email="other@example.org").json()["id"]
        stale = self.client.post("/api/auth/logout", headers={SESSION_ACCOUNT_HEADER: alice})
        self.assertEqual(stale.status_code, 409)
        self.assertNotIn("set-cookie", stale.headers)
        self.assertEqual(self.client.get("/api/auth/me").json()["id"], bob)
        for _ in range(2):
            self.assertEqual(self.client.post("/api/auth/logout", headers={SESSION_ACCOUNT_HEADER: bob}).status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_concurrent_requests_cannot_use_expired_session(self):
        self.register()
        token = self.client.cookies.get(COOKIE)
        with SessionLocal() as db:
            db.get(AuthSession, hashlib.sha256(token.encode()).hexdigest()).expires_at = time.time() - 1
            db.commit()

        def status(path):
            with TestClient(main.app) as client:
                return client.get(path, headers={"Cookie": f"{COOKIE}={token}"}).status_code

        with ThreadPoolExecutor(max_workers=3) as pool:
            self.assertEqual(list(pool.map(status, ["/api/auth/me", "/api/history", "/api/insights/businesses"])),
                             [401, 401, 401])

    def test_unexpected_failure_is_redacted_without_escaping_to_server_logs(self):
        self.register()
        secret = "private-fixture amount and /sensitive/filesystem/path"
        with TestClient(main.app) as client, self.assertLogs(level="ERROR") as logs, patch.object(
            main, "save_analysis_record", side_effect=RuntimeError(secret)
        ):
            client.cookies.update(self.client.cookies)
            response = client.post("/api/predict", json=self.data)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertNotIn(secret, response.text)
        self.assertEqual(logs.output, ["ERROR:root:Request failed (RuntimeError) on route /api/predict"])

    def test_financial_validation_redacts_caller_values_and_unknown_keys(self):
        self.register()
        secret = "private-fixture-value"
        response = self.client.post("/api/predict", json=self.data | {"revenue": secret, secret: secret})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn(secret, response.text)
        self.assertTrue(any(item["loc"] == ["body", "revenue"] for item in response.json()["detail"]))

    def test_validation_and_scenarios(self):
        self.register()
        for data in ({}, self.data | {"total_debt": -1}, self.data | {"ar_turnover": None}):
            self.assertEqual(self.client.post("/api/predict", json=data).status_code, 422)
        request = {"base_input": self.data, "debt_change_percent": 0, "expense_change_percent": 0,
                   "revenue_change_percent": 0, "cash_injection": 0}
        result = self.client.post("/api/simulate", json=request)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["risk_reduction_percent"], 0)
        self.assertEqual(self.client.post("/api/simulate", json=request | {"debt_change_percent": -101}).status_code, 422)
        guest = TestClient(main.app)
        self.assertEqual(guest.post("/api/demo/preset_distressed_sme/simulate", json=request).status_code, 200)
        self.assertEqual(guest.post("/api/demo/preset_distressed_sme/simulate", json=request | {"base_input": self.data | {"revenue": 123}}).status_code, 403)

    def test_what_if_matches_independently_adjusted_inputs_and_explains_zero_revenue(self):
        self.register()
        changes = {"base_input": self.data, "debt_change_percent": -20,
                   "expense_change_percent": -10, "revenue_change_percent": 10, "cash_injection": 10_000}
        expected = self.data | {
            "revenue": 4_620_000, "operating_expenses": 4_095_000, "net_profit": 525_000,
            "total_assets": 3_810_000, "total_liabilities": 2_680_000, "total_debt": 2_080_000,
            "operating_cash_flow": 530_000, "working_capital": 327_500, "sales_growth_yoy": -9.5,
        }
        baseline = self.client.post("/api/predict", json=self.data).json()
        adjusted = self.client.post("/api/predict", json=expected).json()
        before = self.client.get("/api/history").json()
        response = self.client.post("/api/simulate", json=changes)
        self.assertEqual(response.status_code, 200, response.text)
        outcome = response.json()
        self.assertEqual(outcome["original_risk_percent"], baseline["failure_probability_percent"])
        self.assertEqual(outcome["simulated_risk_percent"], adjusted["failure_probability_percent"])
        self.assertEqual(outcome["simulated_health_score"], adjusted["health_score"])
        self.assertEqual(outcome["simulated_ratios"], adjusted["ratios"])
        self.assertTrue(any("+5 percentage points" in text for text in outcome["key_takeaways"]))
        self.assertEqual(self.client.get("/api/history").json(), before)
        zero = self.client.post("/api/simulate", json=changes | {"revenue_change_percent": -100})
        self.assertEqual(zero.status_code, 200, zero.text)
        self.assertIn("Adjusted net profit margin is unavailable at zero revenue.", zero.json()["key_takeaways"])

    def test_missing_model_and_database_failures_are_explicit(self):
        self.register()
        with patch.object(main.ml_service, "model", None):
            self.assertEqual(self.client.post("/api/predict", json=self.data).status_code, 503)
            self.assertFalse(self.client.get("/api/health").json()["model_loaded"])
        with self.assertLogs(level="ERROR") as logs, patch.object(main, "save_analysis_record", side_effect=OperationalError("private database path", {}, Exception("secret"))):
            response = self.client.post("/api/predict", json=self.data)
            self.assertEqual(response.status_code, 503)
            self.assertNotIn("private database path", response.text)
            self.assertEqual(self.client.get("/api/history").json(), [])
        self.assertNotIn("private database path", "\n".join(logs.output))
        self.assertNotIn("secret", "\n".join(logs.output))

    def test_cross_origin_and_auth_rate_limit(self):
        response = self.client.post("/api/auth/login", headers={"Origin": "https://untrusted.example"}, json={"email": "x@example.org", "password": "bad"})
        self.assertEqual(response.status_code, 403)
        for _ in range(10):
            self.assertEqual(self.client.post("/api/auth/login", json={"email": "x@example.org", "password": "bad"}).status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "x@example.org", "password": "bad"}).status_code, 429)

    def test_research_contract_and_mode_history_isolation(self):
        schema=self.client.get('/api/research/schema').json()
        example=schema['examples'][0]
        payload={'mode':'research','record_name':'Real test','features':example['data']}
        self.assertEqual(self.client.post('/api/research/predict',json=payload).status_code,401)
        self.register()
        self.assertEqual(self.client.post('/api/predict',json=payload).status_code,422)
        self.assertEqual(self.client.post('/api/research/predict',json=self.data).status_code,422)
        self.assertEqual(self.client.post('/api/research/predict',json=payload|{'mode':'demonstration'}).status_code,422)
        response=self.client.post('/api/research/predict',json=payload)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()['mode'],'research')
        self.assertEqual(len(self.client.get('/api/research/history').json()),1)
        self.assertEqual(self.client.get('/api/history').json(),[])
        self.assertEqual(self.client.post('/api/predict',json=self.data).status_code,200)
        self.assertEqual(len(self.client.get('/api/history').json()),1)
        self.assertEqual(len(self.client.get('/api/research/history').json()),1)
        guest=TestClient(main.app)
        self.assertEqual(guest.get('/api/research/demo/'+example['id']).status_code,200)
        with SessionLocal() as db:self.assertEqual(db.query(AnalysisRecord).count(),2)
        self.assertEqual(guest.get('/api/research/history').status_code,401)
        other=TestClient(main.app);self.register(other,'realother@example.org')
        self.assertEqual(other.get('/api/research/history').json(),[])
        with patch.object(main.real_service,'model',None):
            self.assertEqual(self.client.post('/api/research/predict',json=payload).status_code,503)
            self.assertEqual(guest.get('/api/demo/preset_distressed_sme').status_code,200)


    def test_explanation_global_recomputes_both_heldout_cohorts(self):
        from services.explanation_service import global_explanation

        endpoint = "/api/explanations/global/"
        self.assertEqual(self.client.get(endpoint + "research").status_code, 401)
        self.register()
        for mode, service, samples, features in (
            ("demonstration", main.ml_service, 1000, 22), ("research", main.real_service, 1364, 94),
        ):
            with self.subTest(mode=mode):
                global_explanation.cache_clear()
                response = self.client.get(endpoint + mode)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.headers["cache-control"], "no-store")
                result = response.json()
                self.assertEqual(result["sample_count"], samples)
                self.assertEqual(result["model_version"], service.metadata["model_version"])
                self.assertLess(result["max_additivity_error"], 1e-4)
                self.assertEqual(len(result["features"]), features)
                frozen = {row["feature"]: row["importance"] for row in service.metrics["global_shap"]}
                previous = float("inf")
                for row in result["features"]:
                    value = row["mean_absolute_shap"]
                    self.assertLessEqual(value, previous)
                    previous = value
                    self.assertAlmostEqual(value, frozen[row["feature"]], delta=2e-6)
                    self.assertEqual(row["positive"] + row["negative"] + row["zero"], samples)
                    self.assertEqual(row["percentiles"], sorted(row["percentiles"]))
        global_explanation.cache_clear()
        with patch.object(main.real_service, "model", None):
            self.assertEqual(self.client.get(endpoint + "research").status_code, 503)
        self.assertEqual(self.client.get(endpoint + "unknown").status_code, 422)

    def test_saved_explanations_preserve_exact_evidence_and_account_scope(self):
        endpoint = "/api/explanations"
        account = self.register().json()["id"]
        headers = {SESSION_ACCOUNT_HEADER: account}
        demo = self.client.post("/api/predict", json=self.data, headers=headers).json()
        example = self.client.get("/api/research/schema").json()["examples"][0]
        data = {"mode": "research", "record_name": "Held-out record", "features": example["data"]}
        response = self.client.post("/api/research/predict", json=data, headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        research = response.json()
        for assessment in (demo, research):
            result = self.client.get(endpoint + "/history/" + assessment["id"], headers=headers)
            self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(result.headers["cache-control"], "no-store")
            saved = result.json()
            for key in ("id", "timestamp", "inputs", "model_version", "model_sha256", "shap_factors",
                        "raw_model_output", "failure_probability_percent"):
                self.assertEqual(saved[key], assessment[key])
            values = [factor["shap_value"] for factor in saved["shap_factors"]]
            self.assertLess(min(values), 0)
            self.assertGreater(max(values), 0)
        first = self.client.get(endpoint + "/history?limit=1", headers=headers).json()
        next_page = self.client.get(endpoint + "/history?limit=1&offset=1", headers=headers).json()
        self.assertTrue(first["has_more"])
        self.assertFalse(next_page["has_more"])
        self.assertEqual({first["items"][0]["id"], next_page["items"][0]["id"]}, {demo["id"], research["id"]})
        self.assertNotIn("inputs", first["items"][0])

        compare = {"left_id": demo["id"], "right_id": research["id"]}
        self.assertEqual(self.client.post(endpoint + "/compare", json=compare, headers=headers).status_code, 409)
        self.assertEqual(self.client.post(endpoint + "/compare", json={"left_id": demo["id"]}, headers=headers).status_code, 422)
        other = TestClient(main.app)
        other_id = self.register(other, "explanations.other@example.org").json()["id"]
        other_headers = {SESSION_ACCOUNT_HEADER: other_id}
        self.assertEqual(other.get(endpoint + "/history", headers=other_headers).json()["items"], [])
        self.assertEqual(other.get(endpoint + "/history/" + demo["id"], headers=other_headers).status_code, 404)
        self.assertEqual(other.post(endpoint + "/compare", json=compare, headers=other_headers).status_code, 404)
        self.assertEqual(other.get(endpoint + "/history", headers=headers).status_code, 401)

        removed = next(iter(data["features"]))
        missing = data | {"features": {k: v for k, v in data["features"].items() if k != removed}}
        invalid = data | {"features": data["features"] | {removed: "invalid"}}
        for payload in (missing, invalid):
            self.assertEqual(self.client.post("/api/research/predict", json=payload, headers=headers).status_code, 422)
        self.assertEqual(self.client.post("/api/predict", json=self.data | {"revenue": -5}, headers=headers).status_code, 422)

        # Verify a damaged stored snapshot cannot be visualized or recomputed as if it were original.
        with SessionLocal() as db:
            source = db.get(AnalysisRecord, demo["id"])
            source.payload_json = json.dumps(demo | {"shap_factors": demo["shap_factors"][:-1]})
            db.commit()
        self.assertEqual(self.client.get(endpoint + "/history/" + demo["id"], headers=headers).status_code, 409)

    def test_model_comparison_distinguishes_version_changes_from_input_and_artifact_mismatches(self):
        from explanations import Snapshot, compare_snapshots
        from fastapi import HTTPException

        first = Snapshot.model_validate(main.ml_service.analyze(main.PRESET_BUSINESSES[0].data).model_dump())
        second = Snapshot.model_validate(main.ml_service.analyze(main.PRESET_BUSINESSES[1].data).model_dump())
        same_model = compare_snapshots(first, second)
        self.assertFalse(same_model["version_changed"])
        self.assertFalse(same_model["same_inputs"])
        self.assertEqual(len(same_model["features"]), 22)
        for row in same_model["features"]:
            self.assertEqual(row["difference"], row["right_shap"] - row["left_shap"])
        # These copied metadata labels exercise compatibility only. No additional artifact is trained.
        newer = first.model_copy(update={"id": second.id, "model_version": "compatibility-test", "model_sha256": "1" * 64})
        self.assertTrue(compare_snapshots(first, newer)["version_changed"])
        for invalid in (
            newer.model_copy(update={"explanation_contract": "different-method"}),
            newer.model_copy(update={"explanation_contract": None}),
            newer.model_copy(update={"shap_factors": second.shap_factors}),
            newer.model_copy(update={"model_sha256": first.model_sha256}),
            first.model_copy(update={"model_sha256": "1" * 64}),
        ):
            with self.assertRaises(HTTPException) as error:
                compare_snapshots(first, invalid)
            self.assertEqual(error.exception.status_code, 409)


    def test_executive_report_reads_saved_evidence_without_repredicting(self):
        self.register()
        dataset = upload_dataset(self.client).json()
        assessment = self.client.post("/api/predict", json=self.data).json()
        snapshot = self.client.post(
            f"{DATASETS}/{dataset['id']}/recommendations", json={"days": 7}
        ).json()
        endpoint = f"{DATASETS}/{dataset['id']}/executive-report"
        selection = {"start": "2026-01-01", "end": "2026-01-01", "assessment_id": assessment["id"],
                     "recommendation_id": snapshot["run"]["id"]}
        with patch.object(main.ml_service, "analyze", side_effect=AssertionError("Unexpected prediction")), \
                patch.object(main, "render_report", wraps=main.render_report) as render:
            report = self.client.post(endpoint, json=selection)
        self.assertEqual(report.status_code, 200, report.text[:200])
        self.assertEqual(report.headers["content-type"], "application/pdf")
        self.assertEqual(report.headers["cache-control"], "no-store")
        self.assertIn("attachment;", report.headers["content-disposition"])
        self.assertTrue(report.content.startswith(b"%PDF-"))
        data, sections, cohort = render.call_args.args
        self.assertEqual(data["analytics"]["metrics"]["revenue"], "30")
        self.assertEqual(data["transactions_by_month"], {"2026-01-01": 1})
        self.assertEqual(data["explanation"].raw_model_output, assessment["raw_model_output"])
        self.assertEqual(cohort["model_version"], assessment["model_version"])
        self.assertIn("recommendations", sections)
        with SessionLocal() as db:
            row = db.get(AnalysisRecord, assessment["id"])
            record = json.loads(row.payload_json)
            record.pop("shap_factors")
            row.payload_json = json.dumps(record)
            db.commit()
        with patch.object(main, "render_report", wraps=main.render_report) as render:
            missing = self.client.post(endpoint, json=selection)
            self.assertEqual(missing.status_code, 200)
            self.assertEqual(render.call_args.args[0]["assessment"]["id"], assessment["id"])
            self.assertIsNone(render.call_args.args[0]["explanation"])
            self.assertIsNone(render.call_args.args[2])

    def test_executive_report_rejects_foreign_evidence_and_invalid_dates(self):
        self.register()
        dataset = upload_dataset(self.client).json()
        assessment = self.client.post("/api/predict", json=self.data).json()
        saved = self.client.post(f"{DATASETS}/{dataset['id']}/recommendations", json={}).json()["run"]["id"]
        endpoint = f"{DATASETS}/{dataset['id']}/executive-report"
        self.assertEqual(TestClient(main.app).post(endpoint, json={}).status_code, 401)
        for payload in (
            {"start": "2026-02-01", "end": "2026-01-01"},
            {"sections": ["unknown"]},
            {"recommendation_id": saved, "sections": []},
            {"forecast_ids": [dataset["id"], dataset["id"]]},
        ):
            self.assertEqual(self.client.post(endpoint, json=payload).status_code, 422)
        other = TestClient(main.app)
        self.register(other, "executive-other@example.org")
        isolated = upload_dataset(other).json()
        other_endpoint = f"{DATASETS}/{isolated['id']}/executive-report"
        self.assertEqual(other.post(endpoint, json={}).status_code, 404)
        for source in ({"assessment_id": assessment["id"]}, {"recommendation_id": saved},
                       {"forecast_ids": [dataset["id"]]}):
            self.assertEqual(other.post(other_endpoint, json=source).status_code, 404)
        with patch.object(main, "render_report", wraps=main.render_report) as render:
            empty = other.post(other_endpoint, json={"start": "2025-01-01", "end": "2025-01-02", "sections": []})
        self.assertEqual(empty.status_code, 200)
        data, sections, cohort = render.call_args.args
        self.assertEqual(sections, set())
        self.assertEqual(data["analytics"]["metrics"]["transactions"], 0)
        self.assertIsNone(data["analytics"]["metrics"]["revenue"])
        self.assertIsNone(cohort)

    def test_api_body_limit_covers_fixed_and_streamed_payloads(self):
        from request_limits import MAX_API_BODY_BYTES

        data = b" " * (MAX_API_BODY_BYTES + 1)
        fixed = self.client.post("/api/auth/login", content=data, headers={"Content-Type": "application/json"})
        chunks = (data[index:index + 16384] for index in range(0, len(data), 16384))
        streamed = self.client.post("/api/auth/login", content=chunks, headers={"Content-Type": "application/json"})
        for response in (fixed, streamed):
            self.assertEqual(response.status_code, 413)
            self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(self.client.post("/api/auth/login", content=b"{", headers={
            "Content-Type": "application/json"}).status_code, 422)
        self.register()

    def test_login_hashes_once_for_existing_and_unknown_accounts(self):
        import auth

        self.register()
        with patch.object(auth, "password_hash", wraps=auth.password_hash) as verify:
            for email in ("test@example.org", "unknown@example.org"):
                verify.reset_mock()
                response = self.client.post("/api/auth/login", json={"email": email, "password": "incorrect"})
                self.assertEqual(response.status_code, 401)
                self.assertEqual(verify.call_count, 1)

    def test_report_busy_and_renderer_failure_release_the_slot(self):
        self.register()
        dataset = upload_dataset(self.client).json()
        endpoint = f"{DATASETS}/{dataset['id']}/executive-report"
        with main._report_slot:
            response = self.client.post(endpoint, json={"sections": []})
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.headers["retry-after"], "2")
        with patch.object(main, "render_report", side_effect=RuntimeError("disposable test detail")):
            failed = self.client.post(endpoint, json={"sections": []})
            self.assertEqual(failed.status_code, 500)
            self.assertNotIn("disposable test detail", failed.text)
        recovered = self.client.post(endpoint, json={"sections": []})
        self.assertEqual(recovered.status_code, 200)
        self.assertTrue(recovered.content.startswith(b"%PDF-"))

    def test_executive_pdf_embeds_supported_indic_fonts(self):
        import warnings

        self.register()
        dataset = upload_dataset(self.client, name="कार्यशाला | বাংলা বাণিজ্য | தமிழ்த் தொழில்").json()
        with warnings.catch_warnings(record=True) as collected:
            warnings.simplefilter("always")
            report = self.client.post(f"{DATASETS}/{dataset['id']}/executive-report", json={"sections": []})
        self.assertEqual(report.status_code, 200)
        self.assertTrue(report.content.startswith(b"%PDF-"))
        for family in (b"NotoSansDevanagari", b"NotoSansBengali", b"NotoSansTamil"):
            self.assertIn(family, report.content)
        self.assertFalse(any("missing from font" in str(w.message) for w in collected))


if __name__ == "__main__":
    unittest.main()
