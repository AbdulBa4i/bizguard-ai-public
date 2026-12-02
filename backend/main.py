import os
import sys
import json
import logging
from pathlib import Path
from threading import BoundedSemaphore
from uuid import UUID
from urllib.parse import urlsplit
from fastapi import FastAPI, HTTPException, Depends, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from typing import List, Dict, Any

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
sys.path.insert(0, os.path.dirname(__file__))

from schemas.business import (
    BusinessInput, AnalysisResult, ScenarioSimulationRequest,
    ScenarioSimulationResponse, PresetBusiness
)
from services.ml_service import MLService
from database.db import save_analysis_record, get_recent_analyses
from auth import PRODUCTION, SESSION_ACCOUNT_HEADER, router as auth_router, current_user
from insights import router as insights_router
from transaction_csv import router as transaction_csv_router
from transaction_datasets import DATASET_METADATA_HEADER, router as transaction_datasets_router
from transaction_analytics import router as transaction_analytics_router
from transaction_forecasts import router as transaction_forecasts_router
from business_recommendations import router as business_recommendations_router
from schemas.research import ResearchInput
from services.real_ml_service import RealMLService
from ml.real_data import FEATURES as RESEARCH_FEATURES
from explanations import Mode, router as explanations_router
from services.explanation_service import global_explanation
from executive_reports import ReportSettings, report_evidence
from services.executive_pdf import render_report
from request_limits import ApiBodyLimit

app = FastAPI(
    title="BizGuard AI Backend API",
    description="AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.",
    version="2.0.0"
)

LOCAL_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174,http://127.0.0.1:8000,http://localhost:8000"


def allowed_origins(production, configured):
    origins = set(configured.split(",")) if configured else set()
    if production:
        origin = configured or ""
        parsed = urlsplit(origin)
        if (len(origins) != 1 or parsed.scheme != "https" or not parsed.hostname
                or parsed.username is not None or "*" in origin or any(c.isspace() for c in origin)
                or origin != f"https://{parsed.netloc}" or parsed.port == 443):
            raise RuntimeError("Production requires one exact public HTTPS origin in BIZGUARD_ALLOWED_ORIGINS.")
    elif not origins:
        origins = set(LOCAL_ORIGINS.split(","))
    if "*" in origins:
        raise RuntimeError("Credentialed CORS requires explicit origins.")
    return origins


ALLOWED_ORIGINS = allowed_origins(PRODUCTION, os.environ.get("BIZGUARD_ALLOWED_ORIGINS"))
app.add_middleware(ApiBodyLimit)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", SESSION_ACCOUNT_HEADER, DATASET_METADATA_HEADER],
)

app.include_router(auth_router)
app.include_router(insights_router)
app.include_router(transaction_csv_router)
app.include_router(transaction_datasets_router)
app.include_router(transaction_analytics_router)
app.include_router(transaction_forecasts_router)
app.include_router(business_recommendations_router)
app.include_router(explanations_router)

@app.middleware("http")
async def security_headers(request: Request, call_next):
    origins = request.headers.getlist("origin")
    unsafe = request.method not in {"GET", "HEAD", "OPTIONS"}
    if PRODUCTION and request.url.scheme != "https":
        response = JSONResponse(status_code=400, content={"detail": "HTTPS is required."})
    elif unsafe and (PRODUCTION or origins) and (len(origins) != 1 or origins[0] not in ALLOWED_ORIGINS):
        response = JSONResponse(status_code=403, content={"detail": "Request origin is not permitted."})
    else:
        try:
            response = await call_next(request)
        except Exception as exc:
            # Keep caller data, exception messages and traceback locals out of routine logs.
            route = getattr(request.scope.get("route"), "path", "<unmatched>")
            logging.error("Request failed (%s) on route %s", type(exc).__name__, route)
            response = JSONResponse(status_code=500, content={"detail": "The request could not be completed. Try again."})
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Cache-Control"] = "no-store"
    return response

@app.exception_handler(SQLAlchemyError)
async def database_failure(request: Request, exc):
    logging.error("Database operation failed (%s)", type(exc).__name__)
    return JSONResponse(status_code=503, content={"detail": "Database unavailable. The analysis was not saved; try again."})

@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc):
    if request.url.path.startswith("/api/auth/"):
        return JSONResponse(status_code=422, content={"detail": "Check the account fields and password requirements."})
    details = []
    for error in exc.errors():
        location = error["loc"]
        # Extra field names and nested mapping keys can carry submitted data.
        safe_location = location[:1] if error["type"] == "extra_forbidden" else location[:2]
        details.append({"loc": safe_location, "type": error["type"], "msg": error["msg"]})
    return JSONResponse(status_code=422, content={"detail": details})

