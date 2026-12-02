import {useEffect, useRef, useState} from 'react';
import {CURRENCIES, METRIC_LABELS} from '../types/insights';
import type {Amount, BusinessCreate, InsightBusiness, Metric, Observation, ObservationInput, Readiness} from '../types/insights';
import * as api from '../services/insights';

const AMOUNT_LABELS = {...METRIC_LABELS, opening_cash_balance: 'Opening cash balance (optional)'};
const metrics = Object.keys(METRIC_LABELS) as Metric[];
const amounts = Object.keys(AMOUNT_LABELS) as Amount[];
export function latestCompletedMonth() {
  const today = new Date();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0)).toISOString().slice(0, 7);
}

export function ObservationForm({business, editing, busy, onSave, onCancel}: {
  business: InsightBusiness; editing: Observation | null; busy: boolean;
  onSave: (data: ObservationInput) => Promise<void>; onCancel: () => void;
}) {
  const [month, setMonth] = useState(editing?.reporting_month ?? '');
  const [sourceType, setSourceType] = useState<ObservationInput['source_type']>(editing?.source_type ?? 'financial_statement');
  const [source, setSource] = useState(editing?.source_reference ?? '');
  const [values, setValues] = useState(() => Object.fromEntries(amounts.map(k => [k, editing?.[k] ?? ''])) as Record<Amount, string>);
  const [confirmed, setConfirmed] = useState(false);
  return <form className="card observation-form" aria-describedby="observation-guidance" onSubmit={event => {
    event.preventDefault();
    if (!confirmed) return;
    const data = Object.fromEntries(amounts.map(k => [k, values[k].trim() === '' ? null : values[k].trim()])) as Record<Amount, string | null>;
    void onSave({...data, reporting_month: month, source_type: sourceType, source_reference: source.trim(), actuals_confirmed: true});
  }}>
    <h2>{editing ? 'Correct monthly observation' : 'Add actual monthly observation'}</h2>
    <p id="observation-guidance">{business.currency_code} · {business.currency_precision} decimal places · {business.accounting_basis} basis. Blank measurements remain unavailable, never zero-filled. Supply at least one measurement.</p>
    <p>Revenue and total expenses must be nonnegative. Profit and cash flow may be negative. Reported overdraft balances are accepted with a review warning. Net cash flow covers all activities, not just operating cash flow.</p>
    <fieldset disabled={busy}><legend>Reporting period and source</legend>
      <label htmlFor="insights-month">Completed reporting month (UTC)</label>
      <input id="insights-month" type="month" required max={latestCompletedMonth()} value={month} onChange={e => setMonth(e.target.value)}/>
      <label htmlFor="insights-source-type">Source type</label>
      <select id="insights-source-type" value={sourceType} onChange={e => setSourceType(e.target.value as typeof sourceType)}>
        <option value="financial_statement">Financial statement</option><option value="accounting_ledger">Accounting ledger</option><option value="bank_statement">Bank statement</option>
      </select>
      <label htmlFor="insights-source">Source reference</label>
      <input id="insights-source" required maxLength={256} value={source} onChange={e => setSource(e.target.value)}/>
      <div className="grid-2">{amounts.map(key => <div key={key}>
        <label htmlFor={`insights-${key}`}>{AMOUNT_LABELS[key]}</label>
        <input id={`insights-${key}`} type="text" inputMode="decimal" maxLength={40} value={values[key]} onChange={e => setValues({...values, [key]: e.target.value})}/>
      </div>)}</div>
      <p>Reported net profit is stored independently of revenue minus expenses. Opening/closing balances are reported amounts, never inferred from ratios or cash flow.</p>
      <label className="checkbox-field"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> I confirm these are actual observations for this month from the stated source, not estimates or generated history.</label>
      <div className="record-actions">
        <button className="btn-primary" type="submit">{editing ? 'Save correction' : 'Save observation'}</button>
        {editing && <button className="btn-secondary" type="button" onClick={onCancel}>Cancel correction</button>}
      </div>
    </fieldset>
  </form>;
}

