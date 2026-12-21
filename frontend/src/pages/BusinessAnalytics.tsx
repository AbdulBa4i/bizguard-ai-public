import { useEffect, useState } from 'react';
import { Database, FileText } from 'lucide-react';
import { getTransactionAnalytics, listTransactionDatasets } from '../services/api';
import type { TransactionDataset } from '../services/api';
import type { AnalyticsFilters, Dimension, TransactionAnalytics } from '../types/transactionAnalytics';
import { amount, count, monthLabel, percent, periodText, RevenueBars, RevenueTrend } from '../components/AnalyticsCharts';
import { AnalyticsMethodology, AnalyticsReport, Findings, QualityNotes } from '../components/AnalyticsReport';
import './business-analytics.css';

const FIELDS = { product: 'Product', category: 'Category', region: 'Region' } as const;
const EMPTY_FILTERS: AnalyticsFilters = { start: '', end: '', product: '', category: '', region: '' };
const DATASETS_PER_PAGE = 20;

function savedSelection(account: string): { id: string; filters: AnalyticsFilters } {
  try {
    const value = JSON.parse(sessionStorage.getItem('bizguard:analytics:' + account) ?? 'null');
    if (typeof value?.id === 'string' &&
        Object.keys(EMPTY_FILTERS).every(key => typeof value.filters?.[key] === 'string')) return value;
  } catch {
    // The workspace still works if settings storage is unavailable.
  }
  return { id: '', filters: EMPTY_FILTERS };
}

function DashboardResults({ data, filters }: { data: TransactionAnalytics; filters: AnalyticsFilters }) {
  const m = data.metrics;
  const currency = data.currency ?? '';
  const totals = [
    ['Total revenue', amount(m.revenue, currency)],
    ['Total transactions', count(m.transactions)],
    ['Average order value', amount(m.average_order_value, currency)],
    ['Total units sold', count(m.units)],
    ['Recorded revenue change', percent(m.growth_percent)],
    ['Average selling price', amount(m.average_selling_price, currency)],
  ];
  const products = data.breakdowns.product;
  const shareTotal = Number(m.revenue);
  const showShares = shareTotal > 0 && products.every(row => row.revenue !== null && Number(row.revenue) >= 0);

  return <>
    <section className="analytics-overview" aria-labelledby="analytics-overview-title">
      <div className="analytics-overview-title">
        <div><h2 id="analytics-overview-title">{data.dataset.name}</h2>
          <p>{periodText(data.period)} · {count(data.quality.lines)} included lines</p></div>
        {data.dataset.business_name && <span>{data.dataset.business_name}</span>}
      </div>
      <dl className="analytics-kpis">{totals.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}</dl>
      {data.comparison?.growth_percent != null
        ? <p className="analytics-comparison">Recorded revenue compares with {periodText(data.comparison.previous)}. Each day has observations, but export completeness is unverified.</p>
        : <p className="analytics-comparison">Growth requires observations on every day in both equal-length periods, valid same-currency revenue, no undated matching rows and positive prior revenue.</p>}
      <QualityNotes data={data} dateFiltered={Boolean(filters.start || filters.end)} />
    </section>

    <div className="analytics-chart-grid">
      <RevenueTrend analytics={data} />
      <RevenueBars title="Monthly sales comparison" rows={data.trends.monthly} currency={currency} formatLabel={monthLabel} />
      <RevenueBars title="Top five products" rows={products.filter(row => row.label && row.revenue !== null).slice(0, 5)}
        currency={currency} />
      <RevenueBars title="Category performance" rows={data.breakdowns.category} currency={currency} />
      <RevenueBars title="Regional sales distribution" rows={data.breakdowns.region} currency={currency} />
      {showShares ? <RevenueBars title="Product contribution" rows={products} currency={currency} shareTotal={shareTotal} />
        : <section className="analytics-panel"><h2>Product contribution</h2>
          <p className="analytics-muted">Shares require a positive total and a nonnegative revenue value for each product.</p>
        </section>}
    </div>

    <section className="analytics-panel" aria-labelledby="analytics-findings-title">
      <h2 id="analytics-findings-title">Business insights</h2>
      <Findings data={data} />
    </section>
    <details className="analytics-panel analytics-values">
      <summary>How metrics are calculated</summary>
      <AnalyticsMethodology />
    </details>
  </>;
}

