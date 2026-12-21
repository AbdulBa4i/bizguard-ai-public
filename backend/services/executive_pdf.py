"""A paginated executive report rendered with the existing Matplotlib dependency."""
from datetime import date
from functools import lru_cache
from decimal import Decimal
from io import BytesIO
from math import fsum
from pathlib import Path
from threading import Lock
from unicodedata import category, combining

from matplotlib import rc_context
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.figure import Figure
from matplotlib.font_manager import FontProperties, fontManager
from matplotlib.patches import Rectangle
from matplotlib.textpath import TextToPath
from matplotlib.ticker import MaxNLocator, StrMethodFormatter

from services.sales_forecast import MODEL_LABELS
from services.forecast_series import period_end_text

W, H = 595, 842
LEFT, RIGHT, BOTTOM = 51, 544, 773
INK, MUTED, TEAL, PALE, LINE = "#142d35", "#455c62", "#007265", "#eef6f3", "#d1dfdc"
PAPER, WHITE, RED = "#fcfdfc", "#ffffff", "#ad432f"
SHEET = "#0e2d35"
TARGETS = {"revenue": "Revenue", "transactions": "Transaction volume", "units": "Product demand (net units)"}
_render_lock = Lock()
_FONT_DIR = Path(__file__).resolve().parents[1] / "assets/pdf-fonts"


@lru_cache(maxsize=1)
def report_font_families():
    families = ["DejaVu Sans"]
    for script in ("Devanagari", "Bengali", "Tamil"):
        font = _FONT_DIR / f"NotoSans{script}.ttf"
        fontManager.addfont(font)
        families.append(f"Noto Sans {script}")
    return families


def report_font(value, size, bold):
    indic = any("\u0900" <= char <= "\u09ff" or "\u0b80" <= char <= "\u0bff" for char in str(value))
    return FontProperties(size=size, family=report_font_families() if indic else ["DejaVu Sans"],
                          weight="bold" if bold and not indic else "normal")


def label_clusters(word):
    # Keep combining marks and Indic conjuncts together when an unbroken label wraps.
    cluster = ""
    for char in word:
        if (cluster and not category(char).startswith("M") and char not in "\u200c\u200d"
                and cluster[-1] not in "\u200c\u200d" and combining(cluster[-1]) != 9):
            yield cluster
            cluster = ""
        cluster += char
    if cluster:
        yield cluster


def number(value):
    if value is None:
        return "Unavailable"
    n = Decimal(str(value))
    if not n.is_finite():
        return "Unavailable"
    if n == 0:
        return "0"
    if abs(n) < Decimal("0.0001") or abs(n) >= Decimal("1e12"):
        return f"{n:.3E}"
    return f"{n:,.4f}".rstrip("0").rstrip(".")


def percent(value):
    return "Unavailable" if value is None else number(value) + "%"


def dates(period):
    if not period or not period.get("start") or not period.get("end"):
        return "Dates unavailable"
    return f"{period['start']} to {period['end']}"


def money(value, currency):
    return number(value) + (f" {currency}" if currency and value is not None else "")


def unit_text(currency):
    return currency or "source units"


def clean(value, limit=780):
    text = " ".join(str(value).split())
    if len(text) > limit:
        return text[:limit - 3] + "..."
    return text


