const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const shots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const archived = process.env.BIZGUARD_RECOMMENDATION_FORECAST_ACCOUNT;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const heading = 'Enter Business Financial & Operational Data';
const endpoint = '/api/transactions/datasets';
const header = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\n';
let browser, files;
const date = day => '2026-01-' + String(day).padStart(2, '0');

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const directory = mkdtempSync(join(shots || tmpdir(), 'recommendation-fixtures-'));
  const csv = (name, rows) => {
    const target = join(directory, name);
    writeFileSync(target, header + rows.join('\n') + '\n');
    return target;
  };
  const days = Array.from({ length: 14 }, (_, index) => index + 1);
  const single = (day, revenue) => [day, date(day), 'Desk', 'Office', 2, 25, revenue, 'North'].join(',');
  files = {
    decline: csv('decline-qa.csv', days.flatMap(day => [
      [day + 'A', date(day), 'Desk', 'Office', day < 8 ? 2 : 1, 30, day < 8 ? 120 : 30, 'North'].join(','),
      [day + 'B', date(day), 'Chair', 'Furniture', day < 8 ? 1 : 3, 20, day < 8 ? 30 : 60, 'South'].join(','),
    ])),
    growth: csv('growth-qa.csv', days.map(day => single(day, day === 14 ? 600 : day < 8 ? 100 : 200))),
    stable: csv('stable-qa.csv', days.map(day => single(day, 100))),
    quality: csv('coverage-qa.csv', days.filter(day => day !== 8).map(day => single(day, day === 9 ? 'NaN' : 100))
      .concat('15,unknown,Desk,Office,2,25,50,North')),
    short: csv('short-qa.csv', days.slice(0, 5).map(day => single(day, 100))),
  };
  browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME });
});
after(async () => { await browser?.close(); });

async function auth(t, email, pass = password, signup = true) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto('/?view=business-recommendations');
  await page.getByText('Sign in to generate recommendations from your saved datasets.').waitFor();
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  if (signup) {
    await page.getByRole('button', { name: 'Create Account', exact: true }).click();
    await page.getByLabel('Full Name').fill('Recommendation QA');
  }
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(pass);
  await page.getByRole('button', { name: signup ? 'Create Account & Open Business Recommendations' : 'Sign In to Business Recommendations' }).click();
  await page.getByRole('heading', { name: 'Business Recommendations', exact: true }).waitFor();
  await clickWorkspacePage(page, 'Business inputs');
  await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  return page;
}

