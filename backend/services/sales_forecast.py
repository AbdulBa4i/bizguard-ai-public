"""Chronological model comparison and serializable transaction forecast estimators."""

from math import ceil, cos, pi, sin, sqrt
from statistics import fmean, quantiles

import numpy as np

from services.forecast_series import future_dates

MODEL_LABELS = {
    "naive": "Last value",
    "mean": "Trailing moving average",
    "linear": "Linear trend",
    "forest": "Random Forest",
    "xgboost": "XGBoost",
}
WINDOW = {"daily": 7, "weekly": 4, "monthly": 3}
CYCLE = {"daily": 7, "weekly": 52, "monthly": 12}


def eligible_models(series):
    candidates = ["naive", "mean", "linear"]
    if series.initial_size >= max(56, 2 * CYCLE[series.grain]):
        candidates.append("forest")
    if series.initial_size >= max(84, 2 * CYCLE[series.grain]):
        candidates.append("xgboost")
    return tuple(candidates) if series.ready else ()


def features(values, grain):
    width = WINDOW[grain]
    cycle = CYCLE[grain]
    phase = 2 * pi * (len(values) % cycle) / cycle
    return [values[-1], values[-width], fmean(values[-width:]), sin(phase), cos(phase)]


def fit(method, values, grain):
    if method == "naive":
        return {"level": values[-1]}
    if method == "mean":
        return {"level": fmean(values[-WINDOW[grain]:])}
    if method == "linear":
        from sklearn.linear_model import LinearRegression
        x = np.arange(len(values)).reshape(-1, 1)
        fitted = LinearRegression().fit(x, values)
        return {"slope": float(fitted.coef_[0]), "intercept": float(fitted.intercept_)}

    width = WINDOW[grain]
    x = np.asarray([features(values[:index], grain) for index in range(width, len(values))], dtype=np.float32)
    y = np.asarray(values[width:])
    if method == "forest":
        from sklearn.ensemble import RandomForestRegressor
        fitted = RandomForestRegressor(n_estimators=24, max_depth=4, min_samples_leaf=3,
                                      random_state=42, n_jobs=1).fit(x, y)
        return {"trees": [
            {
                "left": estimator.tree_.children_left.tolist(), "right": estimator.tree_.children_right.tolist(),
                "feature": estimator.tree_.feature.tolist(), "threshold": estimator.tree_.threshold.tolist(),
                "value": estimator.tree_.value[:, 0, 0].tolist(),
            }
            for estimator in fitted.estimators_
        ]}
    if method == "xgboost":
        from xgboost import XGBRegressor
        fitted = XGBRegressor(n_estimators=36, max_depth=3, learning_rate=0.1, tree_method="hist",
                              random_state=42, n_jobs=1).fit(x, y)
        return {"native_json": fitted.get_booster().save_raw(raw_format="json").decode("utf-8")}
    raise ValueError("Unknown forecast model")


def tree_predict(tree, row):
    node = 0
    while tree["left"][node] != -1:
        branch = "left" if float(row[tree["feature"][node]]) <= tree["threshold"][node] else "right"
        node = tree[branch][node]
    return tree["value"][node]


def predict(method, state, values, grain, steps, target):
    seen = list(values)
    if method == "xgboost":
        from xgboost import Booster
        booster = Booster(params={"nthread": 1}, model_file=bytearray(state["native_json"], "utf-8"))
    for _ in range(steps):
        if method in ("naive", "mean"):
            prediction = state["level"]
        elif method == "linear":
            prediction = state["intercept"] + state["slope"] * len(seen)
        elif method == "forest":
            row = np.asarray(features(seen, grain), dtype=np.float32)
            prediction = fmean(tree_predict(tree, row) for tree in state["trees"])
        elif method == "xgboost":
            row = np.asarray([features(seen, grain)], dtype=np.float32)
            prediction = float(booster.inplace_predict(row)[0])
        else:
            raise ValueError("Unknown forecast model")
        seen.append(max(0.0, prediction) if target == "transactions" else prediction)
    return seen[-steps:]


def error_metrics(pairs):
    errors = [predicted - actual for actual, predicted in pairs]
    percentages = [abs(predicted - actual) / actual for actual, predicted in pairs if actual > 0]
    return {
        "mae": fmean(map(abs, errors)),
        "rmse": sqrt(fmean(error * error for error in errors)),
        "mape": fmean(percentages) * 100 if percentages else None,
        "mape_count": len(percentages),
        "count": len(pairs),
    }


