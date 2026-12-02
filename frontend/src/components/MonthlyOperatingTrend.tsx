import { useEffect, useState } from 'react';
import { listInsightBusinesses, listObservations } from '../services/insights';
import type { InsightBusiness, Observation } from '../types/insights';

const series = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'total_expenses', label: 'Total expenses' },
] as const;
const monthLabel = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const tickLabel = new Intl.DateTimeFormat('en', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const axisNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 3 });
const plot = { left: 61, right: 620, top: 19, bottom: 180, width: 648 };

function exactAmount(value: string | null, currency: string) {
  if (value === null) return 'Not supplied';
  const [integer, fraction] = value.split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',').replace('-', '−');
  return `${grouped}${fraction === undefined ? '' : '.' + fraction} ${currency}`;
}

function monthIndex(month: string) {
  const [year, number] = month.split('-').map(Number);
  return year * 12 + number - 1;
}

function TrendChart({ business, rows }: { business: InsightBusiness; rows: Observation[] }) {
  const [chosen, setChosen] = useState(rows.length - 1);
  const selected = rows[chosen];
  const currency = business.currency_code;
  const month = (row: Observation) => monthLabel.format(new Date(row.reporting_month + '-01T00:00:00Z'));
  const first = monthIndex(rows[0].reporting_month);
  const last = monthIndex(rows[rows.length - 1].reporting_month);
  const maximum = rows.reduce((max, row) => Math.max(max, Number(row.revenue), Number(row.total_expenses)), 0);
  const roughStep = maximum / 5 || 1;
  const decade = 10 ** Math.floor(Math.log10(roughStep));
  const step = Math.max(10 ** -business.currency_precision,
    (roughStep <= decade ? 1 : roughStep <= decade * 2 ? 2 : roughStep <= decade * 5 ? 5 : 10) * decade);
  const y = (value: number) => plot.bottom - (plot.bottom - plot.top) * value / (step * 5);
  const x = (month: number) => first === last ? (plot.left + plot.right) / 2
    : plot.left + (plot.right - plot.left) * (month - first) / (last - first);
  const points = rows.map(row => ({ ordinal: monthIndex(row.reporting_month), row }));
  const tickCount = Math.min(last - first, 4);
  const ticks = Array.from({ length: tickCount + 1 }, (_, index) =>
    first + (tickCount ? Math.round((last - first) * index / tickCount) : 0));

  function choosePoint(event: React.PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - bounds.left) * plot.width / bounds.width;
    const nearest = points.reduce((best, point, index) =>
      Math.abs(x(point.ordinal) - position) < Math.abs(x(points[best].ordinal) - position) ? index : best, 0);
    setChosen(nearest);
  }

  return <>
    <div className="dash-chart-frame">
      <div>
        <p className="dash-chart-unit">{currency} per month</p>
        <svg className="dash-chart" viewBox="0 0 648 224" role="img" aria-labelledby="dash-chart-title dash-chart-desc"
          onPointerDown={choosePoint} onPointerMove={event => { if (event.pointerType === 'mouse') choosePoint(event); }}>
          <title id="dash-chart-title">Actual monthly revenue and expenses for {business.name}</title>
          <desc id="dash-chart-desc">Revenue is solid and total expenses are dashed. Unreported periods and missing amounts break the lines. Use the month selector or the table for exact {currency} values.</desc>
          {Array.from({ length: 6 }, (_, index) => <g key={index}>
            <path className="dash-chart-grid" d={`M${plot.left} ${y(step * index)}H${plot.right}`} />
            <text x={plot.left - 7} y={y(step * index) + 4} textAnchor="end">{axisNumber.format(step * index)}</text>
          </g>)}
          {ticks.map((ordinal, index) => <text key={ordinal} x={x(ordinal)} y="208"
            textAnchor={ticks.length === 1 ? 'middle' : index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}>
            {tickLabel.format(new Date(`${String(Math.floor(ordinal / 12)).padStart(4, '0')}-${String(ordinal % 12 + 1).padStart(2, '0')}-01T00:00:00Z`))}
          </text>)}
          <path className="dash-chart-cursor" d={`M${x(points[chosen].ordinal)} ${plot.top}V${plot.bottom}`} />
          {series.map(({ key }) => <g key={key} className={`dash-series dash-series-${key}`}>
            <path d={points.map(({ ordinal, row }, index) => {
              if (row[key] === null) return '';
              const previous = points[index - 1];
              const connected = previous?.row[key] != null && previous.ordinal + 1 === ordinal;
              return `${connected ? 'L' : 'M'}${x(ordinal)} ${y(Number(row[key]))}`;
            }).join(' ')} />
            {points.map(({ ordinal, row }, index) => {
              if (row[key] === null) return null;
              const before = points[index - 1];
              const after = points[index + 1];
              const connected = (before?.row[key] != null && before.ordinal === ordinal - 1)
                || (after?.row[key] != null && after.ordinal === ordinal + 1);
              return row === selected || !connected
                ? <circle key={row.id} cx={x(ordinal)} cy={y(Number(row[key]))} r={row === selected ? 4.5 : 2.5} />
                : null;
            })}
          </g>)}
        </svg>
        <div className="dash-chart-legend">
          {series.map(({ key, label }) => <span key={key}><i className={`dash-key-${key}`} aria-hidden="true" />{label}</span>)}
        </div>
      </div>
      <div className="dash-chart-readout">
        <p className="dash-kicker">Selected month</p>
        <h3>{month(selected)}</h3>
        <dl>{series.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{exactAmount(selected[key], currency)}</dd></div>)}</dl>
        {rows.length > 1 && <>
          <label htmlFor="dashboard-month">Choose reporting month</label>
          <input id="dashboard-month" type="range" min={0} max={rows.length - 1} value={chosen}
            aria-valuetext={`${month(selected)}, ${series.map(({ key, label }) => `${label} ${exactAmount(selected[key], currency)}`).join(', ')}`}
            onChange={event => setChosen(Number(event.target.value))} />
        </>}
      </div>
    </div>
    <details className="dash-disclosure">
      <summary>View monthly values ({currency})</summary>
      <div className="table-scroll" role="region" aria-label="Monthly operating values" tabIndex={0}>
        <table className="dash-table">
          <thead><tr><th scope="col">Reporting month</th>{series.map(({ key, label }) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}><th scope="row"><time dateTime={row.reporting_month}>{month(row)}</time></th>
            {series.map(({ key }) => <td key={key}>{exactAmount(row[key], currency)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  </>;
}

function MonthlyBusinessChart({ business }: { business: InsightBusiness }) {
  const [rows, setRows] = useState<Observation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    listObservations(business.id).then(observations => {
      if (active) setRows([...observations].sort((a, b) => a.reporting_month.localeCompare(b.reporting_month)));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [business.id, attempt]);

  return <>
    <p className="dash-caption">{business.name} · {business.currency_code} · {business.accounting_basis} basis</p>
    {failed ? <div className="dash-empty">
      <p role="alert">Could not load monthly observations.</p>
      <button className="dash-button" type="button" onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
      }}>Retry monthly observations</button>
    </div>
      : rows === null ? <p className="dash-empty" role="status">Loading monthly observations…</p>
      : rows.some(row => row.revenue !== null || row.total_expenses !== null)
        ? <TrendChart business={business} rows={rows} />
        : <p className="dash-empty" role="status">No monthly revenue or total expenses are available for this business. Add reported actuals in Future Insights to see a trend.</p>}
  </>;
}

export function MonthlyOperatingTrend({ authenticated, openInsights }: { authenticated: boolean; openInsights: () => void }) {
  const [businesses, setBusinesses] = useState<InsightBusiness[] | null>(null);
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    listInsightBusinesses().then(records => { if (active) setBusinesses(records); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [authenticated, attempt]);
  const business = businesses?.find(item => item.id === selected);

  return <section id="trend" tabIndex={-1} aria-labelledby="trend-title">
    <header className="dash-section-head"><h2 id="trend-title">Monthly operating trend</h2><span>Reported actuals</span></header>
    <p className="dash-caption">Future Insights monthly records are separate from the assessment above. No forecast is displayed.</p>
    {authenticated && !!businesses?.length && <div className="dash-business-select">
      <label htmlFor="dashboard-monthly-business">Monthly business</label>
      <select id="dashboard-monthly-business" value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose a business</option>
        {businesses.map(item => <option key={item.id} value={item.id}>{item.name} · {item.currency_code}</option>)}
      </select>
    </div>}
    {!authenticated ? <div className="dash-empty">
      <p>Sign in to view monthly revenue and expenses from your private Future Insights workspace.</p>
      <button className="dash-button" type="button" onClick={openInsights}>Sign in for monthly records</button>
    </div> : failed ? <div className="dash-empty">
      <p role="alert">Could not load your monthly businesses.</p>
      <button className="dash-button" type="button" onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
      }}>Retry monthly businesses</button>
    </div>
      : businesses === null ? <p className="dash-empty" role="status">Loading monthly businesses…</p>
      : business ? <MonthlyBusinessChart key={business.id} business={business} />
      : <p className="dash-empty" role="status">{businesses.length ? 'Choose a monthly business to view its reported revenue and expenses.'
        : 'Create a business in Future Insights and add reported monthly revenue or expenses to see a trend.'}</p>}
    {authenticated && <button className="dash-link" type="button" onClick={openInsights}>Manage monthly records in Future Insights</button>}
  </section>;
}
