const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, statSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const screenshots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const datasets = '/api/transactions/datasets';
const heading = 'Enter Business Financial & Operational Data';
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const header = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\n';
let browser, sample, bulk, imperfect, blank, sparse;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const fixtures = mkdtempSync(join(screenshots || tmpdir(), 'analytics-fixtures-'));
  function file(name, lines) {
    const path = join(fixtures, name);
    writeFileSync(path, header + lines.join('\n') + '\n');
    return path;
  }
  sample = process.env.BIZGUARD_ANALYTICS_SAMPLE || file('valid_business_data.csv', [
    '1001,2026-01-01,Laptop,Electronics,2,50000,100000,South',
    '1002,2026-01-02,Phone,Electronics,3,20000,60000,North',
    '1003,2026-01-03,Chair,Furniture,5,3000,15000,East',
    '1004,2026-01-04,Table,Furniture,2,8000,16000,West',
    '1005,2026-01-05,Keyboard,Accessories,10,1000,10000,South',
  ]);
  bulk = file('verified-size.csv', Array.from({ length: 1000 }, (_, i) => {
    const day = String(i % 28 + 1).padStart(2, '0');
    const region = i % 2 === 0 ? 'North' : 'South';
    return (i + 1) + ',2026-02-' + day + ',Desk,Office,1,120,120,' + region;
  }));
  imperfect = file('legacy-text.csv', [
    '1,31/01/2026,"<Café>",Office,2,10,20 GBP,North',
    '2,2026-02-01,Desk,Office,unrecorded,5,NaN,South',
    '3,not-recorded,Desk,Office,1,5,10 GBP,South',
    '4,2026-02-01,Desk,Office,1,5,12.50 USD,South',
  ]);
  blank = file('missing-value.csv', ['5,2026-02-01,Desk,Office,1,5,,South']);
  sparse = file('sparse-periods.csv', [
    '1,2026-01-01,Desk,Office,1,100 USD,100 USD,North',
    '2,2026-01-14,Desk,Office,1,200 USD,200 USD,North',
  ]);
  browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME || undefined });
});
after(async () => { await browser?.close(); });

async function openPage(t) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

async function signUp(page, email) {
  const fromAnalytics = new URL(page.url()).searchParams.get('view') === 'analytics';
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  await page.getByLabel('Full Name').fill('Analytics Test');
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: fromAnalytics ? 'Create Account & Open Business Analytics' : 'Create Account & Open Business Inputs' }).click();
  if (fromAnalytics) {
    await page.getByRole('heading', { name: 'Business Analytics', exact: true }).waitFor();
    await clickWorkspacePage(page, 'Business inputs');
  }
  await page.getByRole('heading', { name: heading, exact: true }).waitFor();
}

async function chooseCsv(page, file) {
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  await page.getByLabel('CSV type').selectOption('transactions');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Upload CSV').click();
  await (await chooser).setFiles(file);
  await page.getByText(basename(file), { exact: true }).waitFor();
}