export function ReadinessPanel({readiness}: {readiness: Readiness | null}) {
  const result = readiness?.assessment;
  return <section className="card readiness-panel" aria-label="Financial data readiness">
    <h2>Data readiness</h2>
    <p><strong>Forecasting is not implemented.</strong> Provisional history screens for 3/6/12-month horizons are not evidence of forecast accuracy. Passing a data screen does not establish forecast eligibility.</p>
    {!result ? <p>No recorded assessment. Use “Check data readiness” after entering your observations.</p> : <>
      {readiness?.stale && <p role="alert">This assessment is stale: {readiness.stale_reasons.join(', ')}. Check readiness again before relying on these data-screen results.</p>}
      <p>Policy {result.policy_version} · observation revision {result.observation_revision} · assessed <time dateTime={result.assessed_at}>{result.assessed_at}</time> · completed-month cutoff {result.as_of_month}.</p>
      <h3>Data completeness</h3><p>{result.completeness.observations} observations; {result.completeness.fully_measured_months} fully measured months; {result.completeness.partially_measured_months} partially measured months.</p>
      <p>A fully measured month supplies all five primary metrics. Opening cash is optional and is used only for reconciliation.</p>
      <h3>History continuity</h3><p>{result.history_continuity.has_gaps ? `Missing reporting months: ${result.history_continuity.missing_reporting_months.join(', ')}` : 'No gaps between supplied reporting months.'}</p>
      <h3>Recency</h3><p>Latest observation: {result.recency.latest_reporting_month ?? 'none'}. Latest completed month: {result.recency.latest_completed_month}. {result.recency.is_current ? 'Current through the completed-month cutoff.' : 'Latest completed-month data are unavailable.'}</p>
      <h3>Metric coverage and provisional horizon screens</h3>
      <div className="table-scroll" role="region" aria-label="Metric coverage table" tabIndex={0}><table className="data-table"><thead><tr><th>Metric</th><th>Measured months</th><th>Contiguous through latest observation</th>{[3, 6, 12].map(h => <th key={h}>{h}-month horizon</th>)}</tr></thead><tbody>
        {metrics.map(key => <tr key={key}><th scope="row">{METRIC_LABELS[key]}</th><td>{result.metric_coverage[key].supplied_months}</td><td>{result.metric_coverage[key].contiguous_months_through_latest_observation}</td>{[3, 6, 12].map(h => {
          const screen = result.provisional_horizon_screens[key][String(h)];
          return <td key={h}>Required history: {screen.required_months} months.<br/>{screen.data_screen_passed ? 'Meets provisional data screen' : screen.reasons.join(' ')}<br/>Forecast unavailable.</td>;
        })}</tr>)}
      </tbody></table></div>
      <h3>Eventual forecast eligibility</h3><p>{result.eventual_forecast_eligibility.reason}</p>
      <h3>Reconciliation review</h3>{result.reconciliation_warnings.length ? <ul>{result.reconciliation_warnings.map((w, i) => <li key={i}>{w.month}: {w.message}</li>)}</ul> : <p>No reconciliation differences detected in supplied comparable values. This is not an accounting audit.</p>}
      <p>{result.provenance}</p>
    </>}
  </section>;
}

