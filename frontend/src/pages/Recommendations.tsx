import { RecommendationEvidence } from '../components/RecommendationEvidence';
import React, { useState, useEffect, useMemo } from 'react';
import { ActivePage, AnalysisResult, BusinessInput, ScenarioSimulationRequest, ScenarioSimulationResponse } from '../types/bizguard';
import { simulateScenario, PRESET_PROFILES } from '../services/api';
import {
  Sliders,
  TrendingDown,
  TrendingUp,
  Minus,
  CheckCircle2,
  Sparkles,
  ArrowRight,
  FileText
} from 'lucide-react';

interface RecommendationsProps {
  result: AnalysisResult | null;
  isGuest: boolean;
  setActivePage: (page: ActivePage) => void;
}

export const Recommendations: React.FC<RecommendationsProps> = ({
  result,
  isGuest,
  setActivePage
}) => {
  // What-If Simulator state
  const [debtChange, setDebtChange] = useState<number>(-20);
  const [expenseChange, setExpenseChange] = useState<number>(-10);
  const [revenueChange, setRevenueChange] = useState<number>(10);
  const [cashInjection, setCashInjection] = useState<number>(0);
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<{
    request: ScenarioSimulationRequest;
    demoId?: string;
    simulation?: ScenarioSimulationResponse;
    error?: string;
  } | null>(null);

  const request = useMemo(() => result && ({
    base_input: result.inputs as BusinessInput,
    debt_change_percent: debtChange,
    expense_change_percent: expenseChange,
    revenue_change_percent: revenueChange,
    cash_injection: cashInjection,
  }), [result, debtChange, expenseChange, revenueChange, cashInjection]);
  const demoId = isGuest ? PRESET_PROFILES.find(p => p.data.company_name === result?.company_name)?.id : undefined;
  const current = outcome && outcome.request === request && outcome.demoId === demoId ? outcome : null;
  const simulation = current?.simulation;
  const simulationError = current?.error;
  useEffect(() => {
    if (!request) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await simulateScenario(request, demoId);
        if (active) setOutcome({ request, demoId, simulation: response });
      } catch (e) { if (active) setOutcome({ request, demoId, error: (e as Error).message }); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [request, demoId, attempt]);

  const delta = simulation ? Math.round((simulation.simulated_risk_percent - simulation.original_risk_percent) * 10) / 10 : 0;
  const direction = delta > 0 ? 'worsening' : delta < 0 ? 'improving' : 'unchanged';
  const DeltaIcon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  const tone = delta > 0 ? 'danger' : delta < 0 ? 'success' : 'info';

  if (!result) {
    return (
      <div className="page-wrapper" style={{ textAlign: 'center', padding: '80px 24px' }}>
        <h2>No Active Analysis Available.</h2>
        <button className="btn-primary" onClick={() => setActivePage('input')} style={{ marginTop: 20 }}>
          Analyze a Business First
        </button>
      </div>
    );
  }

  return (
    <div className="page-wrapper">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, flexWrap: 'wrap', gap: 14 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--primary)', fontWeight: 800, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 4 }}>
            <Sliders size={14} /> Preventive Decision Support Module
          </div>
          <h1 style={{ color: 'var(--text-main)' }}>
            Analytical preventive review recommendations & Scenario Simulator
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 15 }}>
            Rule-based suggestions triggered by financial inputs and SHAP contributors. Effects are not measured or guaranteed. Requires management validation before implementation.
          </p>
        </div>

        <button className="btn-primary" onClick={() => setActivePage('reports')}>
          <FileText size={16} /> Preview Audit Report <ArrowRight size={16} />
        </button>
      </div>

      {/* WHAT-IF SENSITIVITY SIMULATOR */}
      <div className="card" style={{ background: 'var(--info-light)', border: '1px solid var(--border-color)', marginBottom: 32, padding: 28 }}>
        <div className="card-header" style={{ borderBottomColor: 'var(--border-color)' }}>
          <div className="card-title" style={{ color: 'var(--info-text)' }}>
            <Sparkles size={20} color="var(--primary)" />
            <span>Interactive What-If Sensitivity Simulator</span>
          </div>
          <span style={{ fontSize: 12, background: 'var(--primary-light)', color: 'var(--info-text)', padding: '3px 10px', borderRadius: 20, fontWeight: 700 }}>
            Real-Time Model Recalculation
          </span>
        </div>

        <p style={{ fontSize: 13.5, color: 'var(--text-main)', marginBottom: 24 }}>
          Adjust strategic parameters below to observe how targeted debt restructuring, cost cuts, or growth initiatives change the model output under simplified assumptions; the score may rise or fall:
        </p>

        <div className="responsive-grid" style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 32, alignItems: 'center' }}>
          {/* SLIDERS */}
          <div>
            <div className="slider-group">
              <div className="slider-header">
                <span>Reduce Total Debt</span>
                <strong style={{ color: debtChange < 0 ? 'var(--success-text)' : 'var(--text-main)' }}>{debtChange}%</strong>
              </div>
              <input
                type="range" aria-label="Debt adjustment percent"
                min="-60"
                max="0"
                step="5"
                className="slider-control"
                value={debtChange}
                onChange={(e) => setDebtChange(parseInt(e.target.value))}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                <span>-60% (Aggressive Paydown)</span>
                <span>0% (No Change)</span>
              </div>
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <span>Optimize Operating Expenses (OPEX Cut)</span>
                <strong style={{ color: expenseChange < 0 ? 'var(--success-text)' : 'var(--text-main)' }}>{expenseChange}%</strong>
              </div>
              <input
                type="range" aria-label="Expense adjustment percent"
                min="-30"
                max="10"
                step="2"
                className="slider-control"
                value={expenseChange}
                onChange={(e) => setExpenseChange(parseInt(e.target.value))}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                <span>-30% (Overhead Rationalization)</span>
                <span>+10% (Expansion)</span>
              </div>
            </div>

            <div className="slider-group">
              <div className="slider-header">
                <span>Accelerate Revenue Growth</span>
                <strong style={{ color: revenueChange > 0 ? 'var(--success-text)' : 'var(--text-main)' }}>+{revenueChange}%</strong>
              </div>
              <input
                type="range" aria-label="Revenue adjustment percent"
                min="0"
                max="40"
                step="5"
                className="slider-control"
                value={revenueChange}
                onChange={(e) => setRevenueChange(parseInt(e.target.value))}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                <span>0% (Current Baseline)</span>
                <span>+40% (Targeted Scale)</span>
              </div>
            </div>
            <div className="input-field-group">
              <label htmlFor="cash-injection">Cash injection ($; source not modeled)</label>
              <input id="cash-injection" type="number" min="0" max="1000000000000" className="form-control"
                value={cashInjection} onChange={e => setCashInjection(Number(e.target.value))} />
            </div>
          </div>

          {/* SIMULATION OUTCOME CARD */}
          <div style={{ background: 'white', padding: 22, borderRadius: 14, border: '1px solid var(--border-color)', textAlign: 'center', boxShadow: 'var(--shadow-sm)' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: 1 }}>
              Synthetic distress score comparison
            </span>

            {simulation ? (
              <div role="status" style={{ marginTop: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: 10 }}>
                  <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>
                    Baseline {simulation.original_risk_percent.toFixed(1)}%
                  </div>
                  <div style={{ fontWeight: 800 }}>
                    Adjusted <span style={{ fontSize: 28 }}>{simulation.simulated_risk_percent.toFixed(1)}%</span>
                  </div>
                </div>

                <div data-direction={direction} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: `var(--${tone}-light)`, color: `var(--${tone}-text)`, padding: '4px 12px', borderRadius: 20, fontSize: 12, fontWeight: 700, margin: '8px 0 14px' }}>
                  <DeltaIcon size={14} aria-hidden />
                  {delta === 0 ? 'No material change in synthetic distress score.' :
                    `Synthetic distress score ${delta > 0 ? 'increased' : 'decreased'} by ${Math.abs(delta).toFixed(1)} percentage points.`}
                </div>

                <div style={{ fontSize: 13, color: 'var(--text-main)', fontWeight: 600 }}>
                  Health Score Change: <span style={{ color: 'var(--primary)', fontWeight: 800 }}>{simulation.health_score_gain > 0 ? '+' : ''}{simulation.health_score_gain} pts</span> ({simulation.original_health_score} → {simulation.simulated_health_score}/100)
                </div>

                <div style={{ marginTop: 14, textAlign: 'left', fontSize: 12, color: 'var(--text-muted)', borderTop: '1px solid var(--border-color)', paddingTop: 10 }}>
                  {simulation.key_takeaways.map((t, idx) => (
                    <div key={idx} style={{ marginBottom: 4 }}>• {t}</div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ padding: '20px 0' }}>
                {simulationError ? <>
                  <p role="alert">{simulationError}</p>
                  <button type="button" className="btn-secondary" onClick={() => {
                    setOutcome(null);
                    setAttempt(value => value + 1);
                  }}>Retry simulation</button>
                </> : <p role="status">Calculating simulated outcome…</p>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* PRIORITIZED PREVENTIVE RECOMMENDATION CARDS */}
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-main)', marginBottom: 18 }}>
          Prioritized preventive review recommendations
        </h2>

        {result.recommendations.map((rec) => (
          <div key={rec.id} className={`rec-card priority-${rec.priority}`}>
            <div className="rec-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  className={`risk-level-tag ${rec.priority === 'HIGH' ? 'tag-red' : rec.priority === 'MEDIUM' ? 'tag-yellow' : 'tag-green'}`}
                  style={{ fontSize: 10, padding: '3px 8px' }}
                >
                  {rec.priority} PRIORITY
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>
                  {rec.category}
                </span>
              </div>
            </div>

            <h3 className="rec-title">{rec.title}</h3>
            <p style={{ fontSize: 13.5, color: 'var(--text-muted)', marginTop: 4 }}>{rec.description}</p>
            <RecommendationEvidence matchedConditions={rec.matched_conditions} />

            <ul className="rec-steps">
              {rec.actionable_steps.map((step, idx) => (
                <li key={idx}>
                  <strong>Step {idx + 1}:</strong> {step}
                </li>
              ))}
            </ul>

            <div className="rec-impact">
              <CheckCircle2 size={15} />
              <span><strong>Unmeasured potential benefit:</strong> {rec.expected_impact}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
