const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, api, charts, report;
before(async () => {
  const { createServer } = await import('vite');
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  api = await server.ssrLoadModule('/src/services/api.ts');
  charts = await server.ssrLoadModule('/src/components/AnalyticsCharts.tsx');
  report = await server.ssrLoadModule('/src/components/AnalyticsReport.tsx');
});
after(async () => { await server?.close(); });

test('analytics requests bind the owner session and omit empty date and dimension filters', async () => {
  const filters = { start: '', end: '2026-01-31', product: 'Café & <table>', category: '', region: 'North' };
  const original = global.fetch;
  const calls = [];
  global.fetch = async (path, options) => {
    calls.push({ path, options });
    return { ok: true, json: async () => ({}) };
  };
  try {
    await assert.rejects(api.getTransactionAnalytics('dataset', filters), /Sign in/);
    api.setRequestAccount('owner');
    await api.getTransactionAnalytics('dataset', filters);
    assert.equal(calls.length, 1);
    const { path, options } = calls[0];
    assert.equal(path, '/api/transactions/datasets/dataset/analytics');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'include');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['X-BizGuard-Account'], 'owner');
    assert.deepEqual(JSON.parse(options.body), { end: '2026-01-31', product: 'Café & <table>', region: 'North' });
  } finally {
    api.setRequestAccount(null);
    global.fetch = original;
  }
});

test('sales tables preserve monetary precision and escape imported product names', () => {
  assert.equal(charts.amount('-1234567890123.0001', 'INR'), '−1,234,567,890,123.0001 INR');
  assert.equal(charts.amount('0'), '0.00');
  assert.equal(charts.amount(null), 'Unavailable');
  const html = renderToStaticMarkup(React.createElement(charts.AnalyticsTable, {
    rows: [{ label: '<script>', revenue: '1.10', units: 0, lines: 2, revenue_rows: 1 }],
    currency: 'EUR', label: 'Product',
  }));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /1\.10 EUR/);
  assert.match(html, />0<\/td>/);
  assert.ok(!html.includes('<script>'));
});

test('report quality notes distinguish filtered dates, omitted amounts and currency conflict', () => {
  const quality = { lines: 3, revenue_rows: 2, quantity_rows: 2, undated_matching_rows: 1, mixed_currency: true };
  const html = renderToStaticMarkup(React.createElement(report.QualityNotes, {
    data: { quality, currency: null }, dateFiltered: true,
  }));
  assert.match(html, /mixes currency markers/);
  assert.match(html, /missing or invalid revenue/);
  assert.match(html, /missing or invalid quantities/);
  assert.match(html, /excluded from the selected date range/);
});

test('analytics methodology explains calendar coverage and export completeness', () => {
  const html = renderToStaticMarkup(React.createElement(report.AnalyticsMethodology));
  assert.match(html, /observations on every day/);
  assert.match(html, /no undated matching rows/);
  assert.match(html, /cannot verify export completeness/);
});
