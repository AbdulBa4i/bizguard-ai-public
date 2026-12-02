from sqlalchemy import Column, ForeignKey, Index, String, Text

from database.db import Base


class TransactionForecast(Base):
    __tablename__ = "transaction_forecasts"
    id = Column(String(36), primary_key=True)
    dataset_id = Column(String(36), ForeignKey("transaction_datasets.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(String(32), nullable=False)
    engine_version = Column(String(24), nullable=False)
    source_sha256 = Column(String(64), nullable=False)
    target = Column(String(16), nullable=False)
    horizon = Column(String(4), nullable=False)
    product = Column(Text)
    method = Column(String(16), nullable=False)
    artifact_sha256 = Column(String(64), nullable=False)
    artifact_json = Column(Text, nullable=False)
    __table_args__ = (Index("ix_transaction_forecasts_dataset_created", "dataset_id", created_at.desc(), id.desc()),)
