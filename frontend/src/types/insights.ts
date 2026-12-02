export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'KWD'] as const;
export type Currency = typeof CURRENCIES[number];
export const METRIC_LABELS = {
  revenue: 'Revenue', total_expenses: 'Total expenses', net_profit: 'Reported net profit',
  net_cash_flow: 'Net cash flow (all activities)', closing_cash_balance: 'Closing cash balance',
} as const;
export type Metric = keyof typeof METRIC_LABELS;
export type Amount = Metric | 'opening_cash_balance';
export type BusinessCreate = {name: string; currency_code: Currency; accounting_basis: 'cash' | 'accrual'};
export type InsightBusiness = BusinessCreate & {id: string; currency_precision: number; observation_revision: number; created_at: string};
export type ObservationInput = Record<Amount, string | null> & {
  reporting_month: string; source_type: 'financial_statement' | 'accounting_ledger' | 'bank_statement';
  source_reference: string; actuals_confirmed: true;
};
export type Observation = ObservationInput & {id: string; business_id: string; revision: number; created_at: string; updated_at: string};
export type ReadinessAssessment = {
  forecasting_implemented: false; message: string; policy_version: string; observation_revision: number;
  as_of_month: string; assessed_at: string;
  screening_thresholds: Record<string, number>;
  completeness: {observations: number; fully_measured_months: number; partially_measured_months: number};
  metric_coverage: Record<Metric, {supplied_months: number; missing_value_months: string[]; contiguous_months_through_latest_observation: number}>;
  history_continuity: {missing_reporting_months: string[]; has_gaps: boolean};
  recency: {latest_reporting_month: string | null; latest_completed_month: string; is_current: boolean; months_lag: number | null};
  provisional_horizon_screens: Record<Metric, Record<string, {required_months: number; data_screen_passed: boolean; unsupported_by_history: boolean; reasons: string[]; forecast_eligible: false}>>;
  eventual_forecast_eligibility: {established: false; reason: string};
  reconciliation_warnings: Array<{month: string; message: string}>; provenance: string;
};
export type Readiness = {forecasting_implemented: false; message: string; stale: boolean; stale_reasons: string[]; assessment: ReadinessAssessment | null};
