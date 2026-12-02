import { useEffect, useState, type FormEvent } from 'react';
import { Download, FileText } from 'lucide-react';
import { generateExecutiveReport, listBusinessRecommendations, listSalesForecasts, listTransactionDatasets,
  request, type TransactionDataset } from '../services/api';
import type { ForecastVersion } from '../types/salesForecast';
import type { RecommendationRun } from '../types/businessRecommendations';
import './executive-report.css';

const sections = [
  ['analytics', 'Financial and sales analytics'],
  ['forecasts', 'Predictive analytics'],
  ['assessment', 'Business risk assessment'],
  ['explainability', 'Explainable AI'],
  ['recommendations', 'Recommendations and risk alerts'],
] as const;
type Section = typeof sections[number][0];
type Assessment = { id: string; company_name: string; mode: string; timestamp: string; model_version: string | null };
type Catalog<T> = { items: T[]; more: boolean };
const pageSize = 20;
const targetNames = { revenue: 'Revenue', transactions: 'Transaction volume', units: 'Product demand' };
const datePart = (value: string | null) => value?.slice(0, 10) || 'Date unavailable';

function useCatalog<T>(load: (offset: number) => Promise<Catalog<T>>) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState(0);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState({ offset: 0 });
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    load(attempt.offset).then(data => {
      if (!active) return;
      setItems(prior => attempt.offset ? [...prior, ...data.items] : data.items);
      setNext(attempt.offset + data.items.length);
      setMore(data.more);
    }).catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  // The workspace remounts its catalogs when the account or dataset changes.
  }, [attempt]);
  return { items, more, busy, error, loadMore: () => setAttempt({ offset: next }),
    retry: () => setAttempt({ offset: attempt.offset }) };
}

function CatalogStatus({ catalog, label }: {
  catalog: { more: boolean; busy: boolean; error: string; loadMore: () => void; retry: () => void }; label: string;
}) {
  if (catalog.busy) return <p role="status">Loading {label}…</p>;
  if (catalog.error) return <p role="alert">{catalog.error} <button type="button" className="btn-secondary" onClick={catalog.retry}>Retry {label}</button></p>;
  return catalog.more ? <button type="button" className="btn-secondary" onClick={catalog.loadMore}>Load more {label}</button> : null;
}

