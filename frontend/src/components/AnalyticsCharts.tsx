import { useState } from 'react';
import type { AnalyticsPeriod, AnalyticsRow, Granularity, TransactionAnalytics } from '../types/transactionAnalytics';

const counts = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });

export function amount(value: string | null, currency = '') {
  if (value === null) return 'Unavailable';
  const [whole, fraction] = value.split('.');
  const number = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (fraction ?? '').padEnd(2, '0');
  return number.replace('-', '−') + (currency ? ' ' + currency : '');
}

export const count = (value: number | null) => value === null ? 'Unavailable' : counts.format(value);

export const percent = (value: string | null) => {
  if (value === null) return 'Unavailable';
  const number = Number(value);
  const magnitude = Math.abs(number).toLocaleString('en', { maximumFractionDigits: 4 });
  return (number < 0 ? '−' : number > 0 ? '+' : '') + magnitude + '%';
};

export function periodText(period: AnalyticsPeriod | null) {
  if (!period?.start || !period.end) return 'Dates unavailable';
  return period.start === period.end ? period.start : period.start + ' to ' + period.end;
}

export const rowName = (row: AnalyticsRow) => row.label ?? 'Unspecified';

export function AnalyticsTable({ rows, currency, label }: {
  rows: AnalyticsRow[]; currency: string; label: string;
}) {
  if (!rows.length) return <p className="analytics-muted">No records in this breakdown.</p>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={label + ' values'}>
    <table className="data-table analytics-data-table">
      <thead><tr><th scope="col">{label}</th><th scope="col">Revenue</th><th scope="col">Units</th>
        <th scope="col">Lines with revenue</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.label ?? ''}><th scope="row">{rowName(row)}</th>
        <td>{amount(row.revenue, currency)}</td><td>{count(row.units)}</td>
        <td>{count(row.revenue_rows)} / {count(row.lines)}</td></tr>)}</tbody>
    </table>
  </div>;
}

function Pagination({ page, setPage, count: steps, size }: {
  page: number; setPage: (index: number) => void; count: number; size: number;
}) {
  if (steps <= size) return null;
  return <div className="analytics-pagination">
    <button className="btn-secondary" type="button" disabled={page === 0}
      onClick={() => setPage(page - 1)}>Previous</button>
    <span aria-live="polite">{page * size + 1}–{Math.min((page + 1) * size, steps)} of {steps}</span>
    <button className="btn-secondary" type="button" disabled={(page + 1) * size >= steps}
      onClick={() => setPage(page + 1)}>Next</button>
  </div>;
}

export function RevenueBars({ title, rows, currency, shareTotal, formatLabel = rowName }: {
  title: string; rows: AnalyticsRow[]; currency: string; shareTotal?: number; formatLabel?: (row: AnalyticsRow) => string;
}) {
  const [page, setPage] = useState(0);
  const size = 6;
  const minimum = Math.min(0, ...rows.map(row => Number(row.revenue)));
  const maximum = shareTotal ?? Math.max(0, ...rows.map(row => Number(row.revenue)));
  const domain = maximum - minimum || 1;
  const axis = -minimum / domain * 100;
  return <section className="analytics-panel" aria-label={title}>
    <h2>{title}</h2>
    {!rows.length || rows.every(row => row.revenue === null)
      ? <p className="analytics-muted">No comparable revenue to chart.</p>
      : <ul className="analytics-bars">
        {rows.slice(page * size, (page + 1) * size).map(row => {
          const value = Number(row.revenue);
          const relative = value / domain * 100;
          const share = value / (shareTotal ?? 1) * 100;
          return <li key={row.label ?? ''}>
            <div><span>{formatLabel(row)}</span>
              <b>{shareTotal && row.revenue !== null
                ? share.toLocaleString('en', { maximumFractionDigits: 2 }) + '%'
                : amount(row.revenue, currency)}</b></div>
            <div className="analytics-bar-track" aria-hidden="true">
              <span style={{ left: axis + Math.min(0, relative) + '%',
                width: Math.abs(relative) + '%' }} data-negative={relative < 0} />
            </div>
          </li>;
        })}
      </ul>}
    <Pagination page={page} setPage={setPage} count={rows.length} size={size} />
  </section>;
}

