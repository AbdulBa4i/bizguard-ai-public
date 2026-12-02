const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const {basename, join, resolve} = require('node:path');
const {mkdtempSync, writeFileSync, readFileSync, realpathSync, statSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {DatabaseSync} = require('node:sqlite');
const {chromium} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const {clickWorkspacePage} = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const screenshots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const path = '/api/transactions/csv-preview';
const datasetsPath = '/api/transactions/datasets';
const header = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\n';
const row = '1001,2026-01-01,Laptop,Electronics,2,50000,100000,South\n';
const byteLimit = 64 * 1024;
let browser, files;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const directory = mkdtempSync(join(screenshots || tmpdir(), 'transaction-csv-fixtures-'));
  const transactionRows = [
    row.trimEnd(),
    '1002,2026-01-02,Phone,Electronics,3,20000,60000,North',
    '1003,2026-01-03,Chair,Furniture,5,3000,15000,East',
    '1004,2026-01-04,Table,Furniture,2,8000,16000,West',
    '1005,2026-01-05,Keyboard,Accessories,10,1000,10000,South',
  ];
  const inputs = {
    'valid_business_data.csv': header + transactionRows.join('\n') + '\n',
    'bulk.csv': header + Array.from({length: 1000}, (_, i) =>
      `${i + 1},2026-01-01,Desk,Office,1,120,120,North\n`).join(''),
    'unicode.csv': '\uFEFFTransaction ID,Date,Product,Category,Quantity,Unit Price,Revenue,Region\r\n'
      + '201,31/01/2026,"Café, table",家具,2,"₹1,250.00","₹2,500.00",Süd\r\n'
      + '202,Jan 31 2026,"Handmade ""desk""",Office,1,$450,$450,West\r\n',
    'empty.csv': '',
    'wrong.txt': header + row,
    'renamed.csv': '%PDF-1.4\nnot a CSV header\n',
    'bad-encoding.csv': Buffer.from([255, 254, 1]),
    'missing.csv': header + row.replace('Laptop', ''),
    'ragged.csv': header + '1001,2026-01-01,Laptop\n',
    'bad-quote.csv': header + '"unclosed\n',
    'boundary.csv': (header + row).padEnd(byteLimit, '\n'),
    'oversized.csv': (header + row).padEnd(byteLimit + 1, '\n'),
  };
  files = Object.fromEntries(Object.entries(inputs).map(([name, content]) => {
    const file = join(directory, name);
    writeFileSync(file, content);
    return [name, file];
  }));
  browser = await chromium.launch({executablePath: process.env.BIZGUARD_TEST_CHROME});
});

after(async () => { await browser?.close(); });

async function openTransactions(t, id) {
  const context = await browser.newContext({baseURL, viewport: {width: 1440, height: 900}, acceptDownloads: true});
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  t.after(() => assert.deepEqual(pageErrors, []));
  await page.goto('/');
  await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByLabel('Full Name').fill('CSV Fixture');
  await page.getByLabel('Email Address').fill(`csv.${id}@fixture.test`);
  await page.getByLabel('Password', {exact: true}).fill('Disposable CSV fixture 2026!');
  await page.getByRole('button', {name: /Create Account .* Open Business Inputs/i}).click();
  await page.getByRole('heading', {name: 'Enter Business Financial & Operational Data'}).waitFor();
  await openPanel(page);
  return page;
}

async function openPanel(page) {
  const opener = page.getByRole('button', {name: 'Import CSV', exact: true});
  assert.equal(await opener.isEnabled(), true);
  await opener.click();
  await page.getByLabel('CSV type').selectOption('transactions');
}

async function choose(page, file) {
  const picker = page.waitForEvent('filechooser');
  const input = page.getByLabel('Upload CSV');
  await input.click();
  await (await picker).setFiles(file);
  assert.equal(await input.evaluate(element => element.files[0]?.name), basename(file));
  await page.getByText(basename(file), {exact: true}).waitFor();
}

function transactionResponse(page) {
  return page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'POST');
}