function ReportForm({ dataset }: { dataset: TransactionDataset }) {
  const forecasts = useCatalog<ForecastVersion>(async offset => {
    const result = await listSalesForecasts(dataset.id, offset, pageSize);
    return { items: result.items, more: offset + result.items.length < result.total };
  });
  const assessments = useCatalog<Assessment>(async offset => {
    const result = await request<{ items: Assessment[]; has_more: boolean }>(
      '/explanations/history?offset=' + offset + '&limit=' + pageSize);
    return { items: result.items, more: result.has_more };
  });
  const recommendations = useCatalog<RecommendationRun>(async offset => {
    const result = await listBusinessRecommendations(dataset.id, offset, pageSize);
    return { items: result.items, more: offset + result.items.length < result.total };
  });
  const [enabled, setEnabled] = useState<Section[]>(sections.map(([id]) => id));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [assessmentId, setAssessment] = useState('');
  const [recommendationId, setRecommendation] = useState('');
  const [selectedForecasts, setForecasts] = useState<string[]>([]);
  const [blob, setBlob] = useState<Blob>();
  const [url, setUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const has = (section: Section) => enabled.includes(section);

  useEffect(() => {
    if (!blob) { setUrl(''); return; }
    const address = URL.createObjectURL(blob);
    setUrl(address);
    return () => URL.revokeObjectURL(address);
  }, [blob]);

  const change = () => { setBlob(undefined); setError(''); };
  function toggleSection(id: Section) {
    change();
    setEnabled(values => values.includes(id) ? values.filter(v => v !== id) : [...values, id]);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    change();
    if (start && end && end < start) {
      setError('End date must be on or after the start date.');
      return;
    }
    setGenerating(true);
    try {
      setBlob(await generateExecutiveReport(dataset.id, {
        start: start || null, end: end || null, sections: enabled,
        forecast_ids: has('forecasts') ? selectedForecasts : [],
        assessment_id: (has('assessment') || has('explainability')) && assessmentId ? assessmentId : null,
        recommendation_id: has('recommendations') && recommendationId ? recommendationId : null,
      }));
    } catch (err) { setError((err as Error).message); }
    finally { setGenerating(false); }
  }

  return <div className="executive-layout">
    <form className="card executive-builder" onSubmit={submit} aria-label="Report configuration">
      <fieldset disabled={generating} className="executive-fieldset">
        <legend>Report scope</legend>
        <div className="executive-dates">
          <label>Start date <input type="date" value={start} onChange={e => { change(); setStart(e.target.value); }} /></label>
          <label>End date <input type="date" value={end} onChange={e => { change(); setEnd(e.target.value); }} /></label>
        </div>
        <p>Leave dates blank to include the full dataset. Date filters apply to observed analytics.</p>
        <fieldset className="executive-fieldset executive-checks">
          <legend>Include sections</legend>
          {sections.map(([id, label]) => <label key={id}>
            <input type="checkbox" checked={has(id)} onChange={() => toggleSection(id)} /> {label}
          </label>)}
        </fieldset>
        <p>The cover, executive summary and methodology are included in every report.</p>
        {(has('forecasts') || has('assessment') || has('explainability') || has('recommendations')) &&
          <p>Saved evidence appears with its original dates and scope.</p>}

        {has('forecasts') && <fieldset className="executive-fieldset executive-checks">
          <legend>Saved forecasts</legend>
          {!forecasts.busy && !forecasts.error && !forecasts.items.length && <p>This dataset has no saved forecasts.</p>}
          {forecasts.items.map(version => <label key={version.id}>
            <input type="checkbox" checked={selectedForecasts.includes(version.id)}
              disabled={selectedForecasts.length >= 10 && !selectedForecasts.includes(version.id)}
              onChange={() => {
                change();
                setForecasts(ids => ids.includes(version.id) ? ids.filter(id => id !== version.id) : [...ids, version.id]);
              }} />
            <span>{targetNames[version.target]}{version.product ? ' · ' + version.product : ''}
              {' · '}{version.horizon} · {datePart(version.created_at)} · {version.id.slice(0, 8)}</span>
          </label>)}
          {selectedForecasts.length === 10 && <p>10 saved forecasts selected.</p>}
          <CatalogStatus catalog={forecasts} label="forecasts" />
        </fieldset>}

        {(has('assessment') || has('explainability')) && <div className="executive-source">
          <label htmlFor="executive-assessment">Separate saved assessment</label>
          <select id="executive-assessment" value={assessmentId} onChange={e => { change(); setAssessment(e.target.value); }}>
            <option value="">No assessment selected</option>
            {assessments.items.map(item => <option key={item.id} value={item.id}>
              {item.company_name} · {item.mode === 'research' ? 'Historical research' : 'Synthetic demonstration'} · {datePart(item.timestamp)}
            </option>)}
          </select>
          <CatalogStatus catalog={assessments} label="assessments" />
        </div>}

        {has('recommendations') && <div className="executive-source">
          <label htmlFor="executive-recommendation">Saved recommendation snapshot</label>
          <select id="executive-recommendation" value={recommendationId}
            onChange={e => { change(); setRecommendation(e.target.value); }}>
            <option value="">No recommendation snapshot selected</option>
            {recommendations.items.map(item => <option key={item.id} value={item.id}>
              {item.window_days}-day window · {datePart(item.window_end)} · {item.alert_count} alerts · {item.id.slice(0, 8)}
            </option>)}
          </select>
          <CatalogStatus catalog={recommendations} label="recommendation snapshots" />
        </div>}
        <button className="btn-primary" type="submit"><FileText size={17} aria-hidden /> Generate report</button>
      </fieldset>
      {generating && <p role="status">Generating the PDF from saved evidence…</p>}
      {error && <p role="alert" className="error-banner">{error}</p>}
    </form>

    <section className="card executive-preview" aria-labelledby="executive-preview-title">
      <div className="executive-preview-heading">
        <h2 id="executive-preview-title">Report preview</h2>
        {url && blob && <a className="btn-primary" href={url} download="bizguard-executive-report.pdf">
          <Download size={17} aria-hidden /> Download PDF</a>}
      </div>
      {url && blob ? <><p role="status">PDF ready · {Math.ceil(blob.size / 1024).toLocaleString()} KB</p>
        <iframe title="Executive report PDF preview" src={url + "#view=FitH&navpanes=0"} /></>
        : <p>Generate a report to preview and download the PDF.</p>}
    </section>
  </div>;
}

export function ExecutiveReport({ onManageDatasets }: { onManageDatasets: () => void }) {
  const catalog = useCatalog<TransactionDataset>(async offset => {
    const result = await listTransactionDatasets(offset, pageSize);
    return { items: result.items, more: offset + result.items.length < result.total };
  });
  const [datasetId, setDatasetId] = useState('');
  const dataset = catalog.items.find(item => item.id === datasetId) ?? catalog.items[0];

  return <div className="page-wrapper executive-workspace">
    <header className="executive-intro">
      <h1>Executive Intelligence Report</h1>
      <p>Combine observed performance and saved model evidence in one PDF.</p>
    </header>
    <section className="card executive-dataset" aria-label="Report dataset">
      <label htmlFor="executive-dataset">Dataset</label>
      <select id="executive-dataset" value={dataset?.id ?? ''} disabled={!catalog.items.length}
        onChange={e => setDatasetId(e.target.value)}>
        {!catalog.items.length && <option value="">No dataset selected</option>}
        {catalog.items.map(item => <option value={item.id} key={item.id}>{item.name} · {item.record_count.toLocaleString()} lines</option>)}
      </select>
      <CatalogStatus catalog={catalog} label="datasets" />
      {!catalog.busy && !catalog.items.length && !catalog.error && <p>Import and save a transaction dataset to generate a report.</p>}
      <button type="button" className="btn-secondary" onClick={onManageDatasets}>Manage datasets</button>
    </section>
    {dataset && <ReportForm key={dataset.id} dataset={dataset} />}
  </div>;
}