async function upload(page, file, name) {
  await chooseCsv(page, file);
  await page.getByRole('button', { name: 'Preview transactions' }).click();
  await page.getByRole('heading', { name: 'Preview transaction records' }).waitFor();
  await page.getByLabel('Dataset name', { exact: true }).fill(name);
  const saved = page.waitForResponse(response => new URL(response.url()).pathname === datasets
    && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm import' }).click();
  const response = await saved;
  assert.equal(response.status(), 201);
  await page.getByRole('status').filter({ hasText: 'Transaction dataset saved.' }).waitFor();
  const stored = await page.request.get(datasets);
  assert.equal(stored.status(), 200);
  const item = (await stored.json()).items.find(row => row.name === name);
  assert.ok(item?.id);
  return item;
}

async function amountShown(page, name, value) {
  const cell = page.locator('.analytics-kpis > div').filter({
    has: page.getByText(name, { exact: true }),
  });
  await cell.getByText(value, { exact: true }).waitFor();
}

async function capture(page, name) {
  if (screenshots) await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled', fullPage: true });
}

async function apply(page, expected) {
  await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
  await amountShown(page, 'Total revenue', expected);
}

test('saved five-row and 1,000-row datasets drive filterable dashboards and a Chromium PDF', { timeout: 90000 }, async t => {
  const page = await openPage(t);
  await page.goto('/?view=analytics');
  await page.getByText('Sign in to view analytics for your saved transaction datasets.').waitFor();
  const anonymous = await page.request.post(datasets + '/00000000-0000-0000-0000-000000000001/analytics', { data: {} });
  assert.equal(anonymous.status(), 401);
  await signUp(page, 'browser.analytics@fixture.test');
  await clickWorkspacePage(page, 'Business Analytics');
  await page.getByRole('heading', { name: 'No transaction datasets yet' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Preview report' }).isEnabled(), false);
  await capture(page, '01-empty-account');
  const manage = page.getByRole('button', { name: 'Manage datasets' });
  await manage.click();

  const small = await upload(page, sample, 'Five-row sales CSV');
  const large = await upload(page, bulk, 'Thousand-line QA sales');
  await clickWorkspacePage(page, 'Business Analytics');
  const dataset = page.getByRole('combobox', { name: 'Dataset', exact: true });
  await amountShown(page, 'Total revenue', '120,000.00');
  assert.equal(await dataset.inputValue(), large.id);
  await amountShown(page, 'Total transactions', '1,000');
  await amountShown(page, 'Total units sold', '1,000');
  const filterTimings = [];
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    const response = await page.request.post(datasets + '/' + large.id + '/analytics', { data: { region: 'North' } });
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).metrics.revenue, '60000');
    filterTimings.push(Math.round((performance.now() - started) * 100) / 100);
  }
  if (screenshots) writeFileSync(join(screenshots, 'filter-timings.json'),
    JSON.stringify({ records: 1000, uploadBytes: statSync(bulk).size, filteredRevenue: 60000, warmHttpMs: filterTimings }, null, 2));
  const trend = page.getByRole('region', { name: 'Revenue over time' });
  await trend.getByText('1–16 of 28', { exact: true }).waitFor();
  await trend.getByRole('button', { name: 'Next', exact: true }).click();
  await trend.getByText('17–28 of 28', { exact: true }).waitFor();
  await trend.getByRole('combobox', { name: 'Group by' }).selectOption('weekly');
  await trend.getByRole('img', { name: /Week revenue/ }).waitFor();
  await trend.getByRole('combobox', { name: 'Group by' }).selectOption('monthly');
  await trend.getByRole('img', { name: /Month revenue/ }).waitFor();
  await capture(page, '02-thousand-row-dashboard');

  await dataset.selectOption(small.id);
  await amountShown(page, 'Total revenue', '201,000.00');
  await amountShown(page, 'Total transactions', '5');
  await amountShown(page, 'Total units sold', '22');
  await amountShown(page, 'Average order value', '40,200.00');
  await amountShown(page, 'Average selling price', '9,136.3636');
  await page.getByRole('heading', { name: 'Highest observed product revenue' }).waitFor();
  await page.getByRole('heading', { name: 'Highest observed regional revenue' }).waitFor();
  await capture(page, '03-five-row-dashboard');

  await page.getByRole('combobox', { name: 'Product', exact: true }).selectOption('Chair');
  await apply(page, '15,000.00');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await amountShown(page, 'Total revenue', '201,000.00');
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Electronics');
  await apply(page, '160,000.00');
  await page.getByRole('combobox', { name: 'Region', exact: true }).selectOption('South');
  await apply(page, '100,000.00');
  await page.getByRole('combobox', { name: 'Product', exact: true }).selectOption('Chair');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByRole('heading', { name: 'No transactions match' }).waitFor();
  await page.getByRole('button', { name: 'Clear filters' }).click();

  await page.getByLabel('Start date').fill('2026-01-04');
  await page.getByLabel('End date').fill('2026-01-05');
  await apply(page, '26,000.00');
  await amountShown(page, 'Recorded revenue change', '−65.3333%');
  await page.getByRole('heading', { name: 'Revenue fell' }).waitFor();
  await page.reload();
  await amountShown(page, 'Total revenue', '26,000.00');
  assert.match(page.url(), /\?view=analytics$/);
  assert.equal(await page.getByLabel('Start date').inputValue(), '2026-01-04');
  await clickWorkspacePage(page, 'Business inputs');
  await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  await page.getByRole('button', { name: 'View Five-row sales CSV', exact: true }).waitFor();
  await clickWorkspacePage(page, 'Business Analytics');
  await amountShown(page, 'Total revenue', '26,000.00');
  await capture(page, '04-filtered-growth');

  await page.getByRole('button', { name: 'Preview report' }).click();
  await page.getByRole('heading', { name: 'Business analytics report', exact: true }).waitFor();
  for (const section of ['Executive summary', 'Revenue overview', 'Transaction analysis', 'Product performance',
    'Category analysis', 'Regional performance', 'Sales trends', 'Business insights', 'Methodology and limitations']) {
    assert.equal(await page.getByRole('heading', { name: section, exact: true }).count(), 1);
  }
  await page.getByRole('rowheader', { name: 'Keyboard' }).waitFor();
  assert.equal(await page.getByRole('rowheader', { name: 'Laptop' }).count(), 0);
  await capture(page, '05-report-preview');
  const target = join(screenshots || tmpdir(), '05-business-analytics-report.pdf');
  const pdf = await page.pdf({ path: target, format: 'A4', printBackground: true,
    margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(statSync(target).size > 10000);
  await page.evaluate(() => {
    window.print = () => { document.documentElement.dataset.printRequested = 'true'; };
  });
  await page.getByRole('button', { name: 'Print or save PDF' }).click();
  assert.equal(await page.locator('html').getAttribute('data-print-requested'), 'true');

  await page.getByRole('button', { name: 'Back to analytics' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('heading', { name: 'Business Analytics', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await capture(page, '06-mobile');
  await page.setViewportSize({ width: 1440, height: 960 });

  await manage.click();
  await page.getByRole('heading', { name: 'Dataset history' }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete Thousand-line QA sales' }).click();
  await page.getByRole('status').filter({ hasText: 'Dataset deleted.' }).waitFor();
  await clickWorkspacePage(page, 'Business Analytics');
  await amountShown(page, 'Total revenue', '26,000.00');
  assert.equal(await dataset.getByRole('option').count(), 1);

  const other = await openPage(t);
  await other.goto('/');
  await signUp(other, 'browser.analytics.other@fixture.test');
  await clickWorkspacePage(other, 'Business Analytics');
  await other.getByRole('heading', { name: 'No transaction datasets yet' }).waitFor();
  const forbidden = await other.request.post(datasets + '/' + small.id + '/analytics', { data: {} });
  assert.equal(forbidden.status(), 404);
  assert.equal(await other.getByText('Five-row sales CSV', { exact: true }).count(), 0);
});

test('missing and malformed values stay visible without creating money or dates', { timeout: 55000 }, async t => {
  const page = await openPage(t);
  await page.goto('/');
  await signUp(page, 'browser.analytics.quality@fixture.test');
  await chooseCsv(page, blank);
  await page.getByRole('button', { name: 'Preview transactions' }).click();
  await page.getByRole('alert').filter({ hasText: '(revenue): enter a value.' }).waitFor();
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await upload(page, imperfect, 'Mixed and malformed QA sales');
  await clickWorkspacePage(page, 'Business Analytics');
  await amountShown(page, 'Total revenue', 'Unavailable');
  await amountShown(page, 'Total transactions', '4');
  await page.getByText(/mixes currency markers/).waitFor();
  await page.getByText('1 selected line has missing or invalid revenue.').waitFor();
  await page.getByText('1 selected line has missing or invalid quantities.').waitFor();
  await page.getByText(/missing or invalid dates and are excluded from dated trends/).waitFor();
  await capture(page, '07-data-quality');
  await page.getByRole('combobox', { name: 'Region', exact: true }).selectOption('North');
  await apply(page, '20.00 GBP');
  await amountShown(page, 'Total units sold', '2');
  await page.getByRole('region', { name: 'Top five products', exact: true }).getByText('<Café>', { exact: true }).waitFor();
  assert.equal(await page.locator('café').count(), 0);
  const id = await page.getByRole('combobox', { name: 'Dataset', exact: true }).inputValue();
  assert.equal((await page.request.post(datasets + '/' + id + '/delete', { data: {} })).status(), 200);
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByRole('alert').filter({ hasText: 'Transaction dataset not found.' }).waitFor();
  await page.getByRole('button', { name: 'Retry analytics' }).waitFor();
});

test('sparse comparative periods show recorded amounts but no growth on dashboard or report', { timeout: 55000 }, async t => {
  const page = await openPage(t);
  await page.goto('/');
  await signUp(page, 'browser.analytics.sparse@fixture.test');
  await upload(page, sparse, 'Sparse sales fixture');
  await clickWorkspacePage(page, 'Business Analytics');
  await page.getByLabel('Start date').fill('2026-01-08');
  await page.getByLabel('End date').fill('2026-01-14');
  await apply(page, '200.00 USD');
  await amountShown(page, 'Recorded revenue change', 'Unavailable');
  await page.getByText(/Growth requires observations on every day/).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Revenue rose' }).count(), 0);
  await page.getByRole('button', { name: 'Preview report' }).click();
  await page.getByText(/A comparable earlier period is unavailable/).waitFor();
  await page.getByText('Recorded revenue change', { exact: true }).waitFor();
  assert.equal(await page.getByText('100%', { exact: true }).count(), 0);
});