async function preview(page, file) {
  await choose(page, file);
  const requested = transactionResponse(page);
  await page.getByRole('button', {name: 'Preview transactions'}).click();
  const response = await requested;
  assert.equal(response.status(), 200);
  const request = response.request();
  assert.equal(await request.headerValue('Content-Type'), 'text/csv');
  assert.ok(await request.headerValue('X-BizGuard-Account'));
  const region = page.getByRole('region', {name: 'Preview transaction records', exact: true});
  await region.getByRole('heading', {name: 'Preview transaction records'}).waitFor();
  return region;
}

async function confirm(page) {
  const saved = page.waitForResponse(response => new URL(response.url()).pathname === datasetsPath
    && response.request().method() === 'POST');
  await page.getByRole('button', {name: 'Confirm import'}).click();
  assert.equal((await saved).status(), 201);
  await page.getByRole('heading', {name: 'Imported transactions', exact: true}).waitFor();
  await page.getByRole('status').filter({hasText: 'Transaction dataset saved.'}).waitFor();
  return page.getByRole('region', {name: 'Imported transactions'});
}

async function capture(page, name) {
  if (screenshots) await page.locator('.business-input-import').screenshot({
    path: join(screenshots, name + '.png'), animations: 'disabled',
  });
}

test('selects real CSVs, previews live API results and confirms three distinct datasets', {timeout: 55000}, async t => {
  const page = await openTransactions(t, 'success');
  let predictions = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/predict')) predictions++;
  });
  const company = page.getByLabel('Company / Entity Name');
  await company.fill('Draft assessment');
  await capture(page, '01-before-file-selection');
  const download = page.waitForEvent('download');
  await page.getByRole('link', {name: 'Download transaction CSV template'}).click();
  assert.equal((await download).suggestedFilename(), 'bizguard-transaction-template.csv');

  const file = files['valid_business_data.csv'];
  await choose(page, file);
  await capture(page, '02-filename-and-size');
  let release;
  let received;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  await page.route('**' + path, async route => {
    const genuine = await route.fetch();
    received = await genuine.json();
    await held;
    await route.fulfill({response: genuine});
  }, {times: 1});
  const response = transactionResponse(page);
  await page.getByRole('button', {name: 'Preview transactions'}).click();
  await page.getByText('Uploading and validating CSV…', {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Preview transactions'}).isDisabled(), true);
  await capture(page, '03-validating');
  release();
  const returned = await response;
  assert.equal(returned.status(), 200);
  assert.deepEqual(returned.request().postDataBuffer(), readFileSync(file));
  assert.deepEqual(received.columns, header.trim().split(','));
  assert.deepEqual(received.rows.map(row => row[0]), ['1001', '1002', '1003', '1004', '1005']);
  await page.getByRole('heading', {name: 'Preview transaction records'}).waitFor();
  assert.equal(await page.getByRole('region', {name: 'Imported transactions'}).count(), 0);
  await capture(page, '04-five-row-preview');
  const first = await confirm(page);
  assert.equal(await first.locator('tbody tr').count(), 5);
  await first.getByRole('cell', {name: 'Keyboard', exact: true}).waitFor();
  await capture(page, '05-confirmed-import');

  await openPanel(page);
  const unicode = await preview(page, files['unicode.csv']);
  assert.deepEqual(await unicode.locator('tbody tr').first().locator('td').allTextContents(),
    ['201', '31/01/2026', 'Café, table', '家具', '2', '₹1,250.00', '₹2,500.00', 'Süd']);
  await unicode.getByRole('cell', {name: 'Handmade "desk"', exact: true}).waitFor();
  const second = await confirm(page);
  await second.getByRole('cell', {name: 'Café, table', exact: true}).waitFor();
  assert.equal(await second.locator('tbody tr').count(), 2);
  await capture(page, '06-unicode-and-currency');

  await openPanel(page);
  const bulk = await preview(page, files['bulk.csv']);
  await bulk.getByText('1,000 records · Showing 1–25', {exact: true}).waitFor();
  const third = await confirm(page);
  assert.equal(await third.locator('tbody tr').count(), 25);
  const next = third.getByRole('button', {name: 'Next rows'});
  for (let pageIndex = 0; pageIndex < 40; pageIndex++) {
    await third.getByText(`1,000 records · Showing ${pageIndex * 25 + 1}–${pageIndex * 25 + 25}`,
      {exact: true}).waitFor();
    assert.deepEqual(await third.locator('tbody tr td:first-child').allTextContents(),
      Array.from({length: 25}, (_, i) => String(pageIndex * 25 + i + 1)));
    if (pageIndex < 39) await next.click();
  }
  await third.getByRole('cell', {name: '1000', exact: true}).waitFor();
  assert.equal(await next.isDisabled(), true);
  assert.equal(await company.inputValue(), 'Draft assessment');
  assert.equal(predictions, 0);
  assert.deepEqual(await (await page.request.get('/api/history')).json(), []);
  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(page, '07-thousand-rows-last-page');
});

