"""Private views of Tree SHAP snapshots already saved with each assessment."""
import json
import math
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import select

from auth import current_user
from database.db import AnalysisRecord, SessionLocal
from ml.features import FEATURES as DEMO_FEATURES
from ml.real_data import FEATURES as RESEARCH_FEATURES
from schemas.business import BusinessInput, ShapFactor
from schemas.research import ResearchInput

router = APIRouter(prefix="/api/explanations", tags=["explainability"])
Mode = Literal["demonstration", "research"]


class Snapshot(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str
    timestamp: str
    company_name: str
    model_version: str = Field(min_length=1, max_length=128)
    model_sha256: str | None = Field(None, pattern=r"^[a-f0-9]{64}$")
    explanation_contract: str | None = None
    failure_probability_percent: float = Field(ge=0, le=100)
    predicted_class: Literal[0, 1]
    base_value: float
    raw_model_output: float
    shap_output: Literal["log_odds", "raw_log_odds_before_calibration"]
    shap_factors: list[ShapFactor] = Field(min_length=1)
    inputs: dict = Field(min_length=1)
    calibration: dict | None = None
    mode: Mode = "demonstration"

    @model_validator(mode="after")
    def verify_evidence(self):
        datetime.fromisoformat(self.timestamp)
        factors = self.shap_factors
        if (len({factor.feature for factor in factors}) != len(factors)
                or any(not math.isfinite(value) for f in factors for value in (f.feature_value, f.shap_value))
                or not math.isclose(self.base_value + math.fsum(f.shap_value for f in factors),
                                    self.raw_model_output, abs_tol=1e-4, rel_tol=0)
                or (self.mode == "research") != (self.shap_output == "raw_log_odds_before_calibration")):
            raise ValueError("Stored explanation evidence is inconsistent")
        expected = None
        if self.explanation_contract == "synthetic-distress/engineered-22/tree-path/v1":
            expected = set(DEMO_FEATURES)
            BusinessInput.model_validate(self.inputs)
        elif self.explanation_contract == "uci-572/source-94/tree-path/v1":
            expected = set(RESEARCH_FEATURES) - {"Net Income Flag"}
            ResearchInput.model_validate(self.inputs)
        if expected is not None and {factor.feature for factor in factors} != expected:
            raise ValueError("Stored features do not match the explanation contract")
        return self


class Comparison(BaseModel):
    model_config = ConfigDict(extra="forbid")
    left_id: str = Field(min_length=1, max_length=64)
    right_id: str = Field(min_length=1, max_length=64)


def owned_assessments(owner_id):
    return select(AnalysisRecord).where(AnalysisRecord.owner_id == owner_id)


def decode_snapshot(record):
    try:
        result = Snapshot.model_validate_json(record.payload_json)
        if result.mode == record.mode and result.id == record.id:
            return result
    except (ValidationError, TypeError):
        pass
    raise HTTPException(409, "This assessment lacks a verified saved explanation. Run a new assessment to capture one.")


@router.get("/history")
def explanation_history(offset: int = Query(0, ge=0), limit: int = Query(15, ge=1, le=50),
                        user=Depends(current_user)):
    with SessionLocal() as db:
        records = db.scalars(owned_assessments(user["id"])
                             .order_by(AnalysisRecord.timestamp.desc(), AnalysisRecord.id)
                             .offset(offset).limit(limit + 1)).all()
        items = []
        for record in records[:limit]:
            try:
                payload = json.loads(record.payload_json)
                version = payload.get("model_version")
            except (TypeError, ValueError, AttributeError):
                version = None
            items.append({"id": record.id, "company_name": record.company_name, "mode": record.mode,
                          "model_version": version, "failure_probability_percent": record.failure_probability_percent,
                          "timestamp": record.timestamp})
    return {"items": items, "has_more": len(records) > limit}


@router.get("/history/{assessment_id}", response_model=Snapshot)
def explanation_detail(assessment_id: str, user=Depends(current_user)):
    with SessionLocal() as db:
        record = db.scalar(owned_assessments(user["id"]).where(AnalysisRecord.id == assessment_id))
        if record is None:
            raise HTTPException(404, "Assessment was not found.")
        return decode_snapshot(record)


@router.post("/compare")
def compare_explanations(data: Comparison, user=Depends(current_user)):
    with SessionLocal() as db:
        records = db.scalars(owned_assessments(user["id"])
                             .where(AnalysisRecord.id.in_((data.left_id, data.right_id)))).all()
        by_id = {record.id: record for record in records}
        if data.left_id not in by_id or data.right_id not in by_id:
            raise HTTPException(404, "Assessment was not found.")
        left, right = (decode_snapshot(by_id[key]) for key in (data.left_id, data.right_id))
    if left.id == right.id:
        raise HTTPException(409, "Choose two different assessments.")
    return compare_snapshots(left, right)


def compare_snapshots(left, right):
    a = {factor.feature: factor for factor in left.shap_factors}
    b = {factor.feature: factor for factor in right.shap_factors}
    if left.mode != right.mode or left.shap_output != right.shap_output or a.keys() != b.keys():
        raise HTTPException(409, "These assessments use different targets, SHAP scales, or model feature spaces.")
    if (left.explanation_contract and right.explanation_contract
            and left.explanation_contract != right.explanation_contract):
        raise HTTPException(409, "These assessments use different explanation methods or preprocessing.")
    same_inputs = all(a[feature].feature_value == b[feature].feature_value for feature in a)
    version_changed = left.model_version != right.model_version
    if version_changed and (not left.explanation_contract or not right.explanation_contract
                            or not left.model_sha256 or not right.model_sha256 or not same_inputs):
        raise HTTPException(409, "Comparing model versions requires verified artifacts, compatible explanation methods, and identical model inputs.")
    if left.model_sha256 and right.model_sha256 and version_changed != (left.model_sha256 != right.model_sha256):
        raise HTTPException(409, "The saved model versions and artifact fingerprints disagree.")
    features = sorted([
        {"feature": name, "label": a[name].label, "left_value": a[name].feature_value, "right_value": b[name].feature_value,
         "left_shap": a[name].shap_value, "right_shap": b[name].shap_value,
         "difference": b[name].shap_value - a[name].shap_value}
        for name in a
    ], key=lambda feature: (-abs(feature["difference"]), feature["feature"]))
    fields = {"id", "model_version", "failure_probability_percent", "predicted_class", "base_value", "raw_model_output"}
    return {"left": left.model_dump(include=fields), "right": right.model_dump(include=fields),
            "version_changed": version_changed, "same_inputs": same_inputs, "features": features}
