from sqlalchemy import CheckConstraint, Column, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from database.db import Base


class TransactionDataset(Base):
    __tablename__ = "transaction_datasets"
    id = Column(String(36), primary_key=True)
    owner_id = Column(String(64), ForeignKey("users.id"), nullable=False)
    business_id = Column(String(36), nullable=False)
    business_name = Column(String(128))
    name = Column(String(128), nullable=False)
    imported_at = Column(String(32), nullable=False)
    record_count = Column(Integer, nullable=False)
    status = Column(String(16), nullable=False, default="ready")
    content_sha256 = Column(String(64), nullable=False)
    __table_args__ = (
        UniqueConstraint("owner_id", "business_id", "content_sha256"),
        Index("ix_transaction_datasets_owner_imported", "owner_id", imported_at.desc(), id.desc()),
        CheckConstraint("record_count > 0"),
        CheckConstraint("status = 'ready'"),
    )


class TransactionRecord(Base):
    __tablename__ = "transaction_records"
    dataset_id = Column(String(36), ForeignKey("transaction_datasets.id", ondelete="CASCADE"), primary_key=True)
    position = Column(Integer, primary_key=True)
    transaction_id = Column(Text, nullable=False)
    date = Column(Text, nullable=False)
    product = Column(Text, nullable=False)
    category = Column(Text, nullable=False)
    quantity = Column(Text, nullable=False)
    unit_price = Column(Text, nullable=False)
    revenue = Column(Text, nullable=False)
    region = Column(Text, nullable=False)
