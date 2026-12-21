import uuid
from ml.features import engineer_features
import pandas as pd
from typing import List
from schemas.business import BusinessInput, KeyRatio, ShapFactor, Recommendation

def generate_recommendations(
    data: BusinessInput,
    failure_probability_percent: float,
    ratios: List[KeyRatio],
    shap_factors: List[ShapFactor]
) -> List[Recommendation]:
    recs: List[Recommendation] = []
    
    # Extract key ratios for conditions
    row = engineer_features(pd.DataFrame([data.model_dump()])).iloc[0]
    debt_to_equity = row.debt_to_equity
    profit_margin = row.net_profit_margin * 100
    current_ratio = row.current_ratio
    cash_to_debt = row.cash_to_debt * 100

    # 1. HIGH PRIORITY: Critical Debt / Leverage Exposure
    positive_leverage = next((factor for factor in shap_factors[:3]
                             if factor.feature == "debt_to_equity" and factor.direction == "increases_risk"), None)
    leverage_conditions = []
    if debt_to_equity > 2.2:
        leverage_conditions.append(f"Debt-to-equity proxy exceeded the 2.2× review guide (about {debt_to_equity:.6g}×).")
    if positive_leverage is not None:
        leverage_conditions.append(
            f"Debt-to-equity was a positive model contribution among the three largest absolute SHAP contributions "
            f"({positive_leverage.shap_value:+.6g} log-odds)."
        )
    if leverage_conditions:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="HIGH",
            category="Liquidity & Debt Restructuring",
            title="Review Debt Exposure and Restructuring Options",
            description="Verify actual equity, interest costs and maturities before assessing leverage risk.",
            matched_conditions=leverage_conditions,
            actionable_steps=[
                "Negotiate term extensions or lower interest covenants with principal lenders.",
                "Consolidate high-interest short-term credit facilities into long-term structured debt.",
                "Freeze non-essential debt-financed capital expenditures for the next 2 quarters.",
                "Prioritize debt amortization using surplus cash allocations before dividend payouts."
            ],
            expected_impact="lower financing burden; effect is not measured or guaranteed."
        ))
        
    # 2. HIGH PRIORITY: Negative Operating Cash Flow / Burn Rate
    cash_conditions = []
    if data.operating_cash_flow < 0:
        cash_conditions.append(f"Reported operating cash flow was negative ({data.operating_cash_flow:,} USD).")
    if data.total_debt > 0 and cash_to_debt < 10.0:
        cash_conditions.append(f"Cash flow to debt proxy was below 10% (about {cash_to_debt:.6g}%).")
    if cash_conditions:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="HIGH",
            category="Cash Flow & Working Capital",
            title="Implement Immediate Cash Preservation & Working Capital Turnaround",
            description="Review operating cash and near-term obligations. Positive cash flow can still be low relative to debt.",
            matched_conditions=cash_conditions,
            actionable_steps=[
                "Establish a rolling 13-week cash forecast to monitor weekly liquidity variance.",
                "Assess customer credit terms and early-payment discounts against collection benefits and margin costs.",
                "Renegotiate vendor payment cycles to preserve cash reserves.",
                "Audit recurring fixed vendor contracts and eliminate discretionary SaaS/overhead subscriptions."
            ],
            expected_impact="clearer liquidity planning; runway cannot be estimated from these inputs."
        ))
        
    # 3. HIGH PRIORITY: Negative or Depressed Profit Margins
    profit_conditions = []
    if data.net_profit < 0:
        profit_conditions.append(f"Reported net profit was negative ({data.net_profit:,} USD).")
    if data.revenue > 0 and profit_margin < 2.0:
        profit_conditions.append(f"Net profit margin was below 2% (about {profit_margin:.6g}%).")
    if profit_conditions:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="HIGH",
            category="Cost Optimization & Margin Protection",
            title="Execute Operating Expense Rationalization to Restore Profitability",
            description="Review costs, pricing, interest and tax effects to investigate weak profitability.",
            matched_conditions=profit_conditions,
            actionable_steps=[
                "Perform line-item OPEX variance audit to identify low-ROI expenditure categories.",
                "Review product/service profitability matrix and phase out loss-making SKUs.",
                "Implement strict approval thresholds for variable operational expenditures.",
                "Estimate feasible savings and assess service, staffing and delivery impacts before reducing expenses."
            ],
            expected_impact="better margin control; verify cost savings before acting."
        ))
        
    # 4. MEDIUM PRIORITY: Declining Top-Line Revenue / Stagnant Sales
    if data.sales_growth_yoy < 0:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="MEDIUM",
            category="Revenue & Customer Retention",
            title="Revitalize Top-Line Sales & Strengthen Client Retention",
            description="Review demand, pricing and retention. Churn was not measured.",
            matched_conditions=[f"Year-over-year revenue growth was negative ({data.sales_growth_yoy:g}%)."],
            actionable_steps=[
                "Collect customer retention and demand data to investigate declining sales; churn is not an input to this analysis.",
                "Focus sales pipeline on high-margin recurring client contracts over one-off sales.",
                "Re-align sales incentives toward account retention and gross margin contribution.",
                "Explore bundled pricing or cross-selling to existing client accounts."
            ],
            expected_impact="identify causes of declining revenue; recovery is not guaranteed."
        ))
        
    # 5. MEDIUM PRIORITY: Inventory Optimization
    if data.inventory > 0.25 * data.total_assets:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="MEDIUM",
            category="Operational & Supply Chain",
            title="Review Inventory Concentration and Working Capital",
            description="Investigate stock age, turnover and obsolescence before choosing an action.",
            matched_conditions=[f"Inventory exceeded 25% of total assets (about {100 * data.inventory / data.total_assets:.6g}%)."],
            actionable_steps=[
                "Classify inventory using ABC analysis to isolate dead stock and slow-moving items.",
                "Consider clearance only for verified stale stock after checking margins and replacement needs.",
                "Assess replenishment changes against demand variability and supply reliability.",
                "Estimate whether inventory changes can release working capital without disrupting operations."
            ],
            expected_impact="Possible release of working capital; costs and inventory demand must be checked."
        ))
        
    # 6. MEDIUM PRIORITY: Liquidity & Current Ratio Safeguards
    if current_ratio < 1.3:
        recs.append(Recommendation(
            id=str(uuid.uuid4()),
            priority="MEDIUM",
            category="Short-Term Liquidity",
            title="Strengthen Quick Liquidity & Current Asset Buffers",
            description="Obtain actual current assets and liabilities before drawing a liquidity conclusion.",
            matched_conditions=[f"Estimated current ratio was below the 1.3× review guide (about {current_ratio:.6g}×)."],
            actionable_steps=[
                "Secure an undrawn emergency line of credit before distress indicators worsen.",
                "Accelerate accounts receivable collection cycles.",
                "Avoid using short-term operational credit to finance long-term equipment purchases."
            ],
            expected_impact="stronger liquidity planning; the current ratio is an estimated proxy."
        ))
        
    # 7. LOW / STRATEGIC PRIORITY: Resilience & Efficiency
    recs.append(Recommendation(
        id=str(uuid.uuid4()),
        priority="LOW",
        category="Strategic Governance",
        title="Establish Continuous AI Financial Health Monitoring & Governance",
        matched_conditions=["Routine monitoring suggestion included for every assessment."],
        description="Track submitted financial records and model contributors over time; macroeconomic signals are not supplied to this model.",
        actionable_steps=[
            "Conduct quarterly financial ratio audits and review SHAP risk factor movements.",
            "Establish a risk committee dashboard to track monthly liquidity KPIs.",
            "Maintain conservative leverage ratios below 1.5x during growth cycles."
        ],
        expected_impact="track changes over time; this is a rule-based monitoring suggestion."
    ))
    
    # Sort: HIGH first, then MEDIUM, then LOW
    priority_order = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
    recs.sort(key=lambda x: priority_order.get(x.priority, 3))
    return recs
