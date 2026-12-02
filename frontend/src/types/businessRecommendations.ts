import type { TransactionDataset } from '../services/api';
import type { AnalyticsPeriod } from './transactionAnalytics';

export type RecommendationSettings = { days: 7 | 30 | 90; forecast_id: string | null; assessment_id: string | null };
export type RecommendationMetric = { label: string; value: string | null; unit: string };
export type RecommendationEntry = {
  category: string; section: 'Opportunity' | 'Risk' | 'Forecast planning';
  priority: 'High' | 'Medium' | 'Low'; strength: 'Observed' | 'Limited' | 'Model-based';
  title: string; issue: string; evidence: RecommendationMetric[];
  period: AnalyticsPeriod | null; previous_period: AnalyticsPeriod | null;
  action: string; limitation: string; alert: boolean;
};
export type RecommendationRun = {
  id: string; dataset_id: string; created_at: string; window_days: number;
  window_end: string | null; recommendation_count: number; alert_count: number;
};
export type RecommendationSnapshot = {
  run: RecommendationRun; reused: boolean; dataset: TransactionDataset; ruleset: string;
  settings: RecommendationSettings; forecast_included: boolean; forecast_status: string;
  overview: {
    period: AnalyticsPeriod | null; previous_period: AnalyticsPeriod | null;
    covered_days: number; window_days: number; metrics: RecommendationMetric[]; trend: string; notes: string[];
  };
  recommendations: RecommendationEntry[];
  assessment: { id: string; company_name: string; health_score: number | null; risk_level: string | null } | null;
};
