"""Parse transaction records for an authenticated, temporary preview."""

import csv
import io
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from auth import current_user

router = APIRouter(prefix="/api/transactions")
MAX_CSV_BYTES = 64 * 1024
TRANSACTION_COLUMNS = (
    "transaction_id", "date", "product", "category", "quantity", "unit_price", "revenue", "region",
)


class TransactionCsv(BaseModel):
    columns: list[str]
    rows: list[list[str]]


def parse_transaction_csv(content: bytes | bytearray) -> TransactionCsv:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(422, "The file could not be read as UTF-8 CSV. Save it as UTF-8 and try again.") from None
    if not text.strip():
        raise HTTPException(422, "The CSV file is empty.")
    if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", text):
        raise HTTPException(422, "The CSV contains invalid control characters.")

    reader = csv.reader(io.StringIO(text.rstrip("\r\n"), newline=""), strict=True)
    try:
        columns = [re.sub(r"\s+", "_", cell.strip().lower()) for cell in next(reader)]
        if len(set(columns)) != len(columns):
            raise HTTPException(422, "Row 1: transaction column names must be unique.")
        if set(columns) - set(TRANSACTION_COLUMNS):
            raise HTTPException(422, "Row 1: unsupported transaction column. Use the transaction CSV template.")
        missing = [name for name in TRANSACTION_COLUMNS if name not in columns]
        if missing:
            raise HTTPException(422, f"Row 1: missing required columns: {', '.join(missing)}.")

        rows = []
        for number, row in enumerate(reader, start=2):
            if len(row) != len(columns):
                raise HTTPException(422, f"Record {number}: expected {len(columns)} cells, found {len(row)}.")
            for name, value in zip(columns, row):
                if not value.strip():
                    raise HTTPException(422, f"Record {number} ({name}): enter a value.")
            rows.append(row)
    except csv.Error:
        line = max(1, reader.line_num)
        raise HTTPException(422, f"Malformed CSV near line {line}. Check commas and closing quotes.") from None
    if not rows:
        raise HTTPException(422, "Add at least one transaction record below the header.")
    return TransactionCsv(columns=columns, rows=rows)


@router.post("/csv-preview", openapi_extra={
    "requestBody": {"required": True, "content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}},
})
async def preview_transaction_csv(request: Request, _user=Depends(current_user)) -> TransactionCsv:
    return await read_transaction_csv(request)


async def read_transaction_csv(request: Request) -> TransactionCsv:
    media_type = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if media_type != "text/csv":
        raise HTTPException(415, "Send the file as text/csv.")
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_CSV_BYTES:
            raise HTTPException(413, "Choose a CSV file of 64 KiB or less.")
        content.extend(chunk)
    return parse_transaction_csv(content)
