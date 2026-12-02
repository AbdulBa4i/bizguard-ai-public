import { useEffect, useState } from 'react';
import {
  deleteSalesForecast, getSalesForecast, listSalesForecasts, listTransactionDatasets,
  previewSalesForecast, trainSalesForecast,
} from '../services/api';
import type { TransactionDataset } from '../services/api';
import type {
  ForecastPreview, ForecastResult, ForecastSettings, ForecastVersion, Horizon, Method, Target,
} from '../types/salesForecast';
import { ForecastEvaluation, ForecastSummary, HistoryProjection, HORIZONS, METHODS, TARGETS } from '../components/SalesForecastCharts';
import './predictive-analytics.css';

const INITIAL: ForecastSettings = { target: 'revenue', horizon: '7d', product: null, complete_history: false };
const DATASET_PAGE_SIZE = 20;
const VERSION_PAGE_SIZE = 8;

function ForecastWorkspace({ dataset }: { dataset: TransactionDataset }) {
  const [settings, setSettings] = useState(INITIAL);
  const [candidate, setCandidate] = useState<Method | 'auto'>('auto');
  const [source, setSource] = useState<{ settings: ForecastSettings; preview: ForecastPreview }>();
  const [previewError, setPreviewError] = useState('');
  const [previewRetry, setPreviewRetry] = useState(0);
  const [result, setResult] = useState<ForecastResult>();
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [versionPage, setVersionPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [versions, setVersions] = useState<{ items: ForecastVersion[]; total: number }>();
  const [versionError, setVersionError] = useState('');
  const preview = source?.settings === settings ? source.preview : undefined;

  useEffect(() => {
    let current = true;
    previewSalesForecast(dataset.id, settings).then(next => {
      if (current) setSource({ settings, preview: next });
    }).catch((cause: Error) => { if (current) setPreviewError(cause.message); });
    return () => { current = false; };
  }, [dataset.id, settings, previewRetry]);

  useEffect(() => {
    let current = true;
    setVersions(undefined);
    setVersionError('');
    listSalesForecasts(dataset.id, versionPage * VERSION_PAGE_SIZE, VERSION_PAGE_SIZE).then(next => {
      if (current) setVersions(next);
    }).catch((cause: Error) => { if (current) setVersionError(cause.message); });
    return () => { current = false; };
  }, [dataset.id, versionPage, revision]);

  function change(next: ForecastSettings) {
    setPreviewError('');
    setError('');
    setMessage('');
    setResult(undefined);
    setCandidate('auto');
    setSettings(next);
  }

  async function train() {
    setBusy('Comparing models and saving the forecast…');
    setError('');
    setMessage('');
    try {
      const trained = await trainSalesForecast(dataset.id, settings, candidate);
      setResult(trained);
      setMessage('Forecast version saved.');
      setVersionPage(0);
      setRevision(value => value + 1);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  async function open(version: ForecastVersion) {
    setBusy('Loading the saved model…');
    setError('');
    setMessage('');
    try {
      const loaded = await getSalesForecast(dataset.id, version.id);
      setPreviewError('');
      setSettings(loaded.settings);
      setCandidate(loaded.evaluation.requested);
      setResult(loaded);
      setMessage('Forecast loaded from the saved model.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  async function remove(version: ForecastVersion) {
    if (!window.confirm('Delete this saved forecast version?')) return;
    setBusy('Deleting the forecast version…');
    setError('');
    setMessage('');
    try {
      await deleteSalesForecast(dataset.id, version.id);
      if (result?.version.id === version.id) setResult(undefined);
      if (versionPage > 0 && versions?.items.length === 1) setVersionPage(versionPage - 1);
      setRevision(value => value + 1);
      setMessage('Forecast version deleted.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  const products = source?.preview.products ?? [];
  return <>
    <section className="analytics-panel" aria-labelledby="forecast-options-title">
      <h2 id="forecast-options-title">Forecast settings</h2>
      <form onSubmit={event => { event.preventDefault(); if (preview?.ready && !busy) void train(); }}>
        <fieldset className="forecast-fields" disabled={Boolean(busy)}>
          <label>Target<select value={settings.target}
            onChange={event => change({ ...settings, target: event.target.value as Target })}>
            {Object.entries(TARGETS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select></label>
          <label>Forecast horizon<select value={settings.horizon}
            onChange={event => change({ ...settings, horizon: event.target.value as Horizon })}>
            {Object.entries(HORIZONS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select></label>
          <label>Product<select value={settings.product ?? ''}
            onChange={event => change({ ...settings, product: event.target.value || null })}>
            <option value="">All products</option>
            {settings.product && !products.includes(settings.product) && <option value={settings.product}>{settings.product}</option>}
            {products.map(product => <option key={product} value={product}>{product}</option>)}
          </select></label>
          <label>Model<select value={candidate} disabled={!preview?.eligible_models.length}
            onChange={event => setCandidate(event.target.value as Method | 'auto')}>
            <option value="auto">Best validation MAE</option>
            {Object.entries(METHODS).filter(([id]) => preview?.eligible_models.some(method => method.id === id) || id === candidate)
              .map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select></label>
          <label className="forecast-attestation">
            <input type="checkbox" checked={settings.complete_history}
              onChange={event => change({ ...settings, complete_history: event.target.checked })} />
            <span>This CSV covers every transaction between its first and last recorded dates. Count unrecorded sales periods as zero.</span>
          </label>
        </fieldset>
        <div className="analytics-actions">
          <button type="submit" className="btn-primary" disabled={!preview?.ready || Boolean(busy)}>Train and save forecast</button>
          <p className="analytics-muted">Each training run adds a saved version.</p>
        </div>
      </form>
      {previewError && <p role="alert">{previewError}{' '}
        <button type="button" className="text-button" onClick={() => {
          setPreviewError('');
          setPreviewRetry(value => value + 1);
        }}>Retry history check</button></p>}
      {!preview && !previewError && <p role="status">Checking historical coverage…</p>}
      {busy && <p role="status">{busy}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    {preview && <section className="analytics-panel" aria-labelledby="forecast-coverage-title">
      <h2 id="forecast-coverage-title">Historical coverage</h2>
      <p>{preview.contiguous_periods} consecutive usable periods. This horizon requires {preview.required_periods}.</p>
      {preview.reason ? <p className="forecast-warning" role="status">{preview.reason}</p>
        : <p role="status">This history meets the minimum for chronological evaluation.</p>}
      {preview.warnings.length > 0 && <ul>{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
    </section>}

    {result ? <div className="forecast-results" key={result.version.id}>
      <ForecastSummary result={result} />
      <HistoryProjection source={result.source} result={result} target={result.version.target} />
      <ForecastEvaluation result={result} />
    </div> : preview && <HistoryProjection key={JSON.stringify(settings)} source={preview} target={settings.target} />}

    <section className="analytics-panel" aria-labelledby="forecast-versions-title">
      <h2 id="forecast-versions-title">Saved forecast versions</h2>
      {versionError ? <p role="alert">{versionError}{' '}
        <button type="button" className="text-button" onClick={() => setRevision(value => value + 1)}>Retry versions</button></p>
        : !versions ? <p role="status">Loading forecast versions…</p>
        : !versions.items.length ? <p>No saved versions for this dataset.</p>
        : <div className="table-scroll" role="region" aria-label="Forecast versions" tabIndex={0}>
          <table className="data-table analytics-data-table">
            <thead><tr><th scope="col">Version</th><th scope="col">Training date</th><th scope="col">Scope</th>
              <th scope="col">Model</th><th scope="col">Actions</th></tr></thead>
            <tbody>{versions.items.map(version => <tr key={version.id}>
              <th scope="row">{version.id.slice(0, 8)}</th>
              <td><time dateTime={version.created_at}>{new Date(version.created_at).toLocaleString()}</time></td>
              <td>{TARGETS[version.target]} · {HORIZONS[version.horizon]}{version.product && ' · ' + version.product}</td>
              <td>{METHODS[version.method]}</td>
              <td className="forecast-version-actions">
                <button className="btn-secondary" type="button" disabled={Boolean(busy)}
                  aria-label={'Load version ' + version.id.slice(0, 8)} onClick={() => void open(version)}>Load</button>
                <button className="text-button" type="button" disabled={Boolean(busy)}
                  aria-label={'Delete version ' + version.id.slice(0, 8)} onClick={() => void remove(version)}>Delete</button>
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
      {versions && versions.total > VERSION_PAGE_SIZE && <div className="analytics-pagination">
        <button className="btn-secondary" type="button" disabled={versionPage === 0}
          onClick={() => setVersionPage(versionPage - 1)}>Previous versions</button>
        <span>Page {versionPage + 1} of {Math.ceil(versions.total / VERSION_PAGE_SIZE)}</span>
        <button className="btn-secondary" type="button" disabled={(versionPage + 1) * VERSION_PAGE_SIZE >= versions.total}
          onClick={() => setVersionPage(versionPage + 1)}>Next versions</button>
      </div>}
    </section>
  </>;
}

export function PredictiveAnalytics({ onManageDatasets }: { onManageDatasets: () => void }) {
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<{ items: TransactionDataset[]; total: number }>();
  const [selection, setSelection] = useState<TransactionDataset>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setError('');
    listTransactionDatasets(page * DATASET_PAGE_SIZE, DATASET_PAGE_SIZE).then(next => {
      if (current) {
        setCatalog(next);
        if (next.total === 0) setSelection(undefined);
        else setSelection(previous => previous ?? next.items[0]);
      }
    }).catch((cause: Error) => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [page, revision]);

  return <div className="page-wrapper analytics-workspace forecast-workspace">
    <header className="analytics-header">
      <div><h1>Predictive Analytics</h1>
        <p>Forecast sales from a saved transaction dataset and review performance on later periods.</p></div>
      <button className="btn-secondary" type="button" onClick={onManageDatasets}>Manage datasets</button>
    </header>
    <section className="analytics-panel analytics-filter-panel" aria-labelledby="forecast-dataset-title">
      <h2 id="forecast-dataset-title">Source dataset</h2>
      <div className="analytics-dataset">
        <label className="analytics-dataset-control">Dataset
          <select disabled={!catalog?.items.length} value={selection?.id ?? ''}
            onChange={event => setSelection(catalog?.items.find(item => item.id === event.target.value) ?? selection)}>
            {!selection && <option value="">Select a dataset</option>}
            {selection && !catalog?.items.some(item => item.id === selection.id)
              && <option value={selection.id}>{selection.name}</option>}
            {catalog?.items.map(item => <option key={item.id} value={item.id}>
              {item.name} · {item.record_count} lines
            </option>)}
          </select>
        </label>
        {catalog && catalog.total > DATASET_PAGE_SIZE && <div className="analytics-pagination">
          <button className="btn-secondary" type="button" disabled={page === 0}
            onClick={() => setPage(page - 1)}>Previous datasets</button>
          <span>Page {page + 1} of {Math.ceil(catalog.total / DATASET_PAGE_SIZE)}</span>
          <button className="btn-secondary" type="button" disabled={(page + 1) * DATASET_PAGE_SIZE >= catalog.total}
            onClick={() => setPage(page + 1)}>Next datasets</button>
        </div>}
      </div>
      {error ? <p role="alert">{error}{' '}
        <button type="button" className="text-button" onClick={() => setRevision(value => value + 1)}>Retry datasets</button></p>
        : !catalog ? <p role="status">Loading datasets…</p>
        : !selection && <p>Import and save a transaction CSV to check forecast readiness.</p>}
    </section>
    {selection && <ForecastWorkspace key={selection.id} dataset={selection} />}
  </div>;
}
