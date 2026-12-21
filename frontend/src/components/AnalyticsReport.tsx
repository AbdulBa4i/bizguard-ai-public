import type { AnalyticsFilters, TransactionAnalytics } from '../types/transactionAnalytics';
import { amount, AnalyticsTable, count, percent, periodText } from './AnalyticsCharts';

export function QualityNotes({ data, dateFiltered }: { data: TransactionAnalytics; dateFiltered: boolean }) {
  const q = data.quality;
  const withoutRevenue = q.lines - q.revenue_rows;
  const withoutQuantity = q.lines - q.quantity_rows;
  return <ul className="analytics-quality">
    {q.mixed_currency && <li>Revenue is withheld because this selection mixes currency markers or marked and unmarked amounts.</li>}
    {data.currency === '' && <li>The revenue amounts have no currency marker. Values are shown in the source units.</li>}
    {(data.currency === '$' || data.currency === '¥') && <li>The source uses {data.currency} with no currency code.</li>}
    {withoutRevenue > 0 && <li>{count(withoutRevenue)} selected {withoutRevenue === 1 ? 'line has' : 'lines have'} missing or invalid revenue.</li>}
    {withoutQuantity > 0 && <li>{count(withoutQuantity)} selected {withoutQuantity === 1 ? 'line has' : 'lines have'} missing or invalid quantities.</li>}
    {q.lines_without_id > 0 && <li>{count(q.lines_without_id)} selected lines have no ID and are excluded from order metrics.</li>}
    {q.undated_matching_rows > 0 && <li>{count(q.undated_matching_rows)} lines matching the product, category and region filters have
      missing or invalid dates and are excluded from {dateFiltered ? 'the selected date range' : 'dated trends and comparisons'}.</li>}
    {q.duplicate_rows > 0 && <li>{count(q.duplicate_rows)} identical lines were removed across the dataset.</li>}
  </ul>;
}

export function Findings({ data }: { data: TransactionAnalytics }) {
  return data.insights.length ? <ul className="analytics-findings">
    {data.insights.map(finding => <li key={finding.finding}>
      <h3>{finding.finding}</h3>
      <p className="analytics-finding-value">{finding.unit === 'money'
        ? amount(finding.value, data.currency ?? '') : percent(finding.value)}
        {' '}{finding.metric}
        {finding.labels.length > 0 && <> · {finding.labels.join(', ')}</>}</p>
      <p className="analytics-muted">{periodText(finding.period)}
        {finding.previous && <> compared with {periodText(finding.previous)}</>}</p>
      <p>{finding.action}</p>
    </li>)}
  </ul> : <p className="analytics-muted">This selection has too little comparable data for a finding.</p>;
}

