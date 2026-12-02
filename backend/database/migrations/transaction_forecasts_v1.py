"""Add transaction forecast versions to the configured account database."""

from database.forecast_db import TransactionForecast


def upgrade(engine):
    with engine.begin() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        TransactionForecast.__table__.create(connection, checkfirst=True)
