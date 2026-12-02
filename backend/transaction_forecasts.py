"""Train, load and manage versioned forecasts for an owned transaction dataset."""

import hashlib
import json
from datetime import date, datetime, timezone
from decimal import Decimal
from functools import lru_cache
from threading import BoundedSemaphore
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import delete, func, select
from sqlalchemy.orm import load_only

from auth import current_user
from database.db import engine
from database.forecast_db import TransactionForecast
from database.migrations.transaction_forecasts_v1 import upgrade
from services.forecast_series import ForecastSeries, Point, prepare
from services.sales_forecast import MODEL_LABELS, chronology, eligible_models, future_view
from transaction_analytics import dataset_lines
from transaction_datasets import dataset_session, dataset_view, require_dataset

router = APIRouter(prefix="/api/transactions/datasets", tags=["Sales forecasting"])
ENGINE_VERSION = "sales-v1"
_fit_slot = BoundedSemaphore(1)


class ForecastSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target: Literal["revenue", "transactions", "units"] = "revenue"
    horizon: Literal["7d", "30d", "90d", "4w", "1m"] = "7d"
    product: str | None = Field(default=None, min_length=1, max_length=65536)
    complete_history: StrictBool = False


class TrainSettings(ForecastSettings):
    method: Literal["auto", "naive", "mean", "linear", "forest", "xgboost"] = "auto"
    confirm: Literal[True]


@lru_cache(maxsize=1)
def ensure_forecast_schema():
    upgrade(engine)


def owned_source(dataset_id, owner):
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, owner)
        return dataset_view(dataset), dataset.content_sha256, dataset_lines(db, dataset)


def prepare_source(lines, settings):
    return prepare(lines, settings.target, settings.horizon, settings.product, settings.complete_history)


@router.post("/{dataset_id}/forecast-preview")
def preview_forecast(dataset_id: UUID, settings: ForecastSettings, user=Depends(current_user)):
    dataset, _, lines = owned_source(dataset_id, user["id"])
    series = prepare_source(lines, settings)
    return {
        "dataset": dataset, **series.view(), "products": lines.options["product"],
        "eligible_models": [{"id": method, "name": MODEL_LABELS[method]} for method in eligible_models(series)],
    }


VERSION_FIELDS = ("id", "dataset_id", "created_at", "engine_version", "source_sha256", "target",
                  "horizon", "product", "method", "artifact_sha256")


def version_view(row):
    return {field: getattr(row, field) for field in VERSION_FIELDS}


def restore_series(snapshot):
    points = tuple(Point(date.fromisoformat(row["date"]), Decimal(row["value"]) if row["value"] is not None else None,
                         row["coverage"]) for row in snapshot["history"])
    run = points[-snapshot["contiguous_periods"]:]
    return ForecastSeries(snapshot["grain"], snapshot["steps"], snapshot["currency"], points, run,
                          snapshot["reason"], tuple(snapshot["warnings"]))


def version_details(metadata, payload):
    target = metadata["target"]
    projection = future_view(payload["evaluation"], payload["model"], restore_series(payload["source"]), target)
    return {"version": metadata, "settings": payload["settings"], "source": payload["source"],
            "evaluation": payload["evaluation"], **projection}


def verified_artifact(row, dataset):
    if row.source_sha256 != dataset.content_sha256 or row.engine_version != ENGINE_VERSION or (
        hashlib.sha256(row.artifact_json.encode()).hexdigest() != row.artifact_sha256
    ):
        raise HTTPException(409, "This forecast version does not match its source or supported artifact format.")
    return version_view(row), json.loads(row.artifact_json)


@router.post("/{dataset_id}/forecasts", status_code=201)
def train_forecast(dataset_id: UUID, settings: TrainSettings, user=Depends(current_user)):
    metadata, source_sha256, lines = owned_source(dataset_id, user["id"])
    series = prepare_source(lines, settings)
    if not series.ready:
        raise HTTPException(422, series.view()["reason"])
    if settings.method != "auto" and settings.method not in eligible_models(series):
        raise HTTPException(422, "The requested model needs more historical training periods.")
    if not _fit_slot.acquire(blocking=False):
        raise HTTPException(429, "Forecast training is busy. Try again shortly.")
    try:
        model, evaluation = chronology(series, settings.target, settings.method)
    finally:
        _fit_slot.release()
    payload = {"settings": settings.model_dump(exclude={"confirm", "method"}),
               "source": series.view(), "evaluation": evaluation, "model": model}
    artifact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    values = dict(id=str(uuid4()), dataset_id=metadata["id"], created_at=datetime.now(timezone.utc).isoformat(),
                  engine_version=ENGINE_VERSION, source_sha256=source_sha256, target=settings.target,
                  horizon=settings.horizon, product=settings.product, method=evaluation["method"],
                  artifact_sha256=hashlib.sha256(artifact.encode()).hexdigest(), artifact_json=artifact)
    version = TransactionForecast(**values)
    result = version_details(version_view(version), payload)
    with dataset_session() as db:
        ensure_forecast_schema()
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        dataset = require_dataset(db, dataset_id, user["id"])
        if dataset.content_sha256 != source_sha256:
            raise HTTPException(409, "The source dataset changed while training. Run the forecast again.")
        db.add(version)
        db.commit()
    return result


@router.get("/{dataset_id}/forecasts")
def list_forecasts(dataset_id: UUID, user=Depends(current_user), offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=20)):
    with dataset_session() as db:
        ensure_forecast_schema()
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        scope = TransactionForecast.dataset_id == dataset.id
        total = db.scalar(select(func.count()).select_from(TransactionForecast).where(scope))
        rows = db.scalars(select(TransactionForecast).options(load_only(
            *(getattr(TransactionForecast, field) for field in VERSION_FIELDS))).where(scope)
            .order_by(TransactionForecast.created_at.desc(), TransactionForecast.id.desc())
            .offset(offset).limit(limit)).all()
        return {"items": [version_view(row) for row in rows], "total": total}


@router.get("/{dataset_id}/forecasts/{version_id}")
def load_forecast(dataset_id: UUID, version_id: UUID, user=Depends(current_user)):
    with dataset_session() as db:
        ensure_forecast_schema()
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        row = db.scalar(select(TransactionForecast).filter_by(id=str(version_id), dataset_id=dataset.id))
        if row is None:
            raise HTTPException(404, "Forecast version not found.")
        saved = verified_artifact(row, dataset)
    return version_details(*saved)


@router.post("/{dataset_id}/forecasts/{version_id}/delete")
def delete_forecast(dataset_id: UUID, version_id: UUID, user=Depends(current_user)):
    with dataset_session() as db:
        ensure_forecast_schema()
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        dataset = require_dataset(db, dataset_id, user["id"])
        deleted = db.execute(delete(TransactionForecast).filter_by(id=str(version_id), dataset_id=dataset.id)
                             .returning(TransactionForecast.id)).scalar_one_or_none()
        if deleted is None:
            raise HTTPException(404, "Forecast version not found.")
        db.commit()
    return {"deleted": True}
