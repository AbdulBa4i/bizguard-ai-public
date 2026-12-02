import type { TransactionDataset } from '../services/api';

export type Target = 'revenue' | 'transactions' | 'units';
export type Horizon = '7d' | '30d' | '90d' | '4w' | '1m';
export type Method = 'naive' | 'mean' | 'linear' | 'forest' | 'xgboost';
export type ForecastSettings = {
  target: Target;
  horizon: Horizon;
  product: string | null;
  complete_history: boolean;
};
export type HistoricalPoint = { date: string; value: string | null; coverage: 'observed' | 'confirmed_zero' | 'unknown' | 'partial' };
export type ForecastSource = {
  grain: 'daily' | 'weekly' | 'monthly';
  steps: number;
  currency: string | null;
  history: HistoricalPoint[];
  contiguous_periods: number;
  required_periods: number;
  ready: boolean;
  warnings: string[];
  reason: string | null;
};
export type ForecastPreview = ForecastSource & {
  dataset: TransactionDataset;
  products: string[];
  eligible_models: { id: Method; name: string }[];
};
export type ForecastVersion = {
  id: string; dataset_id: string; created_at: string; engine_version: string; source_sha256: string;
  target: Target; horizon: Horizon; product: string | null; method: Method; artifact_sha256: string;
};
export type ForecastMetrics = { mae: number; rmse: number; mape: number | null; mape_count: number; count: number };
export type ForecastResult = {
  version: ForecastVersion;
  settings: ForecastSettings;
  source: ForecastSource;
  future: { date: string; value: number; lower: number | null; upper: number | null }[];
  forecast_total: number;
  insights: {
    finding: string; prior_start: string; prior_end: string; forecast_start: string; forecast_end: string;
    observed: number; projected: number; percent: number | null; weekday?: number;
  }[];
  evaluation: {
    method: Method; recommended: Method; requested: Method | 'auto';
    comparison: (ForecastMetrics & { method: Method })[];
    final_test: ForecastMetrics;
    band_width: number | null;
    holdout: { date: string; actual: number; forecast: number; origin: string; lead: number }[];
    initial_training_outliers: number;
    split: {
      train_start: string; initial_train_end: string; validation_start: string; validation_end: string;
      holdout_start: string; holdout_end: string; initial_training_periods: number;
      validation_origins: number; holdout_origins: number;
    };
  };
};
