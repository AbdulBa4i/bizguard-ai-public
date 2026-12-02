"""Add private, dataset-linked recommendation history."""

from database.recommendation_db import RecommendationRun


def upgrade(engine):
    with engine.begin() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        RecommendationRun.__table__.create(connection, checkfirst=True)
