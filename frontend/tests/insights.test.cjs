const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
let server, ui, api, requestApi, Navbar;
test.before(async () => {
  const {createServer} = await import('vite');
  server = await createServer({server:{middlewareMode:true, hmr:false, ws:false}, appType:'custom'});
  ui = await server.ssrLoadModule('/src/pages/FutureInsights.tsx');
  api = await server.ssrLoadModule('/src/services/insights.ts');
  requestApi = await server.ssrLoadModule('/src/services/api.ts');
  ({Navbar} = await server.ssrLoadModule('/src/components/Navbar.tsx'));
});
test.after(async () => { if (server) await server.close(); });
const metrics = ['revenue','total_expenses','net_profit','net_cash_flow','closing_cash_balance'];
const business = {id:'business',name:'UNIT FIXTURE',currency_code:'INR',currency_precision:2,accounting_basis:'accrual',observation_revision:1};
const input = {reporting_month:'2025-01',source_type:'accounting_ledger',source_reference:'UNIT FIXTURE',actuals_confirmed:true,
  revenue:'0.00',total_expenses:null,net_profit:'-0.01',net_cash_flow:null,closing_cash_balance:'0.00',opening_cash_balance:null};
const observation = {...input,id:'observation',business_id:'business',revision:2};

test('observation form preserves zero, negative profit and nulls with distinct cash semantics', () => {
  const html = renderToStaticMarkup(React.createElement(ui.ObservationForm,{business,editing:observation,busy:false,onSave:async()=>{},onCancel:()=>{}}));
  assert.match(html,/value="0.00"/); assert.match(html,/value="-0.01"/);
  assert.match(html,/Net cash flow \(all activities\)/); assert.match(html,/Closing cash balance/);
  assert.match(html,/Opening cash balance/); assert.match(html,/independently of revenue minus expenses/);
  assert.match(html,/never inferred from ratios or cash flow/); assert.match(html,/type="month"/);
  assert.match(html,/I confirm these are actual observations/);
  assert.ok(!html.includes('checked=""')); // A correction requires a fresh actuals confirmation.
});

test('unassessed page and guest page always disclose that forecasting is absent', () => {
  const html = renderToStaticMarkup(React.createElement(ui.ReadinessPanel,{readiness:null}));
  assert.match(html,/Forecasting is not implemented/); assert.match(html,/No recorded assessment/);
  assert.match(html,/not evidence of forecast accuracy/);
  const guest = renderToStaticMarkup(React.createElement(ui.FutureInsights,{authenticated:false}));
  assert.match(guest,/Sign in/); assert.match(guest,/Forecasting is not implemented/);
  assert.ok(!guest.includes('<form'));
});

test('readiness separates dimensions, staleness and screening from forecast eligibility', () => {
  const assessment = {policy_version:'monthly-readiness-v1',observation_revision:3,as_of_month:'2026-09',assessed_at:'2026-10-01T00:00:00Z',
    completeness:{observations:12,fully_measured_months:11,partially_measured_months:1},
    history_continuity:{has_gaps:true,missing_reporting_months:['2025-11']},
    recency:{latest_reporting_month:'2026-09',latest_completed_month:'2026-09',is_current:true},
    metric_coverage:Object.fromEntries(metrics.map(k=>[k,{supplied_months:12,contiguous_months_through_latest_observation:12}])),
    provisional_horizon_screens:Object.fromEntries(metrics.map(k=>[k,Object.fromEntries([3,6,12].map(h=>[String(h),{required_months:{3:12,6:24,12:36}[h],data_screen_passed:h===3,reasons:h===3?[]:['Insufficient contiguous months.'],forecast_eligible:false}]))])),
    eventual_forecast_eligibility:{established:false,reason:'No forecasting model or forecast validation exists.'},
    reconciliation_warnings:[{month:'2026-09',message:'Reported profit retained.'}],provenance:'Source references are user-declared.'};
  const html = renderToStaticMarkup(React.createElement(ui.ReadinessPanel,{readiness:{assessment,stale:true,stale_reasons:['observations_changed','policy_changed','reporting_month_rollover']}}));
  for (const label of ['Data completeness','History continuity','Recency','Metric coverage','Eventual forecast eligibility','Reconciliation review']) assert.ok(html.includes(label));
  assert.match(html,/assessment is stale/); assert.match(html,/observation revision 3/);
  assert.match(html,/2025-11/); assert.match(html,/Meets provisional data screen/);
  assert.match(html,/Forecast unavailable/); assert.match(html,/Reported profit retained/);
  assert.match(html,/Required history: 36 months/);
});

test('navigation exposes Insights only for authenticated users without adding classifier modes', () => {
  const props = {activePage:'insights',setActivePage:()=>{},openMode:()=>{},onLogout:()=>{},mode:'research'};
  const signed = renderToStaticMarkup(React.createElement(Navbar,{...props,isAuthenticated:true}));
  const guest = renderToStaticMarkup(React.createElement(Navbar,{...props,isAuthenticated:false}));
  assert.match(signed,/<button[^>]*>Future Insights<\/button>/);
  assert.doesNotMatch(guest,/<button[^>]*>Future Insights<\/button>/);
  assert.match(guest,/<p class="workspace-location">Future Insights<\/p>/);
  assert.match(signed,/aria-current="page"/);
});

test('financial API client reuses private cookies and sends exact null-preserving amounts and edit revisions', async () => {
  const previous = global.fetch; const calls = [];
  requestApi.setRequestAccount('fixture-account');
  global.fetch = async (url, options) => { calls.push({url,options}); return {ok:true,json:async()=>({})}; };
  try {
    await api.listInsightBusinesses(); await api.createInsightBusiness({name:'Fixture',currency_code:'JPY',accounting_basis:'cash'});
    await api.getInsightBusiness('business'); await api.listObservations('business');
    await api.addObservation('business',input); await api.updateObservation('business',observation,input);
    await api.getReadiness('business'); await api.assessReadiness('business');
    assert.equal(calls.length,8);
    for (const call of calls) {
      assert.equal(call.options.credentials, 'include');
      assert.equal(call.options.headers['X-BizGuard-Account'], 'fixture-account');
      assert.equal(call.options.cache, 'no-store');
      assert.ok(call.url.startsWith('/api/insights/'));
    }
    assert.deepEqual(JSON.parse(calls[4].options.body),input);
    assert.equal(JSON.parse(calls[5].options.body).expected_revision,2);
    assert.equal(calls[6].options.method,'GET'); assert.equal(calls[7].options.method,'POST');
    assert.ok(!calls.some(c=>/predict|simulate|research/.test(c.url)));
  } finally { requestApi.setRequestAccount(null); global.fetch = previous; }
});

test('discard a completed private response after its request scope changes', async () => {
  const previous = global.fetch;
  let complete;
  global.fetch = () => new Promise(resolve => { complete = resolve; });
  try {
    requestApi.setRequestAccount('first');
    const old = api.listInsightBusinesses();
    requestApi.setRequestAccount('second');
    complete({ok: true, status: 200, json: async () => [{name: 'old fixture'}]});
    await assert.rejects(old, /account session changed/);
  } finally { requestApi.setRequestAccount(null); global.fetch = previous; }
});
