import { useEffect, useState } from 'react';
import { ExplanationWaterfall, signedShap, type LocalEvidence } from '../components/ExplanationWaterfall';
import { request } from '../services/api';
import './explainability.css';

type Mode = 'demonstration' | 'research';
type HistoryEntry = Pick<LocalEvidence, 'id' | 'timestamp' | 'failure_probability_percent'>
  & { company_name: string; mode: Mode; model_version: string | null };
type Snapshot = LocalEvidence & HistoryEntry & { inputs: Record<string, unknown>; model_sha256?: string | null;
  calibration?: { applied: boolean; slope: number; intercept: number } | null };
type Feature = { feature: string; label: string; mean_absolute_shap: number; percentiles: number[];
  positive: number; negative: number; zero: number };
type Cohort = { model_version: string; dataset: string; sample_count: number; max_additivity_error: number; features: Feature[] };
type ComparisonSide = Pick<LocalEvidence, 'id' | 'base_value' | 'raw_model_output' | 'model_version'
  | 'failure_probability_percent' | 'predicted_class'>;
type Comparison = { left: ComparisonSide; right: ComparisonSide; version_changed: boolean; same_inputs: boolean;
  features: { feature: string; label: string; left_value: number; right_value: number; left_shap: number;
    right_shap: number; difference: number }[] };
const pageSize = 15;
const modeLabel = (mode: Mode) => mode === 'research' ? 'Historical research' : 'Synthetic demonstration';