export function FutureInsights({authenticated}: {authenticated: boolean}) {
  const [businesses, setBusinesses] = useState<InsightBusiness[]>([]);
  const [selected, setSelected] = useState('');
  const [observations, setObservations] = useState<Observation[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [editing, setEditing] = useState<Observation | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [newBusiness, setNewBusiness] = useState<BusinessCreate>({name: '', currency_code: 'INR', accounting_basis: 'accrual'});
  const [busy, setBusy] = useState(false);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [loadingBusinesses, setLoadingBusinesses] = useState(true);
  const [listError, setListError] = useState('');
  const [listAttempt, setListAttempt] = useState(0);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const business = businesses.find(b => b.id === selected);
  const loading = loadingBusinesses || loadingRecords;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    if (!authenticated) return;
    setLoadingBusinesses(true);
    api.listInsightBusinesses().then(rows => {
      if (!active) return;
      setBusinesses(rows);
      setSelected(previous => rows.some(row => row.id === previous) ? previous : (rows[0]?.id ?? ''));
    }).catch(e => { if (active) setListError((e as Error).message); })
      .finally(() => { if (active) setLoadingBusinesses(false); });
    return () => { active = false; };
  }, [authenticated, listAttempt]);
  useEffect(() => {
    let active = true;
    setObservations([]); setReadiness(null); setEditing(null);
    setSavedNotice(false); setRefreshFailed(false);
    if (!authenticated || !selected) { setLoadingRecords(false); return; }
    setLoadingRecords(true); setError('');
    Promise.all([api.listObservations(selected), api.getReadiness(selected)]).then(([rows, assessment]) => {
      if (active) { setObservations(rows); setReadiness(assessment); }
    }).catch(e => { if (active) setError((e as Error).message); }).finally(() => { if (active) setLoadingRecords(false); });
    return () => { active = false; };
  }, [selected, authenticated]);
  async function action(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError('');
    try { await work(); } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function refresh(businessId: string) {
    try {
      const [rows, updated, assessment] = await Promise.all([
        api.listObservations(businessId), api.getInsightBusiness(businessId), api.getReadiness(businessId)
      ]);
      if (!mounted.current) return;
      setObservations(rows);
      setBusinesses(previous => previous.map(b => b.id === updated.id ? updated : b));
      setReadiness(assessment);
      setRefreshFailed(false);
    } catch {
      if (mounted.current) setRefreshFailed(true);
    }
  }
  async function save(data: ObservationInput) {
    await action(async () => {
      setSavedNotice(false);
      const saved = editing
        ? await api.updateObservation(selected, editing, data)
        : await api.addObservation(selected, data);
      if (!mounted.current) return;
      setObservations(previous => [...previous.filter(row => row.id !== saved.id), saved]
        .sort((a, b) => a.reporting_month.localeCompare(b.reporting_month)));
      setReadiness(previous => previous?.assessment ? {
        ...previous, stale: true,
        stale_reasons: Array.from(new Set([...previous.stale_reasons, 'observations_changed']))
      } : previous);
      setEditing(null);
      setFormKey(v => v + 1);
      setSavedNotice(true);
      await refresh(selected);
    });
  }
  if (!authenticated) return <div className="page-wrapper"><section className="card"><h1>Future Insights</h1><p>Sign in to manage your private monthly financial observations. Forecasting is not implemented.</p></section></div>;
  return <div className="page-wrapper insights-page">
    <header className="page-heading">
      <span className="eyebrow">Monthly financial records</span>
      <h1>Future Insights</h1>
      <p>Manage reported actuals and check data readiness. Forecasting is not implemented.</p>
    </header>
    {listError && <div className="error-banner">
      <p role="alert">Could not load your businesses. {listError}</p>
      <button type="button" className="btn-secondary" disabled={busy || loadingBusinesses} onClick={() => {
        setListError('');
        setLoadingBusinesses(true);
        setListAttempt(value => value + 1);
      }}>Retry business list</button>
    </div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {savedNotice && <p className="success-notice" role="status">Observation saved.</p>}
    {refreshFailed && <div className="error-banner" role="alert">
      Displayed information could not be refreshed.{' '}
      <button type="button" disabled={busy} onClick={() => void action(() => refresh(selected))}>Retry refresh</button>
    </div>}
    {loadingBusinesses && <p role="status">Loading your businesses…</p>}
    {loadingRecords && <p role="status">Loading your financial records…</p>}
    <div className="grid-2 insights-business-grid">
    <section className="card">
      <h2>Business workspace</h2>
      <label htmlFor="insights-business">Your businesses</label><select id="insights-business" value={selected} disabled={busy || loading} onChange={e => setSelected(e.target.value)}>
        <option value="" disabled>Select a business</option>{businesses.map(b => <option key={b.id} value={b.id}>{b.name} · {b.currency_code}</option>)}
      </select>
      {business ? <dl className="finance-list">
        <div><dt>Currency</dt><dd>{business.currency_code}</dd></div>
        <div><dt>Accounting basis</dt><dd>{business.accounting_basis}</dd></div>
        <div><dt>Decimal places</dt><dd>{business.currency_precision}</dd></div>
      </dl> : !loading && !listError && <p>No businesses saved. Create a private business to start recording monthly actuals.</p>}
    </section>
    <form className="card" onSubmit={event => {
      event.preventDefault(); void action(async () => {
        const created = await api.createInsightBusiness(newBusiness);
        if (!mounted.current) return;
        setBusinesses(previous => [...previous, created]); setSelected(created.id); setNewBusiness({...newBusiness, name: ''});
      });
    }}><h2>Create a private business</h2><fieldset disabled={busy || loading}><legend>Reporting definitions (fixed after creation)</legend>
      <label htmlFor="insights-business-name">Business name</label><input id="insights-business-name" required maxLength={128} value={newBusiness.name} onChange={e => setNewBusiness({...newBusiness, name: e.target.value})}/>
      <label htmlFor="insights-currency">Currency</label><select id="insights-currency" value={newBusiness.currency_code} onChange={e => setNewBusiness({...newBusiness, currency_code: e.target.value as BusinessCreate['currency_code']})}>{CURRENCIES.map(code => <option key={code}>{code}</option>)}</select>
      <label htmlFor="insights-basis">Revenue/expense accounting basis</label><select id="insights-basis" value={newBusiness.accounting_basis} onChange={e => setNewBusiness({...newBusiness, accounting_basis: e.target.value as BusinessCreate['accounting_basis']})}><option value="accrual">Accrual</option><option value="cash">Cash</option></select>
      <button className="btn-primary" type="submit">Create business</button>
    </fieldset></form>
    </div>
    {business && !loadingRecords && <>
      <ObservationForm key={`${business.id}:${editing?.id ?? 'new'}:${formKey}`} business={business} editing={editing} busy={busy} onSave={save} onCancel={() => setEditing(null)}/>
      <section className="card"><h2>Supplied monthly observations</h2><p>No missing periods are generated. Blank measurements remain unavailable.</p>
        <div className="table-scroll" role="region" aria-label="Monthly observations table" tabIndex={0}><table className="data-table"><thead><tr><th>Month</th>{metrics.map(k => <th key={k}>{METRIC_LABELS[k]}</th>)}<th>Source</th><th>Correction</th></tr></thead><tbody>
          {observations.map(row => <tr key={row.id}><th scope="row">{row.reporting_month}</th>{metrics.map(k => <td className="numeric" key={k}>{row[k] ?? 'Not supplied'}</td>)}<td>{row.source_reference}</td><td><button className="btn-secondary" disabled={busy} onClick={() => setEditing(row)} aria-label={`Correct ${row.reporting_month}`}>Correct</button></td></tr>)}
        </tbody></table></div>{!observations.length && <p>No observations supplied. Enter actual dated records from your sources.</p>}
      </section>
      <button className="btn-primary" disabled={busy} onClick={() => void action(async () => { const result = await api.assessReadiness(selected); if (mounted.current) setReadiness(result); })}>Check data readiness</button>
      <ReadinessPanel readiness={readiness}/>
    </>}
  </div>;
}
