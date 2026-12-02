"""Assemble report evidence from the existing private workflows."""
import json
from collections import defaultdict
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select

from business_recommendations import ensure_schema as ensure_recommendations, snapshot
from database.db import AnalysisRecord
from database.forecast_db import TransactionForecast
from database.recommendation_db import RecommendationRun
from explanations import decode_snapshot, owned_assessments
from services.transaction_analytics import summarize
from transaction_analytics import dataset_lines
from transaction_datasets import dataset_session, dataset_view, require_dataset
from transaction_forecasts import ensure_forecast_schema, verified_artifact, version_details

Section = Literal["analytics", "forecasts", "assessment", "explainability", "recommendations"]
SECTIONS = ("analytics", "forecasts", "assessment", "explainability", "recommendations")


class ReportSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: date | None = None
    end: date | None = None
    forecast_ids: list[UUID] = Field(default_factory=list, max_length=10)
    assessment_id: str | None = Field(None, min_length=1, max_length=64)
    recommendation_id: UUID | None = None
    sections: set[Section] = Field(default_factory=lambda: set(SECTIONS))

    @model_validator(mode="after")
    def check_selection(self):
        if self.start and self.end and self.start > self.end:
            raise ValueError("End date must be on or after the start date.")
        if len(set(self.forecast_ids)) != len(self.forecast_ids):
            raise ValueError("Select each saved forecast once.")
        if ((self.forecast_ids and "forecasts" not in self.sections)
                or (self.recommendation_id and "recommendations" not in self.sections)
                or (self.assessment_id and not self.sections.intersection({"assessment", "explainability"}))):
            raise ValueError("Enable a source's section before selecting it.")
        return self


def report_evidence(dataset_id, selection, owner):
    if selection.forecast_ids:
        ensure_forecast_schema()
    if selection.recommendation_id:
        ensure_recommendations()
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, owner)
        source = dataset_view(dataset)
        lines = dataset_lines(db, dataset)

        forecasts = []
        if selection.forecast_ids:
            keys = tuple(str(key) for key in selection.forecast_ids)
            rows = db.scalars(select(TransactionForecast).where(
                TransactionForecast.dataset_id == dataset.id, TransactionForecast.id.in_(keys))).all()
            by_id = {row.id: row for row in rows}
            if len(by_id) != len(keys):
                raise HTTPException(404, "Saved forecast not found for this dataset.")
            forecasts = [verified_artifact(by_id[key], dataset) for key in keys]

        assessment = evidence = None
        if selection.assessment_id:
            record = db.scalar(owned_assessments(owner).where(AnalysisRecord.id == selection.assessment_id))
            if record is None:
                raise HTTPException(404, "Saved assessment not found.")
            try:
                payload = json.loads(record.payload_json)
            except (TypeError, ValueError):
                payload = {}
            if not isinstance(payload, dict):
                payload = {}
            assessment = {
                "id": record.id, "name": record.company_name, "mode": record.mode,
                "risk": record.risk_level, "score": record.failure_probability_percent,
                "date": str(payload.get("timestamp") or record.timestamp.isoformat()),
                "model_version": payload.get("model_version"),
                "threshold": payload.get("classification_threshold"),
                "warnings": payload.get("warnings", []),
            }
            if "explainability" in selection.sections or "assessment" in selection.sections:
                try:
                    evidence = decode_snapshot(record)
                except HTTPException as exc:
                    if exc.status_code != 409:
                        raise

        recommendations = None
        if selection.recommendation_id:
            row = db.scalar(select(RecommendationRun).filter_by(id=str(selection.recommendation_id), dataset_id=dataset.id))
            if row is None:
                raise HTTPException(404, "Recommendation snapshot not found for this dataset.")
            recommendations = snapshot(row)

    analytics = summarize(lines, start=selection.start, end=selection.end)
    months = defaultdict(set)
    for line in lines.rows:
        if (line.day and line.transaction_id and (not selection.start or line.day >= selection.start)
                and (not selection.end or line.day <= selection.end)):
            months[line.day.replace(day=1).isoformat()].add(line.transaction_id)

    return {
        "source": source, "analytics": analytics,
        "transactions_by_month": {key: len(ids) for key, ids in months.items()},
        "forecasts": [version_details(*saved) for saved in forecasts],
        "assessment": assessment, "explanation": evidence, "recommendations": recommendations,
    }