function readableDate(value: string) {
  const utc = /(Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + 'Z';
  return new Date(utc).toLocaleString();
}

function GlobalExplainer() {
  const [mode, setMode] = useState<Mode>('demonstration');
  const [cohort, setCohort] = useState<Cohort>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [featureIndex, setFeatureIndex] = useState(1);
  useEffect(() => {
    let current = true;
    setCohort(undefined);
    setError('');
    setFeatureIndex(1);
    request<Cohort>('/explanations/global/' + mode).then(data => { if (current) setCohort(data); })
      .catch((err: Error) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [mode, retry]);

  const features = cohort?.features ?? [];
  const leader = features[0];
  const selected = features[featureIndex];
  const displayed = features.slice(0, 10);
  const limit = Math.max(1e-9, ...[...displayed, ...(selected ? [selected] : [])]
    .flatMap(f => f.percentiles.map(Math.abs)));
  const position = (value: number) => 50 + (value / limit) * 47;

  function distribution(feature: Feature) {
    const [p05, p25, p50, p75, p95] = feature.percentiles.map(position);
    return <div className="shap-distribution" aria-hidden="true">
      <span className="shap-distribution-zero" />
      <span className="shap-whisker" style={{ left: p05 + '%', width: (p95 - p05) + '%' }} />
      <span className="shap-iqr" style={{ left: p25 + '%', width: (p75 - p25) + '%' }} />
      <span className="shap-median" style={{ left: p50 + '%' }} />
    </div>;
  }

  return <>
    <section className="card shap-section">
      <h2>Global feature importance</h2>
      <label className="shap-filter">Assessment model <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
        <option value="demonstration">Synthetic demonstration</option><option value="research">Historical research</option>
      </select></label>
      {error ? <p role="alert">{error} <button type="button" className="btn-secondary" onClick={() => setRetry(retry + 1)}>Retry</button></p>
        : !cohort ? <p role="status">Computing SHAP on the held-out records…</p> : <>
          <p className="shap-cohort">{cohort.dataset} · {cohort.sample_count.toLocaleString()} held-out records · Model {cohort.model_version}</p>
          <div className="shap-summary-grid">
            <figure>
              <figcaption>Mean absolute SHAP · largest 10</figcaption>
              {displayed.map(f => <div className="shap-rank" key={f.feature}>
                <span>{f.label}</span><span className="shap-number">{f.mean_absolute_shap.toFixed(5)}</span>
                <span className="shap-rank-track" aria-hidden="true"><span style={{
                  width: (leader.mean_absolute_shap ? f.mean_absolute_shap / leader.mean_absolute_shap * 100 : 0) + '%'
                }} /></span>
              </div>)}
            </figure>
            <figure>
              <figcaption>Signed SHAP summary · largest 10</figcaption>
              <p>Whiskers show the 5th–95th percentile. Boxes show the middle 50%. The marker shows the median.</p>
              <div className="shap-dist-row" aria-hidden="true"><div className="shap-axis">
                <span>−{limit.toPrecision(3)}</span><span>0</span><span>+{limit.toPrecision(3)}</span>
              </div></div>
              {displayed.map(f => <div className="shap-dist-row" key={f.feature}><span>{f.label}</span>{distribution(f)}</div>)}
            </figure>
          </div>
          <p className="shap-limitations">The ranking measures average attribution magnitude on this cohort. Signed values are raw log-odds.
            Maximum reconstruction error {cohort.max_additivity_error.toExponential(2)}.
            Importance can shift across populations and related features.</p>
        </>}
    </section>
    {leader && selected && <>
      <section className="card shap-section">
        <h2>Compare feature impact</h2>
        <label className="shap-filter">Compare with {leader.label} <select value={featureIndex} onChange={e => setFeatureIndex(Number(e.target.value))}>
          {features.slice(1).map((f, i) => <option key={f.feature} value={i + 1}>{f.label}</option>)}
        </select></label>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Feature</th><th>Mean absolute SHAP</th><th>Raised</th><th>Lowered</th><th>Zero</th><th>Median</th></tr></thead>
          <tbody>{[leader, selected].map(f => <tr key={f.feature}><th scope="row">{f.label}</th>
            <td>{f.mean_absolute_shap.toFixed(6)}</td><td>{f.positive}</td><td>{f.negative}</td><td>{f.zero}</td>
            <td>{f.percentiles[2].toFixed(6)}</td></tr>)}</tbody>
        </table></div>
      </section>
      <section className="card shap-section"><h2>Full feature ranking</h2>
        <RankTable features={features} />
      </section>
    </>}
  </>;
}

function RankTable({ features }: { features: Feature[] }) {
  return <details><summary>Show all {features.length} features and signed percentiles</summary>
    <div className="table-scroll"><table className="data-table"><thead><tr><th>Rank</th><th>Feature</th><th>Mean absolute SHAP</th>
      {[5, 25, 50, 75, 95].map(p => <th key={p}>P{p}</th>)}</tr></thead>
      <tbody>{features.map((f, index) => <tr key={f.feature}><td>{index + 1}</td><th scope="row">{f.label}</th>
        <td>{f.mean_absolute_shap.toFixed(6)}</td>
        {f.percentiles.map((p, i) => <td key={i}>{p.toFixed(6)}</td>)}</tr>)}</tbody>
    </table></div>
  </details>;
}

function HistoryExplainer() {
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<HistoryEntry[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [primary, setPrimary] = useState('');
  const [secondary, setSecondary] = useState('');
  const [detail, setDetail] = useState<Snapshot>();
  const [comparison, setComparison] = useState<Comparison>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setRows(undefined);
    setError('');
    request<{items: HistoryEntry[]; has_more: boolean}>('/explanations/history?limit=' + pageSize + '&offset=' + page * pageSize)
      .then(result => { if (current) { setRows(result.items); setMore(result.has_more); } })
      .catch((err: Error) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [page, retry]);

  async function open(id: string) {
    setBusy(true);
    setActionError('');
    setComparison(undefined);
    setDetail(undefined);
    try { setDetail(await request<Snapshot>('/explanations/history/' + encodeURIComponent(id))); }
    catch (err) { setActionError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function compare() {
    setBusy(true);
    setActionError('');
    setComparison(undefined);
    try {
      setComparison(await request<Comparison>('/explanations/compare', { left_id: primary, right_id: secondary }));
    } catch (err) { setActionError((err as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <section className="card shap-section">
      <h2>Explanation history</h2>
      <p>Open the original explanation saved with an assessment. Compare two assessments using compatible evidence.</p>
      {error ? <p role="alert">{error} <button type="button" className="btn-secondary" onClick={() => setRetry(retry + 1)}>Retry</button></p>
        : !rows ? <p role="status">Loading explanation history…</p>
        : !rows.length ? <p>{page ? 'No assessments on this page.' : 'Run and save an assessment to see its explanation here.'}</p>
        : <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Assessment</th><th>Mode</th><th>Saved</th><th>Model version</th><th>Score</th><th>Compare</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            <td><button type="button" className="btn-secondary" disabled={busy} onClick={() => void open(row.id)}>{row.company_name}</button></td>
            <td>{modeLabel(row.mode)}</td><td>{readableDate(row.timestamp)}</td>
            <td><code>{row.model_version || 'Unavailable'}</code></td><td>{row.failure_probability_percent}%</td>
            <td><div className="shap-actions">
              <label><input type="radio" name="shap-left" aria-label={'First assessment ' + row.company_name} checked={primary === row.id}
                onChange={() => { setPrimary(row.id); setComparison(undefined); }} disabled={busy} /> First</label>
              <label><input type="radio" name="shap-right" aria-label={'Second assessment ' + row.company_name} checked={secondary === row.id}
                onChange={() => { setSecondary(row.id); setComparison(undefined); }} disabled={busy} /> Second</label>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
      <div className="shap-actions">
        {page > 0 && <button type="button" className="btn-secondary" disabled={busy || !rows} onClick={() => setPage(page - 1)}>Previous page</button>}
        {more && <button type="button" className="btn-secondary" disabled={busy || !rows} onClick={() => setPage(page + 1)}>Next page</button>}
        <button type="button" className="btn-primary" disabled={busy || !primary || !secondary || primary === secondary}
          onClick={() => void compare()}>Compare selected assessments</button>
      </div>
      {busy && <p role="status">Loading saved explanation…</p>}
      {actionError && <p role="alert">{actionError}</p>}
    </section>
    {comparison && <section className="card shap-section">
      <h2>Assessment comparison</h2>
      <p>{comparison.version_changed ? 'Different model versions' : 'Same model version'} · {comparison.same_inputs ? 'identical model inputs' : 'different model inputs'}.
        Deltas are second minus first in raw log-odds. Each model’s baseline is shown separately.</p>
      <div className="shap-summary-grid">
        {[comparison.left, comparison.right].map((s, i) => <div key={s.id}><h3>{i ? 'Second assessment' : 'First assessment'}</h3>
          <p>Model {s.model_version} · score {s.failure_probability_percent}% · class {s.predicted_class}</p>
          <p>Baseline {s.base_value.toFixed(6)} · model output {s.raw_model_output.toFixed(6)}</p></div>)}
      </div>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>Feature</th><th>First input</th><th>Second input</th>
        <th>First SHAP</th><th>Second SHAP</th><th>SHAP change</th></tr></thead><tbody>
        {comparison.features.map(f => <tr key={f.feature}><th scope="row">{f.label}</th><td>{f.left_value}</td><td>{f.right_value}</td>
          <td>{signedShap(f.left_shap)}</td><td>{signedShap(f.right_shap)}</td><td>{signedShap(f.difference)}</td></tr>)}
      </tbody></table></div>
    </section>}
    {detail && <section className="card shap-section">
      <h2>{detail.company_name}</h2>
      <p>{modeLabel(detail.mode)} · Explained {readableDate(detail.timestamp)}</p>
      <p>Assessment <code>{detail.id}</code></p>
      {detail.model_sha256 && <details><summary>Model artifact fingerprint</summary><code className="shap-fingerprint">{detail.model_sha256}</code></details>}
      <ExplanationWaterfall result={detail} research={detail.mode === 'research'} />
      {detail.calibration?.applied && <p>The displayed percentage uses the saved calibration. Contributions sum to the raw score shown in the waterfall.</p>}
      <h3>Saved feature contributions</h3>
      <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Feature</th><th>Model input value</th><th>Signed SHAP (raw log-odds)</th><th>Direction</th></tr></thead>
        <tbody>{detail.shap_factors.map(f => <tr key={f.feature}><th scope="row">{f.label}</th><td>{f.feature_value}</td>
          <td>{signedShap(f.shap_value)}</td><td>{f.shap_value > 0 ? 'Raised' : f.shap_value < 0 ? 'Lowered' : 'No change'}</td></tr>)}</tbody>
      </table></div>
      <details><summary>Original submitted values</summary><pre className="shap-original">{JSON.stringify(detail.inputs, null, 2)}</pre></details>
    </section>}
  </>;
}

export function Explainability() {
  const [tab, setTab] = useState<'history' | 'global'>('history');
  return <div className="page-wrapper shap-workspace">
    <h1>Explainability</h1>
    <p>Inspect how your assessment was scored and compare the features that influence each model.</p>
    <nav className="shap-actions" aria-label="Explanation views">
      <button type="button" className="btn-secondary" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>Saved explanations</button>
      <button type="button" className="btn-secondary" aria-pressed={tab === 'global'} onClick={() => setTab('global')}>Global SHAP</button>
    </nav>
    {tab === 'history' ? <HistoryExplainer /> : <GlobalExplainer />}
  </div>;
}