class Report:
    def __init__(self):
        self.pages = []
        self.contents = []
        self.measure = TextToPath()
        self.page("Cover")
        self.page("Contents")

    def page(self, heading, continuation=False):
        self.heading = heading
        self.fig = Figure(figsize=(W / 72, H / 72), facecolor=PAPER)
        self.pages.append((heading, self.fig))
        self.y = 78
        if heading not in ("Cover", "Contents"):
            if not continuation:
                self.contents.append((heading, len(self.pages)))
            self.title(heading + (" (continued)" if continuation else ""))

    def text(self, x, y, value, size=10, color=INK, bold=False, align="left"):
        self.fig.text(x / W, 1 - y / H, str(value), color=color,
                      fontproperties=report_font(value, size, bold), ha=align, va="top")

    def rect(self, x, y, width, height, color):
        self.fig.add_artist(Rectangle((x / W, 1 - (y + height) / H), width / W, height / H,
                                      transform=self.fig.transFigure, color=color, linewidth=0))

    def wrap(self, value, size, width, bold=False):
        props = report_font(value, size, bold)

        def fits(s):
            return self.measure.get_text_width_height_descent(s, props, False)[0] <= width

        lines = []
        current = ""
        for part in clean(value).split(" "):
            trial = (current + " " + part).strip()
            if fits(trial):
                current = trial
                continue
            if current:
                lines.append(current)
            current = ""
            for cluster in label_clusters(part):
                if current and not fits(current + cluster):
                    lines.append(current)
                    current = cluster
                else:
                    current += cluster
        return lines + [current]

    def room(self, height):
        if self.y + height > BOTTOM:
            self.page(self.heading, continuation=True)

    def title(self, value):
        lines = self.wrap(value, 24, RIGHT - LEFT, True)
        for line in lines:
            self.text(LEFT, self.y, line, 24, INK, True)
            self.y += 29
        self.y += 16

    def subhead(self, value):
        self.room(52)
        for line in self.wrap(value, 13, RIGHT - LEFT, True):
            self.text(LEFT, self.y, line, 13, TEAL, True)
            self.y += 17
        self.y += 6

    def paragraph_height(self, value, size=10):
        return len(self.wrap(value, size, RIGHT - LEFT)) * size * 1.42 + 8

    def paragraph(self, value, *, size=10, color=INK):
        lines = self.wrap(value, size, RIGHT - LEFT)
        step = size * 1.42
        self.room(min(len(lines) * step + 8, 500))
        for line in lines:
            self.room(step)
            self.text(LEFT, self.y, line, size, color)
            self.y += step
        self.y += 8

    def table_height(self, labels, rows, fractions):
        widths = [(RIGHT - LEFT) * f for f in fractions]
        return 15 + sum(10 + 12 * max(len(self.wrap(v, 9.2, w - 16, i == 0))
                                      for v, w in zip(row, widths))
                        for i, row in enumerate([labels, *rows]))

    def table(self, labels, rows, fractions):
        widths = [(RIGHT - LEFT) * f for f in fractions]

        def cells(values, heading=False, alternate=False):
            displayed = [self.wrap(v, 9.2, width - 16, heading) for v, width in zip(values, widths)]
            height = 10 + max(map(len, displayed)) * 12
            self.rect(LEFT, self.y, RIGHT - LEFT, height, TEAL if heading else PALE if alternate else WHITE)
            x = LEFT
            for column, width in zip(displayed, widths):
                for i, line in enumerate(column):
                    self.text(x + 8, self.y + 5 + i * 12, line, 9.2, WHITE if heading else INK, heading)
                x += width
            self.y += height

        self.room(65)
        cells(labels, True)
        for i, row in enumerate(rows):
            height = 10 + max(len(self.wrap(v, 9.2, w - 16)) for v, w in zip(row, widths)) * 12
            if self.y + height > BOTTOM:
                self.page(self.heading, continuation=True)
                cells(labels, True)
            cells(row, alternate=i % 2 == 1)
        self.y += 15

    def chart(self, series, *, bars=False, height=118):
        if not any(any(value is not None for _, value in data) for _, data, _ in series):
            self.paragraph("Plottable dated values are unavailable.")
            return
        self.room(height + 35)
        ax = self.fig.add_axes([(LEFT + 54) / W, 1 - (self.y + height + 6) / H,
                                (RIGHT - LEFT - 74) / W, height / H], facecolor=PAPER)
        all_days = set()
        for label, data, color in series:
            xs = [date.fromisoformat(key).toordinal() for key, _ in data]
            ys = [float(value) if value is not None else float("nan") for _, value in data]
            all_days.update(xs)
            if bars:
                ax.bar(xs, ys, color=color, width=15)
            else:
                ax.plot(xs, ys, color=color, label=label, marker="o", markersize=2, linewidth=1.6)
        days = sorted(all_days)
        tick_positions = sorted({days[round(i * (len(days) - 1) / 4)] for i in range(5)})
        ax.set_xticks(tick_positions, [date.fromordinal(day).isoformat() for day in tick_positions])
        ax.tick_params(length=0, colors=MUTED, labelsize=7.8, pad=5)
        ax.yaxis.set_major_locator(MaxNLocator(nbins=4))
        ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.3g}"))
        ax.spines[["top", "right", "left"]].set_visible(False)
        ax.spines["bottom"].set_color(LINE)
        ax.grid(axis="y", color=LINE, linewidth=.55)
        ax.set_axisbelow(True)
        if not bars:
            ax.legend(loc="best", fontsize=8, frameon=True, facecolor=PAPER)
        self.y += height + 31

    def waterfall(self, snapshot):
        factors = sorted(snapshot.shap_factors, key=lambda f: abs(f.shap_value), reverse=True)
        shown = factors[:7]
        for sign in (1, -1):
            if not any(f.shap_value * sign > 0 for f in shown):
                other = next((f for f in factors if f.shap_value * sign > 0), None)
                if other:
                    shown[-1] = other
        steps = [(f.label, f.shap_value) for f in shown]
        rest = [f.shap_value for f in factors if f not in shown]
        if rest:
            steps.append((f"Other features ({len(rest)})", fsum(rest)))
        outputs = [snapshot.base_value]
        for _, contribution in steps:
            outputs.append(outputs[-1] + contribution)
        low, high = min(outputs + [snapshot.raw_model_output]), max(outputs + [snapshot.raw_model_output])

        def pos(v):
            return LEFT + 221 + 184 * ((v - low) / (high - low) if high != low else .5)

        self.room(240)
        self.text(LEFT, self.y, "Baseline", 9.5, INK, True)
        self.rect(pos(outputs[0]), self.y, 2, 12, INK)
        self.text(RIGHT, self.y, f"{outputs[0]:+.6f}", 9.5, INK, True, "right")
        self.y += 19
        for i, (name, shift) in enumerate(steps):
            labels = self.wrap(name, 8.8, 205)
            self.rect(LEFT + 216, self.y + 3, 197, 8, PALE)
            a, b = pos(outputs[i]), pos(outputs[i + 1])
            self.rect(min(a, b), self.y + 3, max(abs(a - b), 1), 8, RED if shift > 0 else TEAL)
            self.text(RIGHT, self.y, f"{shift:+.6f}", 9, INK, False, "right")
            for label in labels:
                self.text(LEFT, self.y, label, 8.8)
                self.y += 12
            self.y += 6
        self.text(LEFT, self.y, "Raw model output", 9.5, INK, True)
        self.rect(pos(snapshot.raw_model_output), self.y, 2, 12, INK)
        self.text(RIGHT, self.y, f"{snapshot.raw_model_output:+.6f}", 9.5, INK, True, "right")
        self.y += 26

    def finish(self, source, period):
        self.fig = self.pages[0][1]
        self.rect(0, 0, W, 507, SHEET)
        self.rect(LEFT, 104, 48, 4, "#79dbc2")
        self.text(LEFT, 74, "BIZGUARD AI   /   EXECUTIVE INTELLIGENCE", 11, "#b4dfd5", True)
        self.text(LEFT, 153, "Executive", 48, WHITE, True)
        self.text(LEFT, 210, "Intelligence Report", 36, WHITE, True)
        self.text(LEFT, 300, "TRANSACTION DATASET", 10, "#b4dfd5", True)
        y = 326
        for line in self.wrap(source["name"], 20, RIGHT - LEFT, True):
            self.text(LEFT, y, line, 20, WHITE, True)
            y += 24
        self.text(LEFT, 528, "ANALYTICS PERIOD", 9, TEAL, True)
        self.text(LEFT, 551, dates(period), 14)
        self.text(LEFT, 595, "DATA SOURCE", 9, TEAL, True)
        self.text(LEFT, 619, f"{source['record_count']:,} imported lines  |  Imported {source['imported_at'][:10]}", 12)
        if source["business_name"]:
            y = 648
            for line in self.wrap(source["business_name"], 11, RIGHT - LEFT):
                self.text(LEFT, y, line, 11)
                y += 16

        self.fig = self.pages[1][1]
        self.y = 78
        self.title("Contents")
        for title, page in self.contents:
            self.text(LEFT, self.y, title, 12, INK, True)
            self.text(RIGHT, self.y, f"{page:02}", 12, TEAL, True, "right")
            self.rect(LEFT, self.y + 23, RIGHT - LEFT, .6, LINE)
            self.y += 41

        buffer = BytesIO()
        with PdfPages(buffer, metadata={"Title": "Executive Intelligence Report", "Author": "BizGuard AI",
                                        "CreationDate": None, "ModDate": None}) as pdf:
            for index, (heading, fig) in enumerate(self.pages, 1):
                self.fig = fig
                if index > 1:
                    self.text(LEFT, 33, "BIZGUARD AI", 9, TEAL, True)
                    self.text(RIGHT, 33, "EXECUTIVE INTELLIGENCE REPORT", 8, MUTED, align="right")
                    self.rect(LEFT, 52, RIGHT - LEFT, .7, LINE)
                self.rect(LEFT, 794, RIGHT - LEFT, .7, LINE)
                self.text(LEFT, 807, "Private business intelligence", 8, MUTED)
                self.text(RIGHT, 807, f"Page {index} of {len(self.pages)}", 8, MUTED, align="right")
                pdf.savefig(fig)
                fig.clear()
        return buffer.getvalue()