ml_service = MLService()
real_service = RealMLService()

@app.get("/api/explanations/global/{mode}")
def cohort_explanation(mode: Mode, _user=Depends(current_user)):
    try:
        return global_explanation(mode, real_service if mode == "research" else ml_service)
    except (ValueError, OSError, RuntimeError, KeyError) as exc:
        logging.error("Held-out SHAP calculation failed (%s) for %s", type(exc).__name__, mode)
        raise HTTPException(503, "The verified held-out explanation is unavailable.") from None


_report_slot = BoundedSemaphore(1)


@app.post("/api/transactions/datasets/{dataset_id}/executive-report", response_class=Response,
          responses={200: {"content": {"application/pdf": {}}}})
def export_executive_report(dataset_id: UUID, selection: ReportSettings, user=Depends(current_user)):
    if not _report_slot.acquire(blocking=False):
        raise HTTPException(429, "Executive report generation is busy. Try again shortly.",
                            headers={"Retry-After": "2"})
    try:
        data = report_evidence(dataset_id, selection, user["id"])
        shap = data["explanation"]
        cohort = None
        if "explainability" in selection.sections and shap:
            service = real_service if shap.mode == "research" else ml_service
            version = service.metadata.get("model_version")
            fingerprint = service.metadata.get("model_sha256", "")
            if shap.model_version == version and (shap.model_sha256 == fingerprint
                    or (shap.model_sha256 is None and version == fingerprint[:12])):
                try:
                    cohort = global_explanation(shap.mode, service)
                except (ValueError, OSError, RuntimeError, KeyError) as exc:
                    logging.error("Executive report cohort unavailable (%s)", type(exc).__name__)
        pdf = render_report(data, selection.sections, cohort)
        return Response(pdf, media_type="application/pdf",
                        headers={"Content-Disposition": 'attachment; filename="bizguard-executive-report.pdf"'})
    finally:
        _report_slot.release()


def ensure_research():
    if real_service.model is None or real_service.explainer is None:
        raise HTTPException(503, 'Research model unavailable. Contact the application operator.')

@app.get('/api/research/schema')
def research_schema():
    ensure_research()
    return {'mode':'research', 'dataset':real_service.metadata['dataset'],
            'features':RESEARCH_FEATURES,'ranges':real_service.metadata['training_ranges'],
            'dropped_constants':real_service.metadata['dropped_constants'],'examples':real_service.examples}

@app.get('/api/research/health')
def research_health():
    return {'mode':'research', 'model_loaded':real_service.model is not None,
            'explainer_loaded':real_service.explainer is not None,
            'model_version':real_service.metadata.get('model_version')}

@app.get('/api/research/metrics')
def research_metrics():
    ensure_research()
    return real_service.metrics

@app.get('/api/research/demo/{record_id}')
def research_demo(record_id: str):
    ensure_research()
    example = next((e for e in real_service.examples if e['id'] == record_id), None)
    if example is None:
        raise HTTPException(404, 'Published training record not found.')
    return real_service.analyze(ResearchInput(mode='research',record_name=example['title'],features=example['data']))

@app.post('/api/research/predict')
def research_predict(data: ResearchInput, user=Depends(current_user)):
    ensure_research()
    result = real_service.analyze(data)
    save_analysis_record(result,user['id'],mode='research')
    return result

@app.get('/api/research/history')
def research_history(user=Depends(current_user)):
    return get_recent_analyses(user['id'],limit=15,mode='research')

def ensure_model():
    if ml_service.model is None or ml_service.explainer is None:
        raise HTTPException(503, "Model unavailable. Train or restore verified model artifacts before predicting.")


