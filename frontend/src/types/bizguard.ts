export interface BusinessInput {
  company_name: string;
  industry?: string;
  revenue: number;
  operating_expenses: number;
  net_profit: number;
  total_assets: number;
  total_liabilities: number;
  total_debt: number;
  operating_cash_flow: number;
  working_capital: number;
  employee_count: number;
  sales_growth_yoy: number;
  inventory: number;
  business_age: number;
  ar_turnover?: number;
}

export interface KeyRatio {
  name: string;
  key: string;
  value: number;
  unit: string;
  benchmark: string;
  status: 'healthy' | 'warning' | 'danger';
  interpretation: string;
}

export interface ShapFactor {
  feature: string;
  label: string;
  shap_value: number;
  feature_value: number;
  direction: 'increases_risk' | 'reduces_risk';
  impact_magnitude: number;
  explanation: string;
}

export interface Recommendation {
  id: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  category: string;
  title: string;
  description: string;
  actionable_steps: string[];
  expected_impact: string;
  matched_conditions?: string[];
}

export interface AnalysisResult {
  id: string;
  timestamp: string;
  company_name: string;
  industry: string;
  failure_probability: number;
  failure_probability_percent: number;
  risk_level: 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK';
  risk_color: 'green' | 'yellow' | 'red';
  health_score: number;
  health_status: string;
  ratios: KeyRatio[];
  base_value: number;
  shap_factors: ShapFactor[];
  top_risk_drivers: ShapFactor[];
  top_mitigating_factors: ShapFactor[];
  recommendations: Recommendation[];
  inputs: Record<string, any>;
  model_version: string;
  dataset_kind: string;
  classification_threshold: number;
  predicted_class: number;
  shap_output: string;
  raw_model_output: number;
  shap_additivity_error: number;
  warnings: string[];
}

export interface PresetBusiness {
  id: string;
  title: string;
  subtitle: string;
  tag: string;
  description: string;
  data: BusinessInput;
}

export interface ScenarioSimulationRequest {
  base_input: BusinessInput;
  debt_change_percent: number;
  expense_change_percent: number;
  revenue_change_percent: number;
  cash_injection: number;
}

export interface ScenarioSimulationResponse {
  original_risk_percent: number;
  simulated_risk_percent: number;
  risk_reduction_percent: number;
  original_health_score: number;
  simulated_health_score: number;
  health_score_gain: number;
  simulated_ratios: KeyRatio[];
  key_takeaways: string[];
}

export interface ModelMetrics {
  model_version: string;
  dataset: {name: string; synthetic: boolean; target: string; prediction_horizon: string | null};
  pr_auc: number;
  threshold: number;
  threshold_method: string;
  shap_additivity_max_error: number;
  global_shap: Array<{feature: string; importance: number}>;
  pr_curve: Array<{precision: number; recall: number}>;
  model_comparison: Array<{name: string; accuracy: number; precision: number; recall: number; f1_score: number; roc_auc: number; pr_auc: number; threshold: number}>;
  model_name: string;
  algorithm_params: Record<string, any>;
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc: number;
  confusion_matrix: {
    true_negatives: number;
    false_positives: number;
    false_negatives: number;
    true_positives: number;
  };
  feature_importances: Array<{ feature: string; importance: number }>;
  roc_curve: Array<{ fpr: number; tpr: number }>;
  sample_counts: {
    total_samples: number;
    train_samples: number;
    validation_samples: number;
    test_samples: number;
    positive_rate_percent: number;
  };
}

export type ActivePage = 
  | 'insights'
  | 'analytics'
  | 'forecast'
  | 'business-recommendations'
  | 'explanations'
  | 'executive-report'
  | 'landing' 
  | 'login' 
  | 'signup' 
  | 'dashboard' 
  | 'input' 
  | 'prediction' 
  | 'shap' 
  | 'recommendations' 
  | 'reports' 
  | 'diagnostics';
