import os
import json
from datetime import datetime, timezone
from sqlalchemy import create_engine, Column, String, Float, Integer, Text, DateTime, event, inspect, text
from sqlalchemy.orm import declarative_base
from sqlalchemy.orm import sessionmaker

DB_DIR = os.path.dirname(__file__)
DB_PATH = os.environ.get("BIZGUARD_DB_PATH", os.path.join(DB_DIR, "bizguard.db"))
DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})


@event.listens_for(engine, "connect")
def enforce_foreign_keys(connection, _):
    connection.execute("PRAGMA foreign_keys=ON")


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

class AnalysisRecord(Base):
    __tablename__ = "analysis_history"

    id = Column(String(64), primary_key=True, index=True)
    timestamp = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    company_name = Column(String(128), index=True)
    industry = Column(String(128))
    failure_probability = Column(Float)
    failure_probability_percent = Column(Float)
    risk_level = Column(String(32))
    risk_color = Column(String(16))
    health_score = Column(Integer)
    health_status = Column(String(64))
    owner_id = Column(String(64), index=True)
    mode = Column(String(16), nullable=False, default='demonstration', server_default='demonstration')
    payload_json = Column(Text) # Full AnalysisResult JSON

class User(Base):
    __tablename__ = "users"
    id = Column(String(64), primary_key=True)
    email = Column(String(254), unique=True, nullable=False)
    name = Column(String(128), nullable=False)
    organization = Column(String(128), nullable=False, default="")
    password_hash = Column(Text, nullable=False)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    token_hash = Column(String(64), primary_key=True)
    user_id = Column(String(64), nullable=False, index=True)
    expires_at = Column(Float, nullable=False)


def initialize_database(database_engine):
    # Lock before inspecting so concurrent processes cannot both add a legacy column.
    with database_engine.begin() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        Base.metadata.create_all(bind=connection, tables=[AnalysisRecord.__table__, User.__table__, AuthSession.__table__])
        columns = {column["name"] for column in inspect(connection).get_columns("analysis_history")}
        if "owner_id" not in columns:
            connection.execute(text("ALTER TABLE analysis_history ADD COLUMN owner_id VARCHAR(64)"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_analysis_history_owner_id ON analysis_history(owner_id)"))
        if "mode" not in columns:
            connection.execute(text("ALTER TABLE analysis_history ADD COLUMN mode VARCHAR(16) NOT NULL DEFAULT 'demonstration'"))


initialize_database(engine)
os.chmod(DB_PATH, 0o600)


def save_analysis_record(analysis_dict: dict, owner_id: str, mode: str = 'demonstration'):
    if mode not in ('demonstration', 'research'):
        raise ValueError('Unknown analysis mode')
    if (analysis_dict.get('mode') == 'research') != (mode == 'research'):
        raise ValueError('Analysis mode mismatch')
    with SessionLocal() as db:
        record = AnalysisRecord(
            id=analysis_dict["id"], owner_id=owner_id, mode=mode,
            company_name=analysis_dict["company_name"], industry=analysis_dict["industry"],
            failure_probability=analysis_dict["failure_probability"],
            failure_probability_percent=analysis_dict["failure_probability_percent"],
            risk_level=analysis_dict["risk_level"], risk_color=analysis_dict["risk_color"],
            health_score=analysis_dict["health_score"], health_status=analysis_dict["health_status"],
            payload_json=json.dumps(analysis_dict, allow_nan=False))
        db.add(record)
        db.commit()


def get_recent_analyses(owner_id: str, limit: int = 15, mode: str = 'demonstration'):
    with SessionLocal() as db:
        records = db.query(AnalysisRecord).filter_by(owner_id=owner_id, mode=mode).order_by(AnalysisRecord.timestamp.desc()).limit(limit).all()
        return [json.loads(record.payload_json) for record in records]