PRESET_BUSINESSES: List[PresetBusiness] = [
    PresetBusiness(
        id="preset_distressed_sme",
        title="Distressed Retailer (Critical Debt)",
        subtitle="High debt load, negative cash flow, falling sales",
        tag="SYNTHETIC EXAMPLE",
        description="A traditional mid-size retailer struggling with high leverage, excess inventory carrying costs, and declining revenue growth.",
        data=BusinessInput(
            company_name="Apex Retail Solutions Ltd.",
            industry="Retail & Distribution",
            revenue=4200000.0,
            operating_expenses=4550000.0,
            net_profit=-350000.0,
            total_assets=3800000.0,
            total_liabilities=3200000.0,
            total_debt=2600000.0,
            operating_cash_flow=-180000.0,
            working_capital=-120000.0,
            employee_count=48,
            sales_growth_yoy=-14.5,
            inventory=1450000.0,
            business_age=6.5,
            ar_turnover=5.2
        )
    ),
    PresetBusiness(
        id="preset_thriving_tech",
        title="Scaling Tech Enterprise (High Growth)",
        subtitle="Strong revenue growth, healthy margins, robust cash",
        tag="SYNTHETIC EXAMPLE",
        description="A B2B SaaS software provider with robust organic cash generation, low leverage, and accelerating recurring revenue.",
        data=BusinessInput(
            company_name="CloudMatrix Software Corp.",
            industry="B2B Software / SaaS",
            revenue=14800000.0,
            operating_expenses=11200000.0,
            net_profit=3600000.0,
            total_assets=18500000.0,
            total_liabilities=4200000.0,
            total_debt=1800000.0,
            operating_cash_flow=3900000.0,
            working_capital=6800000.0,
            employee_count=85,
            sales_growth_yoy=28.4,
            inventory=80000.0,
            business_age=5.0,
            ar_turnover=11.5
        )
    ),
    PresetBusiness(
        id="preset_stable_mfg",
        title="Established Manufacturer (Moderate)",
        subtitle="Moderate leverage, stable profits, slow growth",
        tag="SYNTHETIC EXAMPLE",
        description="A traditional precision tooling manufacturer with good tangible assets but tight working capital margins.",
        data=BusinessInput(
            company_name="Precision Industrial Works",
            industry="Manufacturing & Engineering",
            revenue=8500000.0,
            operating_expenses=7900000.0,
            net_profit=600000.0,
            total_assets=9200000.0,
            total_liabilities=5600000.0,
            total_debt=3400000.0,
            operating_cash_flow=520000.0,
            working_capital=850000.0,
            employee_count=92,
            sales_growth_yoy=2.1,
            inventory=2100000.0,
            business_age=14.0,
            ar_turnover=6.8
        )
    )
]

@app.get("/api/health")
def get_health():
    ready = ml_service.model is not None and ml_service.explainer is not None
    return {"status": "healthy" if ready else "unavailable", "model_architecture": "XGBoost",
            "model_loaded": ml_service.model is not None, "explainer_loaded": ml_service.explainer is not None,
            "feature_count": len(ml_service.feature_names), "model_version": ml_service.metadata.get("model_version"),
            "dataset": ml_service.metadata.get("dataset")}

@app.post("/api/predict", response_model=AnalysisResult)
def predict_business_health(data: BusinessInput, user=Depends(current_user)):
    ensure_model()
    result = ml_service.analyze(data)
    save_analysis_record(result.model_dump(), user["id"])
    return result

@app.post("/api/simulate", response_model=ScenarioSimulationResponse)
def simulate_scenario(req: ScenarioSimulationRequest, user=Depends(current_user)):
    ensure_model()
    try:
        return ml_service.simulate_scenario(req)
    except ValidationError:
        raise HTTPException(422, "Scenario produces values outside supported input ranges. Reduce the adjustments.") from None

@app.get("/api/presets", response_model=List[PresetBusiness])
def get_preset_businesses():
    return PRESET_BUSINESSES

@app.get("/api/demo/{preset_id}", response_model=AnalysisResult)
def demo(preset_id: str):
    ensure_model()
    preset = next((p for p in PRESET_BUSINESSES if p.id == preset_id), None)
    if preset is None:
        raise HTTPException(404, "Sample profile not found.")
    return ml_service.analyze(preset.data)

@app.post("/api/demo/{preset_id}/simulate", response_model=ScenarioSimulationResponse)
def demo_simulation(preset_id: str, req: ScenarioSimulationRequest):
    preset = next((p for p in PRESET_BUSINESSES if p.id == preset_id), None)
    if preset is None or req.base_input != preset.data:
        raise HTTPException(403, "Guest simulations are limited to the published sample profiles.")
    ensure_model()
    try:
        return ml_service.simulate_scenario(req)
    except ValidationError:
        raise HTTPException(422, "Scenario produces unsupported values. Reduce the adjustments.") from None

@app.get("/api/history")
def get_history(user=Depends(current_user)):
    return get_recent_analyses(user["id"], limit=15)

@app.get("/api/model/metrics")
def get_model_metrics():
    ensure_model()
    return ml_service.metrics

DIST = Path(__file__).resolve().parents[1] / "frontend/dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

@app.get("/")
def read_root():
    if (DIST / "index.html").is_file():
        return FileResponse(DIST / "index.html")
    return {"system": "BizGuard AI", "frontend": "Run Vite or build frontend/dist", "health": "/api/health"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000, proxy_headers=False)
