"""Generate and recover evidence-based recommendations for an owned dataset."""

import json
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, tuple_
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import load_only

from auth import current_user
from database.db import AnalysisRecord, engine
from database.forecast_db import TransactionForecast
from database.migrations.business_recommendations_v1 import upgrade
from database.recommendation_db import RecommendationRun
from services.business_recommendations import recommend
from transaction_analytics import dataset_lines
from transaction_datasets import dataset_session, dataset_view, require_dataset
from transaction_forecasts import ensure_forecast_schema, verified_artifact, version_details

router = APIRouter(prefix="/api/transactions/datasets", tags=["Business recommendations"])
RULESET = "business-rules-v1"
FIELDS = ("id", "dataset_id", "created_at", "window_days", "window_end", "recommendation_count", "alert_count")


class RecommendationSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    days: Literal[7, 30, 90] = 7
    forecast_id: UUID | None = None
    assessment_id: str | None = Field(None, min_length=1, max_length=64)


@lru_cache(maxsize=1)
def ensure_schema():
    upgrade(engine)


def synopsis(row):
    return {field: getattr(row, field) for field in FIELDS}


def snapshot(row, reused=False):
    return {"run": synopsis(row), "reused": reused, **json.loads(row.payload_json)}


def optional_sources(db, dataset, owner, settings):
    assessment = None
    if settings.assessment_id:
        stored = db.scalar(select(AnalysisRecord).filter_by(id=settings.assessment_id, owner_id=owner, mode="demonstration"))
        if stored is None:
            raise HTTPException(404, "Saved demonstration assessment not found.")
        assessment = json.loads(stored.payload_json)
    if not settings.forecast_id:
        return assessment, None, None, "No saved forecast selected."
    row = db.scalar(select(TransactionForecast).filter_by(id=str(settings.forecast_id), dataset_id=dataset.id))
    if row is None:
        raise HTTPException(404, "Saved forecast not found for this dataset.")
    try:
        selected = verified_artifact(row, dataset)
    except HTTPException:
        return assessment, None, None, "The selected forecast could not be verified."
    older = db.scalars(select(TransactionForecast).filter_by(
        dataset_id=dataset.id, target=row.target, horizon=row.horizon, product=row.product,
    ).where(tuple_(TransactionForecast.created_at, TransactionForecast.id) < (row.created_at, row.id))
        .order_by(TransactionForecast.created_at.desc(), TransactionForecast.id.desc()).limit(8))
    for former in older:
        try:
            matched = verified_artifact(former, dataset)
        except HTTPException:
            continue
        if matched[1]["settings"] == selected[1]["settings"]:
            return assessment, selected, matched, "Verified saved forecast."
    return assessment, selected, None, "Verified saved forecast."


@router.post("/{dataset_id}/recommendations")
def generate(dataset_id: UUID, settings: RecommendationSettings, user=Depends(current_user)):
    owner = user["id"]
    with dataset_session() as db:
        ensure_schema()
        if settings.forecast_id:
            ensure_forecast_schema()
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, owner)
        source_digest = dataset.content_sha256
        metadata = dataset_view(dataset)
        lines = dataset_lines(db, dataset)
        assessment, selected, previous, forecast_status = optional_sources(db, dataset, owner, settings)
    now = datetime.now(timezone.utc)
    result = recommend(lines, settings.days, version_details(*selected) if selected else None,
                       version_details(*previous) if previous else None, assessment, now.date())
    payload = json.dumps({"dataset": metadata, "ruleset": RULESET, "settings": settings.model_dump(mode="json"),
                          "forecast_status": forecast_status, **result},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    fingerprint = sha256((source_digest + payload).encode()).hexdigest()
    cards = result["recommendations"]
    window = result["overview"]["period"]
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        dataset = require_dataset(db, dataset_id, owner)
        statement = insert(RecommendationRun).values(
            id=str(uuid4()), dataset_id=dataset.id, created_at=now.isoformat(), fingerprint=fingerprint,
            window_days=settings.days, window_end=window["end"] if window else None,
            recommendation_count=len(cards), alert_count=sum(card["alert"] for card in cards), payload_json=payload,
        ).on_conflict_do_nothing(index_elements=["dataset_id", "fingerprint"]).returning(RecommendationRun.id)
        saved = db.execute(statement).scalar_one_or_none()
        row = db.scalar(select(RecommendationRun).filter_by(dataset_id=dataset.id, fingerprint=fingerprint))
        response = snapshot(row, reused=saved is None)
        db.commit()
        return response


@router.get("/{dataset_id}/recommendations")
def history(dataset_id: UUID, user=Depends(current_user),
            offset: int = Query(0, ge=0), limit: int = Query(8, ge=1, le=20)):
    with dataset_session() as db:
        ensure_schema()
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        scope = RecommendationRun.dataset_id == dataset.id
        total = db.scalar(select(func.count()).select_from(RecommendationRun).where(scope))
        rows = db.scalars(select(RecommendationRun).options(load_only(
            *(getattr(RecommendationRun, field) for field in FIELDS))).where(scope)
            .order_by(RecommendationRun.created_at.desc(), RecommendationRun.id.desc()).offset(offset).limit(limit))
        return {"items": [synopsis(row) for row in rows], "total": total}


@router.get("/{dataset_id}/recommendations/{run_id}")
def saved_run(dataset_id: UUID, run_id: UUID, user=Depends(current_user)):
    with dataset_session() as db:
        ensure_schema()
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        row = db.scalar(select(RecommendationRun).filter_by(id=str(run_id), dataset_id=dataset.id))
        if row is None:
            raise HTTPException(404, "Recommendation snapshot not found.")
        return snapshot(row)
