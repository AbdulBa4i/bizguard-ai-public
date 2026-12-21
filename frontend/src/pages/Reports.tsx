import { RecommendationEvidence } from '../components/RecommendationEvidence';
import React from 'react';
import { ActivePage, AnalysisResult } from '../types/bizguard';
import { businessInputGroups } from '../businessInputFields';
import { PROJECT_TITLE } from '../projectTitle';
import {
  FileText,
  Printer,
  ShieldCheck,
  Building,
  Calendar,
  Layers,
  Cpu,
  Sliders,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

interface ReportsProps {
  result: AnalysisResult | null;
  setActivePage: (page: ActivePage) => void;
}

export const Reports: React.FC<ReportsProps> = ({ result, setActivePage }) => {
  if (!result) {
    return (
      <div className="page-wrapper" style={{ textAlign: 'center', padding: '80px 24px' }}>
        <h2>No Active Report Generated.</h2>
        <button className="btn-primary" onClick={() => setActivePage('input')} style={{ marginTop: 20 }}>
          Analyze a Business Now
        </button>
      </div>
    );
  }

  const handlePrint = () => {
    window.print();
  };

  const isDistressed = result.risk_level === 'HIGH RISK';
  const isModerate = result.risk_level === 'MODERATE RISK';

  return (
    <div className="page-wrapper">
      {/* ACTIONS BAR (HIDDEN IN PRINT) */}
      <div className="no-print page-heading page-heading-actions report-actions">
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 800, color: 'var(--text-main)' }}>
            Executive Business Health & Distress Audit Report
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>
            Review the report, then use browser printing to print or save as PDF where supported.
          </p>
        </div>

        <div className="record-actions">
          <button className="btn-secondary" onClick={() => setActivePage('dashboard')}>
            Back to Dashboard
          </button>
          <button className="btn-primary" onClick={handlePrint}>
            <Printer size={16} /> Open browser print dialog
          </button>
        </div>
      </div>

      {/* PRINTABLE AUDIT REPORT DOCUMENT CONTAINER */}
      <div className="card report-document">
        {/* REPORT HEADER */}
        <div className="report-heading">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 24, fontWeight: 800, color: 'var(--text-main)', marginBottom: 4 }}>
              <ShieldCheck size={28} color="var(--primary)" />
              <span>BizGuard <span style={{ color: 'var(--primary)' }}>AI</span></span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
              {PROJECT_TITLE}
            </div>
          </div>

          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            <div><strong>Audit Reference ID:</strong> {result.id.slice(0, 12).toUpperCase()}</div>
            <div><strong>Date generated:</strong> <time dateTime={result.timestamp}>{new Date(result.timestamp).toLocaleString()}</time></div>
            <div><strong>Model:</strong> XGBoost + SHAP · {result.model_version}</div>
          </div>
        </div>

        {/* COMPANY OVERVIEW BANNER */}
        <div className="responsive-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 20, background: 'var(--bg-subtle)', padding: '20px 24px', borderRadius: 10, border: '1px solid var(--border-color)', marginBottom: 30 }}>
          <div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Target Entity</span>
            <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-main)', margin: '2px 0 4px' }}>{result.company_name}</h2>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Sector: <strong>{result.industry}</strong></div>
          </div>

          <div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Synthetic distress score</span>
            <div style={{ fontSize: 24, fontWeight: 800, color: isDistressed ? 'var(--danger-text)' : isModerate ? 'var(--warning-text)' : 'var(--success-text)' }}>
              {result.failure_probability_percent.toFixed(1)}%
            </div>
            <span className={`risk-level-tag ${isDistressed ? 'tag-red' : isModerate ? 'tag-yellow' : 'tag-green'}`} style={{ fontSize: 10, padding: '2px 8px' }}>
              {result.risk_level}
            </span>
          </div>

          <div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Health Score</span>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--primary)' }}>
              {result.health_score} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>/ 100</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600 }}>{result.health_status}</div>
          </div>
        </div>

        {/* 1. EXECUTIVE SUMMARY */}
        <div style={{ marginBottom: 30 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', paddingBottom: 6, marginBottom: 12 }}>
            1. Executive Assessment Summary
          </h3>
          <p style={{ fontSize: 13.5, color: 'var(--text-main)', lineHeight: 1.7 }}>
            A machine-learning risk evaluation was conducted on {result.company_name} using native XGBoost trained on synthetic financial examples. The model classified the entity as <strong>{result.risk_level}</strong> with a synthetic-model risk score of <strong>{result.failure_probability_percent}%</strong> and an overall Business Health Score of <strong>{result.health_score}/100</strong>.
          </p>
        </div>

        <p className="provenance-banner">Classification threshold: {(result.classification_threshold * 100).toFixed(2)}%; class: {result.predicted_class}. Presentation bands use the unrounded score: low ≤30%, moderate ≤60%, high &gt;60%. Synthetic Health Score = clip(round(100 × (1 − uncalibrated model score) + clip(5 × (Z-proxy − 1.8), −15, 15)), 5, 98). This demonstration indicator is not an official financial rating. Real Data Mode uses the separate research formula round(100 × (1 − calibrated score)).</p>
        {/* 2. FINANCIAL DISTRESS SCORECARD */}
        <div style={{ marginBottom: 30 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', paddingBottom: 6, marginBottom: 12 }}>
            2. Financial Proxy Scorecard
          </h3>
          <div className="table-scroll" role="region" aria-label="Report financial ratios" tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Indicator Name</th>
                <th className="numeric">Observed Value</th>
                <th>Project Guide</th>
                <th>Risk Status</th><th>Interpretation / assumptions</th>
              </tr>
            </thead>
            <tbody>
              {result.ratios.map((r, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 700 }}>{r.name}</td>
                  <td className="numeric">{r.value} {r.unit}</td>
                  <td style={{ color: 'var(--text-muted)' }}>{r.benchmark}</td>
                  <td>
                    <span className={`risk-level-tag ${r.status === 'healthy' ? 'tag-green' : r.status === 'warning' ? 'tag-yellow' : 'tag-red'}`} style={{ fontSize: 10, padding: '2px 8px' }}>
                      {r.status.toUpperCase()}
                    </span>
                  </td><td>{r.interpretation}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>

        {/* 3. SHAP EXPLAINABILITY ATTRIBUTIONS */}
        <div style={{ marginBottom: 30 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', paddingBottom: 6, marginBottom: 12 }}>
            3. Explainable AI (SHAP) Factor Attribution
          </h3>
          <div className="responsive-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div style={{ padding: '14px', background: 'var(--danger-light)', border: '1px solid var(--danger-border)', borderRadius: 8 }}>
              <strong style={{ fontSize: 13, color: 'var(--danger-text)', display: 'block', marginBottom: 8 }}>
                🔴 Key Risk Contributors (+ SHAP)
              </strong>
              {result.top_risk_drivers.map((f, idx) => (
                <div key={idx} style={{ fontSize: 12.5, color: 'var(--text-main)', marginBottom: 6 }}>
                  • <strong>{f.label}:</strong> +{f.shap_value.toFixed(2)} ({f.explanation})
                </div>
              ))}
            </div>

            <div style={{ padding: '14px', background: 'var(--success-light)', border: '1px solid var(--success-border)', borderRadius: 8 }}>
              <strong style={{ fontSize: 13, color: 'var(--success-text)', display: 'block', marginBottom: 8 }}>
                🟢 Negative model contributors (− SHAP)
              </strong>
              {result.top_mitigating_factors.map((f, idx) => (
                <div key={idx} style={{ fontSize: 12.5, color: 'var(--text-main)', marginBottom: 6 }}>
                  • <strong>{f.label}:</strong> {f.shap_value.toFixed(2)} ({f.explanation})
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 4. PREVENTIVE RECOMMENDATIONS */}
        <div style={{ marginBottom: 30 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', paddingBottom: 6, marginBottom: 12 }}>
            4. Analytical Preventive Review Recommendations
          </h3>
          <p>Requires management validation before implementation. Preventive effectiveness has not been experimentally established.</p>
          {result.recommendations.map((rec, idx) => (
            <div key={idx} className="report-recommendation" style={{ marginBottom: 14, padding: '12px 16px', background: 'var(--bg-subtle)', borderRadius: 8, borderLeft: `4px solid ${rec.priority === 'HIGH' ? 'var(--danger)' : rec.priority === 'MEDIUM' ? 'var(--warning)' : 'var(--success)'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ fontSize: 13.5, color: 'var(--text-main)' }}>{rec.title}</strong>
                <span style={{ fontSize: 10, fontWeight: 800, color: rec.priority === 'HIGH' ? 'var(--danger-text)' : 'var(--warning-text)' }}>
                  {rec.priority} PRIORITY
                </span>
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 }}>{rec.description}</p>
              <RecommendationEvidence matchedConditions={rec.matched_conditions} />
              <div style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600 }}>
                Unmeasured potential benefit: {rec.expected_impact}
              </div>
            </div>
          ))}
        </div>

        <section className="report-inputs" aria-labelledby="report-inputs-title">
          <h3 id="report-inputs-title">Appendix A. Inputs used for this assessment</h3>
          <p>Synthetic Demonstration Mode · Model {result.model_version || 'Unavailable for this analysis.'}</p>
          <p>These are the validated values retained with this analysis. Dollar amounts are in USD.
            The form requests 12 months of income and cash flow and period-end balance sheet amounts.
            Reporting dates are unavailable in the retained inputs.</p>
          <table className="data-table" aria-labelledby="report-inputs-title">
            <thead><tr><th scope="col">Input and unit</th><th scope="col">Recorded value</th></tr></thead>
            <tbody>{businessInputGroups.flatMap(group => group.fields.map(field => {
              const value = result.inputs?.[field.name];
              return <tr key={field.name}>
                <th scope="row">{field.label}{field.name === 'ar_turnover' && ' (times per year)'}</th>
                <td data-input={field.name}>{typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.trim()
                  ? String(value) : 'Unavailable for this analysis.'}</td>
              </tr>;
            }))}</tbody>
          </table>
        </section>

        {/* FOOTER DISCLAIMER */}
        <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 16, fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          {result.warnings?.map(warning => <p key={warning}>{warning}</p>)}
          <strong>Academic & Methodological Notice:</strong> BizGuard AI is an early-warning decision support prototype developed for final-year engineering / AI research. Synthetic model scores and SHAP contributions describe the trained demonstration model. SHAP does not establish causes of bankruptcy; recommendations have no measured effectiveness.
        </div>
      </div>
    </div>
  );
};