def summary(doc, data):
    analytics = data["analytics"]
    metrics, currency = analytics["metrics"], analytics["currency"]
    doc.page("Executive summary")
    if not analytics["quality"]["lines"]:
        doc.paragraph("No transaction rows match the selected date range.")
    doc.table(("Performance indicator", "Observed value"), [
        ("Total revenue", money(metrics["revenue"], currency)),
        ("Distinct transactions", number(metrics["transactions"])),
        ("Recorded revenue change", percent(metrics["growth_percent"])),
        ("Average order value", money(metrics["average_order_value"], currency)),
    ], (.56, .44))
    for result in analytics["insights"][:3]:
        labels = ", ".join(result["labels"]) or result["metric"]
        value = percent(result["value"]) if result["unit"] == "percent" else money(result["value"], currency)
        doc.paragraph(f"{result['finding']} | {clean(labels, 140)} | {value} | {dates(result['period'])}.")
    if "assessment" in data["sections"] and data["assessment"]:
        a = data["assessment"]
        doc.paragraph(f"Separate saved assessment | {a['name']} | {a['risk']} | model score {percent(a['score'])}.")
    for forecast in data["forecasts"][:3]:
        v, source = forecast["version"], forecast["source"]
        start, end = forecast_window(forecast["future"][0]["date"], forecast["future"][-1]["date"], source["grain"])
        doc.paragraph(f"{TARGETS[v['target']]} forecast ({v['horizon']}) | "
                      f"{money(forecast['forecast_total'], forecast_unit(v, source))} projected over {start} to {end}.")
    if data["recommendations"]:
        cards = data["recommendations"]["recommendations"]
        for card in cards[:3]:
            kind = "Alert" if card["alert"] else "Recommendation"
            doc.paragraph(f"{kind} | {card['priority']} priority | {card['title']}.")


