import { useEffect, useState } from 'react';
import { periodText } from '../components/AnalyticsCharts';
import { HORIZONS, METHODS, TARGETS } from '../components/SalesForecastCharts';
import {
  generateBusinessRecommendations, getBusinessRecommendations, listBusinessRecommendations,
  listSalesForecasts, listTransactionDatasets,
} from '../services/api';
import type { TransactionDataset } from '../services/api';
import type { AnalysisResult } from '../types/bizguard';
import type {
  RecommendationEntry, RecommendationMetric, RecommendationRun, RecommendationSettings, RecommendationSnapshot,
} from '../types/businessRecommendations';
import type { ForecastVersion } from '../types/salesForecast';
import './business-recommendations.css';

const DATASETS_PER_PAGE = 20;
const RUNS_PER_PAGE = 8;
const sections = { Opportunity: 'Opportunities', Risk: 'Risks and reviews', 'Forecast planning': 'Forecast planning' } as const;
const types = ['Revenue', 'Sales activity', 'Product', 'Category', 'Region', 'Forecast', 'Assessment', 'Data quality'];

function MetricValue({ entry }: { entry: RecommendationMetric }) {
  return <>{entry.value ?? 'Unavailable'}{entry.value != null && entry.unit && (entry.unit === '%' ? '%' : ' ' + entry.unit)}</>;
}

function Evidence({ entry }: { entry: RecommendationEntry }) {
  return <div className="rec-evidence">
    <p>{entry.issue}</p>
    <p className="analytics-muted">{periodText(entry.period)}{entry.previous_period && <> compared with {periodText(entry.previous_period)}</>}</p>
    <dl>{entry.evidence.map(measure => <div key={measure.label}><dt>{measure.label}</dt>
      <dd><MetricValue entry={measure} /></dd></div>)}</dl>
    <p><strong>Suggested action</strong> {entry.action}</p>
    <p className="analytics-muted"><strong>Limitation</strong> {entry.limitation}</p>
  </div>;
}

function Snapshot({ result, onOpenAssessment }: {
  result: RecommendationSnapshot;
  onOpenAssessment?: (id: string) => void;
}) {
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const shown = result.recommendations.filter(entry => (!priority || entry.priority === priority) && (!category || entry.category === category));
  const alerts = shown.filter(entry => entry.alert);
  const overview = result.overview;
  return <>
    <section className="analytics-overview rec-overview" aria-labelledby="rec-health-title">
      <div className="analytics-overview-title">
        <div><h2 id="rec-health-title">Business health overview</h2>
          <p>{result.dataset.name} · {periodText(overview.period)}</p></div>
        <strong>{overview.trend}</strong>
      </div>
      {overview.metrics.length > 0 && <dl className="analytics-kpis rec-kpis">
        {overview.metrics.slice(0, 3).map(entry => <div key={entry.label}><dt>{entry.label}</dt><dd><MetricValue entry={entry} /></dd></div>)}
      </dl>}
      <p>Observed days {overview.covered_days} of {overview.window_days}. {result.forecast_status}</p>
      {overview.notes.map(note => <p key={note}>{note}</p>)}
      {overview.metrics.length > 3 && <details className="rec-overview-details">
        <summary>View performance breakdown</summary>
        <dl>{overview.metrics.slice(3).map(entry => <div key={entry.label}><dt>{entry.label}</dt><dd><MetricValue entry={entry} /></dd></div>)}</dl>
      </details>}
      {result.assessment && <div className="rec-assessment">
        <p><strong>Separate saved assessment</strong> {result.assessment.company_name}
          {' · '}{result.assessment.health_score ?? 'Unavailable'}/100 · {result.assessment.risk_level ?? 'Unavailable'}</p>
        {onOpenAssessment && <button type="button" className="btn-secondary"
          onClick={() => onOpenAssessment(result.assessment!.id)}>Open saved SHAP explanation</button>}
      </div>}
    </section>

    <section className="analytics-panel rec-filter" aria-labelledby="rec-filters-title">
      <h2 id="rec-filters-title">Filter recommendations</h2>
      <div className="rec-fields">
        <label>Priority<select value={priority} onChange={event => setPriority(event.target.value)}>
          <option value="">All priorities</option><option>High</option><option>Medium</option><option>Low</option>
        </select></label>
        <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>{types.map(name => <option key={name}>{name}</option>)}
        </select></label>
      </div>
      <p className="analytics-muted" role="status">{shown.length} recommendations · {alerts.length} alerts</p>
    </section>

    <section className="analytics-panel" aria-labelledby="rec-alerts-title">
      <h2 id="rec-alerts-title">Business alerts</h2>
      {alerts.length ? <ul className="rec-alerts">{alerts.map(entry => <li key={entry.title}>
        <details><summary><strong>{entry.title}</strong><span className="rec-priority" data-priority={entry.priority}>{entry.priority}</span></summary>
          <Evidence entry={entry} /></details>
      </li>)}</ul> : <p>No alerts for this selection.</p>}
    </section>

    {!shown.length && <section className="analytics-panel">
      <h2>No recommendations for this selection</h2>
      <p>{result.recommendations.length ? 'Choose different filters to view more results.' : 'The available evidence did not trigger any recommendation rules.'}</p>
    </section>}
    {(Object.keys(sections) as (keyof typeof sections)[]).map(section => {
      const entries = shown.filter(entry => entry.section === section);
      if (!entries.length) return null;
      return <section className="analytics-panel" key={section} aria-label={sections[section]}>
        <h2>{sections[section]}</h2>
        <div className="rec-cards">{entries.map(entry => <article key={entry.title + entry.category}>
          <header><span>{entry.category}</span><span className="rec-priority" data-priority={entry.priority}>{entry.priority}</span></header>
          <h3>{entry.title}</h3>
          <p>{entry.issue}</p>
          <p><strong>Evidence</strong> {entry.strength}</p>
          <details><summary>View evidence and action</summary><Evidence entry={entry} /></details>
        </article>)}</div>
      </section>;
    })}
  </>;
}

