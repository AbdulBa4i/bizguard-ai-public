import React from 'react';
import { ExplanationWaterfall } from '../components/ExplanationWaterfall';
import { ActivePage, AnalysisResult } from '../types/bizguard';
import { SHAPWaterfallChart } from '../components/SHAPWaterfallChart';
import {
  Cpu,
  Sliders,
  TrendingDown,
  TrendingUp,
  Brain,
  HelpCircle,
  ArrowRight,
  BookOpen
} from 'lucide-react';

interface SHAPExplanationProps {
  result: AnalysisResult | null;
  setActivePage: (page: ActivePage) => void;
}

export const SHAPExplanation: React.FC<SHAPExplanationProps> = ({
  result,
  setActivePage
}) => {
  if (!result) {
    return (
      <div className="page-wrapper" style={{ textAlign: 'center', padding: '80px 24px' }}>
        <h2>No Analysis Data Available.</h2>
        <button className="btn-primary" onClick={() => setActivePage('input')} style={{ marginTop: 20 }}>
          Analyze a Business Now
        </button>
      </div>
    );
  }

  return (
    <div className="page-wrapper">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, flexWrap: 'wrap', gap: 14 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--primary)', fontWeight: 800, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 4 }}>
            <Cpu size={14} /> Explainable Artificial Intelligence (XAI)
          </div>
          <h1 style={{ color: 'var(--text-main)' }}>
            SHAP Feature Attribution: {result.company_name}
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 15 }}>
            XGBoost returned a <strong>{result.failure_probability_percent}% synthetic model score</strong>. The SHAP contributions below add to the raw model output in log-odds.
          </p>
        </div>

        <button className="btn-primary" onClick={() => setActivePage('recommendations')}>
          <Sliders size={16} /> Open preventive review recommendations <ArrowRight size={16} />
        </button>
      </div>

      <div className="card" style={{ marginBottom: 28 }}><ExplanationWaterfall result={result} /></div>

      {/* SHAP DIVERGING BARS */}
      <div className="card" style={{ marginBottom: 28 }}>
        <div className="card-header">
          <div className="card-title">
            <Brain size={18} color="var(--primary)" />
            <span>Local SHAP Contributions (Diverging Bars)</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Base Model Expected Log-Odds: <code>{result.base_value.toFixed(2)}</code>
          </span>
        </div>

        <SHAPWaterfallChart factors={result.shap_factors} maxDisplay={10} />
        <p className="provenance-banner">Log-odds: baseline {result.base_value.toFixed(4)} + all {result.shap_factors.length} contributions = {result.raw_model_output.toFixed(4)}. Apply sigmoid to obtain {(result.failure_probability * 100).toFixed(2)}%. Additivity error: {result.shap_additivity_error.toExponential(2)}.</p>
      </div>

      {/* DETAILED FACTOR TABLE */}
      <div className="card" style={{ marginBottom: 28 }}>
        <div className="card-header">
          <div className="card-title">
            <Cpu size={18} color="var(--primary)" />
            <span>Complete Feature Impact Breakdown</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Sorted by impact magnitude</span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Factor / Metric</th>
                <th>Observed Value</th>
                <th>SHAP Contribution</th>
                <th>Direction</th>
                <th>Executive Business Interpretation</th>
              </tr>
            </thead>
            <tbody>
              {result.shap_factors.map((factor, idx) => {
                const isRisk = factor.shap_value > 0;
                const isNeutral = factor.shap_value === 0;
                return (
                  <tr key={idx}>
                    <td style={{ fontWeight: 700 }}>{factor.label}</td>
                    <td style={{ fontFamily: 'var(--font-numeric)' }}>
                      {typeof factor.feature_value === 'number' && factor.feature_value > 1000
                        ? factor.feature_value.toLocaleString()
                        : factor.feature_value}
                    </td>
                    <td style={{ fontFamily: 'var(--font-numeric)', fontWeight: 800, color: isNeutral ? 'var(--text-muted)' : isRisk ? 'var(--danger-text)' : 'var(--success-text)' }}>
                      {isRisk ? `+${factor.shap_value.toFixed(3)}` : factor.shap_value.toFixed(3)}
                    </td>
                    <td>
                      <span className={`risk-level-tag ${isNeutral ? '' : isRisk ? 'tag-red' : 'tag-green'}`} style={{ fontSize: 10, padding: '2px 8px' }}>
                        {isNeutral ? 'NEUTRAL' : isRisk ? 'RAISES MODEL OUTPUT' : 'LOWERS MODEL OUTPUT'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      {factor.explanation}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ACADEMIC EXPLANATION BOX FOR EXAMINER VIVA */}
      <div className="card" style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, color: 'var(--primary)' }}>
          <BookOpen size={20} />
          <h3 style={{ fontSize: 16, fontWeight: 700 }}>Academic Note on SHAP (SHapley Additive exPlanations)</h3>
        </div>
        <p style={{ fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.7, marginBottom: 10 }}>
          SHAP is rooted in cooperative game theory (Lloyd Shapley, Nobel Memorial Prize). It calculates each feature’s marginal contribution across all possible feature subsets:
        </p>
        <div style={{ background: 'white', padding: '10px 14px', borderRadius: 8, fontFamily: 'var(--font-numeric)', fontSize: 12.5, color: 'var(--text-main)', border: '1px solid var(--border-color)', marginBottom: 12 }}>
          {'ϕ_i = ∑ [ |S|! (|F| - |S| - 1)! / |F|! ] · [ f(S ∪ {i}) - f(S) ]'}
        </div>
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
          In BizGuard AI, <strong>TreeExplainer</strong> computes exact, polynomial-time Shapley values for the trained tree ensemble, with a checked additive reconstruction of the raw model output. These properties do not establish fairness or causality.
        </p>
      </div>
    </div>
  );
};
