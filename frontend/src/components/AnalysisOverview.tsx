import { Activity, ShieldCheck, Fingerprint } from 'lucide-react';

export function AnalysisOverview({name, riskPercent, health, category, threshold, model, mode, meaning}: {
  name:string; riskPercent:number; health:number; category:string; threshold:number;
  model:string; mode:string; meaning:string;
}) {
  return <section className="analysis-overview" aria-label="Analysis overview">
    <div className="analysis-identity"><span className="eyebrow">{mode} · current analysis</span>
      <h2>{name}</h2><p>{meaning}</p><span className="model-stamp"><Fingerprint size={15}/> Native XGBoost · {model}</span></div>
    <div className="overview-metrics">
      <article className="overview-metric"><span className="metric-label"><Activity size={17}/> Business Health Score</span>
        <strong>{health}<small> / 100</small></strong><progress aria-label="Business Health Score" value={health} max={100}/>
        <p>Model-derived analytical indicator</p></article>
      <article className="overview-metric"><span className="metric-label"><ShieldCheck size={17}/>{mode==='Experiment B'?'Estimated bankruptcy risk':'Synthetic distress score'}</span>
        <strong>{riskPercent.toFixed(1)}<small>%</small></strong><p>{category}</p>
        <span className="threshold-note">Binary decision threshold: {(threshold*100).toFixed(2)}%</span></article>
    </div>
  </section>;
}