function DatasetRecommendations({ dataset, assessments, onOpenAssessment }: {
  dataset: TransactionDataset;
  assessments: AnalysisResult[];
  onOpenAssessment: (id: string) => void;
}) {
  const [settings, setSettings] = useState<RecommendationSettings>({ days: 7, forecast_id: null, assessment_id: null });
  const [saved, setSaved] = useState<{ items: RecommendationRun[]; total: number }>();
  const [forecasts, setForecasts] = useState<ForecastVersion[]>();
  const [forecastError, setForecastError] = useState('');
  const [savedError, setSavedError] = useState('');
  const [forecastRetry, setForecastRetry] = useState(0);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<RecommendationSnapshot>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setForecastError('');
    listSalesForecasts(dataset.id, 0, 20).then(next => {
      if (active) setForecasts(next.items);
    }).catch((failure: Error) => { if (active) setForecastError(failure.message); });
    return () => { active = false; };
  }, [dataset.id, forecastRetry]);

  useEffect(() => {
    let active = true;
    setSavedError('');
    listBusinessRecommendations(dataset.id, page * RUNS_PER_PAGE, RUNS_PER_PAGE).then(next => {
      if (active) setSaved(next);
    }).catch((failure: Error) => { if (active) setSavedError(failure.message); });
    return () => { active = false; };
  }, [dataset.id, page, revision]);

  async function run(runId?: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = runId ? await getBusinessRecommendations(dataset.id, runId)
        : await generateBusinessRecommendations(dataset.id, settings);
      setResult(response);
      if (!runId) {
        setPage(0);
        setRevision(value => value + 1);
      }
      setNotice(runId ? 'Saved snapshot opened.' : response.reused ? 'The matching snapshot is already in history.' : 'Recommendation snapshot saved.');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <section className="analytics-panel" aria-labelledby="rec-settings-title">
      <h2 id="rec-settings-title">Recommendation settings</h2>
      <form onSubmit={event => { event.preventDefault(); if (!busy) void run(); }}>
        <fieldset className="rec-fields" disabled={busy}>
          <label>Days per window<select value={settings.days}
            onChange={event => setSettings({ ...settings, days: Number(event.target.value) as RecommendationSettings['days'] })}>
            <option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option>
          </select></label>
          <label>Recent saved forecast<select value={settings.forecast_id ?? ''}
            onChange={event => setSettings({ ...settings, forecast_id: event.target.value || null })}>
            <option value="">{forecasts?.length === 0 ? 'No saved forecast for this dataset' : 'No forecast selected'}</option>
            {forecasts?.map(version => <option key={version.id} value={version.id}>
              {TARGETS[version.target]} · {HORIZONS[version.horizon]} · {METHODS[version.method]} · {version.id.slice(0, 8)}
            </option>)}
          </select></label>
          <label>Separate saved assessment<select value={settings.assessment_id ?? ''}
            onChange={event => setSettings({ ...settings, assessment_id: event.target.value || null })}>
            <option value="">No assessment selected</option>
            {assessments.map(assessment => <option key={assessment.id} value={assessment.id}>
              {assessment.company_name} · {assessment.timestamp.slice(0, 10)} · {assessment.id.slice(0, 8)}
            </option>)}
          </select></label>
        </fieldset>
        <p className="analytics-muted">The current window ends on the dataset's latest recorded date. An assessment applies to the business it names.</p>
        <button type="submit" className="btn-primary" disabled={busy}>Generate and save recommendations</button>
      </form>
      {forecastError && <p role="alert">{forecastError}{' '}<button type="button" className="text-button"
        onClick={() => setForecastRetry(value => value + 1)}>Retry forecasts</button></p>}
      {busy && <p role="status">Checking evidence…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>

    {result && <Snapshot key={result.run.id} result={result}
      onOpenAssessment={result.assessment && assessments.some(item => item.id === result.assessment?.id) ? onOpenAssessment : undefined} />}

    <section className="analytics-panel" aria-labelledby="rec-history-title">
      <h2 id="rec-history-title">Recommendation history</h2>
      {savedError ? <p role="alert">{savedError}{' '}<button type="button" className="text-button"
        onClick={() => setRevision(value => value + 1)}>Retry history</button></p> : !saved ? <p role="status">Loading recommendation history…</p>
        : !saved.items.length ? <p>No snapshots saved for this dataset.</p>
        : <ul className="rec-history">{saved.items.map(entry => <li key={entry.id}>
          <div><strong>{entry.window_days}-day window{entry.window_end && ' ending ' + entry.window_end}</strong>
            <p><time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time>
              {' · '}{entry.recommendation_count} recommendations · {entry.alert_count} alerts</p></div>
          <button type="button" className="btn-secondary" disabled={busy}
            aria-label={'Open snapshot ' + entry.id.slice(0, 8)} onClick={() => void run(entry.id)}>Open snapshot</button>
        </li>)}</ul>}
      {saved && saved.total > RUNS_PER_PAGE && <div className="analytics-pagination">
        <button className="btn-secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous snapshots</button>
        <span>Page {page + 1} of {Math.ceil(saved.total / RUNS_PER_PAGE)}</span>
        <button className="btn-secondary" type="button" disabled={(page + 1) * RUNS_PER_PAGE >= saved.total}
          onClick={() => setPage(page + 1)}>Next snapshots</button>
      </div>}
    </section>
  </>;
}

export function BusinessRecommendations({ assessments, onOpenAssessment, onManageDatasets }: {
  assessments: AnalysisResult[];
  onOpenAssessment: (id: string) => void;
  onManageDatasets: () => void;
}) {
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<{ items: TransactionDataset[]; total: number }>();
  const [dataset, setDataset] = useState<TransactionDataset>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    listTransactionDatasets(page * DATASETS_PER_PAGE, DATASETS_PER_PAGE).then(next => {
      if (active) {
        setCatalog(next);
        setDataset(selected => next.total ? selected ?? next.items[0] : undefined);
      }
    }).catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [page, retry]);

  return <div className="page-wrapper analytics-workspace rec-workspace">
    <header className="analytics-header">
      <div><h1>Business Recommendations</h1>
        <p>Review observed sales changes, alerts, and evidence from the saved sources you select.</p></div>
      <button className="btn-secondary" type="button" onClick={onManageDatasets}>Manage datasets</button>
    </header>
    <section className="analytics-panel analytics-filter-panel" aria-labelledby="rec-source-title">
      <h2 id="rec-source-title">Source dataset</h2>
      <div className="analytics-dataset">
        <label className="analytics-dataset-control">Dataset
          <select value={dataset?.id ?? ''} disabled={!catalog?.items.length}
            onChange={event => setDataset(catalog?.items.find(item => item.id === event.target.value) ?? dataset)}>
            {!dataset && <option value="">Select a dataset</option>}
            {dataset && !catalog?.items.some(item => item.id === dataset.id) && <option value={dataset.id}>{dataset.name}</option>}
            {catalog?.items.map(item => <option key={item.id} value={item.id}>{item.name} · {item.record_count} lines</option>)}
          </select>
        </label>
        {catalog && catalog.total > DATASETS_PER_PAGE && <div className="analytics-pagination">
          <button className="btn-secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous datasets</button>
          <span>Page {page + 1} of {Math.ceil(catalog.total / DATASETS_PER_PAGE)}</span>
          <button className="btn-secondary" type="button" disabled={(page + 1) * DATASETS_PER_PAGE >= catalog.total}
            onClick={() => setPage(page + 1)}>Next datasets</button>
        </div>}
      </div>
      {error ? <p role="alert">{error}{' '}<button className="text-button" type="button"
        onClick={() => setRetry(value => value + 1)}>Retry datasets</button></p>
        : !catalog ? <p role="status">Loading datasets…</p>
        : !dataset && <p>Import and save a transaction dataset to generate recommendations.</p>}
    </section>
    {dataset && <DatasetRecommendations key={dataset.id} dataset={dataset} assessments={assessments} onOpenAssessment={onOpenAssessment} />}
  </div>;
}
