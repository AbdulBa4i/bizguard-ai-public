const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const shots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const fixture = process.env.BIZGUARD_EXECUTIVE_ACCOUNT;
const restarted = Boolean(process.env.BIZGUARD_EXECUTIVE_RESTART);
const assessmentBeforeShap = process.env.BIZGUARD_EXECUTIVE_LEGACY;
const csvHeader = 'transaction_id,date,product,category,quantity,unit_price,revenue,region\n';
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const prefix = '/api/transactions/datasets';
let browser;

before(async () => { browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME }); });
after(async () => { await browser?.close(); });

async function signIn(t, account, signup = false) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.goto('/?view=executive-report');
  await page.getByRole('main').getByRole('button', { name: 'Sign In', exact: true }).click();
  if (signup) {
    await page.getByRole('button', { name: 'Create Account', exact: true }).click();
    await page.getByLabel('Full Name').fill('Executive Report QA');
  }
  await page.getByLabel('Email Address').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: signup ? 'Create Account & Open Executive Report' : 'Sign In to Executive Report' }).click();
  await page.getByRole('heading', { name: 'Executive Intelligence Report', exact: true }).waitFor();
  await clickWorkspacePage(page, 'Business inputs');
  await page.getByRole('heading', { name: /Enter Business Financial & Operational Data/ }).waitFor();
  return page;
}

async function openReport(page) {
  await clickWorkspacePage(page, 'Executive Report');
  await page.getByRole('heading', { name: 'Executive Intelligence Report' }).waitFor();
}
const endpoint = id => prefix + '/' + id + '/executive-report';

async function apiJson(response) {
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function download(page, file) {
  const incoming = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/executive-report') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Generate report', exact: true }).click();
  const response = await incoming;
  assert.equal(response.status(), 200, (response.status() === 200 ? '' : await response.text()));
  assert.equal(response.headers()['content-type'], 'application/pdf');
  assert.equal(response.headers()['cache-control'], 'no-store');
  await page.getByText(/PDF ready/).waitFor();
  const link = page.getByRole('link', { name: 'Download PDF' });
  const preview = page.locator('iframe[title="Executive report PDF preview"]');
  assert.equal(await link.getAttribute('href'), (await preview.getAttribute('src')).split('#')[0]);
  const pending = page.waitForEvent('download');
  await link.click();
  const transfer = await pending;
  assert.equal(transfer.suggestedFilename(), 'bizguard-executive-report.pdf');
  const bytes = await response.body();
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  if (shots) {
    const filePath = join(shots, file);
    await transfer.saveAs(filePath);
    assert.deepEqual(readFileSync(filePath), bytes);
  }
  return createHash('sha256').update(bytes).digest('hex');
}

async function useDataset(page, id) {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption(id);
}

async function saveCsv(page, name, body) {
  const response = await page.request.post(prefix, { headers: { 'Content-Type': 'text/csv',
    'X-BizGuard-Dataset': encodeURIComponent(JSON.stringify({ name, business_id: null })) }, data: body });
  assert.equal(response.status(), 201, await response.text());
  return response.json();
}

test('downloads executive coverage with real saved forecasts, assessment, SHAP, recommendation evidence and pagination', {
  skip: !fixture || restarted || Boolean(assessmentBeforeShap), timeout: 90000,
}, async t => {
  const account = JSON.parse(readFileSync(fixture, 'utf8'));
  const page = await signIn(t, account);
  const versions = await apiJson(await page.request.get(prefix + '/' + account.dataset + '/forecasts'));
  const selected = [versions.items.find(v => v.id === account.version),
    versions.items.find(v => v.target === 'transactions'), versions.items.find(v => v.target === 'units')];
  assert.ok(selected.every(Boolean));
  const catalog = await apiJson(await page.request.get('/api/explanations/history'));
  const assessment = catalog.items.find(a => a.company_name === account.assessmentBusiness);
  assert.ok(assessment);
  const runs = await apiJson(await page.request.get(prefix + '/' + account.dataset + '/recommendations'));
  assert.ok(runs.items.length);
  await openReport(page);
  await useDataset(page, account.dataset);
  await page.getByLabel('Start date').fill('2024-01-06');
  await page.getByLabel('End date').fill('2024-02-04');
  for (const version of selected) {
    await page.getByRole('checkbox', { name: new RegExp(version.id.slice(0, 8)) }).check();
  }
  await page.getByLabel('Separate saved assessment', { exact: true }).selectOption(assessment.id);
  await page.getByLabel('Saved recommendation snapshot', { exact: true }).selectOption(runs.items[0].id);
  if (shots) await page.screenshot({ path: join(shots, '01-report-builder.png'), animations: 'disabled', fullPage: true });
  const sha256 = await download(page, 'executive-sample.pdf');
  if (shots) {
    // The native PDF viewer paints in a separate Chrome frame after the PDF is ready.
    await page.waitForTimeout(550);
    await page.screenshot({ path: join(shots, '02-report-ready.png'), animations: 'disabled' });
  }
  const selection = {
    start: '2024-01-06', end: '2024-02-04',
    sections: ['analytics', 'forecasts', 'assessment', 'explainability', 'recommendations'],
    forecast_ids: selected.map(v => v.id), assessment_id: assessment.id, recommendation_id: runs.items[0].id,
  };
  const analytics = await apiJson(await page.request.post(prefix + '/' + account.dataset + '/analytics', {
    data: { start: selection.start, end: selection.end },
  }));
  const forecasts = await Promise.all(selected.map(async v =>
    apiJson(await page.request.get(prefix + '/' + account.dataset + '/forecasts/' + v.id))));
  if (shots) writeFileSync(join(shots, 'full-run.json'), JSON.stringify({
    chrome: browser.version(), dataset: account.dataset, selection, sha256, analytics: analytics.metrics,
    forecasts: forecasts.map(r => ({ target: r.version.target, method: r.version.method,
      total: r.forecast_total, holdout: r.evaluation.final_test, version: r.version.id })),
  }, null, 2));
});