const buckets: Record<Granularity, string> = { daily: 'Day', weekly: 'Week', monthly: 'Month' };
const dayMs = 86_400_000;
const ordinal = (key: string, grain: Granularity) => grain === 'monthly'
  ? Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7))
  : Date.parse(key + 'T00:00:00Z') / dayMs / (grain === 'weekly' ? 7 : 1);
const abbreviatedDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const abbreviatedMonth = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
export const monthLabel = (row: AnalyticsRow) => abbreviatedMonth.format(new Date(row.label + 'T00:00:00Z'));

function Timeline({ rows, grain, currency }: { rows: AnalyticsRow[]; grain: Granularity; currency: string }) {
  const [page, setPage] = useState(0);
  const size = 16;
  const visible = rows.slice(page * size, (page + 1) * size);
  if (!visible.length) return <p className="analytics-muted">No dated sales in this selection.</p>;
  const lo = Math.min(0, ...rows.map(row => Number(row.revenue)));
  const hi = Math.max(0, ...rows.map(row => Number(row.revenue)));
  const left = 63, right = 745, top = 18, bottom = 204;
  const first = ordinal(visible[0].label!, grain);
  const span = ordinal(visible[visible.length - 1].label!, grain) - first;
  const x = (key: string) => span === 0 ? (left + right) / 2 : left + (ordinal(key, grain) - first) / span * (right - left);
  const y = (value: number) => bottom - (value - lo) / (hi - lo || 1) * (bottom - top);
  const populated = visible.filter(row => row.revenue !== null);
  const ticks = visible.filter((_, index) => index === 0 || index === visible.length - 1);
  return <>
    {populated.length > 0 ? <svg className="analytics-line" viewBox="0 0 764 244" role="img"
      aria-label={buckets[grain] + ' revenue trend. Exact values are in the table below.'}>
      <line x1={left} x2={right} y1={y(0)} y2={y(0)} className="analytics-grid-line" />
      {[...new Set([hi, lo])].map(value => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} className="analytics-grid-line" />
        <text x={left - 6} y={y(value) + 4} textAnchor="end">{compact.format(value)}</text>
      </g>)}
      <path className="analytics-trend-line" d={visible.map((row, index) => {
        if (row.revenue === null) return '';
        const last = visible[index - 1];
        const consecutive = last?.revenue != null && Math.abs(ordinal(row.label!, grain) - ordinal(last.label!, grain) - 1) < 0.001;
        return (consecutive ? 'L' : 'M') + x(row.label!) + ' ' + y(Number(row.revenue));
      }).join(' ')} />
      {populated.map(row => <circle key={row.label} cx={x(row.label!)} cy={y(Number(row.revenue))} r="4">
        <title>{row.label} · {amount(row.revenue, currency)}</title>
      </circle>)}
      {ticks.map((row, index) => <text key={row.label} x={x(row.label!)} y="229"
        textAnchor={first === ordinal(ticks[ticks.length - 1].label!, grain) ? 'middle' : index === 0 ? 'start' : 'end'}>
        {grain === 'monthly' ? monthLabel(row) : abbreviatedDate.format(new Date(row.label + 'T00:00:00Z'))}
      </text>)}
    </svg> : <p className="analytics-muted">No comparable revenue to chart on this page.</p>}
    <details className="analytics-values"><summary>View exact values</summary>
      <AnalyticsTable rows={visible} currency={currency} label={grain === 'weekly' ? 'Week starting Monday' : buckets[grain]} />
    </details>
    <Pagination page={page} setPage={setPage} count={rows.length} size={size} />
  </>;
}

export function RevenueTrend({ analytics }: { analytics: TransactionAnalytics }) {
  const [grain, setGrain] = useState<Granularity>('daily');
  return <section className="analytics-panel analytics-trend" aria-labelledby="analytics-trend-title">
    <div className="analytics-panel-heading">
      <h2 id="analytics-trend-title">Revenue over time</h2>
      <label>Group by
        <select value={grain} onChange={event => setGrain(event.target.value as Granularity)}>
          <option value="daily">Day</option><option value="weekly">Week</option><option value="monthly">Month</option>
        </select>
      </label>
    </div>
    <Timeline key={grain} rows={analytics.trends[grain]} currency={analytics.currency ?? ''} grain={grain} />
  </section>;
}
