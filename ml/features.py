"""One stateless financial transformation for training and inference."""
import numpy as np
import pandas as pd

RAW_FEATURES = ["revenue", "operating_expenses", "net_profit", "total_assets", "total_liabilities",
    "total_debt", "operating_cash_flow", "working_capital", "employee_count", "sales_growth_yoy",
    "inventory", "business_age", "ar_turnover"]
FEATURES = RAW_FEATURES + ["debt_to_equity", "debt_to_assets", "net_profit_margin", "operating_margin",
    "current_ratio", "cash_to_debt", "working_cap_to_assets", "revenue_per_employee", "altman_z_score"]
BOUNDS = {key: (-1e12, 1e12) for key in RAW_FEATURES}
BOUNDS.update({key: (0, 1e12) for key in ("revenue", "operating_expenses", "total_liabilities", "total_debt", "inventory")})
BOUNDS.update(total_assets=(0.01, 1e12), employee_count=(1, 10_000_000),
    sales_growth_yoy=(-100, 1000), business_age=(0.1, 200), ar_turnover=(0.1, 1000))


def validate_raw(frame: pd.DataFrame) -> pd.DataFrame:
    missing = set(RAW_FEATURES) - set(frame.columns)
    if missing:
        raise ValueError(f"Missing required columns: {', '.join(sorted(missing))}")
    data = frame[RAW_FEATURES].apply(pd.to_numeric, errors="raise").copy()
    if data.empty or not np.isfinite(data.to_numpy()).all():
        raise ValueError("Inputs must contain finite numbers; missing values are not silently filled.")
    for key, (low, high) in BOUNDS.items():
        if not data[key].between(low, high).all():
            raise ValueError(f"{key} must be between {low:g} and {high:g}.")
    if not (data.employee_count % 1 == 0).all():
        raise ValueError("employee_count must be an integer.")
    return data


def engineer_features(frame: pd.DataFrame) -> pd.DataFrame:
    data = validate_raw(frame)
    equity = np.maximum(data.total_assets - data.total_liabilities, 1000.0)
    assets = np.maximum(data.total_assets, 1000.0)
    revenue = np.maximum(data.revenue, 1.0)
    liabilities = np.maximum(data.total_liabilities, 1000.0)
    current_liabilities = np.maximum(data.total_liabilities * 0.45, 1000.0)
    data["debt_to_equity"] = data.total_debt / equity
    data["debt_to_assets"] = data.total_debt / assets
    data["net_profit_margin"] = data.net_profit / revenue
    data["operating_margin"] = (data.revenue - data.operating_expenses) / revenue
    data["current_ratio"] = np.clip((data.working_capital + current_liabilities) / current_liabilities, 0.1, 10)
    data["cash_to_debt"] = data.operating_cash_flow / np.maximum(data.total_debt, 1000.0)
    data["working_cap_to_assets"] = data.working_capital / assets
    data["revenue_per_employee"] = data.revenue / data.employee_count
    retained_proxy = np.clip(data.net_profit * np.minimum(data.business_age, 5) / assets, -1, 1)
    data["altman_z_score"] = (1.2 * data.working_cap_to_assets + 1.4 * retained_proxy
        + 3.3 * data.net_profit / assets + 0.6 * equity / liabilities + 0.999 * data.revenue / assets)
    return data[FEATURES]


def health_score(probability: float, z_proxy: float) -> tuple[int, str]:
    if not np.isfinite([probability, z_proxy]).all() or not 0 <= probability <= 1:
        raise ValueError("Invalid health-score inputs.")
    score = int(np.clip(round(100 * (1 - probability) + np.clip((z_proxy - 1.8) * 5, -15, 15)), 5, 98))
    status = "Healthy" if score >= 80 else "Stable" if score >= 60 else "Warning" if score >= 40 else "Critical"
    return score, status
