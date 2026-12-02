import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { MonthlyOperatingTrend } from '../components/MonthlyOperatingTrend';
import { PrivateHistory } from '../components/PrivateHistory';
import { PRESET_PROFILES } from '../services/api';
import type { ActivePage, AnalysisResult, BusinessInput } from '../types/bizguard';
import hero from '../assets/hero-financial-statement.jpg';

interface DashboardProps {
  currentAnalysis: AnalysisResult | null;
  history: AnalysisResult[];
  authenticated: boolean;
  setActivePage: (page: ActivePage) => void;
  onSelectPreset: (preset: BusinessInput) => void;
  onSelectHistoryItem: (item: AnalysisResult) => void;
}

const financialFields = [
  ['revenue', 'Annual revenue'],
  ['net_profit', 'Net profit / loss'],
  ['operating_cash_flow', 'Operating cash flow'],
  ['total_assets', 'Total assets'],
  ['total_liabilities', 'Total liabilities'],
] as const;
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumSignificantDigits: 21,
});

function dollars(amount: unknown) {
  return typeof amount === 'number' && Number.isFinite(amount) ? usd.format(amount).replace('-', '−') : 'Not supplied';
}

export function Dashboard({
  currentAnalysis, history, authenticated, setActivePage, onSelectPreset, onSelectHistoryItem,
}: DashboardProps) {
  const inputs = currentAnalysis?.inputs;
  const latest = history[0];
  const factors = currentAnalysis?.shap_factors ?? [];
  const entries = history.map(item => ({
    id: item.id, name: item.company_name, timestamp: item.timestamp,
    riskPercent: item.failure_probability_percent, health: item.health_score,
    category: item.risk_level, mode: 'Synthetic Demonstration Mode',
  }));

  return <div className="dash-wrap dashboard-page">
    <section className="dash-hero" aria-labelledby="dashboard-headline">
      <div className="dash-hero-copy">
        <p className="dash-kicker">Business risk brief</p>
        <h1 id="dashboard-headline">Read between<br />the <span className="dash-highlight">numbers</span>.</h1>
        <p>Review a model assessment alongside the financial inputs and the evidence behind its result.</p>
        <a className="dash-primary-action" href="#risk">Review risk assessment <ArrowDownRight size={16} aria-hidden /></a>
      </div>
      <div className="dash-hero-art"><img src={hero} width="1120" height="648"
        alt="Financial statements, a calculator and a pen on a dark green desk." /></div>
    </section>

    <section className="dash-overview" id="overview" tabIndex={-1} aria-labelledby="overview-title">
      <header className="dash-company">
        <div>
          <p className="dash-kicker">{currentAnalysis ? 'Selected business · Experiment A' : 'Business overview'}</p>
          <h2 id="overview-title">{currentAnalysis?.company_name ?? 'No assessment selected'}</h2>
          <p className="dash-caption">{currentAnalysis?.industry ? `${currentAnalysis.industry} · ` : ''}
            {authenticated ? 'Synthetic demonstration mode' : 'Guest demo · Sample profiles only. Nothing is saved.'}</p>
        </div>
        {currentAnalysis && <dl className="dash-context-list">
          <dt>Reporting basis</dt><dd>Annual inputs</dd>
          <dt>Fiscal period dates</dt><dd>Not supplied</dd>
          <dt>Health Score</dt><dd>{currentAnalysis.health_score} / 100</dd>
        </dl>}
      </header>
      {inputs ? <>
        <div className="dash-ledger-head"><h3>Financial inputs</h3><span className="dash-caption">Assessment · USD</span></div>
        <dl className="dash-ledger" aria-label="Assessment financial inputs in US dollars">
          {financialFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{dollars(inputs[field])}</dd></div>)}
        </dl>
        <p className="dash-caption dash-ledger-caption">USD · Supplied inputs for this assessment. Statement dates are unavailable.</p>
      </> : <p className="dash-caption dash-no-assessment">Open a saved assessment, enter business data or choose a synthetic sample.</p>}
    </section>

    <section className="dash-risk" id="risk" tabIndex={-1} aria-labelledby="risk-title">
      <div>
        <p className="dash-kicker">Illustrative · Experiment A</p>
        <h2 id="risk-title">Risk intelligence</h2>
        {currentAnalysis && <a className="dash-link" href="#overview">Assessment inputs <ArrowUpRight size={14} aria-hidden /></a>}
      </div>
      <div className="dash-risk-body">
        {currentAnalysis && <div className="dash-risk-score">
          <strong>{currentAnalysis.failure_probability_percent.toFixed(1)}%</strong>
          <span>Synthetic distress score</span>
        </div>}
        <div>
          <p className="dash-risk-label">{currentAnalysis?.risk_level ?? 'No risk assessment selected'}</p>
          <p>The XGBoost result is based on a synthetic demonstration. It has no validated interpretation as a future business-failure probability.</p>
          {currentAnalysis && <details className="dash-disclosure">
            <summary>How to read the SHAP explanation</summary>
            <p>SHAP describes how inputs move the model output. A contribution does not establish what caused the company's condition.</p>
            <p>Native XGBoost · {currentAnalysis.model_version} · Binary decision threshold {(currentAnalysis.classification_threshold * 100).toFixed(2)}%.</p>
            {factors.length > 0 && <>
              <ol className="dash-factors">{factors.slice(0, 4).map(factor => <li key={factor.feature}>
                <strong>{factor.label}</strong> <span>{factor.shap_value > 0 ? '+' : ''}{factor.shap_value.toFixed(2)}</span>
                <p>{factor.explanation}</p>
              </li>)}</ol>
              <button type="button" className="dash-link" onClick={() => setActivePage('shap')}>View SHAP explanation <ArrowUpRight size={14} aria-hidden /></button>
            </>}
          </details>}
        </div>
      </div>
    </section>

    <MonthlyOperatingTrend key={currentAnalysis?.id ?? 'unselected'} authenticated={authenticated} openInsights={() => setActivePage('insights')} />

    <PrivateHistory ledger authenticated={authenticated} records={entries} onReplay={id => {
      const item = history.find(record => record.id === id);
      if (item) onSelectHistoryItem(item);
    }} />

    <section className="dash-workflow" aria-labelledby="dashboard-actions-title">
      <header className="dash-section-head"><h2 id="dashboard-actions-title">Assessment actions</h2></header>
      <div className="dash-actions">
        <button type="button" className="dash-button" onClick={() => setActivePage('input')}>Enter business data</button>
        {currentAnalysis ? <>
          <button type="button" className="dash-button" onClick={() => setActivePage('recommendations')}>Review recommendations</button>
          <button type="button" className="dash-button" onClick={() => setActivePage('reports')}>View report</button>
        </> : latest && <button type="button" className="dash-button" onClick={() => onSelectHistoryItem(latest)}>Open latest assessment <ArrowUpRight size={14} aria-hidden /></button>}
      </div>
      {currentAnalysis && inputs && <details className="dash-disclosure">
        <summary>More assessment inputs and financial ratios</summary>
        <dl className="dash-more-inputs">
          <div><dt>Year-over-year revenue growth</dt><dd>{typeof inputs.sales_growth_yoy === 'number' ? `${inputs.sales_growth_yoy}%` : 'Not supplied'}</dd></div>
          <div><dt>Total debt</dt><dd>{dollars(inputs.total_debt)}</dd></div>
          <div><dt>Employees</dt><dd>{inputs.employee_count?.toLocaleString() ?? 'Not supplied'}</dd></div>
          <div><dt>Revenue per employee</dt><dd>{inputs.employee_count > 0 ? dollars(Math.round(inputs.revenue / inputs.employee_count)) : 'Not supplied'}</dd></div>
        </dl>
        <h3>Financial ratio scorecard</h3>
        <p className="dash-caption">Illustrative guide values</p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Financial ratios table">
          <table className="dash-table dash-ratios">
            <thead><tr><th scope="col">Indicator</th><th scope="col">Observed value</th><th scope="col">Project guide</th><th scope="col">Status</th><th scope="col">Interpretation</th></tr></thead>
            <tbody>{currentAnalysis.ratios.map(ratio => <tr key={ratio.name}>
              <th scope="row">{ratio.name}</th><td>{ratio.value} {ratio.unit}</td><td>{ratio.benchmark}</td>
              <td>{ratio.status}</td><td>{ratio.interpretation}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>}
      <h3>Synthetic sample profiles</h3>
      <div className="dash-actions">{PRESET_PROFILES.map(profile => <button key={profile.id} type="button" className="dash-button"
        onClick={() => onSelectPreset(profile.data)}>{profile.title}</button>)}</div>
    </section>
  </div>;
}
