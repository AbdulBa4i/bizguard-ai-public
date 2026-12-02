import hashlib
import json
import re
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import lru_cache
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, StringConstraints, ValidationError
from sqlalchemy import delete, func, insert, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError
from typing import Annotated

from auth import current_user
from database.db import SessionLocal, engine
from database.insights_db import default_session_factory
from database.migrations.transaction_datasets_v1 import upgrade
from database.transaction_db import TransactionDataset, TransactionRecord
from services.insights_service import owned_business
from transaction_csv import TRANSACTION_COLUMNS, read_transaction_csv

router = APIRouter(prefix="/api/transactions/datasets", tags=["Transaction datasets"])
DATASET_METADATA_HEADER = "X-BizGuard-Dataset"


class DatasetImport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    business_id: uuid.UUID | None = None


@lru_cache(maxsize=1)
def ensure_schema():
    upgrade(engine)


@contextmanager
def dataset_session():
    try:
        ensure_schema()
        with SessionLocal() as db:
            yield db
    except (SQLAlchemyError, OSError):
        raise HTTPException(503, "Transaction dataset storage is unavailable. Try again.") from None


def dataset_view(row):
    return {
        "id": row.id, "name": row.name, "business_id": row.business_id or None,
        "business_name": row.business_name, "imported_at": row.imported_at,
        "record_count": row.record_count, "status": row.status,
    }


def require_dataset(db, dataset_id, owner_id):
    dataset = db.scalar(select(TransactionDataset).filter_by(id=str(dataset_id), owner_id=owner_id))
    if dataset is None:
        raise HTTPException(404, "Transaction dataset not found.")
    return dataset


def save_dataset(owner_id, metadata, data):
    positions = [data.columns.index(column) for column in TRANSACTION_COLUMNS]
    rows = [[row[position] for position in positions] for row in data.rows]
    digest = hashlib.sha256(json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    business_id = str(metadata.business_id) if metadata.business_id else ""
    with dataset_session() as db:
        business_name = None
        if business_id:
            try:
                factory = default_session_factory()
            except ValueError:
                raise HTTPException(503, "Business data is unavailable. Try again.") from None
            with factory() as insights:
                business_name = owned_business(insights, business_id, owner_id).name
        values = dict(id=str(uuid.uuid4()), owner_id=owner_id, business_id=business_id,
                      business_name=business_name, name=metadata.name, record_count=len(rows), status="ready",
                      imported_at=datetime.now(timezone.utc).isoformat(), content_sha256=digest)
        inserted = db.execute(sqlite_insert(TransactionDataset).values(**values).on_conflict_do_nothing(
            index_elements=["owner_id", "business_id", "content_sha256"],
        ).returning(TransactionDataset.id)).scalar_one_or_none()
        if inserted is None:
            raise HTTPException(409, "These transactions are already imported for this business or account.")
        db.execute(insert(TransactionRecord), [
            dict(zip(TRANSACTION_COLUMNS, row), dataset_id=inserted, position=index)
            for index, row in enumerate(rows)
        ])
        db.commit()
    return dataset_view(TransactionDataset(**values))


@router.post("", status_code=201, openapi_extra={
    "parameters": [{"name": DATASET_METADATA_HEADER, "in": "header", "required": True,
                    "schema": {"type": "string"}, "description": "URI-encoded JSON with name and optional business_id."}],
    "requestBody": {"required": True, "content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}},
})
async def import_dataset(request: Request, user=Depends(current_user)):
    encoded = request.headers.get(DATASET_METADATA_HEADER, "")
    try:
        if len(encoded) > 2048:
            raise ValueError
        metadata = DatasetImport.model_validate_json(unquote(encoded, errors="strict"))
        if re.search(r"[\x00-\x1f\x7f]", metadata.name):
            raise ValueError
    except (ValidationError, ValueError):
        raise HTTPException(422, "Enter a dataset name of 1–128 characters and select a valid business.") from None
    data = await read_transaction_csv(request)
    return await run_in_threadpool(save_dataset, user["id"], metadata, data)


@router.get("")
def list_datasets(user=Depends(current_user), offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=50)):
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN")
        owner = TransactionDataset.owner_id == user["id"]
        total = db.scalar(select(func.count()).select_from(TransactionDataset).where(owner))
        items = db.scalars(select(TransactionDataset).where(owner)
                           .order_by(TransactionDataset.imported_at.desc(), TransactionDataset.id.desc())
                           .offset(offset).limit(limit)).all()
        return {"items": [dataset_view(row) for row in items], "total": total}


@router.get("/{dataset_id}")
def view_dataset(dataset_id: uuid.UUID, user=Depends(current_user),
                 offset: int = Query(0, ge=0), limit: int = Query(25, ge=1, le=100)):
    with dataset_session() as db:
        db.connection().exec_driver_sql("BEGIN")
        dataset = require_dataset(db, dataset_id, user["id"])
        records = db.scalars(select(TransactionRecord).filter_by(dataset_id=dataset.id)
                             .order_by(TransactionRecord.position).offset(offset).limit(limit)).all()
        return {"dataset": dataset_view(dataset), "columns": TRANSACTION_COLUMNS,
                "rows": [[getattr(record, column) for column in TRANSACTION_COLUMNS] for record in records]}


@router.post("/{dataset_id}/delete")
def delete_dataset(dataset_id: uuid.UUID, user=Depends(current_user)):
    with dataset_session() as db:
        deleted = db.execute(delete(TransactionDataset).where(
            TransactionDataset.id == str(dataset_id), TransactionDataset.owner_id == user["id"],
        ).returning(TransactionDataset.id)).scalar_one_or_none()
        if deleted is None:
            raise HTTPException(404, "Transaction dataset not found.")
        db.commit()
    return {"deleted": True}
