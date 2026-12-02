"""Read KPIs for one dataset owned by the signed-in account."""

from collections import OrderedDict
from datetime import date
from threading import Lock
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from auth import current_user
from database.transaction_db import TransactionRecord
from services.transaction_analytics import normalize_records, summarize
from transaction_csv import TRANSACTION_COLUMNS
from transaction_datasets import dataset_session, dataset_view, require_dataset

router = APIRouter(prefix="/api/transactions/datasets", tags=["Transaction analytics"])
# shortcut: the upload is capped at 64 KiB. Use indexed normalized data if the upload cap expands.
_cache = OrderedDict()
_cache_lock = Lock()
_CACHE_SIZE = 16


def dataset_lines(db, dataset):
    key = (dataset.owner_id, dataset.id, dataset.content_sha256)
    with _cache_lock:
        cached = _cache.get(key)
        if cached is not None:
            _cache.move_to_end(key)
            return cached
    columns = [getattr(TransactionRecord, name) for name in TRANSACTION_COLUMNS]
    rows = db.execute(select(*columns).filter_by(dataset_id=dataset.id).order_by(TransactionRecord.position))
    normalized = normalize_records(rows)
    with _cache_lock:
        _cache[key] = normalized
        if len(_cache) > _CACHE_SIZE:
            _cache.popitem(last=False)
    return normalized


class AnalyticsFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: date | None = None
    end: date | None = None
    product: str | None = None
    category: str | None = None
    region: str | None = None


@router.post("/{dataset_id}/analytics")
def dataset_analytics(dataset_id: UUID, filters: AnalyticsFilters, user=Depends(current_user)):
    if filters.start and filters.end and filters.end < filters.start:
        raise HTTPException(422, "End date must be on or after the start date.")
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        metadata = dataset_view(dataset)
        lines = dataset_lines(db, dataset)
    return {"dataset": metadata, **summarize(lines, **filters.model_dump())}
