from pydantic import BaseModel, Field, ConfigDict, model_validator
import pandas as pd
from ml.features import validate_raw
from typing import List, Dict, Optional, Any

class BusinessInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)

    @model_validator(mode="after")
    def validate_financial_inputs(self):
        validate_raw(pd.DataFrame([self.model_dump()]))
        return self

    company_name: str = Field(default="My Business Corp", min_length=1, max_length=128, description="Name of the company/business")
    industry: str = Field(default="General / SME", min_length=1, max_length=128, description="Business industry or sector")
    
    # Financial indicators
    revenue: float = Field(..., ge=0, description="Annual Gross Revenue")
    operating_expenses: float = Field(..., ge=0, description="Annual Operating Expenses (OPEX)")
    net_profit: float = Field(..., description="Annual Net Profit (can be negative for loss)")
    total_assets: float = Field(..., gt=0, description="Total Assets value")
    total_liabilities: float = Field(..., ge=0, description="Total Liabilities")
    total_debt: float = Field(..., ge=0, description="Total Outstanding Debt (loans, credit)")
    operating_cash_flow: float = Field(..., description="Cash Flow from Operations (can be negative)")
    working_capital: float = Field(..., description="Working Capital (Current Assets - Current Liabilities)")
    
    # Operational indicators
    employee_count: int = Field(..., ge=1, description="Total number of full-time employees")
    sales_growth_yoy: float = Field(..., description="Year-over-Year Revenue Growth Rate (%)")
    inventory: float = Field(..., ge=0, description="Inventory Value")
    business_age: float = Field(..., ge=0.1, description="Years in Operation")
    ar_turnover: float = Field(default=8.0, ge=0.1, description="Accounts Receivable Turnover")

class KeyRatio(BaseModel):
    name: str
    key: str
    value: float
    unit: str
    benchmark: str
    status: str # "healthy", "warning", "danger"
    interpretation: str

class ShapFactor(BaseModel):
    feature: str
    label: str
    shap_value: float
    feature_value: float
    direction: str # "increases_risk" or "reduces_risk"
    impact_magnitude: float # Absolute value for charting
    explanation: str

class Recommendation(BaseModel):
    id: str
    priority: str # "HIGH", "MEDIUM", "LOW"
    category: str # "Liquidity & Debt", "Cost Optimization", "Revenue & Growth", "Operational"
    title: str
    description: str
    actionable_steps: List[str]
    expected_impact: str
    matched_conditions: List[str] = Field(default_factory=list)

class AnalysisResult(BaseModel):
    id: str
    timestamp: str
    company_name: str
    industry: str
    
    # Core Model Predictions
    failure_probability: float # 0.0 - 1.0
    failure_probability_percent: float # 0 - 100%
    risk_level: str # "LOW RISK", "MODERATE RISK", "HIGH RISK"
    risk_color: str # "green", "yellow", "red"
    health_score: int # 0 - 100
    health_status: str # "Excellent", "Good", "Fragile", "Distressed", "Critical"
    
    # Computed Financial Ratios
    ratios: List[KeyRatio]
    
    # Explainable AI (SHAP) Output
    base_value: float
    shap_factors: List[ShapFactor]
    top_risk_drivers: List[ShapFactor]
    top_mitigating_factors: List[ShapFactor]
    
    # Preventive Decision Support
    recommendations: List[Recommendation]
    
    # Raw Inputs
    inputs: Dict[str, Any]
    model_version: str
    dataset_kind: str
    classification_threshold: float
    predicted_class: int
    model_sha256: str | None = None
    explanation_contract: str | None = None
    shap_output: str = "log_odds"
    raw_model_output: float
    shap_additivity_error: float
    warnings: List[str]

class ScenarioSimulationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    base_input: BusinessInput
    debt_change_percent: float = Field(default=0.0, ge=-100, le=100) # e.g. -20%
    expense_change_percent: float = Field(default=0.0, ge=-100, le=100) # e.g. -10%
    revenue_change_percent: float = Field(default=0.0, ge=-100, le=100) # e.g. +15%
    cash_injection: float = Field(default=0.0, ge=0, le=1e12) # e.g. $50,000

class ScenarioSimulationResponse(BaseModel):
    original_risk_percent: float
    simulated_risk_percent: float
    risk_reduction_percent: float
    original_health_score: int
    simulated_health_score: int
    health_score_gain: int
    simulated_ratios: List[KeyRatio]
    key_takeaways: List[str]

class PresetBusiness(BaseModel):
    id: str
    title: str
    subtitle: str
    tag: str
    description: str
    data: BusinessInput
