const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const screenshots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const datasets = '/api/transactions/datasets';
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const training = process.env.BIZGUARD_TEST_FORECAST_TRAINING === '1';
const header = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\n';
let browser, files;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const directory = mkdtempSync(join(screenshots || tmpdir(), 'forecast-fixtures-'));
  const write = (name, records) => {
    const path = join(directory, name);
    writeFileSync(path, header + records.join('\n') + '\n');
    return path;
  };
  const dense = [];
  let id = 1;
  for (let day = 0; day < 400; day++) {
    const period = new Date(Date.UTC(2023, 0, day + 1)).toISOString().slice(0, 10);
    const count = day < 200 ? 3 : 2;
    for (let line = 0; line < count; line++) {
      const revenue = line === 0 ? 100 + day - (count - 1) * 10 : 10;
      dense.push([id++, period, 'Desk', 'Office', 1, revenue, revenue, 'North'].join(','));
    }
  }
  assert.equal(dense.length, 1000);
  files = {
    five: process.env.BIZGUARD_ANALYTICS_SAMPLE || write('valid_business_data.csv', [
      '1001,2026-01-01,Laptop,Electronics,2,50000,100000,South',
      '1002,2026-01-02,Phone,Electronics,3,20000,60000,North',
      '1003,2026-01-03,Chair,Furniture,5,3000,15000,East',
      '1004,2026-01-04,Table,Furniture,2,8000,16000,West',
      '1005,2026-01-05,Keyboard,Accessories,10,1000,10000,South',
    ]),
    dense: write('daily-coverage-qa.csv', dense),
    gap: write('calendar-gap-qa.csv', [
      '1,2026-01-01,Desk,Office,1,9,9,North',
      '2,2026-01-03,Desk,Office,0,9,0,North',
    ]),
    missing: write('invalid-date-qa.csv', [
      '1,2026-01-01,Desk,Office,1,9,9,North',
      '2,unknown,Desk,Office,1,9,9,North',
      '3,2026-01-03,Desk,Office,0,9,0,North',
    ]),
  };
  browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME });
});
after(async () => { await browser?.close(); });

async function setup(t, email) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto('/?view=forecast');
  await page.getByText('Sign in to check forecast readiness for your saved transaction datasets.').waitFor();
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  await page.getByLabel('Full Name').fill('Forecast QA');
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create Account & Open Predictive Analytics' }).click();
  await page.getByRole('heading', { name: 'Predictive Analytics', exact: true }).waitFor();
  await clickWorkspacePage(page, 'Business inputs');
  await page.getByRole('heading', { name: 'Enter Business Financial & Operational Data' }).waitFor();
  return page;
}

