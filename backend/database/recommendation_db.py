from sqlalchemy import Column, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from database.db import Base


class RecommendationRun(Base):
    __tablename__ = "business_recommendation_runs"
    id = Column(String(36), primary_key=True)
    dataset_id = Column(String(36), ForeignKey("transaction_datasets.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(String(32), nullable=False)
    window_days = Column(Integer, nullable=False)
    window_end = Column(String(10))
    recommendation_count = Column(Integer, nullable=False)
    alert_count = Column(Integer, nullable=False)
    fingerprint = Column(String(64), nullable=False)
    payload_json = Column(Text, nullable=False)
    __table_args__ = (
        UniqueConstraint("dataset_id", "fingerprint"),
        Index("ix_business_recommendation_runs_created", "dataset_id", created_at.desc(), id.desc()),
    )