test('handles invalid files, the byte boundary and duplicate imports without record accumulation', {timeout: 45000}, async t => {
  const page = await openTransactions(t, 'validation');
  let uploads = 0;
  page.on('request', request => { if (request.url().endsWith(path)) uploads++; });
  const action = page.getByRole('button', {name: 'Preview transactions'});
  const alert = page.getByRole('alert');
  for (const [name, expected] of [
    ['empty.csv', /CSV file is empty/],
    ['wrong.txt', /Choose a .csv file/],
    ['oversized.csv', /64 KiB/],
  ]) {
    await choose(page, files[name]);
    await action.click();
    await alert.filter({hasText: expected}).waitFor();
    assert.equal(uploads, 0);
  }
  for (const [name, expected] of [
    ['renamed.csv', /unsupported transaction column/],
    ['bad-encoding.csv', /UTF-8/],
    ['missing.csv', /\(product\): enter a value/],
    ['ragged.csv', /expected 8 cells, found 3/],
    ['bad-quote.csv', /Malformed CSV/],
  ]) {
    await choose(page, files[name]);
    const response = transactionResponse(page);
    await action.click();
    assert.equal((await response).status(), 422);
    await alert.filter({hasText: expected}).waitFor();
    assert.equal(await page.getByRole('button', {name: 'Confirm import'}).count(), 0);
  }
  await capture(page, '08-validation-error');
  const boundary = files['boundary.csv'];
  assert.equal(statSync(boundary).size, byteLimit);
  const data = await preview(page, boundary);
  assert.equal(await data.locator('tbody tr').count(), 1);
  assert.equal(await (await confirm(page)).locator('tbody tr').count(), 1);
  await openPanel(page);
  await preview(page, boundary);
  await page.getByLabel('Dataset name').fill('Renamed duplicate');
  const rejected = page.waitForResponse(response => new URL(response.url()).pathname === datasetsPath
    && response.request().method() === 'POST');
  await page.getByRole('button', {name: 'Confirm import'}).click();
  assert.equal((await rejected).status(), 409);
  await alert.filter({hasText: 'already imported'}).waitFor();
  await page.getByRole('button', {name: 'Cancel import'}).click();
  assert.equal((await (await page.request.get(datasetsPath)).json()).total, 1);
  assert.equal(uploads, 7);
  assert.deepEqual(await (await page.request.get('/api/history')).json(), []);
});