async function upload(page, file, name) {
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  await page.getByLabel('CSV type').selectOption('transactions');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Upload CSV').click();
  await (await chooser).setFiles(file);
  await page.getByText(basename(file), { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Preview transactions' }).click();
  await page.getByRole('heading', { name: 'Preview transaction records' }).waitFor();
  await page.getByLabel('Dataset name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await page.getByRole('status').filter({ hasText: 'Transaction dataset saved.' }).waitFor();
  const stored = await page.request.get(datasets);
  assert.equal(stored.status(), 200);
  const item = (await stored.json()).items.find(row => row.name === name);
  assert.ok(item?.id);
  return item;
}

const select = (page, name) => page.getByRole('combobox', { name, exact: true });
const trainButton = page => page.getByRole('button', { name: 'Train and save forecast', exact: true });
async function capture(page, name) {
  if (screenshots) await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled', fullPage: true });
}

test('forecast readiness uses persisted dates, stays private, and distinguishes missing from observed zero', { timeout: 90000 }, async t => {
  const page = await setup(t, 'forecast.coverage@fixture.test');
  const five = await upload(page, files.five, 'Five-row sales example');
  const dense = await upload(page, files.dense, '1,000-row coverage QA');
  const gap = await upload(page, files.gap, 'Missing-day QA');
  const invalid = await upload(page, files.missing, 'Invalid-date QA');
  await clickWorkspacePage(page, 'Predictive Analytics');
  await page.getByText(/Correct 1 missing or invalid dates/).waitFor();
  assert.equal(await select(page, 'Dataset').inputValue(), invalid.id);
  assert.equal(await trainButton(page).isEnabled(), false);
  await select(page, 'Dataset').selectOption(gap.id);
  await page.getByText(/latest run has 1/).waitFor();
  const response = await page.request.post(datasets + '/' + gap.id + '/forecast-preview', { data: {} });
  const history = (await response.json()).history;
  assert.deepEqual(history.map(value => value.value), ['9', null, '0']);
  await page.getByRole('checkbox', { name: /covers every transaction/ }).check();
  await page.getByText(/unrecorded periods count as zero/).waitFor();
  await page.getByText(/latest run has 3/).waitFor();
  await page.getByText('View period values', { exact: true }).click();
  await page.getByRole('cell', { name: 'Confirmed zero', exact: true }).waitFor();
  await capture(page, '03-zero-coverage');

  await select(page, 'Dataset').selectOption(five.id);
  await page.getByText('This horizon needs 42 consecutive usable periods. The latest run has 5.').waitFor();
  assert.equal(await trainButton(page).isEnabled(), false);
  assert.equal(await page.getByRole('heading', { name: 'Historical revenue', exact: true }).count(), 1);
  await capture(page, '01-five-row-readiness');

  await select(page, 'Dataset').selectOption(dense.id);
  await page.getByText('400 consecutive usable periods. This horizon requires 42.').waitFor();
  await select(page, 'Forecast horizon').selectOption('90d');
  await page.getByText('400 consecutive usable periods. This horizon requires 291.').waitFor();
  await select(page, 'Model').getByRole('option', { name: 'XGBoost' }).waitFor({ state: 'attached' });
  assert.equal(await trainButton(page).isEnabled(), true);
  await capture(page, '02-long-history-readiness');
  await select(page, 'Target').selectOption('units');
  await select(page, 'Product').selectOption('Desk');
  await page.getByRole('heading', { name: 'Historical net units sold', exact: true }).waitFor();
  const unseen = await page.request.post(datasets + '/' + dense.id + '/forecast-preview',
    { data: { target: 'units', product: 'No recorded product' } });
  assert.match((await unseen.json()).reason, /no recorded sales/);

  await page.reload();
  await page.getByRole('heading', { name: 'Predictive Analytics', exact: true }).waitFor();
  await select(page, 'Dataset').selectOption(dense.id);
  await page.getByText('400 consecutive usable periods. This horizon requires 42.').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await capture(page, '04-mobile-readiness');

  const second = await setup(t, 'forecast.isolation@fixture.test');
  await clickWorkspacePage(second, 'Predictive Analytics');
  await second.getByText('Import and save a transaction CSV to check forecast readiness.').waitFor();
  const foreign = datasets + '/' + dense.id;
  assert.equal((await second.request.get(foreign + '/forecasts')).status(), 404);
  assert.equal((await second.request.post(foreign + '/forecast-preview', { data: {} })).status(), 404);
  const anonymous = await browser.newContext({ baseURL });
  try {
    assert.equal((await anonymous.request.get(foreign + '/forecasts')).status(), 401);
  } finally { await anonymous.close(); }
});

test('fit candidates, compare holdout, reload saved models, and retrain without overwriting', {
  timeout: 90000, skip: training ? false : 'Forecast fitting needs separate authorization',
}, async t => {
  const page = await setup(t, 'forecast.training@fixture.test');
  const source = await upload(page, files.dense, 'Chronological QA sales');
  await clickWorkspacePage(page, 'Predictive Analytics');
  await select(page, 'Forecast horizon').selectOption('30d');
  await page.getByText('400 consecutive usable periods. This horizon requires 111.').waitFor();
  await trainButton(page).click();
  await page.getByText('Forecast version saved.', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Actual versus predicted' }).waitFor();
  await page.getByText('Linear trend · Lowest validation MAE', { exact: true }).waitFor();
  await page.getByText(/80th percentile of absolute final-holdout errors/).waitFor();
  const route = datasets + '/' + source.id + '/forecasts';
  const firstCatalog = await page.request.get(route).then(response => response.json());
  assert.equal(firstCatalog.total, 1);
  const original = firstCatalog.items[0];
  const stored = await page.request.get(route + '/' + original.id).then(response => response.json());
  assert.ok(Math.abs(stored.forecast_total - 15435) < 0.0001);
  assert.ok(stored.evaluation.final_test.mae < 0.0001);
  assert.equal(stored.evaluation.final_test.count, 30);
  assert.equal(stored.evaluation.comparison.length, 5);
  assert.equal(stored.evaluation.split.holdout_start, stored.evaluation.holdout[0].date);
  assert.ok(stored.future[0].date > stored.evaluation.split.holdout_end);
  await capture(page, '05-revenue-forecast');
  if (screenshots) writeFileSync(join(screenshots, 'forecast-example.json'), JSON.stringify(stored, null, 2));

  await select(page, 'Target').selectOption('units');
  await select(page, 'Product').selectOption('Desk');
  await select(page, 'Forecast horizon').selectOption('7d');
  await select(page, 'Model').selectOption('naive');
  await trainButton(page).click();
  await page.getByText('Forecast version saved.', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Product demand outlook' }).waitFor();
  await capture(page, '06-product-demand');
  const nextCatalog = await page.request.get(route).then(response => response.json());
  assert.equal(nextCatalog.total, 2);
  assert.equal(nextCatalog.items[1].id, original.id);
  assert.equal(nextCatalog.items[1].artifact_sha256, original.artifact_sha256);
  const second = await setup(t, 'forecast.other-version@fixture.test');
  assert.equal((await second.request.get(route + '/' + original.id)).status(), 404);

  await page.reload();
  const load = page.getByRole('button', { name: 'Load version ' + original.id.slice(0, 8) });
  await load.click();
  await page.getByText('Forecast loaded from the saved model.', { exact: true }).waitFor();
  await page.getByText('15,435', { exact: true }).waitFor();
  const version = nextCatalog.items[0];
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete version ' + version.id.slice(0, 8) }).click();
  await page.getByText('Forecast version deleted.', { exact: true }).waitFor();
  assert.equal((await page.request.get(route + '/' + version.id)).status(), 404);
});