def financials(doc, data):
    doc.page("Financial and sales analytics")
    a = data["analytics"]
    currency, quality = a["currency"], a["quality"]
    doc.paragraph(f"{dates(a['period'])} | {quality['lines']:,} selected lines. "
                  "Revenue covers recorded sales amounts. Profit and cash flow are unavailable from these transaction data.")
    if quality["mixed_currency"]:
        doc.paragraph("The selected lines use mixed currencies or markers. Combined revenue is withheld.")
    doc.subhead(f"Monthly reported revenue ({unit_text(currency)})")
    doc.chart([("Revenue", [(r["label"], r["revenue"]) for r in a["trends"]["monthly"]], TEAL)], bars=True)
    doc.subhead("Monthly distinct recorded transaction IDs")
    doc.chart([("Transactions", sorted(data["transactions_by_month"].items()), "#3e6779")], bars=True)
    previous = a["comparison"]
    doc.subhead("Equivalent-period revenue comparison")
    if previous:
        doc.table(("Period", "Recorded revenue"), [
            (dates(a["period"]), money(previous["current_revenue"], currency)),
            (dates(previous["previous"]), money(previous["previous_revenue"], currency)),
            ("Recorded revenue change vs preceding period", percent(previous["growth_percent"])),
        ], (.61, .39))
    else:
        doc.paragraph("A comparable earlier period is unavailable. Both periods need observations on every calendar day, "
                      "valid same-currency revenue and no undated matching rows. Percentage growth needs positive prior revenue.")
    for key, title in (("product", "Product performance"), ("category", "Category performance"), ("region", "Regional performance")):
        doc.room(105)
        doc.subhead(title)
        rows = a["breakdowns"][key]
        if not rows:
            doc.paragraph("No recorded values for this selection.")
            continue
        doc.table((key.title(), "Revenue", "Net units", "Lines"), [
            (clean(r["label"] or "Unspecified", 180), money(r["revenue"], currency), number(r["units"]), number(r["lines"]))
            for r in rows[:12]
        ], (.46, .24, .16, .14))
        if len(rows) > 12:
            doc.paragraph(f"Showing 12 of {len(rows):,} groups in analytics ranking order.", size=9, color=MUTED)