test('uses another account with a 1,000-line long-label dataset, no model evidence, exclusions and a zero-row selection', {
  skip: restarted || Boolean(assessmentBeforeShap), timeout: 90000,
}, async t => {
  const page = await signIn(t, { email: 'executive.private.qa@fixture.test', password }, true);
  await openReport(page);
  await page.getByText('Import and save a transaction dataset to generate a report.', { exact: true }).waitFor();
  const denied = await page.request.post(prefix, { headers: { 'Content-Type': 'text/csv',
    'X-BizGuard-Dataset': encodeURIComponent(JSON.stringify({ name: 'Empty CSV', business_id: null })) },
  data: csvHeader });
  assert.equal(denied.status(), 422);
  const name = 'Long label check for executive reports';
  const product = 'Multi-surface workspace supply ' + 'VeryLongUnbrokenSpecification'.repeat(3);
  const bulk = Array.from({ length: 1000 }, (_, i) => [
    i + 1, '2026-01-' + String((i % 14) + 1).padStart(2, '0'), i % 21 ? 'Desk' : product,
    'Office', 1, 20, i % 14 < 7 ? 40 : 20, i % 2 ? 'West' : 'East',
  ].join(',')).join('\n');
  const added = await saveCsv(page, name, csvHeader + bulk + '\n');
  const second = await saveCsv(page, 'Alternate account dataset', csvHeader + '1,2026-02-03,Chair,Office,1,5,5,North\n');
  const rec = await apiJson(await page.request.post(prefix + '/' + added.id + '/recommendations', { data: { days: 7 } }));
  assert.ok(rec.run.alert_count > 0);

  await page.reload();
  await useDataset(page, added.id);
  await page.getByText('This dataset has no saved forecasts.').waitFor();
  await page.getByLabel('Saved recommendation snapshot').selectOption(rec.run.id);
  await page.getByLabel('Start date').fill('2026-01-08');
  await page.getByLabel('End date').fill('2026-01-14');
  await download(page, 'long-labels-with-alerts.pdf');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await useDataset(page, second.id);
  assert.equal(await page.getByRole('link', { name: 'Download PDF' }).count(), 0);
  await page.getByLabel('Start date').fill('2026-02-05');
  await page.getByLabel('End date').fill('2026-02-04');
  await page.getByRole('button', { name: 'Generate report' }).click();
  await page.getByRole('alert').getByText('End date must be on or after the start date.').waitFor();
  await page.getByLabel('Start date').fill('2026-02-04');
  for (const section of ['Predictive analytics', 'Business risk assessment', 'Explainable AI', 'Recommendations and risk alerts']) {
    await page.getByRole('checkbox', { name: section, exact: true }).uncheck();
  }
  await download(page, 'empty-selection.pdf');

  if (fixture && shots) {
    const archive = JSON.parse(readFileSync(fixture, 'utf8'));
    const original = JSON.parse(readFileSync(join(shots, 'full-run.json'), 'utf8'));
    assert.equal((await page.request.post(endpoint(archive.dataset), { data: {} })).status(), 404);
    for (const source of [
      { forecast_ids: original.selection.forecast_ids }, { assessment_id: original.selection.assessment_id },
      { recommendation_id: original.selection.recommendation_id },
    ]) {
      assert.equal((await page.request.post(endpoint(second.id), { data: source })).status(), 404);
    }
    const otherRun = JSON.parse(readFileSync(join(shots, 'full-run.json'), 'utf8'));
    otherRun.cross_account_denied = true;
    otherRun.long_report = { dataset_lines: added.record_count, alert_count: rec.run.alert_count };
    writeFileSync(join(shots, 'full-run.json'), JSON.stringify(otherRun, null, 2));
  }
});

test('reproduces the downloaded PDF after the full application process restarts', {
  skip: !restarted || !fixture, timeout: 60000,
}, async t => {
  const account = JSON.parse(readFileSync(fixture, 'utf8'));
  const expected = JSON.parse(readFileSync(join(shots, 'full-run.json'), 'utf8'));
  const page = await signIn(t, account);
  await openReport(page);
  const response = await page.request.post(endpoint(expected.dataset), { data: expected.selection });
  assert.equal(response.status(), 200);
  const bytes = await response.body();
  assert.deepEqual(bytes, readFileSync(join(shots, 'executive-sample.pdf')));
  writeFileSync(join(shots, 'after-restart.pdf'), bytes);
});

test('keeps the original assessment when its saved SHAP evidence is unavailable', {
  skip: !assessmentBeforeShap || !fixture, timeout: 60000,
}, async t => {
  const account = JSON.parse(readFileSync(fixture, 'utf8'));
  const page = await signIn(t, account);
  const assessments = await apiJson(await page.request.get('/api/explanations/history'));
  const id = assessments.items.find(a => a.company_name === account.assessmentBusiness).id;
  await openReport(page);
  await useDataset(page, account.dataset);
  await page.getByLabel('Separate saved assessment').selectOption(id);
  assert.equal((await page.request.get('/api/explanations/history/' + id)).status(), 409);
  await download(page, 'unavailable-shap.pdf');
});
