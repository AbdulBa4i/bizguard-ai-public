import React from 'react';
import type { AnalysisResult } from '../types/bizguard';

interface RiskGaugeProps {
  probabilityPercent: number;
  riskLevel: AnalysisResult['risk_level'];
  healthScore?: number;
  size?: number;
}

export const RiskGauge: React.FC<RiskGaugeProps> = ({
  probabilityPercent,
  riskLevel,
  healthScore,
  size = 200
}) => {
  const clampedProb = Math.min(Math.max(probabilityPercent, 0), 100);
  const strokeWidth = 16;
  const radius = (size - strokeWidth) / 2;
  const circumference = Math.PI * radius; // Half circle (180 deg)
  const offset = circumference - (clampedProb / 100) * circumference;

  let color = 'var(--success)';
  let tagClass = 'tag-green';

  if (riskLevel === 'HIGH RISK') {
    color = 'var(--danger)';
    tagClass = 'tag-red';
  } else if (riskLevel === 'MODERATE RISK') {
    color = 'var(--warning)';
    tagClass = 'tag-yellow';
  }

  return (
    <div className="risk-dial-container" style={{ width: size, margin: '0 auto' }}>
      <svg width={size} height={size * 0.65} viewBox={`0 0 ${size} ${size * 0.65}`}>

        {/* Background Arc */}
        <path
          d={`M ${strokeWidth / 2} ${size / 2} A ${radius} ${radius} 0 0 1 ${size - strokeWidth / 2} ${size / 2}`}
          fill="none"
          stroke="var(--border-color)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />

        {/* Progress Arc */}
        <path
          d={`M ${strokeWidth / 2} ${size / 2} A ${radius} ${radius} 0 0 1 ${size - strokeWidth / 2} ${size / 2}`}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.8s ease, stroke 0.4s ease' }}
        />

        {/* Center Text */}
        <text
          x={size / 2}
          y={size / 2 - 8}
          textAnchor="middle"
          fontSize={size * 0.19}
          fontWeight="800"
          fill="var(--text-main)"
          fontFamily="inherit"
        >
          {clampedProb.toFixed(1)}%
        </text>

        <text
          x={size / 2}
          y={size / 2 + 16}
          textAnchor="middle"
          fontSize={11}
          fontWeight="600"
          fill="var(--text-muted)"
        >
          Synthetic distress score
        </text>
      </svg>

      <div className={`risk-level-tag ${tagClass}`}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
        {riskLevel}
      </div>

      {healthScore !== undefined && (
        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
          Business Health Score: <strong style={{ color: 'var(--text-main)' }}>{healthScore} / 100</strong>
        </div>
      )}
    </div>
  );
};