def forecast_window(start, end, grain):
    return start, period_end_text(end, grain)


def forecast_unit(model, source):
    if model["target"] == "revenue":
        return unit_text(source["currency"])
    return "transaction IDs" if model["target"] == "transactions" else "net units"


def forecasting(doc, forecasts):
    doc.page("Predictive analytics")
    if not forecasts:
        doc.paragraph("No saved forecasts were selected. Observed sales figures remain available in the summary.")
    for result in forecasts:
        model, source, test = result["version"], result["source"], result["evaluation"]["final_test"]
        unit = forecast_unit(model, source)
        title = TARGETS[model["target"]] + (f" | {clean(model['product'], 140)}" if model["product"] else "")
        model_description = (f"{MODEL_LABELS[model['method']]} | {model['engine_version']} | "
                             f"{model['horizon']} horizon ({source['grain']} periods, {unit}). "
                             f"Saved {model['created_at'][:10]}. Model version {model['id']}.")
        matched = result["insights"][0]
        observed_start, observed_end = forecast_window(matched["prior_start"], matched["prior_end"], source["grain"])
        forecast_start, forecast_end = forecast_window(matched["forecast_start"], matched["forecast_end"], source["grain"])
        labels, fractions = ("Comparable source periods", "Total"), (.68, .32)
        rows = [
            (f"Observed {observed_start} to {observed_end}", number(matched["observed"])),
            (f"Projected {forecast_start} to {forecast_end}", number(matched["projected"])),
            ("Projected change", percent(matched["percent"])),
        ]
        holdout = result["evaluation"]["split"]
        holdout_start, holdout_end = forecast_window(holdout["holdout_start"], holdout["holdout_end"], source["grain"])
        evaluation = (f"Chronological holdout {holdout_start} to {holdout_end} | "
                      f"{test['count']} pairs | MAE {number(test['mae'])} | RMSE {number(test['rmse'])} | "
                      f"MAPE {percent(test['mape'])} ({test['mape_count']} eligible pairs).")
        chart_height = 84
        doc.room(len(doc.wrap(title, 13, RIGHT - LEFT, True)) * 17 + 6 + doc.paragraph_height(model_description)
                 + doc.table_height(labels, rows, fractions) + chart_height + 35 + doc.paragraph_height(evaluation))
        doc.subhead(title)
        doc.paragraph(model_description)
        doc.table(labels, rows, fractions)
        recent = source["history"][-source["steps"]:]
        doc.chart([
            ("Observed", [(r["date"], r["value"]) for r in recent], "#3e6779"),
            ("Projected", [(r["date"], r["value"]) for r in result["future"]], TEAL),
        ], height=chart_height)
        doc.paragraph(evaluation)
        for warning in source["warnings"]:
            doc.paragraph(warning, size=9, color=MUTED)
    if forecasts:
        doc.paragraph("Forecasts use each saved model's original history and calendar. Chart dates mark the start of each period. Report date filters apply to the "
                      "observed analytics. Ended projection windows are historical evidence. Holdout errors describe past "
                      "performance. Future outcomes can differ.")


