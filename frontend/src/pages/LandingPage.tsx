import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { ActivePage, AnalysisResult, BusinessInput } from '../types/bizguard';
import { PRESET_PROFILES, getDemoAnalysis } from '../services/api';
import { RiskGauge } from '../components/RiskGauge';

export function LandingPage({ setActivePage, onSelectPreset }: {
  setActivePage: (page: ActivePage) => void;
  onSelectPreset: (preset: BusinessInput) => void;
}) {
  const [selectedDemoIndex, setSelectedDemoIndex] = useState(0);
  const [preview, setPreview] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const currentDemo = PRESET_PROFILES[selectedDemoIndex];

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    getDemoAnalysis(currentDemo.id).then(value => { if (active) setPreview(value); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [currentDemo.id, attempt]);

  return <div className="page-wrapper landing-page">
    <section className="landing-layout" aria-label="Financial risk workspace">
      <div className="landing-intro">
        <span className="eyebrow">BizGuard AI</span>
        <h1>Business financial risk assessment</h1>
        <p>Review a model score, see which financial indicators influenced it, and explore the preventive actions it suggests for review.</p>
        <div className="record-actions">
          <button className="btn-primary" onClick={() => onSelectPreset(currentDemo.data)}>
            Explore Sample Dashboard <ChevronRight size={16} aria-hidden />
          </button>
          <button className="btn-secondary" onClick={() => setActivePage('input')}>Analyze Custom Business</button>
        </div>
      </div>
      <section className="card sample-panel" aria-label="Live model preview">
        <div className="card-header"><h2>Sample assessment</h2><span className="count-badge">Synthetic data</span></div>
        <label htmlFor="sample-company">Sample business</label>
        <select id="sample-company" value={selectedDemoIndex} onChange={event => setSelectedDemoIndex(Number(event.target.value))}>
          {PRESET_PROFILES.map((profile, index) => <option key={profile.id} value={index}>{profile.data.company_name}</option>)}
        </select>
        {error ? <div className="error-banner">
          <p role="alert">{error}</p>
          <button type="button" className="btn-secondary" onClick={() => {
            setError('');
            setAttempt(value => value + 1);
          }}>Retry sample preview</button>
        </div> : preview
          ? <div className="sample-score">
            <RiskGauge probabilityPercent={preview.failure_probability_percent} riskLevel={preview.risk_level} size={194} />
            <div className="sample-metrics">
              <p><span>Health Score</span><strong>{preview.health_score} <small>/ 100</small></strong></p>
              <p><span>Industry</span><strong>{currentDemo.data.industry}</strong></p>
            </div>
          </div> : <p className="sample-loading" role="status">Loading the sample assessment…</p>}
        <button className="text-button" onClick={() => onSelectPreset(currentDemo.data)}>Open sample analysis <ArrowUpRight size={14} aria-hidden /></button>
      </section>
    </section>
    <dl className="landing-flow grid-3">
      <div><dt>Model prediction</dt><dd>XGBoost produces a score from the supplied financial and operational inputs.</dd></div>
      <div><dt>Model explanation</dt><dd>SHAP shows which inputs raised or lowered the model output.</dd></div>
      <div><dt>Preventive review</dt><dd>Rule-based suggestions identify items to review before deciding on action.</dd></div>
    </dl>
  </div>;
}
