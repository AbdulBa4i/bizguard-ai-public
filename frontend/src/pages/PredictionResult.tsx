import React from 'react';
import { ActivePage, AnalysisResult } from '../types/bizguard';
import { RiskGauge } from '../components/RiskGauge';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Sliders,
  FileText,
  ArrowRight,
  TrendingDown,
  TrendingUp,
  Activity
} from 'lucide-react';

interface PredictionResultProps {
  result: AnalysisResult | null;
  setActivePage: (page: ActivePage) => void;
}

export const PredictionResult: React.FC<PredictionResultProps> = ({
  result,
  setActivePage
}) => {
  if (!result) {
    return (
      <div className="page-wrapper" style={{ textAlign: 'center', padding: '80px 24px' }}>
        <h2>No Active Prediction Found.</h2>
        <button className="btn-primary" onClick={() => setActivePage('input')} style={{ marginTop: 20 }}>
          Analyze a Business Now
        </button>
      </div>
    );
  }

  const isDistressed = result.risk_level === 'HIGH RISK';
  const isModerate = result.risk_level === 'MODERATE RISK';

  return (
    <div className="page-wrapper analysis-result">
      <div className="page-heading page-heading-actions">
        <div>
          <span className="eyebrow">Model prediction</span>
          <h1 style={{ color: 'var(--text-main)' }}>
            Business Health & Risk Analysis: {result.company_name}
          </h1>
        </div>

        <div className="record-actions" style={{ display: 'flex', gap: 10 }}>
          <button className="btn-secondary" onClick={() => setActivePage('input')}>
            Edit Parameters
          </button>
          <button className="btn-primary" onClick={() => setActivePage('shap')}>
            <Cpu size={16} /> View SHAP Explainability <ArrowRight size={16} />
          </button>
        </div>
      </div>

      <div className="provenance-banner">XGBoost version {result.model_version} · Classification threshold {(result.classification_threshold * 100).toFixed(2)}% · Predicted class {result.predicted_class}. Health Score: {result.health_status}. {result.warnings?.map(warning => <p key={warning}>{warning}</p>)}</div>
      {/* VERDICT HERO BANNER */}
      <div
        className="card"
        style={{
          background: isDistressed ? 'var(--danger-light)' : isModerate ? 'var(--warning-light)' : 'var(--success-light)',
          borderColor: isDistressed ? 'var(--danger-border)' : isModerate ? 'var(--warning-border)' : 'var(--success-border)',
          marginBottom: 28,
          padding: 32
        }}
      >
        <div className="responsive-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 32, alignItems: 'center' }}>
          <RiskGauge
            probabilityPercent={result.failure_probability_percent}
            riskLevel={result.risk_level}
            healthScore={result.health_score}
            size={220}
          />

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              {isDistressed ? (
                <AlertTriangle size={24} color="var(--danger-text)" />
              ) : isModerate ? (
                <AlertTriangle size={24} color="var(--warning-text)" />
              ) : (
                <CheckCircle2 size={24} color="var(--success-text)" />
              )}
              <h2 style={{ fontSize: 24, fontWeight: 800, color: isDistressed ? 'var(--danger-text)' : isModerate ? 'var(--warning-text)' : 'var(--success-text)' }}>
                {isDistressed ? 'High Synthetic Model Risk' : isModerate ? 'Moderate Synthetic Model Risk' : 'Low Synthetic Model Risk'}
              </h2>
            </div>

            <p style={{ fontSize: 14.5, color: 'var(--text-main)', lineHeight: 1.7, marginBottom: 20 }}>
              This category describes the synthetic model score. Review the SHAP contributors, supplied figures and financial proxies below before interpreting the result.
            </p>

            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <button className="btn-primary" onClick={() => setActivePage('recommendations')}>
                <Sliders size={16} /> View Prioritized Recommendations ({result.recommendations.length})
              </button>
              <button className="btn-secondary" onClick={() => setActivePage('reports')}>
                <FileText size={16} /> View Analysis Report
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* TOP RISK FACTORS & MITIGATING FACTORS SUMMARY */}
      <div className="grid-2" style={{ marginBottom: 28 }}>
        <div className="card">
          <div className="card-header">
            <div className="card-title" style={{ color: 'var(--danger-text)' }}>
              <TrendingUp size={18} />
              <span>Positive model contributors</span>
            </div>
            <span style={{ fontSize: 11, background: 'var(--danger-light)', color: 'var(--danger-text)', padding: '2px 8px', borderRadius: 4, fontWeight: 700 }}>
              SHAP +
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {result.top_risk_drivers.length > 0 ? (
              result.top_risk_drivers.map((f, idx) => (
                <div className="contribution-row" key={idx} style={{ padding: '12px 14px', background: 'var(--danger-light)', border: '1px solid var(--danger-border)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong style={{ fontSize: 13.5, color: 'var(--danger-text)' }}>{f.label}</strong>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{f.explanation}</div>
                  </div>
                  <span style={{ fontFamily: 'var(--font-numeric)', fontWeight: 800, color: 'var(--danger-text)' }}>
                    +{f.shap_value.toFixed(2)}
                  </span>
                </div>
              ))
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No severe risk drivers identified.</div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title" style={{ color: 'var(--success-text)' }}>
              <TrendingDown size={18} />
              <span>Negative model contributors</span>
            </div>
            <span style={{ fontSize: 11, background: 'var(--success-light)', color: 'var(--success-text)', padding: '2px 8px', borderRadius: 4, fontWeight: 700 }}>
              SHAP −
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {result.top_mitigating_factors.length > 0 ? (
              result.top_mitigating_factors.map((f, idx) => (
                <div className="contribution-row" key={idx} style={{ padding: '12px 14px', background: 'var(--success-light)', border: '1px solid var(--success-border)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong style={{ fontSize: 13.5, color: 'var(--success-text)' }}>{f.label}</strong>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{f.explanation}</div>
                  </div>
                  <span style={{ fontFamily: 'var(--font-numeric)', fontWeight: 800, color: 'var(--success-text)' }}>
                    {f.shap_value.toFixed(2)}
                  </span>
                </div>
              ))
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No strong mitigating factors present.</div>
            )}
          </div>
        </div>
      </div>

      {/* RATIOS TABLE */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={18} color="var(--primary)" />
            <span>Financial Distress Indicators Scorecard</span>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Indicator</th>
                <th>Observed Value</th>
                <th>Project Guide</th>
                <th>Evaluation</th>
                <th>Interpretation</th>
              </tr>
            </thead>
            <tbody>
              {result.ratios.map((r, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 700 }}>{r.name}</td>
                  <td style={{ fontFamily: 'var(--font-numeric)', fontWeight: 800 }}>{r.value} {r.unit}</td>
                  <td style={{ color: 'var(--text-muted)' }}>{r.benchmark}</td>
                  <td>
                    <span className={`risk-level-tag ${r.status === 'healthy' ? 'tag-green' : r.status === 'warning' ? 'tag-yellow' : 'tag-red'}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                      {r.status.toUpperCase()}
                    </span>
                  </td>
                  <td style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{r.interpretation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