export function AnalyticsReport({ data, filters, onClose }: {
  data: TransactionAnalytics; filters: AnalyticsFilters; onClose: () => void;
}) {
  const currency = data.currency ?? '';
  const m = data.metrics;
  return <article className="analytics-report">
    <header>
      <div className="analytics-report-controls no-print">
        <button className="btn-secondary" type="button" onClick={onClose}>Back to analytics</button>
        <button className="btn-primary" type="button" onClick={() => window.print()}>Print or save PDF</button>
      </div>
      <h1>Business analytics report</h1>
      <p><strong>{data.dataset.name}</strong> · {data.dataset.business_name ?? 'Account dataset'}</p>
      <p>{periodText(data.period)} · {count(data.quality.lines)} included lines</p>
      <dl className="analytics-report-filters">
        <div><dt>Product</dt><dd>{filters.product || 'All products'}</dd></div>
        <div><dt>Category</dt><dd>{filters.category || 'All categories'}</dd></div>
        <div><dt>Region</dt><dd>{filters.region || 'All regions'}</dd></div>
      </dl>
    </header>

    <section><h2>Executive summary</h2>
      <p>{count(m.transactions)} distinct transactions and {count(m.units).toLowerCase()} units.
        {' '}Reported revenue was <strong>{amount(m.revenue, currency)}</strong>.</p>
      {data.comparison && data.comparison.growth_percent !== null
        ? <p>Recorded revenue changed by {percent(m.growth_percent)} versus {periodText(data.comparison.previous)}.</p>
        : <p>A comparable earlier period is unavailable. Growth requires dated observations every day in both periods, valid same-currency revenue and positive prior revenue.</p>}
    </section>
    <section><h2>Revenue overview</h2>
      <dl className="analytics-report-filters">
        <div><dt>Total revenue</dt><dd>{amount(m.revenue, currency)}</dd></div>
        <div><dt>Recorded revenue change</dt><dd>{percent(m.growth_percent)}</dd></div>
        <div><dt>Average selling price</dt><dd>{amount(m.average_selling_price, currency)}</dd></div>
        {data.comparison && <><div><dt>Comparable current revenue</dt><dd>{amount(data.comparison.current_revenue, currency)}</dd></div>
          <div><dt>Previous period revenue</dt><dd>{amount(data.comparison.previous_revenue, currency)}</dd></div></>}
      </dl>
    </section>
    <section><h2>Transaction analysis</h2>
      <dl className="analytics-report-filters">
        <div><dt>Transactions</dt><dd>{count(m.transactions)}</dd></div>
        <div><dt>Units sold</dt><dd>{count(m.units)}</dd></div>
        <div><dt>Average order value</dt><dd>{amount(m.average_order_value, currency)}</dd></div>
        <div><dt>Orders with complete selected revenue</dt><dd>{count(data.quality.complete_orders)}</dd></div>
      </dl>
    </section>
    <section><h2>Product performance</h2>
      <AnalyticsTable rows={data.breakdowns.product} currency={currency} label="Product" />
    </section>
    <section><h2>Category analysis</h2>
      <AnalyticsTable rows={data.breakdowns.category} currency={currency} label="Category" />
    </section>
    <section><h2>Regional performance</h2>
      <AnalyticsTable rows={data.breakdowns.region} currency={currency} label="Region" />
    </section>
    <section><h2>Sales trends</h2>
      <AnalyticsTable rows={data.trends.monthly} currency={currency} label="Month beginning" />
      <details className="no-print"><summary>View weekly and daily sales</summary>
        <AnalyticsTable rows={data.trends.weekly} currency={currency} label="Week starting Monday" />
        <AnalyticsTable rows={data.trends.daily} currency={currency} label="Day" />
      </details>
    </section>
    <section><h2>Business insights</h2><Findings data={data} /></section>
    <section><h2>Methodology and limitations</h2>
      <AnalyticsMethodology />
      <QualityNotes data={data} dateFiltered={Boolean(filters.start || filters.end)} />
    </section>
  </article>;
}

export function AnalyticsMethodology() {
  return <ul className="analytics-methodology">
    <li>Revenue sums the supplied line amounts. Missing or invalid amounts are excluded. Cost data is unavailable.</li>
    <li>Transactions count distinct IDs after excluding identical source lines. Units sum valid signed whole quantities.</li>
    <li>Average order value uses orders with revenue on every selected line. Average selling price divides paired revenue by net
      units on lines with valid revenue and nonzero quantity. It requires positive net units.</li>
    <li>Dates use YYYY-MM-DD or day/month/year. Weeks start Monday. Date bounds are inclusive. Empty dates are omitted from
      trends. Missing periods are left blank.</li>
    <li>Growth compares recorded revenue with the immediately preceding period of equal length. Both periods need
      observations on every day within the selected scope, no undated matching rows, valid revenue in the same currency,
      and a positive prior total for percentage growth. Daily observations alone cannot verify export completeness.</li>
    <li>Findings use visible revenue by product and region. Period changes of at least 10% are flagged. An unusual month
      differs by at least 50% from the prior three-month average. A repeated peak needs 24 months across two calendar
      years and a peak at least 20% above each year's monthly average. These monthly findings require full calendar
      months within the date bounds, with observations on every calendar day, no undated matching rows and usable revenue on every line.</li>
  </ul>;
}
