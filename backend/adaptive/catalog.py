"""Versioned A2 metadata, kept as draft text rather than evaluated expressions."""
from pathlib import Path

from pydantic import model_validator

from .contracts import Contract, FieldDefinition, IndustryTemplate, KPIDefinition

# Universal facts defined by A2. Polarity, scaling and accounting policies require approval.
UNIVERSAL_FIELDS = tuple(
    FieldDefinition(metric_id=metric, definition_version=1, kind="FINANCIAL", grain=grain, unit="currency")
    for grain, metrics in (
        ("FLOW", ("revenue", "cogs", "opex", "gross_profit", "operating_profit", "net_profit",
                  "cash_flow_operations", "net_cash_flow", "debt_principal_due", "debt_interest_due")),
        ("STOCK", ("cash_balance", "current_assets", "current_liabilities", "total_assets",
                   "total_liabilities", "equity", "accounts_receivable", "accounts_payable",
                   "inventory", "debt_outstanding")),
    )
    for metric in metrics
)


class Catalog(Contract):
    templates: tuple[IndustryTemplate, ...]
    shared_kpis: tuple[KPIDefinition, ...]

    @model_validator(mode="after")
    def check_references(self):
        template_ids = [(item.ref.id, item.ref.version) for item in self.templates]
        if len(template_ids) != len(set(template_ids)):
            raise ValueError("Template IDs and versions must be unique.")
        if any(kpi.industry is not None for kpi in self.shared_kpis):
            raise ValueError("Shared KPI definitions cannot belong to a sector.")
        kpis = list(self.shared_kpis)
        for template in self.templates:
            if any(kpi.industry != template.ref.id for kpi in template.kpis):
                raise ValueError("Sector KPI definitions must match their template.")
            kpis.extend(template.kpis)
        keys = [(kpi.id, kpi.version) for kpi in kpis]
        if len(keys) != len(set(keys)):
            raise ValueError("KPI IDs and versions must be unique.")
        return self


def load_catalog() -> Catalog:
    return Catalog.model_validate_json(Path(__file__).with_name("a2_catalog.json").read_bytes())