def chronology(series, target, requested):
    methods = eligible_models(series)
    if not methods or requested != "auto" and requested not in methods:
        raise ValueError("The selected model is unavailable for this history.")
    values = [float(point.value) for point in series.run]
    days = [point.start.isoformat() for point in series.run]
    steps = series.steps
    initial = series.initial_size
    validation_end = initial + steps * series.validation_origins

    def forecast_block(method, cut):
        prefix = values[:cut]
        fitted = fit(method, prefix, series.grain)
        return predict(method, fitted, prefix, series.grain, steps, target)

    scores = {}
    for method in methods:
        pairs = []
        for cut in range(initial, validation_end, steps):
            pairs.extend(zip(values[cut:cut + steps], forecast_block(method, cut)))
        scores[method] = error_metrics(pairs)
    recommended = min(methods, key=lambda method: scores[method]["mae"])
    chosen = recommended if requested == "auto" else requested

    holdout = []
    for cut in range(validation_end, len(values), steps):
        for lead, predicted in enumerate(forecast_block(chosen, cut), start=1):
            index = cut + lead - 1
            holdout.append({"date": days[index], "actual": values[index], "forecast": predicted,
                            "origin": days[cut - 1], "lead": lead})
    pairs = [(point["actual"], point["forecast"]) for point in holdout]
    errors = sorted(abs(actual - predicted) for actual, predicted in pairs)
    band_width = errors[ceil(0.8 * len(errors)) - 1] if len(errors) >= 20 else None
    q1, _, q3 = quantiles(values[:initial], n=4, method="inclusive")
    span = 3 * (q3 - q1)
    outliers = sum(value < q1 - span or value > q3 + span for value in values[:initial])
    state = fit(chosen, values, series.grain)
    return state, {
        "method": chosen, "recommended": recommended, "requested": requested,
        "comparison": [{"method": method, **scores[method]} for method in methods],
        "final_test": error_metrics(pairs), "holdout": holdout, "band_width": band_width,
        "initial_training_outliers": outliers,
        "split": {
            "train_start": days[0], "initial_train_end": days[initial - 1],
            "validation_start": days[initial], "validation_end": days[validation_end - 1],
            "holdout_start": days[validation_end], "holdout_end": days[-1],
            "initial_training_periods": initial,
            "validation_origins": series.validation_origins, "holdout_origins": series.holdout_origins,
        },
    }


def future_view(result, state, series, target):
    past = [float(point.value) for point in series.run]
    dates = future_dates(series.run[-1].start, series.grain, series.steps)
    prediction = predict(result["method"], state, past, series.grain, series.steps, target)
    band = result["band_width"]
    points = []
    for day, value in zip(dates, prediction):
        lower = None if band is None else value - band
        if lower is not None and target == "transactions":
            lower = max(0.0, lower)
        points.append({"date": day.isoformat(), "value": value, "lower": lower,
                       "upper": None if band is None else value + band})

    previous = sum(past[-series.steps:])
    total = sum(prediction)
    insights = [{
        "finding": "Projected change from the latest comparable period",
        "prior_start": series.run[-series.steps].start.isoformat(),
        "prior_end": series.run[-1].start.isoformat(),
        "forecast_start": dates[0].isoformat(), "forecast_end": dates[-1].isoformat(),
        "observed": previous, "projected": total,
        "percent": 100 * (total - previous) / previous if previous > 0 else None,
    }]
    if series.grain == "daily" and len(past) >= 56:
        segments = (series.run[-56:-28], series.run[-28:])
        means = [[fmean(float(point.value) for point in segment if point.start.weekday() == weekday)
                  for weekday in range(7)] for segment in segments]
        maxima = [max(range(7), key=averages.__getitem__) for averages in means]
        weekday = maxima[1]
        averages = [fmean(segment) for segment in means]
        projected = [value for day, value in zip(dates, prediction) if day.weekday() == weekday]
        if maxima[0] == weekday and all(mean > 0 and choices[weekday] >= 1.15 * mean
                                        for choices, mean in zip(means, averages)):
            insights.append({
                "finding": "Repeated weekday peak in the latest eight weeks",
                "prior_start": series.run[-56].start.isoformat(), "prior_end": series.run[-1].start.isoformat(),
                "forecast_start": dates[0].isoformat(), "forecast_end": dates[-1].isoformat(),
                "observed": fmean(group[weekday] for group in means), "projected": fmean(projected),
                "weekday": weekday, "percent": None,
            })
    return {"future": points, "forecast_total": total, "insights": insights}
