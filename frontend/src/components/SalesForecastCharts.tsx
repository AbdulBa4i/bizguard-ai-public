import { useState } from 'react';
import type { ForecastMetrics, ForecastResult, ForecastSource, HistoricalPoint, Horizon, Method, Target } from '../types/salesForecast';

export const TARGETS: Record<Target, string> = {
  revenue: 'Revenue', transactions: 'Transaction volume', units: 'Net units sold',
};
export const HORIZONS: Record<Horizon, string> = {
  '7d': 'Next 7 days', '30d': 'Next 30 days', '90d': 'Next 90 days', '4w': 'Next 4 weeks', '1m': 'Next calendar month',
};
export const METHODS: Record<Method, string> = {
  naive: 'Last value', mean: 'Trailing moving average', linear: 'Linear trend',
  forest: 'Random Forest', xgboost: 'XGBoost',
};
const numeric = new Intl.NumberFormat('en', { maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const coverageLabels = { observed: 'Observed', confirmed_zero: 'Confirmed zero', unknown: 'Unknown', partial: 'Partial period' };

export function number(value: number | string | null, currency = '') {
  if (value === null) return 'Unavailable';
  return numeric.format(Number(value)).replace('-', '−') + (currency ? ' ' + currency : '');
}

type PlotPoint = {
  date: string;
  actual?: number | null;
  forecast?: number | null;
  lower?: number | null;
  upper?: number | null;
  coverage?: HistoricalPoint['coverage'];
};

export function ForecastChart({ points, label }: { points: PlotPoint[]; label: string }) {
  const values = points.flatMap(point => [point.actual, point.forecast, point.lower, point.upper])
    .filter((value): value is number => value != null);
  if (!values.length) return <p className="analytics-muted">No usable values for this chart.</p>;
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const y = (value: number) => 213 - (value - low) / (high - low || 1) * 193;
  const x = (i: number) => points.length < 2 ? 395 : 70 + i / (points.length - 1) * 670;
  const line = (key: 'actual' | 'forecast') => points.map((row, index) => row[key] == null ? ''
    : (points[index - 1]?.[key] == null ? 'M' : 'L') + x(index) + ' ' + y(row[key]!)).join(' ');
  const intervals = points.flatMap((row, index) => row.lower != null && row.upper != null
    ? [{ x: x(index), low: y(row.lower), high: y(row.upper) }] : []);
  const range = [...intervals.map(interval => interval.x + ',' + interval.high),
    ...intervals.slice().reverse().map(interval => interval.x + ',' + interval.low)].join(' ');
  return <>
    <svg className="analytics-line forecast-line" viewBox="0 0 760 251" role="img" aria-label={label}>
      {[...new Set([low, 0, high])].map(value => <g key={value}>
        <line x1="70" x2="740" y1={y(value)} y2={y(value)} className="analytics-grid-line" />
        <text x="64" y={y(value) + 4} textAnchor="end">{compact.format(value)}</text>
      </g>)}
      {range && <polygon className="forecast-band" points={range} />}
      <path className="analytics-trend-line" d={line('actual')} />
      <path className="forecast-dashed" d={line('forecast')} />
      {points.map((point, index) => (['actual', 'forecast'] as const).map(key => {
        const value = point[key];
        const isolated = points[index - 1]?.[key] == null && points[index + 1]?.[key] == null;
        return value != null && isolated ? <circle key={point.date + key} className={'forecast-dot-' + key}
          cx={x(index)} cy={y(value)} r="4"><title>{point.date} · {number(value)}</title></circle> : null;
      }))}
      <text x="70" y="235" textAnchor="start">{points[0].date}</text>
      {points.length > 1 && <text x="740" y="235" textAnchor="end">{points[points.length - 1].date}</text>}
    </svg>
    <p className="forecast-legend">
      {points.some(point => point.actual != null) && <span><i aria-hidden="true" /> Observed</span>}
      {points.some(point => point.forecast != null) && <span><i className="forecast-legend-projected" aria-hidden="true" /> Forecast</span>}
      {intervals.length > 0 && <span><i className="forecast-legend-band" aria-hidden="true" /> Historical error band</span>}
    </p>
  </>;
}

function ForecastValues({ rows, currency, showObserved, showProjected }: {
  rows: PlotPoint[]; currency: string; showObserved: boolean; showProjected: boolean;
}) {
  const [page, setPage] = useState(0);
  const size = 15;
  const containsBand = rows.some(row => row.lower != null);
  const containsCoverage = rows.some(row => row.coverage);
  const start = page * size;
  return <details className="analytics-values">
    <summary>View period values</summary>
    <div className="table-scroll" role="region" aria-label="Forecast period values" tabIndex={0}>
      <table className="data-table analytics-data-table">
        <thead><tr><th scope="col">Period beginning</th>
          {showObserved && <th scope="col">Observed</th>}
          {containsCoverage && <th scope="col">Coverage</th>}
          {showProjected && <th scope="col">Forecast</th>}
          {containsBand && <th scope="col">Historical error band</th>}</tr></thead>
        <tbody>{rows.slice(start, start + size).map(row => <tr key={row.date}>
          <th scope="row">{row.date}</th>
          {showObserved && <td>{row.actual === undefined ? '—' : number(row.actual, currency)}</td>}
          {containsCoverage && <td>{row.coverage ? coverageLabels[row.coverage] : '—'}</td>}
          {showProjected && <td>{row.forecast == null ? '—' : number(row.forecast, currency)}</td>}
          {containsBand && <td>{row.lower == null ? '—' : number(row.lower, currency) + ' to ' + number(row.upper!, currency)}</td>}
        </tr>)}</tbody>
      </table>
    </div>
    {rows.length > size && <div className="analytics-pagination">
      <button type="button" className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous periods</button>
      <span>{start + 1} to {Math.min(start + size, rows.length)} of {rows.length}</span>
      <button type="button" className="btn-secondary" disabled={start + size >= rows.length}
        onClick={() => setPage(page + 1)}>Next periods</button>
    </div>}
  </details>;
}

export function HistoryProjection({ source, result, target }: { source: ForecastSource; result?: ForecastResult; target: Target }) {
  const history = source.history.map(row => ({
    date: row.date, actual: row.value === null ? null : Number(row.value), coverage: row.coverage,
  }));
  const future = result?.future.map(row => ({ ...row, forecast: row.value })) ?? [];
  if (!history.length) return null;
  return <section className="analytics-panel" aria-labelledby="forecast-timeline-title">
    <h2 id="forecast-timeline-title">{result ? 'Historical and predicted ' : 'Historical '}{TARGETS[target].toLowerCase()}</h2>
    <p className="analytics-muted">Each point is one {source.grain === 'weekly' ? 'Monday-start week'
      : source.grain === 'monthly' ? 'calendar month' : 'calendar day'}. The chart shows up to 90 historical periods.</p>
    <ForecastChart label="Historical observations and future forecasts by period" points={[...history.slice(-90), ...future]} />
    <ForecastValues rows={[...future, ...history.slice().reverse()]} currency={source.currency ?? ''}
      showObserved showProjected={Boolean(future.length)} />
  </section>;
}

function ErrorCells({ metrics, currency }: { metrics: ForecastMetrics; currency: string }) {
  return <><td>{number(metrics.mae, currency)}</td><td>{number(metrics.rmse, currency)}</td>
    <td>{metrics.mape === null ? 'Unavailable' : number(metrics.mape) + '%'} ({metrics.mape_count}/{metrics.count})</td></>;
}

export function ForecastEvaluation({ result }: { result: ForecastResult }) {
  const { evaluation, source } = result;
  const split = evaluation.split;
  const currency = source.currency ?? '';
  const tested = evaluation.holdout;
  return <>
    <section className="analytics-panel" aria-labelledby="forecast-evaluation-title">
      <h2 id="forecast-evaluation-title">Model performance</h2>
      <p>Initial training {split.train_start} to {split.initial_train_end}. Model comparison used {split.validation_origins}
        {' '}validation windows from {split.validation_start} to {split.validation_end}.</p>
      <div className="table-scroll" role="region" aria-label="Chronological validation scores" tabIndex={0}>
        <table className="data-table analytics-data-table">
          <thead><tr><th scope="col">Validation candidate</th><th scope="col">MAE</th><th scope="col">RMSE</th>
            <th scope="col">MAPE (positive actuals)</th></tr></thead>
          <tbody>{evaluation.comparison.map(score => <tr key={score.method}>
            <th scope="row">{METHODS[score.method]}{score.method === evaluation.recommended && ' · Lowest validation MAE'}</th>
            <ErrorCells metrics={score} currency={currency} />
          </tr>)}</tbody>
        </table>
      </div>
      <p>Final holdout for <strong>{METHODS[evaluation.method]}</strong> used {tested.length} periods.
        First period starts {split.holdout_start}. Last period starts {split.holdout_end}.</p>
      <div className="table-scroll" role="region" aria-label="Final holdout metrics" tabIndex={0}>
        <table className="data-table analytics-data-table">
          <thead><tr><th scope="col">MAE</th><th scope="col">RMSE</th><th scope="col">MAPE (positive actuals)</th></tr></thead>
          <tbody><tr><ErrorCells metrics={evaluation.final_test} currency={currency} /></tr></tbody>
        </table>
      </div>
      <p className="analytics-muted">MAE and RMSE measure error in the source units. MAPE uses positive actuals only.
        The final holdout did not select the model. Outliers flagged in the initial training window were retained
        ({evaluation.initial_training_outliers}).</p>
    </section>
    <section className="analytics-panel" aria-labelledby="forecast-holdout-title">
      <h2 id="forecast-holdout-title">Actual versus predicted</h2>
      <ForecastChart label="Observed and predicted values on the final chronological holdout" points={tested} />
      <ForecastValues rows={tested} currency={currency} showObserved showProjected />
    </section>
  </>;
}

export function ForecastSummary({ result }: { result: ForecastResult }) {
  const { version, source, evaluation, insights, future } = result;
  const unit = source.currency ?? '';
  return <>
    <section className="analytics-overview" aria-labelledby="forecast-result-title">
      <div className="analytics-overview-title">
        <div><h2 id="forecast-result-title">{TARGETS[version.target]} forecast</h2>
          <p>{version.product ?? 'All products'} · {HORIZONS[version.horizon]} · {future[0].date} to {future[future.length - 1].date}</p>
        </div>
      </div>
      <dl className="analytics-kpis forecast-kpis">
        <div><dt>Projected total</dt><dd>{number(result.forecast_total, unit)}</dd></div>
        <div><dt>Saved model</dt><dd>{METHODS[version.method]}</dd></div>
        <div><dt>Final holdout MAE</dt><dd>{number(evaluation.final_test.mae, unit)}</dd></div>
      </dl>
      {source.currency === '' && <p>Amounts use the unmarked currency units in this CSV.</p>}
      <p>{evaluation.band_width === null
        ? 'This holdout is too small to show a historical error band.'
        : 'The band uses the 80th percentile of absolute final-holdout errors across forecast steps. Its probability coverage is unverified.'}</p>
      <details className="forecast-provenance">
        <summary>Saved model details</summary>
        <dl>
          <dt>Version</dt><dd>{version.id}</dd>
          <dt>Trained at</dt><dd><time dateTime={version.created_at}>{new Date(version.created_at).toLocaleString()}</time></dd>
          <dt>Training dataset</dt><dd>{version.dataset_id}</dd>
          <dt>Engine and artifact</dt><dd>{version.engine_version} · {version.artifact_sha256.slice(0, 12)}</dd>
          <dt>Data fingerprint</dt><dd>{version.source_sha256.slice(0, 16)}</dd>
        </dl>
      </details>
    </section>
    <section className="analytics-panel" aria-labelledby="forecast-insights-title">
      <h2 id="forecast-insights-title">{version.product && version.target === 'units' ? 'Product demand outlook' : 'Trend interpretation'}</h2>
      <ul className="analytics-findings">{insights.map(insight => <li key={insight.finding}>
        <h3>{insight.finding}</h3>
        {insight.weekday !== undefined && <p>{weekdays[insight.weekday]} had the highest historical average in both four-week blocks.</p>}
        <p>{number(insight.observed, unit)} observed, {number(insight.projected, unit)} projected
          {insight.percent === null ? '.' : ' (' + number(insight.percent) + '% change).'}</p>
        <p className="analytics-muted">Observed period starts {insight.prior_start} through {insight.prior_end}.
          {' '}Forecast period starts {insight.forecast_start} through {insight.forecast_end}.</p>
        <p>{insight.weekday === undefined ? 'Review inventory or staffing against the projected level.'
          : 'Compare the historical peak with the projected weekday value before changing schedules.'}</p>
      </li>)}</ul>
      {version.target === 'units' && <p>Net units sold reflect recorded sales and returns. Stockouts and unmet demand are outside this data.</p>}
      <p>Forecasts begin after the dataset cutoff. They reflect recorded sales and can change when new data arrives.</p>
    </section>
  </>;
}
