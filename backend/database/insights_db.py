"""Independent financial store. Importing this module performs no database I/O."""
import os
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from threading import Lock

from sqlalchemy import (BigInteger, CheckConstraint, Column, DateTime, ForeignKey,
                        Integer, String, Text, UniqueConstraint, create_engine, event, inspect)
from sqlalchemy.engine import URL
from sqlalchemy.orm import declarative_base, sessionmaker

ROOT = Path(__file__).absolute().parents[2]
DB_PATH = ROOT / "backend/database/future_insights.db"
Base = declarative_base()
_initialization_lock = Lock()


def now():
    return datetime.now(timezone.utc)


class InsightBusiness(Base):
    __tablename__ = "insight_businesses"
    id = Column(String(36), primary_key=True)
    owner_id = Column(String(64), nullable=False, index=True)
    name = Column(String(128), nullable=False)
    currency_code = Column(String(3), nullable=False)
    currency_precision = Column(Integer, nullable=False)
    accounting_basis = Column(String(16), nullable=False)
    observation_revision = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), nullable=False, default=now)
    __table_args__ = (CheckConstraint("currency_precision BETWEEN 0 AND 3"),)


class MonthlyObservation(Base):
    __tablename__ = "monthly_observations"
    id = Column(String(36), primary_key=True)
    business_id = Column(String(36), ForeignKey("insight_businesses.id"), nullable=False, index=True)
    reporting_month = Column(String(7), nullable=False)
    revenue = Column(BigInteger)
    total_expenses = Column(BigInteger)
    net_profit = Column(BigInteger)
    net_cash_flow = Column(BigInteger)
    closing_cash_balance = Column(BigInteger)
    opening_cash_balance = Column(BigInteger)
    source_type = Column(String(32), nullable=False)
    source_reference = Column(String(256), nullable=False)
    revision = Column(Integer, nullable=False, default=1)
    created_at = Column(DateTime(timezone=True), nullable=False, default=now)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    __table_args__ = (UniqueConstraint("business_id", "reporting_month"),
                      CheckConstraint("revenue IS NULL OR revenue >= 0"),
                      CheckConstraint("total_expenses IS NULL OR total_expenses >= 0"))


class DataReadiness(Base):
    __tablename__ = "data_readiness"
    business_id = Column(String(36), ForeignKey("insight_businesses.id"), primary_key=True)
    observation_revision = Column(Integer, nullable=False)
    policy_version = Column(String(64), nullable=False)
    as_of_month = Column(String(7), nullable=False)
    assessed_at = Column(DateTime(timezone=True), nullable=False, default=now)
    result_json = Column(Text, nullable=False)


def resolve_database_path(path):
    path = Path(path).absolute()
    resolved = path.resolve()
    if (ROOT.name != "bizguard-ai-future-insights" or ROOT.resolve() != ROOT
            or resolved != path or not resolved.is_relative_to(ROOT)
            or resolved.name != "future_insights.db"):
        raise ValueError("Financial database must be a separate future_insights.db inside the development copy.")
    if resolved.exists() and (not resolved.is_file() or resolved.stat().st_nlink != 1):
        raise ValueError("Financial database must not share a file with another project.")
    return resolved


def create_session_factory(path):
    path = resolve_database_path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
    engine = create_engine(URL.create("sqlite", database=str(path)),
                           connect_args={"check_same_thread": False, "timeout": 10})

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    try:
        tables = inspect(engine).get_table_names()
        if not tables:
            Base.metadata.create_all(engine)
        elif set(tables) != set(Base.metadata.tables) or any(
                {c["name"] for c in inspect(engine).get_columns(name)} != set(table.columns.keys())
                for name, table in Base.metadata.tables.items()):
            raise ValueError("Unrecognized financial schema; no automatic migration is permitted.")
        for name, table in Base.metadata.tables.items():
            actual_keys = {(tuple(key["constrained_columns"]), key["referred_table"], tuple(key["referred_columns"]))
                           for key in inspect(engine).get_foreign_keys(name)}
            expected_keys = {(tuple(key.column_keys), key.referred_table.name, tuple(element.column.name for element in key.elements))
                             for key in table.foreign_key_constraints}
            if actual_keys != expected_keys:
                raise ValueError("Financial foreign-key schema differs; no automatic migration is permitted.")
        if not any(set(key["column_names"]) == {"business_id", "reporting_month"}
                   for key in inspect(engine).get_unique_constraints("monthly_observations")):
            raise ValueError("Financial reporting-month uniqueness is missing; no automatic migration is permitted.")
        os.chmod(path, 0o600)
    except Exception:
        engine.dispose()
        raise
    return sessionmaker(bind=engine, expire_on_commit=False)


@lru_cache(maxsize=1)
def default_session_factory():
    with _initialization_lock:
        return create_session_factory(DB_PATH)