export function BusinessAnalytics({ account, onManageDatasets }: {
  account: string; onManageDatasets: () => void;
}) {
  const [selection, setSelection] = useState(() => savedSelection(account));
  const [draft, setDraft] = useState(selection.filters);
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<{ page: number; items: TransactionDataset[]; total: number }>();
  const [catalogError, setCatalogError] = useState('');
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [result, setResult] = useState<{ selection: typeof selection; data: TransactionAnalytics }>();
  const [failure, setFailure] = useState<{ selection: typeof selection; message: string }>();
  const [exportOpen, setExportOpen] = useState(false);
  const data = result?.selection === selection ? result.data : undefined;
  const optionSource = result?.selection.id === selection.id ? result.data : undefined;
  const error = failure?.selection === selection ? failure.message : '';
  const loadingCatalog = catalog?.page !== page;
  const loadingData = Boolean(selection.id && !data && !error);

  useEffect(() => {
    let active = true;
    listTransactionDatasets(page * DATASETS_PER_PAGE, DATASETS_PER_PAGE).then(response => {
      if (!active) return;
      setCatalog({ page, ...response });
      const first = response.items[0];
      if (first) setSelection(current => current.id ? current : { id: first.id, filters: EMPTY_FILTERS });
      else if (response.total === 0) {
        setDraft(EMPTY_FILTERS);
        setSelection({ id: '', filters: EMPTY_FILTERS });
      }
    }).catch((cause: Error) => { if (active) setCatalogError(cause.message); });
    return () => { active = false; };
  }, [page, catalogRetry]);

  useEffect(() => {
    if (!selection.id) return;
    let active = true;
    getTransactionAnalytics(selection.id, selection.filters).then(response => {
      if (!active) return;
      setResult({ selection, data: response });
      try {
        sessionStorage.setItem('bizguard:analytics:' + account, JSON.stringify(selection));
      } catch {
        // Settings persistence is optional.
      }
    }).catch((cause: Error) => { if (active) setFailure({ selection, message: cause.message }); });
    return () => { active = false; };
  }, [account, selection]);

  function selectDataset(id: string) {
    setDraft(EMPTY_FILTERS);
    setSelection({ id, filters: EMPTY_FILTERS });
  }

  if (exportOpen && data) return <div className="page-wrapper analytics-workspace">
    <AnalyticsReport data={data} filters={selection.filters} onClose={() => setExportOpen(false)} />
  </div>;

  const selectedOnPage = catalog?.items.some(item => item.id === selection.id);
  const dateError = draft.start && draft.end && draft.end < draft.start;
  const hasFilters = Object.values(draft).some(Boolean) || Object.values(selection.filters).some(Boolean);
  return <div className="page-wrapper analytics-workspace">
    <header className="analytics-header">
      <div><h1>Business Analytics</h1>
        <p>Review sales from your saved transaction datasets.</p></div>
      <div className="analytics-actions">
        <button className="btn-secondary" type="button" onClick={onManageDatasets}>
          <Database size={16} aria-hidden="true" /> Manage datasets
        </button>
        <button className="btn-primary" type="button" disabled={!data?.quality.lines} onClick={() => setExportOpen(true)}>
          <FileText size={16} aria-hidden="true" /> Preview report
        </button>
      </div>
    </header>

    <section className="analytics-panel analytics-filter-panel" aria-labelledby="analytics-filter-title">
      <h2 id="analytics-filter-title">Dataset and filters</h2>
      <div className="analytics-dataset">
        <label className="analytics-dataset-control">Dataset
          <select value={selection.id} onChange={event => selectDataset(event.target.value)} disabled={!selection.id && !catalog?.items.length}>
            {!selection.id && <option value="">Select a dataset</option>}
            {selection.id && !selectedOnPage && <option value={selection.id}>{optionSource?.dataset.name ?? 'Saved selection'}</option>}
            {catalog?.items.map(item => <option key={item.id} value={item.id}>
              {item.name} · {item.imported_at.slice(0, 10)} · {item.record_count} lines
            </option>)}
          </select>
        </label>
        {!!catalog && catalog.total > DATASETS_PER_PAGE && <nav className="analytics-pagination" aria-label="Dataset options pages">
          <button className="btn-secondary" type="button" disabled={page === 0 || (loadingCatalog && !catalogError)}
            onClick={() => { setCatalogError(''); setPage(page - 1); }}>Previous</button>
          <span>{page + 1} / {Math.ceil(catalog.total / DATASETS_PER_PAGE)}</span>
          <button className="btn-secondary" type="button"
            disabled={(page + 1) * DATASETS_PER_PAGE >= catalog.total || (loadingCatalog && !catalogError)}
            onClick={() => { setCatalogError(''); setPage(page + 1); }}>Next</button>
        </nav>}
      </div>
      {catalogError ? <p role="alert">{catalogError}{' '}
        <button className="text-button" type="button" onClick={() => {
          setCatalogError(''); setCatalogRetry(value => value + 1);
        }}>Retry dataset list</button></p>
        : loadingCatalog && <p className="analytics-muted" role="status">Loading datasets…</p>}

      {selection.id && <form onSubmit={event => {
        event.preventDefault();
        if (!dateError) setSelection({ id: selection.id, filters: draft });
      }}>
        <div className="analytics-fields">
          <label>Start date<input type="date" value={draft.start}
            onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
          <label>End date<input type="date" value={draft.end}
            onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
          {(Object.keys(FIELDS) as Dimension[]).map(name => {
            const options = optionSource?.options[name] ?? [];
            return <label key={name}>{FIELDS[name]}
              <select value={draft[name]} onChange={event => setDraft({ ...draft, [name]: event.target.value })}>
                <option value="">All {name === 'category' ? 'categories' : name + 's'}</option>
                {draft[name] && !options.includes(draft[name]) && <option value={draft[name]}>{draft[name]}</option>}
                {options.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>;
          })}
        </div>
        <div className="analytics-actions">
          <button className="btn-primary" type="submit" disabled={Boolean(dateError)}>Apply filters</button>
          {hasFilters && <button className="text-button" type="button" onClick={() => selectDataset(selection.id)}>Clear filters</button>}
          {dateError && <span role="alert">End date must be on or after the start date.</span>}
        </div>
      </form>}
    </section>

    {catalog?.total === 0 && !selection.id && <section className="analytics-panel">
      <h2>No transaction datasets yet</h2>
      <p>Import and save a transaction CSV in Business Inputs to see its sales figures here.</p>
    </section>}
    {loadingData && <p className="analytics-panel" role="status">Calculating analytics…</p>}
    {error && <div className="analytics-panel" role="alert">
      <p>{error}</p><button className="btn-secondary" type="button" onClick={() => setSelection({ ...selection })}>Retry analytics</button>
    </div>}
    {data && (data.quality.lines > 0
      ? <DashboardResults key={JSON.stringify(selection)} data={data} filters={selection.filters} />
      : <section className="analytics-panel"><h2>No transactions match</h2>
        <p>Choose another dataset or adjust the filters.</p>
        <QualityNotes data={data} dateFiltered={Boolean(selection.filters.start || selection.filters.end)} />
      </section>)}
  </div>;
}
