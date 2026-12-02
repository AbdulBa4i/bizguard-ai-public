import React, { useState, useEffect } from 'react';
import { ActivePage, ModelMetrics } from '../types/bizguard';
import { getModelMetrics } from '../services/api';
import {
  GraduationCap,
  Brain,
  Activity,
  Award,
  BookOpen,
  CheckCircle2,
  HelpCircle,
  BarChart3,
  Layers,
  ArrowRight
} from 'lucide-react';

interface ModelDiagnosticsProps {
  setActivePage: (page: ActivePage) => void;
}

export const ModelDiagnostics: React.FC<ModelDiagnosticsProps> = ({ setActivePage }) => {
  const [error, setError] = useState('');
  const [metrics, setMetrics] = useState<ModelMetrics | null>(null);

  useEffect(() => {
    getModelMetrics().then(setMetrics).catch(e => setError(e.message));
  }, []);

  if (!metrics) {
    return (
      <div className="page-wrapper" style={{ textAlign: 'center', padding: '80px 24px' }}>
        <h2 role={error ? 'alert' : 'status'}>{error || 'Loading model diagnostics…'}</h2>
      </div>
    );
  }

  const cm = metrics.confusion_matrix;
  const totalTest = cm.true_negatives + cm.false_positives + cm.false_negatives + cm.true_positives;

  return (
    <div className="page-wrapper">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, flexWrap: 'wrap', gap: 14 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--primary)', fontWeight: 800, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 4 }}>
            <GraduationCap size={14} /> Final-Year Project Defense & Viva Suite
          </div>
          <h1 style={{ color: 'var(--text-main)' }}>
            Machine Learning Diagnostics & Evaluation
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 15 }}>
            Synthetic held-out test metrics, confusion matrix, ROC-AUC curve, and feature importances for examiner presentation.
          </p>
        </div>

        <button className="btn-primary" onClick={() => setActivePage('dashboard')}>
          Return to Dashboard <ArrowRight size={16} />
        </button>
      </div>

      {/* 4 CORE MODEL METRICS */}
      <div className="grid-4" style={{ marginBottom: 28 }}>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
            <Award size={22} />
          </div>
          <div className="stat-label">Model Accuracy</div>
          <div className="stat-value" style={{ color: 'var(--primary)' }}>
            {(metrics.accuracy * 100).toFixed(2)}%
          </div>
          <div className="stat-sub">Overall Test Classification</div>
        </div>

        <div className="stat-card">
          <div className="stat-icon" style={{ background: 'var(--success-light)', color: 'var(--success-text)' }}>
            <Activity size={22} />
          </div>
          <div className="stat-label">Distress Recall</div>
          <div className="stat-value" style={{ color: 'var(--success-text)' }}>
            {(metrics.recall * 100).toFixed(2)}%
          </div>
          <div className="stat-sub">Detects {(metrics.recall * 100).toFixed(1)}% of generated positive labels</div>
        </div>

        <div className="stat-card">
          <div className="stat-icon" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
            <Brain size={22} />
          </div>
          <div className="stat-label">ROC-AUC Score</div>
          <div className="stat-value" style={{ color: 'var(--primary)' }}>
            {metrics.roc_auc.toFixed(4)}
          </div>
          <div className="stat-sub">High discriminative power</div>
        </div>

        <div className="stat-card">
          <div className="stat-icon" style={{ background: 'var(--warning-light)', color: 'var(--warning-text)' }}>
            <BarChart3 size={22} />
          </div>
          <div className="stat-label">F1-Score (Positive Class)</div>
          <div className="stat-value" style={{ color: 'var(--warning-text)' }}>
            {(metrics.f1_score * 100).toFixed(2)}%
          </div>
          <div className="stat-sub">Precision: {(metrics.precision * 100).toFixed(1)}%</div>
        </div>
      </div>

      {/* CONFUSION MATRIX & MODEL SPECS */}
      <div className="grid-2" style={{ marginBottom: 28 }}>
        {/* CONFUSION MATRIX */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Activity size={18} color="var(--primary)" />
              <span>Confusion Matrix (N = {totalTest} Test Samples)</span>
            </div>
            <span style={{ fontSize: 11, background: 'var(--border-color)', padding: '2px 8px', borderRadius: 4, fontWeight: 700 }}>
              Test Set
            </span>
          </div>

          <div className="responsive-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, margin: '14px 0' }}>
            <div style={{ padding: '16px', background: 'var(--success-light)', border: '1px solid var(--success-border)', borderRadius: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--success-text)', textTransform: 'uppercase' }}>True Negatives (TN)</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--success-text)', margin: '4px 0' }}>{cm.true_negatives}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Generated negative labels detected</div>
            </div>

            <div style={{ padding: '16px', background: 'var(--warning-light)', border: '1px solid var(--warning-border)', borderRadius: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--warning-text)', textTransform: 'uppercase' }}>False Positives (FP)</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--warning-text)', margin: '4px 0' }}>{cm.false_positives}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Generated negative labels flagged positive</div>
            </div>

            <div style={{ padding: '16px', background: 'var(--danger-light)', border: '1px solid var(--danger-border)', borderRadius: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--danger-text)', textTransform: 'uppercase' }}>False Negatives (FN)</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--danger-text)', margin: '4px 0' }}>{cm.false_negatives}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Generated positive labels missed</div>
            </div>

            <div style={{ padding: '16px', background: 'var(--primary-light)', border: '1px solid var(--border-color)', borderRadius: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--info-text)', textTransform: 'uppercase' }}>True Positives (TP)</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--primary)', margin: '4px 0' }}>{cm.true_positives}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Generated positive labels detected</div>
            </div>
          </div>

          <div style={{ padding: '10px 14px', background: 'var(--primary-light)', borderRadius: 8, fontSize: 12, color: 'var(--info-text)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <HelpCircle size={16} />
            <span><strong>Viva Insight:</strong> Threshold selection favors recall because missed distress can be costly. Actual error costs depend on the application; this synthetic experiment does not measure them.</span>
          </div>
        </div>

        {/* MODEL HYPERPARAMETERS & ALGORITHM SPECS */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Brain size={18} color="var(--primary)" />
              <span>Model Architecture & Hyperparameters</span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Algorithm</span>
              <strong style={{ fontSize: 13 }}>{metrics.model_name}</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Estimators (Trees)</span>
              <strong style={{ fontSize: 13, fontFamily: 'var(--font-numeric)' }}>{metrics.algorithm_params.n_estimators}</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Max Tree Depth</span>
              <strong style={{ fontSize: 13, fontFamily: 'var(--font-numeric)' }}>{metrics.algorithm_params.max_depth}</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Learning Rate (Shrinkage)</span>
              <strong style={{ fontSize: 13, fontFamily: 'var(--font-numeric)' }}>{metrics.algorithm_params.learning_rate}</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Class Weighting (scale_pos_weight)</span>
              <strong style={{ fontSize: 13, fontFamily: 'var(--font-numeric)' }}>{metrics.algorithm_params.scale_pos_weight}x</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Dataset Size</span>
              <strong style={{ fontSize: 13 }}>{metrics.sample_counts.total_samples.toLocaleString()} Samples ({metrics.sample_counts.positive_rate_percent.toFixed(2)}% synthetic positives)</strong>
            </div>
          </div>
        </div>
      </div>

      {/* TOP 10 GLOBAL FEATURE IMPORTANCE */}
      <div className="card" style={{ marginBottom: 28 }}>
        <div className="card-header">
          <div className="card-title">
            <Layers size={18} color="var(--success-text)" />
            <span>Global SHAP Ranking (Mean Absolute Log-Odds Contribution)</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {metrics.global_shap.slice(0, 8).map((f, idx) => (
            <div className="feature-ranking-row" key={idx} style={{ display: 'grid', gridTemplateColumns: '30px 200px 1fr 80px', alignItems: 'center', gap: 14, padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 8 }}>
              <span style={{ fontWeight: 800, color: 'var(--text-muted)', fontSize: 12 }}>#{idx + 1}</span>
              <span style={{ fontWeight: 700, fontSize: 13 }}>{f.feature.replace(/_/g, ' ').toUpperCase()}</span>
              <div style={{ height: 10, background: 'var(--border-color)', borderRadius: 5, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.min(f.importance / Math.max(metrics.global_shap[0].importance, 1e-9) * 100, 100)}%`, background: 'var(--primary)', borderRadius: 5 }} />
              </div>
              <span style={{ fontFamily: 'var(--font-numeric)', fontWeight: 800, fontSize: 12.5, textAlign: 'right' }}>
                {f.importance.toFixed(4)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{marginBottom: 24}}>
        <h2>Measured model comparison</h2>
        <p>Both models use the same training and test indices. Thresholds were selected on validation data only.</p>
        <div style={{overflowX: 'auto'}}><table className="data-table">
          <thead><tr><th>Model</th><th>Precision</th><th>Recall</th><th>F1</th><th>ROC-AUC</th><th>PR-AUC</th><th>Threshold</th></tr></thead>
          <tbody>{metrics.model_comparison.map(model => <tr key={model.name}>
            <td>{model.name}</td><td>{model.precision.toFixed(3)}</td><td>{model.recall.toFixed(3)}</td>
            <td>{model.f1_score.toFixed(3)}</td><td>{model.roc_auc.toFixed(3)}</td><td>{model.pr_auc.toFixed(3)}</td><td>{model.threshold.toFixed(3)}</td>
          </tr>)}</tbody>
        </table></div>
      </div>
      <div className="grid-2" style={{marginBottom: 24}}>
        <div className="card"><h2>Held-out ROC curve</h2>
          <Curve points={metrics.roc_curve.map(point => [point.fpr, point.tpr])} label="ROC: false positive rate versus true positive rate" />
          <p>ROC-AUC: {metrics.roc_auc.toFixed(4)}</p></div>
        <div className="card"><h2>Held-out precision–recall curve</h2>
          <Curve points={metrics.pr_curve.map(point => [point.recall, point.precision])} label="Precision–recall: recall versus precision" />
          <p>Average precision (PR-AUC): {metrics.pr_auc.toFixed(4)}</p></div>
      </div>
      <div className="card">
        <h2>Methodology and limits</h2>
        <p>{metrics.dataset.name}: {metrics.dataset.target}. No observed failure dates or validated prediction horizon.</p>
        <p>Split: {metrics.sample_counts.train_samples} training / {metrics.sample_counts.validation_samples} validation / {metrics.sample_counts.test_samples} test records, stratified with seed 42. Four configurations compare depth and positive-class weighting; validation PR-AUC selects the XGBoost model.</p>
        <p>Threshold: {(metrics.threshold * 100).toFixed(2)}%. {metrics.threshold_method}. Risk bands shown in reports are separate presentation rules.</p>
        <p>SHAP reconstructs the raw model log-odds; maximum held-out error {metrics.shap_additivity_max_error.toExponential(2)}. Feature correlations and proxy definitions affect interpretation. Recommendations are rules, not causal model outputs.</p>
        <p>Health Score = clip(round(100 × (1 − model score) + clip(5 × (Z proxy − 1.8), −15, 15)), 5, 98). Score bands: ≥80 Healthy, ≥60 Stable, ≥40 Warning, otherwise Critical. This is not an official credit rating.</p>
        <p>Model version: {metrics.model_version}. Real-world validation and calibration remain required.</p>
      </div>
    </div>
  );
};

function Curve({points, label}: {points: number[][]; label: string}) {
  const path = points.map(([x, y], index) => `${index ? 'L' : 'M'}${40 + x * 420},${260 - y * 220}`).join(' ');
  return <svg role="img" aria-label={label} viewBox="0 0 500 300" className="curve-chart">
    <path d="M40 40 V260 H460" fill="none" stroke="var(--text-muted)" />
    <path d={path} fill="none" stroke="var(--primary)" strokeWidth="2" />
    <text x="30" y="280">0</text><text x="455" y="280">1</text><text x="15" y="45">1</text>
    <text x="60" y="298" fontSize="12">{label}</text>
  </svg>;
}
