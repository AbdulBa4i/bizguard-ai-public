"""Add the v1 transaction dataset tables and indexes to the account database."""

from database.transaction_db import TransactionDataset, TransactionRecord


def upgrade(engine):
    # Serialize schema creation across concurrent first requests and roll back both tables together.
    with engine.begin() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        TransactionDataset.__table__.create(connection, checkfirst=True)
        TransactionRecord.__table__.create(connection, checkfirst=True)