test('restores named datasets after refresh, navigation and sign-in, with owner-only view and deletion', {timeout: 65000}, async t => {
  const page = await openTransactions(t, 'durable');
  const business = await page.request.post('/api/insights/businesses',
    {data: {name: 'Downtown branch', currency_code: 'USD', accounting_basis: 'cash'}});
  assert.equal(business.status(), 201);
  const {id: businessId} = await business.json();
  await page.getByRole('button', {name: 'Cancel import'}).click();
  await openPanel(page);
  await preview(page, files['valid_business_data.csv']);
  await page.getByLabel('Dataset name').fill('January sales');
  await page.getByLabel('Business', {exact: true}).selectOption(businessId);
  await confirm(page);
  const history = page.getByRole('table', {name: 'Dataset history'});
  const january = history.getByRole('row').filter({hasText: 'January sales'});
  await january.getByText('Downtown branch', {exact: true}).waitFor();
  assert.ok(await january.locator('time').getAttribute('datetime'));
  await january.getByText('Ready', {exact: true}).waitFor();
  await capture(page, '09-dataset-history');

  await openPanel(page);
  await preview(page, files['unicode.csv']);
  await page.getByLabel('Dataset name').fill('February sales');
  await confirm(page);
  await history.getByRole('button', {name: 'View February sales'}).waitFor();
  const saved = (await (await page.request.get(datasetsPath)).json()).items;
  assert.deepEqual(saved.map(item => item.name), ['February sales', 'January sales']);
  const januaryId = saved[1].id;

  await page.reload();
  await page.getByRole('button', {name: 'Sign Out', exact: true}).waitFor();
  await clickWorkspacePage(page, 'Business inputs');
  await history.getByRole('button', {name: 'View January sales'}).click();
  await page.getByRole('region', {name: 'Imported transactions'}).getByText('Keyboard', {exact: true}).waitFor();
  await clickWorkspacePage(page, 'Overview');
  await clickWorkspacePage(page, 'Business inputs');
  await history.getByRole('button', {name: 'View February sales'}).click();
  await page.getByRole('region', {name: 'Imported transactions'}).getByText('Café, table', {exact: true}).waitFor();

  await page.getByRole('button', {name: 'Sign Out', exact: true}).click();
  await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByLabel('Email Address').fill('csv.durable@fixture.test');
  await page.getByLabel('Password', {exact: true}).fill('Disposable CSV fixture 2026!');
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await history.getByRole('button', {name: 'View January sales'}).waitFor();
  await history.getByRole('button', {name: 'View February sales'}).waitFor();
  await capture(page, '10-history-after-sign-in');

  const other = await openTransactions(t, 'other');
  await other.getByText('There are no saved transaction datasets.', {exact: true}).waitFor();
  assert.equal((await other.request.get(`${datasetsPath}/${januaryId}`)).status(), 404);
  assert.equal((await other.request.post(`${datasetsPath}/${januaryId}/delete`)).status(), 404);
  assert.equal(await other.getByRole('button', {name: 'View January sales'}).count(), 0);
  const ownBusiness = await other.request.get('/api/insights/businesses');
  assert.deepEqual(await ownBusiness.json(), []);

  page.once('dialog', dialog => dialog.dismiss());
  await history.getByRole('button', {name: 'Delete January sales'}).click();
  await history.getByRole('button', {name: 'View January sales'}).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await history.getByRole('button', {name: 'Delete January sales'}).click();
  await page.getByText('Dataset deleted.', {exact: true}).waitFor();
  await history.getByRole('button', {name: 'View January sales'}).waitFor({state: 'detached'});
  await history.getByRole('button', {name: 'View February sales'}).waitFor();
  assert.equal((await page.request.get(`${datasetsPath}/${januaryId}`)).status(), 404);
});

test('shows a real database write failure and saves one complete dataset after retry', {timeout: 45000}, async t => {
  const page = await openTransactions(t, 'db-failure');
  await page.getByText('There are no saved transaction datasets.', {exact: true}).waitFor();
  await preview(page, files['valid_business_data.csv']);
  const dbPath = realpathSync(process.env.BIZGUARD_TEST_DB);
  assert.equal(dbPath, resolve(process.cwd(), '../../tmp/auth-fixture.db'));
  assert.match(dbPath, /\/scratch-[\w-]+\/tmp\/auth-fixture\.db$/);
  const database = new DatabaseSync(dbPath);
  const countDatasets = database.prepare('SELECT COUNT(*) AS count FROM transaction_datasets');
  const countBefore = countDatasets.get().count;
  database.exec("CREATE TRIGGER fail_browser_dataset BEFORE INSERT ON transaction_records "
    + "BEGIN SELECT RAISE(ABORT, 'fixture database unavailable'); END");
  try {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === datasetsPath
      && response.request().method() === 'POST');
    await page.getByRole('button', {name: 'Confirm import'}).click();
    assert.equal((await response).status(), 503);
    await page.getByRole('alert').filter({hasText: 'Transaction dataset storage is unavailable'}).waitFor();
    assert.equal((await (await page.request.get(datasetsPath)).json()).total, 0);
    assert.equal(countDatasets.get().count, countBefore);
    await capture(page, '11-database-error');
  } finally {
    database.exec('DROP TRIGGER fail_browser_dataset');
    database.close();
  }
  const loaded = await confirm(page);
  assert.equal(await loaded.locator('tbody tr').count(), 5);
  assert.equal((await (await page.request.get(datasetsPath)).json()).total, 1);
  await capture(page, '12-database-retry');
});