def ranked_factors(doc, shap):
    ranked = sorted(shap.shap_factors, key=lambda f: abs(f.shap_value), reverse=True)
    positives = [f for f in ranked if f.shap_value > 0][:3]
    negatives = [f for f in ranked if f.shap_value < 0][:3]
    if positives or negatives:
        doc.table(("Model feature", "Input value", "Signed SHAP"), [
            (factor.label, number(factor.feature_value), f"{factor.shap_value:+.8g}") for factor in positives + negatives
        ], (.56, .21, .23))
    else:
        doc.paragraph("All saved feature contributions are zero.")


def assessment(doc, data):
    doc.page("Business risk assessment")
    a = data["assessment"]
    if not a:
        doc.paragraph("No saved assessment was selected.")
        return
    doc.subhead(a["name"])
    mode = "Historical research assessment" if a["mode"] == "research" else "Synthetic demonstration assessment"
    doc.paragraph(f"{mode} | assessed {a['date'][:10]}. This is a separately selected record.")
    doc.table(("Saved assessment evidence", "Recorded value"), [
        ("XGBoost model version", a["model_version"] or "Unavailable"),
        ("Risk classification", a["risk"] or "Unavailable"), ("Model score", percent(a["score"])),
        ("Classification threshold", percent(100 * a["threshold"]) if isinstance(a["threshold"], (int, float)) else "Unavailable"),
        ("Assessment ID", a["id"]),
    ], (.44, .56))
    if data["explanation"]:
        if "explainability" in data["sections"]:
            doc.paragraph("The Explainable AI section gives the factors supporting this assessment.")
        else:
            doc.subhead("Largest positive and negative model contributions")
            ranked_factors(doc, data["explanation"])
    else:
        doc.paragraph("Verified saved feature attributions are unavailable for this assessment.")
    for warning in a["warnings"] if isinstance(a["warnings"], list) else []:
        doc.paragraph(warning, size=9, color=MUTED)
    doc.paragraph("Model scores and risk classifications are analytical indicators. The report does not establish the "
                  "forecast date of failure or an official rating.")


def explanations(doc, shap, cohort):
    doc.page("Explainable AI")
    if not shap:
        doc.paragraph("Verified saved SHAP values are unavailable for the selected assessment.")
        return
    doc.paragraph(f"{shap.company_name} | {shap.mode} | XGBoost {shap.model_version} | assessment {shap.id}.")
    doc.subhead("Additive SHAP waterfall (raw log-odds)")
    doc.waterfall(shap)
    doc.paragraph("Positive contributions raised the model's raw output. Negative contributions lowered it. "
                  "The plotted steps sum to the saved raw model output within 0.0001. "
                  "In research mode, any score calibration is applied after the margin shown here.")
    doc.subhead("Largest positive and negative contributions")
    ranked_factors(doc, shap)
    if cohort:
        doc.room(281)
        doc.subhead("Global feature importance")
        doc.paragraph(f"{cohort['dataset']} | {cohort['sample_count']:,} held-out records | model {cohort['model_version']}.")
        doc.table(("Rank", "Model feature", "Mean absolute SHAP"), [
            (i, f["label"], number(f["mean_absolute_shap"])) for i, f in enumerate(cohort["features"][:8], 1)
        ], (.12, .55, .33))
    else:
        doc.paragraph("A verified held-out importance summary for this exact artifact is unavailable.")
    doc.paragraph("Tree SHAP uses the fitted tree paths as its reference. Related features can share attribution. "
                  "Local and global attributions describe model behavior and cannot establish real-world causes.")


