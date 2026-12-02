import type { TransactionDataset } from '../services/api';

export type Dimension = 'product' | 'category' | 'region';
export type Granularity = 'daily' | 'weekly' | 'monthly';
export type AnalyticsFilters = Record<Dimension | 'start' | 'end', string>;
export type AnalyticsPeriod = { start: string | null; end: string | null };
export type AnalyticsRow = {
  label: string | null;
  revenue: string | null;
  units: number | null;
  lines: number;
  revenue_rows: number;
};
export type AnalyticsInsight = {
  finding: string;
  labels: string[];
  value: string;
  unit: 'money' | 'percent';
  metric: string;
  period: AnalyticsPeriod;
  previous: AnalyticsPeriod | null;
  action: string;
};
export type TransactionAnalytics = {
  dataset: TransactionDataset;
  currency: string | null;
  period: AnalyticsPeriod | null;
  comparison: {
    previous: AnalyticsPeriod;
    previous_revenue: string;
    current_revenue: string;
    growth_percent: string | null;
  } | null;
  metrics: {
    revenue: string | null;
    transactions: number;
    units: number | null;
    average_order_value: string | null;
    average_selling_price: string | null;
    growth_percent: string | null;
  };
  quality: {
    lines: number;
    revenue_rows: number;
    quantity_rows: number;
    complete_orders: number;
    lines_without_id: number;
    undated_matching_rows: number;
    duplicate_rows: number;
    mixed_currency: boolean;
  };
  breakdowns: Record<Dimension, AnalyticsRow[]>;
  trends: Record<Granularity, AnalyticsRow[]>;
  insights: AnalyticsInsight[];
  options: Record<Dimension, string[]>;
};
