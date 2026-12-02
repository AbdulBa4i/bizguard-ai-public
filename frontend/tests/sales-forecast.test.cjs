const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, api, charts;
before(async () => {
  const { createServer } = await import('vite');
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  api = await server.ssrLoadModule('/src/services/api.ts');
  charts = await server.ssrLoadModule('/src/components/SalesForecastCharts.tsx');
});
after(async () => { await server?.close(); });

test('forecast reads and explicit training use the private account request contract', async () => {
  const settings = { target: 'units', horizon: '30d', product: 'Café desk', complete_history: false };
  const previous = global.fetch;
  const calls = [];
  global.fetch = async (path, options) => {
    calls.push({ path, options });
    return { ok: true, json: async () => ({}) };
  };
  try {
    await assert.rejects(api.previewSalesForecast('dataset', settings), /Sign in/);
    api.setRequestAccount('owner');
    await api.previewSalesForecast('dataset', settings);
    await api.trainSalesForecast('dataset', settings, 'auto');
    await api.getSalesForecast('dataset', 'version');
    assert.equal(calls[0].path, '/api/transactions/datasets/dataset/forecast-preview');
    assert.deepEqual(JSON.parse(calls[0].options.body), settings);
    assert.equal(calls[1].path, '/api/transactions/datasets/dataset/forecasts');
    assert.deepEqual(JSON.parse(calls[1].options.body), { ...settings, method: 'auto', confirm: true });
    assert.equal(calls[2].path, '/api/transactions/datasets/dataset/forecasts/version');
    assert.equal(calls[2].options.method, 'GET');
    for (const { options } of calls) {
      assert.equal(options.headers['X-BizGuard-Account'], 'owner');
      assert.equal(options.cache, 'no-store');
    }
  } finally {
    api.setRequestAccount(null);
    global.fetch = previous;
  }
});

test('history renders gaps without connecting unobserved periods', () => {
  const html = renderToStaticMarkup(React.createElement(charts.ForecastChart, {
    label: 'Observed sales',
    points: [{ date: '2026-01-01', actual: 10 }, { date: '2026-01-02', actual: null },
      { date: '2026-01-03', actual: 0 }],
  }));
  assert.match(html, /role="img" aria-label="Observed sales"/);
  assert.match(html, /class="analytics-trend-line" d="M[^"]+ M[^"]+"/);
  assert.doesNotMatch(html, /<polygon/);
});
