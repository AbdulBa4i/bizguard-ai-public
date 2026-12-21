import os
import json
import hashlib
import logging
from pathlib import Path
from xgboost import XGBClassifier
import shap
from ml.features import engineer_features, FEATURES, health_score
import numpy as np
import pandas as pd
from datetime import datetime, timezone
import uuid
from typing import Dict, Any, List, Tuple

from schemas.business import (
    BusinessInput, AnalysisResult, KeyRatio, ShapFactor,
    ScenarioSimulationRequest, ScenarioSimulationResponse
)

FEATURE_LABELS = {
    "altman_z_score": "Altman-style Model Proxy",
    "debt_to_equity": "Debt-to-Equity Leverage",
    "debt_to_assets": "Debt-to-Assets Ratio",
    "cash_to_debt": "Operating Cash-to-Debt Coverage",
    "operating_cash_flow": "Operating Cash Flow",
    "operating_margin": "Operating Profit Margin",
    "net_profit_margin": "Net Profit Margin",
    "net_profit": "Annual Net Profit / Loss",
    "sales_growth_yoy": "YoY Sales / Revenue Growth",
    "working_capital": "Net Working Capital",
    "working_cap_to_assets": "Working Capital to Assets",
    "revenue": "Gross Annual Revenue",
    "operating_expenses": "Operating Expenses (OPEX)",
    "total_debt": "Total Outstanding Debt",
    "total_assets": "Total Asset Base",
    "total_liabilities": "Total Liabilities",
    "business_age": "Business Operating Age",
    "employee_count": "Employee Headcount",
    "revenue_per_employee": "Revenue per Employee",
    "inventory": "Inventory Valuation",
    "ar_turnover": "A/R Turnover Velocity"
}