async function upload(page, key) {
  const file = files[key];
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  await page.getByLabel('CSV type').selectOption('transactions');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Upload CSV').click();
  await (await chooser).setFiles(file);
  await page.getByText(basename(file), { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Preview transactions' }).click();
  await page.getByRole('heading', { name: 'Preview transaction records' }).waitFor();
  const name = key + ' recommendation QA';
  await page.getByLabel('Dataset name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await page.getByRole('status').filter({ hasText: 'Transaction dataset saved.' }).waitFor();
  const catalog = await page.request.get(endpoint).then(response => response.json());
  const found = catalog.items.find(item => item.name === name);
  assert.ok(found);
  return found.id;
}

const select = (page, name) => page.getByRole('combobox', { name, exact: true });
const alerts = page => page.getByRole('region', { name: 'Business alerts', exact: true });
const route = dataset => endpoint + '/' + dataset + '/recommendations';

async function generate(page, dataset, reused = false) {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === route(dataset) && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Generate and save recommendations', exact: true }).click();
  assert.equal((await response).status(), 200);
  await page.getByText(reused ? 'The matching snapshot is already in history.' : 'Recommendation snapshot saved.', { exact: true }).waitFor();
  const list = await page.request.get(route(dataset)).then(r => r.json());
  return { list, snapshot: await page.request.get(route(dataset) + '/' + list.items[0].id).then(r => r.json()) };
}

async function picture(page, name, region) {
  if (shots && region) await region.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
  else if (shots) await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled', fullPage: true });
}

test('generates observed evidence, alerts and private history from multiple saved CSVs', { timeout: 90000 }, async t => {
  const page = await auth(t, 'recommendations.qa@fixture.test');
  await clickWorkspacePage(page, 'Business Recommendations');
  await page.getByText('Import and save a transaction dataset to generate recommendations.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Generate and save recommendations' }).count(), 0);
  await page.getByRole('button', { name: 'Manage datasets', exact: true }).click();
  const datasets = {};
  for (const key of ['decline', 'growth', 'stable', 'quality', 'short']) datasets[key] = await upload(page, key);
  await clickWorkspacePage(page, 'Business Recommendations');

  await select(page, 'Dataset').selectOption(datasets.decline);
  await select(page, 'Recent saved forecast').getByRole('option', { name: 'No saved forecast for this dataset' }).waitFor({ state: 'attached' });
  const first = await generate(page, datasets.decline);
  const id = first.snapshot.run.id;
  assert.equal(first.snapshot.overview.trend, 'Revenue declined');
  assert.deepEqual(first.snapshot.overview.period, { start: '2026-01-08', end: '2026-01-14' });
  assert.deepEqual(first.snapshot.overview.previous_period, { start: '2026-01-01', end: '2026-01-07' });
  const decline = first.snapshot.recommendations.find(item => item.category === 'Revenue');
  assert.deepEqual(decline.evidence.map(item => item.value), ['1050', '630', '-40']);
  assert.equal(first.snapshot.forecast_included, false);
  await alerts(page).getByText('Investigate the revenue decline', { exact: true }).click();
  await alerts(page).getByText('630 source units', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Recorded product sales fell', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Recorded product sales rose', exact: true }).waitFor();
  await picture(page, '01-observed-decline');
  await select(page, 'Priority').selectOption('High');
  await select(page, 'Category').selectOption('Product');
  assert.equal(await page.getByRole('heading', { name: 'Recorded product sales rose', exact: true }).count(), 0);
  await page.getByRole('heading', { name: 'Recorded product sales fell', exact: true }).waitFor();
  await picture(page, '02-filtered-product-alert', alerts(page));
  const repeat = await generate(page, datasets.decline, true);
  assert.equal(repeat.list.total, 1);
  assert.equal(repeat.snapshot.run.id, id);
  await select(page, 'Days per window').selectOption('30');
  const second = await generate(page, datasets.decline);
  assert.equal(second.list.total, 2);
  assert.equal(second.snapshot.overview.trend, 'Comparison unavailable');

  await select(page, 'Dataset').selectOption(datasets.growth);
  const growth = await generate(page, datasets.growth);
  assert.equal(growth.snapshot.overview.trend, 'Revenue increased');
  assert.ok(growth.snapshot.recommendations.some(item => item.title === 'Unusual daily sales movement' && item.alert));
  await alerts(page).getByText('Unusual daily sales movement', { exact: true }).click();
  await picture(page, '03-daily-movement', alerts(page));
  await select(page, 'Dataset').selectOption(datasets.stable);
  const stable = await generate(page, datasets.stable);
  assert.equal(stable.snapshot.overview.trend, 'Revenue broadly stable');
  assert.deepEqual(stable.snapshot.recommendations, []);
  await page.getByText('No alerts for this selection.', { exact: true }).waitFor();
  await select(page, 'Dataset').selectOption(datasets.quality);
  const quality = await generate(page, datasets.quality);
  assert.equal(quality.snapshot.overview.trend, 'Comparison unavailable');
  assert.deepEqual(quality.snapshot.recommendations.map(item => item.category), ['Data quality']);
  await alerts(page).getByText('Review transaction data quality', { exact: true }).click();
  await picture(page, '04-data-quality', alerts(page));
  await select(page, 'Dataset').selectOption(datasets.short);
  const short = await generate(page, datasets.short);
  assert.equal(short.snapshot.overview.covered_days, 5);
  assert.deepEqual(short.snapshot.recommendations, []);

  const other = await auth(t, 'recommendations.other@fixture.test');
  await clickWorkspacePage(other, 'Business Recommendations');
  await other.getByText('Import and save a transaction dataset to generate recommendations.').waitFor();
  assert.equal((await other.request.get(route(datasets.decline))).status(), 404);
  assert.equal((await other.request.get(route(datasets.decline) + '/' + id)).status(), 404);
  assert.equal((await other.request.post(route(datasets.decline), { data: {} })).status(), 404);
  await page.reload();
  await select(page, 'Dataset').selectOption(datasets.decline);
  await page.getByRole('button', { name: 'Open snapshot ' + id.slice(0, 8) }).click();
  await page.getByText('Saved snapshot opened.', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Business health overview', exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (shots) writeFileSync(join(shots, 'observed-snapshot.json'), JSON.stringify({ datasets, snapshot: first.snapshot }, null, 2));
});

test('reuses a verified saved forecast and the selected assessment SHAP', {
  timeout: 90000, skip: archived ? false : 'Needs the preserved Phase 3 QA database copy',
}, async t => {
  const archive = JSON.parse(readFileSync(archived, 'utf8'));
  const page = await auth(t, archive.email, archive.password, false);
  await clickWorkspacePage(page, 'Overview');
  const prediction = page.waitForResponse(response => response.url().endsWith('/api/predict') && response.ok());
  await page.getByRole('button', { name: 'Distressed Retailer (Critical Debt)', exact: true }).click();
  assert.equal((await prediction).status(), 200);
  await page.getByRole('heading', { name: archive.assessmentBusiness }).waitFor();
  const history = await page.request.get('/api/history').then(r => r.json());
  const assessment = history[0];
  assert.equal(assessment.company_name, archive.assessmentBusiness);
  const persisted = await page.request.get(endpoint + '/' + archive.dataset + '/forecasts/' + archive.version).then(r => r.json());
  assert.equal(persisted.forecast_total, archive.forecastTotal);
  await clickWorkspacePage(page, 'Business Recommendations');
  await select(page, 'Dataset').selectOption(archive.dataset);
  await select(page, 'Recent saved forecast').selectOption(archive.version);
  await select(page, 'Separate saved assessment').selectOption(assessment.id);
  const { snapshot } = await generate(page, archive.dataset);
  assert.equal(snapshot.forecast_included, true);
  const forecast = snapshot.recommendations.find(item => item.category === 'Forecast');
  assert.equal(forecast.title, 'Review the historical projection');
  assert.equal(forecast.strength, 'Limited');
  assert.ok(Math.abs(Number(forecast.evidence.find(metric => metric.label === 'Projected total').value) - archive.forecastTotal) < 0.0001);
  const risk = snapshot.recommendations.find(item => item.category === 'Assessment');
  const strongest = assessment.shap_factors.filter(factor => factor.shap_value > 0).sort((a, b) => b.shap_value - a.shap_value)[0];
  assert.equal(risk.evidence.find(metric => metric.label === 'Saved risk level').value, assessment.risk_level);
  assert.ok(risk.evidence.some(metric => metric.label.includes(strongest.label) && Math.abs(Number(metric.value) - strongest.shap_value) < 0.0001));
  await page.getByRole('region', { name: 'Forecast planning', exact: true }).getByText('View evidence and action').click();
  await picture(page, '05-forecast-evidence', page.getByRole('region', { name: 'Forecast planning', exact: true }));
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Review the selected assessment risk factors' }) });
  await card.getByText('View evidence and action', { exact: true }).click();
  await picture(page, '06-shap-evidence', card);
  await page.getByRole('button', { name: 'Open saved SHAP explanation', exact: true }).click();
  await page.getByRole('heading', { name: /SHAP Feature Attribution/ }).waitFor();
  if (shots) writeFileSync(join(shots, 'forecast-assessment-snapshot.json'), JSON.stringify({ snapshot, forecastVersion: persisted.version }, null, 2));
});
