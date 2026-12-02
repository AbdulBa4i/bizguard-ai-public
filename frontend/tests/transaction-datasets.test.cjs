const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

let server, api, TransactionTable;
before(async () => {
  const {createServer} = await import('vite');
  server = await createServer({server: {middlewareMode: true, hmr: false, ws: false}, appType: 'custom'});
  api = await server.ssrLoadModule('/src/services/api.ts');
  ({TransactionTable} = await server.ssrLoadModule('/src/components/TransactionTable.tsx'));
});
after(async () => { await server?.close(); });

test('dataset requests use the private session and send the original file with encoded metadata', async () => {
  const previous = global.fetch, calls = [];
  const file = new File(['product\n"Chair"\n'], 'test.csv');
  global.fetch = async (url, options) => {
    calls.push({url, options});
    return {ok: true, json: async () => ({})};
  };
  try {
    await assert.rejects(api.listTransactionDatasets(0, 10), /Sign in/);
    api.setRequestAccount('owner');
    await api.saveTransactionDataset(file, 'Café', 'business');
    await api.listTransactionDatasets(10, 10);
    await api.getTransactionDataset('dataset', 25, 25);
    await api.deleteTransactionDataset('dataset');
    assert.deepEqual(calls.map(({url, options}) => [url, options.method]), [
      ['/api/transactions/datasets', 'POST'],
      ['/api/transactions/datasets?offset=10&limit=10', 'GET'],
      ['/api/transactions/datasets/dataset?offset=25&limit=25', 'GET'],
      ['/api/transactions/datasets/dataset/delete', 'POST'],
    ]);
    assert.equal(calls[0].options.body, file);
    assert.equal(calls[0].options.headers['Content-Type'], 'text/csv');
    assert.deepEqual(JSON.parse(decodeURIComponent(calls[0].options.headers['X-BizGuard-Dataset'])),
      {name: 'Café', business_id: 'business'});
    for (const {options} of calls) {
      assert.equal(options.headers['X-BizGuard-Account'], 'owner');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.credentials, 'include');
    }
  } finally {
    api.setRequestAccount(null);
    global.fetch = previous;
  }
});

test('a dataset page renders the supplied slice and escapes uploaded text', () => {
  const html = renderToStaticMarkup(React.createElement(TransactionTable, {
    data: {columns: ['product'], rows: [['<fixture>']]},
    title: 'Imported transactions', offset: 25, total: 26, onPage: () => {},
  }));
  assert.match(html, /Showing 26–26/);
  assert.match(html, /&lt;fixture&gt;/);
  assert.match(html, /disabled="">Next rows/);
  assert.ok(!html.includes('<fixture>'));
});