def recommendations(doc, selected):
    doc.page("Recommendations and risk alerts")
    if not selected:
        doc.paragraph("No saved recommendation snapshot was selected.")
        return
    doc.paragraph(f"Evidence window {dates(selected['overview']['period'])} | "
                  f"Saved {selected['run']['created_at'][:10]} | Ruleset {selected['ruleset']}. "
                  "The snapshot keeps its original date and source selections.")
    doc.paragraph(f"Snapshot {selected['run']['id']} | {selected['run']['alert_count']} triggered alerts.")
    for card in selected["recommendations"]:
        title = ("Alert | " if card["alert"] else "") + card["title"]
        context = f"{card['priority']} priority | {card['strength']} evidence | {dates(card['period'])}. {card['issue']}"
        action = f"Suggested action | {card['action']}"
        limitation = f"Limitation | {card['limitation']}"
        labels, fractions = ("Supporting evidence", "Recorded value"), (.45, .55)
        rows = [(entry["label"], "Unavailable" if entry["value"] is None else f"{entry['value']} {entry['unit']}".strip())
                for entry in card["evidence"]]
        height = len(doc.wrap(title, 13, RIGHT - LEFT, True)) * 17 + 6
        height += doc.paragraph_height(context) + doc.paragraph_height(action) + doc.paragraph_height(limitation, 9)
        if rows:
            height += doc.table_height(labels, rows, fractions)
        doc.room(height)
        doc.subhead(title)
        doc.paragraph(context)
        if rows:
            doc.table(labels, rows, fractions)
        doc.paragraph(action)
        doc.paragraph(limitation, size=9, color=MUTED)
    if not selected["recommendations"]:
        doc.paragraph("This snapshot contains no triggered recommendations or alerts.")


def render_report(data, sections, cohort):
    with _render_lock, rc_context({"pdf.fonttype": 42, "text.parse_math": False, "font.family": "DejaVu Sans"}):
        doc = Report()
        summary(doc, {**data, "sections": sections})
        if "analytics" in sections:
            financials(doc, data)
        if "forecasts" in sections:
            forecasting(doc, data["forecasts"])
        if "assessment" in sections:
            assessment(doc, {**data, "sections": sections})
        if "explainability" in sections:
            explanations(doc, data["explanation"], cohort)
        if "recommendations" in sections:
            recommendations(doc, data["recommendations"])
        doc.page("Methodology and limitations")
        doc.paragraph("Analytics use the selected dataset and inclusive date bounds. Revenue sums usable line amounts. "
                      "Line totals can be incomplete. Transaction counts use distinct recorded IDs. Duplicate lines are "
                      "removed. Average order value uses selected orders with complete revenue. Repeated IDs can occur in "
                      "several monthly groups, so monthly counts may differ from the distinct total.")
        quality = data["analytics"]["quality"]
        doc.paragraph(f"Coverage | {quality['revenue_rows']:,} of {quality['lines']:,} selected lines have valid revenue. "
                      f"Dataset checks removed {quality['duplicate_rows']:,} identical lines and found "
                      f"{quality['undated_matching_rows']:,} undated lines before date filtering.")
        doc.paragraph("Recorded revenue comparisons use the immediately preceding calendar period of equal length. "
                      "Both windows need observations on every calendar day, valid revenue in the same currency "
                      "and no undated matching rows. Daily observations alone cannot verify export completeness. "
                      "Source values without a currency marker remain in source units.")
        doc.paragraph("Forecast, recommendation, and assessment evidence retains the source's saved dates, model or "
                      "rule version, and limitations. Review the source and coverage before applying any recommendation.")
        return doc.finish(data["source"], data["analytics"]["period"])