class MLService:
    def __init__(self):
        self.model = None
        self.explainer = None
        self.feature_names = []
        self.metrics = {}
        self._load_artifacts()

    def _load_artifacts(self):
        saved = Path(os.environ.get("BIZGUARD_MODEL_DIR", str(Path(__file__).resolve().parents[2] / "ml/saved_models")))
        try:
            self.metadata = json.loads((saved / "metadata.json").read_text())
            model_path = saved / "xgboost_bizguard_model.json"
            if hashlib.sha256(model_path.read_bytes()).hexdigest() != self.metadata["model_sha256"]:
                raise ValueError("Model integrity mismatch")
            if self.metadata["feature_names"] != FEATURES:
                raise ValueError("Feature schema mismatch")
            model = XGBClassifier()
            model.load_model(model_path)
            metrics = json.loads((saved / "evaluation_metrics.json").read_text())
            if metrics["model_version"] != self.metadata["model_version"]:
                raise ValueError("Evaluation version mismatch")
            explainer = shap.TreeExplainer(model, feature_perturbation="tree_path_dependent", model_output="raw")
            self.model, self.explainer, self.feature_names, self.metrics = model, explainer, FEATURES, metrics
        except Exception:
            self.model = self.explainer = None
            self.feature_names, self.metrics, self.metadata = [], {}, {}
            logging.exception("Model initialization failed; prediction is unavailable")

    def _engineer_row(self, data: BusinessInput) -> pd.DataFrame:
        return engineer_features(pd.DataFrame([data.model_dump()]))

    def compute_ratios(self, data: BusinessInput) -> List[KeyRatio]:
        row = self._engineer_row(data).iloc[0]
        d_e = row.debt_to_equity
        npm = row.net_profit_margin * 100
        op_margin = row.operating_margin * 100
        cr = row.current_ratio
        cash_coverage = row.cash_to_debt * 100
        rev_per_emp = row.revenue_per_employee
        z = row.altman_z_score

        ratios = [
            KeyRatio(
                name="Altman Z-Score Proxy",
                key="altman_z",
                value=round(float(z), 2),
                unit="pts",
                benchmark="> 2.6 (project guide)",
                status="healthy" if z > 2.6 else ("warning" if z > 1.2 else "danger"),
                interpretation="Project proxy: net profit substitutes for EBIT; age-adjusted profit substitutes for retained earnings. Not the official Altman score."
            ),
            KeyRatio(
                name="Debt-to-Equity Model Proxy",
                key="debt_to_equity",
                value=round(float(d_e), 2),
                unit="x",
                benchmark="< 1.5x",
                status="healthy" if d_e < 1.5 else ("warning" if d_e < 2.5 else "danger"),
                interpretation="Model proxy uses max(assets - liabilities, $1,000); undefined or negative equity needs separate review."
            ),
            KeyRatio(
                name="Net Profit Margin",
                key="net_profit_margin",
                value=round(float(npm), 1),
                unit="%",
                benchmark="≥ 8.0%",
                status="healthy" if npm >= 8.0 else ("warning" if npm >= 0 else "danger"),
                interpretation="Reported net profit divided by revenue, with a USD 1 revenue floor in the model. At zero revenue, a financial margin is unavailable."
            ),
            KeyRatio(
                name="Operating Margin",
                key="operating_margin",
                value=round(float(op_margin), 1),
                unit="%",
                benchmark="≥ 12.0%",
                status="healthy" if op_margin >= 12.0 else ("warning" if op_margin >= 0 else "danger"),
                interpretation="Revenue less supplied operating expenses, divided by revenue floored at USD 1. At zero revenue, a financial margin is unavailable."
            ),
            KeyRatio(
                name="Estimated Current Ratio",
                key="current_ratio",
                value=round(float(cr), 2),
                unit="x",
                benchmark="≥ 1.4x (status); 1.5x–3.0x (illustrative guide)",
                status="healthy" if cr >= 1.4 else ("warning" if cr >= 1.0 else "danger"),
                interpretation="Proxy assumes current liabilities are 45% of total liabilities (floor $1,000); clipped to 0.1–10. Not measured liquidity. Status is healthy at ≥1.4x; recommendation review triggers separately below 1.3x; the 1.5x–3.0x interval is illustrative."
            ),
            KeyRatio(
                name="Cash Flow to Debt",
                key="cash_to_debt",
                value=round(float(cash_coverage), 1),
                unit="%",
                benchmark="≥ 20%",
                status="healthy" if cash_coverage >= 20.0 else ("warning" if cash_coverage >= 5.0 else "danger"),
                interpretation="Model coverage proxy divides cash flow by debt floored at $1,000; zero debt does not imply measured repayment coverage."
            ),
            KeyRatio(
                name="Revenue per Employee",
                key="rev_per_emp",
                value=round(float(rev_per_emp), 0),
                unit="$",
                benchmark="≥ $80,000",
                status="healthy" if rev_per_emp >= 80000 else ("warning" if rev_per_emp >= 40000 else "danger"),
                interpretation="Human capital operational productivity indicator."
            )
        ]
        return ratios

    def analyze(self, data: BusinessInput) -> AnalysisResult:
        if self.model is None or self.explainer is None:
            raise RuntimeError("Model unavailable")
        row = self._engineer_row(data)
        probability = float(self.model.predict_proba(row)[0, 1])
        raw_output = float(self.model.predict(row, output_margin=True)[0])
        explanation = self.explainer(row)
        values = explanation.values[0]
        base_value = float(explanation.base_values[0])
        error = abs(base_value + float(values.sum()) - raw_output)
        if error > 1e-4:
            raise RuntimeError("Explanation does not match model prediction")
        factors = []
        for key, contribution in zip(FEATURES, values):
            value = float(row[key].iloc[0])
            contribution = float(contribution)
            label = FEATURE_LABELS.get(key, key.replace("_", " ").title())
            direction = "increases_risk" if contribution > 0 else "reduces_risk"
            verb = "increased" if contribution > 0 else "reduced" if contribution < 0 else "did not change"
            factors.append(ShapFactor(feature=key, label=label, shap_value=contribution,
                feature_value=value, direction=direction, impact_magnitude=abs(contribution),
                explanation=f"{label} ({value:,.3g}) {verb} this model's risk output relative to its baseline. Contribution: {contribution:+.3f} log-odds. This is an association, not a causal effect."))
        factors.sort(key=lambda factor: -factor.impact_magnitude)
        percent = round(probability * 100, 1)
        level, color = ("LOW RISK", "green") if probability <= 0.3 else ("MODERATE RISK", "yellow") if probability <= 0.6 else ("HIGH RISK", "red")
        score, status = health_score(probability, float(row.altman_z_score.iloc[0]))
        ratios = self.compute_ratios(data)
        from services.recommendation_engine import generate_recommendations
        warnings = ["Synthetic demonstration model; scores are not validated real-world failure probabilities.",
                    "No prediction horizon or probability calibration has been established.",
                    "Risk bands, ratio guide values, health score and recommendations are project rules, not official ratings."]
        outside = [key for key, limits in self.metadata["training_ranges"].items()
                   if not limits["min"] <= getattr(data, key) <= limits["max"]]
        if outside:
            warnings.append("Outside the observed training ranges: " + ", ".join(outside))
        if data.revenue == 0 or data.total_debt == 0 or data.total_assets <= data.total_liabilities:
            warnings.append("Zero denominators or nonpositive equity: model floors are applied. Treat financial ratios as proxies.")
        return AnalysisResult(id=str(uuid.uuid4()), timestamp=datetime.now(timezone.utc).isoformat(),
            company_name=data.company_name, industry=data.industry, failure_probability=probability,
            failure_probability_percent=percent, risk_level=level, risk_color=color,
            health_score=score, health_status=status, ratios=ratios, base_value=base_value,
            shap_factors=factors, top_risk_drivers=[f for f in factors if f.shap_value > 0][:5],
            top_mitigating_factors=[f for f in factors if f.shap_value < 0][:5],
            recommendations=generate_recommendations(data, percent, ratios, factors), inputs=data.model_dump(),
            model_version=self.metadata["model_version"], model_sha256=self.metadata["model_sha256"],
            explanation_contract="synthetic-distress/engineered-22/tree-path/v1", dataset_kind="synthetic demonstration",
            classification_threshold=self.metadata["threshold"], predicted_class=int(probability >= self.metadata["threshold"]),
            raw_model_output=raw_output, shap_additivity_error=error, warnings=warnings)

    def simulate_scenario(self, req: ScenarioSimulationRequest) -> ScenarioSimulationResponse:
        base = req.base_input
        orig_res = self.analyze(base)
        
        # Apply simulated adjustments
        new_debt = max(base.total_debt * (1.0 + req.debt_change_percent / 100.0), 0.0)
        new_opex = max(base.operating_expenses * (1.0 + req.expense_change_percent / 100.0), 0.0)
        new_rev = max(base.revenue * (1.0 + req.revenue_change_percent / 100.0), 0.0)
        
        profit_delta = (new_rev - base.revenue) - (new_opex - base.operating_expenses)
        new_profit = base.net_profit + profit_delta
        new_cash_flow = base.operating_cash_flow + profit_delta * 0.8 + req.cash_injection
        new_working_cap = base.working_capital + profit_delta * 0.5 + req.cash_injection
        new_liab = max(base.total_liabilities - (base.total_debt - new_debt), 0.0)
        new_assets = base.total_assets + req.cash_injection
        
        sim_input = BusinessInput(
            company_name=base.company_name,
            industry=base.industry,
            revenue=new_rev,
            operating_expenses=new_opex,
            net_profit=new_profit,
            total_assets=new_assets,
            total_liabilities=new_liab,
            total_debt=new_debt,
            operating_cash_flow=new_cash_flow,
            working_capital=new_working_cap,
            employee_count=base.employee_count,
            sales_growth_yoy=base.sales_growth_yoy + (req.revenue_change_percent * 0.5),
            inventory=base.inventory,
            business_age=base.business_age,
            ar_turnover=base.ar_turnover
        )
        
        sim_res = self.analyze(sim_input)
        
        risk_reduction = round(orig_res.failure_probability_percent - sim_res.failure_probability_percent, 1)
        health_gain = sim_res.health_score - orig_res.health_score
        
        takeaways = [
            "Sensitivity exercise only. Revenue and expense changes adjust reported profit dollar for dollar. "
            "The model applies 80% of that profit change to operating cash flow and 50% to working capital.",
        ]
        if req.debt_change_percent:
            takeaways.append("The simulated change in debt also changes total liabilities, with liabilities floored at zero. Repayment funding is outside the scenario.")
        if req.expense_change_percent:
            if new_rev > 0:
                takeaways.append(f"Adjusted net profit margin is {100 * new_profit / new_rev:.1f}% of adjusted revenue.")
            else:
                takeaways.append("Adjusted net profit margin is unavailable at zero revenue.")
        if req.revenue_change_percent:
            takeaways.append(f"The scenario also shifts year-over-year sales growth by {req.revenue_change_percent * 0.5:+g} percentage points.")
        if req.cash_injection > 0:
            takeaways.append("The hypothetical cash injection increases assets, working capital and the operating cash flow input by the same amount. "
                             "This is a modeling assumption. The financing source and cash-flow classification require separate review.")

        return ScenarioSimulationResponse(
            original_risk_percent=orig_res.failure_probability_percent,
            simulated_risk_percent=sim_res.failure_probability_percent,
            risk_reduction_percent=risk_reduction,
            original_health_score=orig_res.health_score,
            simulated_health_score=sim_res.health_score,
            health_score_gain=health_gain,
            simulated_ratios=sim_res.ratios,
            key_takeaways=takeaways
        )
