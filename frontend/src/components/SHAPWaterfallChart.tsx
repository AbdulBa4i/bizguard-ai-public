import React from 'react';
import { ShapFactor } from '../types/bizguard';
import { HelpCircle, TrendingUp, TrendingDown } from 'lucide-react';

interface SHAPWaterfallChartProps {
  factors: ShapFactor[];
  maxDisplay?: number;
}

export const SHAPWaterfallChart: React.FC<SHAPWaterfallChartProps> = ({
  factors,
  maxDisplay = 8
}) => {
  const displayFactors = factors.slice(0, maxDisplay);
  const maxImpact = Math.max(...displayFactors.map(f => f.impact_magnitude), 0.35);

  return (
    <div className="shap-chart-wrapper">
      <div className="chart-legend">
        <span className="value-positive">
          <TrendingDown size={14} aria-hidden /> Negative · lower model output
        </span>
        <span className="value-critical">
          <TrendingUp size={14} aria-hidden /> Positive · raise model output
        </span>
      </div>

      {displayFactors.map((factor, idx) => {
        const isRisk = factor.shap_value > 0;
        const isNeutral = factor.shap_value === 0;
        const percentWidth = Math.min((factor.impact_magnitude / maxImpact) * 45, 45); // up to 45% each side

        return (
          <div key={idx} className="shap-bar-row" title={factor.explanation}>
            <div className="shap-label-col">
              <span aria-hidden style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: isNeutral ? 'var(--text-muted)' : isRisk ? 'var(--danger)' : 'var(--success)', marginRight: 8 }} />
              {factor.label}
            </div>

            <div className="shap-track">
              <div className="shap-center-line" />
              {isRisk ? (
                <div
                  className="shap-fill-risk"
                  style={{ width: `${percentWidth}%` }}
                />
              ) : (
                <div
                  className="shap-fill-mitigate"
                  style={{ width: `${percentWidth}%` }}
                />
              )}
            </div>

            <div className={`shap-val-col ${isNeutral ? '' : isRisk ? 'shap-val-risk' : 'shap-val-mitigate'}`} style={isNeutral ? {color: 'var(--text-muted)'} : undefined}>
              {isNeutral ? '0.00 (neutral)' : isRisk ? `+${factor.shap_value.toFixed(2)}` : `${factor.shap_value.toFixed(2)}`}
            </div>
          </div>
        );
      })}

      <div style={{ marginTop: 12, padding: '12px 16px', background: 'var(--info-light)', borderRadius: 8, fontSize: 12.5, color: 'var(--info-text)', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <HelpCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          <strong>How to read SHAP (Explainable AI):</strong> Positive values (+) raise the raw XGBoost output relative to its expected log-odds. Negative values (−) lower that output; exactly zero is neutral. Contributions describe the model, not causal protection or measured business outcomes.
        </span>
      </div>
    </div>
  );
};
