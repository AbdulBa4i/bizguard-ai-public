const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const evidence = process.env.BIZGUARD_TEST_SCREENSHOTS;
const restart = process.env.BIZGUARD_EXPLANATION_RESTART;
const prefix = '/api/explanations';
const user = 'explainability.qa@fixture.test';
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const inputHeading = /Enter Business Financial & Operational Data/;
let browser;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
  browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME });
});
after(async () => { await browser?.close(); });

async function open(t, email, signup) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(12000);
  await page.goto('/?view=explanations');
  await page.getByRole('main').getByRole('button', { name: 'Sign In', exact: true }).click();
  if (signup) {
    await page.getByRole('button', { name: 'Create Account', exact: true }).click();
    await page.getByLabel('Full Name').fill('Explainability QA');
  }
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: signup ? 'Create Account & Open Explainability' : 'Sign In to Explainability' }).click();
  await page.getByRole('heading', { name: 'Explainability', exact: true }).waitFor();
  await clickWorkspacePage(page, 'Business inputs');
  await page.getByRole('heading', { name: inputHeading }).waitFor();
  return page;
}

async function predict(page, preset) {
  await clickWorkspacePage(page, 'Overview');
  const pending = page.waitForResponse(response => response.url().endsWith('/api/predict') && response.ok());
  await page.getByRole('button', { name: preset, exact: true }).click();
  return (await pending).json();
}

async function savePicture(locator, file) {
  if (evidence) await locator.screenshot({ path: join(evidence, file), animations: 'disabled' });
}

async function json(response) {
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}

async function history(page) {
  await clickWorkspacePage(page, 'Explainability');
  await page.getByRole('heading', { name: 'Explanation history', exact: true }).waitFor();
}

test('replays identical assessments and held-out global SHAP in a new Chrome session after restart', {
  skip: !restart, timeout: 60000,
}, async t => {
  const previous = JSON.parse(readFileSync(join(evidence, 'assessment-evidence.json'), 'utf8'));
  const page = await open(t, user, false);
  await history(page);
  for (const expected of previous.snapshots) {
    const response = page.waitForResponse(r => r.url().endsWith('/history/' + expected.id) && r.ok());
    await page.getByRole('button', { name: expected.company_name, exact: true }).click();
    assert.deepEqual(await (await response).json(), expected);
    await page.getByRole('heading', { name: 'Additive SHAP waterfall' }).waitFor();
  }
  await savePicture(page.locator('.shap-section').filter({ has: page.getByRole('heading', { name: 'Saved feature contributions' }) })
    .locator('.shap-local'), '04-restored-waterfall.png');
  await page.getByRole('button', { name: 'Global SHAP', exact: true }).click();
  await page.getByLabel('Assessment model').selectOption('research');
  await page.getByText('1,364 held-out records', { exact: false }).waitFor();
  assert.deepEqual(await json(await page.request.get(prefix + '/global/research')), previous.cohorts.research);
  writeFileSync(join(evidence, 'restart-verified.json'), JSON.stringify({
    assessments: previous.snapshots.map(s => ({ id: s.id, model_version: s.model_version, features: s.shap_factors.length })),
    research_cohort_sample_count: previous.cohorts.research.sample_count, chrome: browser.version(),
  }, null, 2));
});

test('uses actual Chrome for both models, signed explanations, compare, refresh and account isolation', {
  skip: Boolean(restart), timeout: 110000,
}, async t => {
  const page = await open(t, user, true);
  const first = await predict(page, 'Distressed Retailer (Critical Debt)');
  await page.getByText('How to read the SHAP explanation', { exact: true }).click();
  await page.getByRole('button', { name: 'View SHAP explanation', exact: true }).click();
  await page.getByRole('heading', { name: 'Additive SHAP waterfall' }).waitFor();
  assert.ok(await page.locator('.shap-step.shap-up').count());
  assert.ok(await page.locator('.shap-step.shap-down').count());
  await savePicture(page.locator('.shap-local'), '01-synthetic-waterfall.png');
  await clickWorkspacePage(page, 'Analysis report');
  await page.locator('.report-document').waitFor();
  if (evidence) {
    const pdf = await page.pdf({ path: join(evidence, 'assessment-report.pdf'), format: 'A4', printBackground: true });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  }
  const second = await predict(page, 'Scaling Tech Enterprise (High Growth)');

  await clickWorkspacePage(page, 'Research workspace');
  await page.getByRole('heading', { name: 'Real-World Research Mode' }).waitFor();
  await page.getByRole('button', { name: 'Load inputs', exact: true }).first().click();
  const submitResearch = page.getByRole('button', { name: 'Analyze and save research record' });
  const firstFeature = page.locator('#research-0-0');
  const originalValue = await firstFeature.inputValue();
  await firstFeature.clear();
  await submitResearch.click();
  await page.getByRole('alert').getByText(/Enter finite values for/).waitFor();
  await firstFeature.fill(originalValue);
  await page.getByLabel('Record name').fill('UCI reference case');
  const researchResponse = page.waitForResponse(r => r.url().endsWith('/api/research/predict') && r.ok());
  await submitResearch.click();
  const research = await (await researchResponse).json();
  await page.getByRole('button', { name: 'SHAP explanation', exact: true }).click();
  await page.getByRole('heading', { name: 'Additive SHAP waterfall' }).waitFor();
  assert.match(await page.locator('.shap-local').textContent(), /before any calibration/);
  await savePicture(page.locator('.shap-local'), '02-research-waterfall.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('heading', { name: 'Additive SHAP waterfall' }).scrollIntoViewIfNeeded();
  assert.ok(await page.locator('.shap-local').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1440, height: 1000 });

  await history(page);
  const snapshots = [];
  for (const exact of [first, research, second]) {
    const response = page.waitForResponse(r => r.url().endsWith('/history/' + exact.id) && r.ok());
    await page.getByRole('button', { name: exact.company_name, exact: true }).click();
    const loaded = await (await response).json();
    for (const key of ['id', 'model_version', 'model_sha256', 'timestamp', 'inputs', 'shap_factors',
      'raw_model_output', 'base_value', 'failure_probability_percent']) assert.deepEqual(loaded[key], exact[key]);
    snapshots.push(loaded);
  }
  const original = page.getByText('Original submitted values', { exact: true });
  await original.click();
  assert.match(await page.locator('.shap-original').textContent(), /"revenue"/);
  await page.getByRole('radio', { name: 'First assessment ' + first.company_name, exact: true }).check();
  await page.getByRole('radio', { name: 'Second assessment ' + second.company_name, exact: true }).check();
  await page.getByRole('button', { name: 'Compare selected assessments', exact: true }).click();
  await page.getByRole('heading', { name: 'Assessment comparison' }).waitFor();
  await page.getByText(/Same model version · different model inputs/).waitFor();
  await savePicture(page.locator('.shap-section').filter({ has: page.getByRole('heading', { name: 'Assessment comparison' }) })
    .locator('.shap-summary-grid'), '03-compatible-comparison.png');
  await page.getByRole('radio', { name: 'Second assessment ' + research.company_name, exact: true }).check();
  await page.getByRole('button', { name: 'Compare selected assessments', exact: true }).click();
  await page.getByRole('alert').getByText(/different targets, SHAP scales, or model feature spaces/).waitFor();

  await page.reload();
  await page.getByRole('button', { name: first.company_name, exact: true }).click();
  await page.getByRole('heading', { name: 'Saved feature contributions' }).waitFor();
  await page.getByRole('button', { name: 'Global SHAP', exact: true }).click();
  await page.getByText('1,000 held-out records', { exact: false }).waitFor();
  const demonstration = await json(await page.request.get(prefix + '/global/demonstration'));
  assert.equal(demonstration.features[0].feature, 'altman_z_score');
  await page.getByLabel('Assessment model').selectOption('research');
  await page.getByText('1,364 held-out records', { exact: false }).waitFor();
  const researchGlobal = await json(await page.request.get(prefix + '/global/research'));
  assert.equal(researchGlobal.features[0].feature, 'Quick Ratio');
  await page.getByLabel('Compare with Quick Ratio').selectOption('3');
  await page.getByText('Show all 94 features and signed percentiles', { exact: true }).waitFor();

  const axis = await page.locator('.shap-axis span').nth(1).boundingBox();
  const zero = await page.locator('.shap-distribution-zero').first().boundingBox();
  assert.ok(Math.abs(axis.x + axis.width / 2 - zero.x) <= 1);
  await savePicture(page.locator('.shap-section').first(), '05-held-out-global-shap.png');

  const other = await open(t, 'explainability.other@fixture.test', true);
  await history(other);
  await other.getByText('Run and save an assessment to see its explanation here.').waitFor();
  assert.equal((await other.request.get(prefix + '/history/' + first.id)).status(), 404);
  assert.equal((await other.request.post(prefix + '/compare', { data: { left_id: first.id, right_id: research.id } })).status(), 404);
  const signOut = page.waitForResponse(r => r.url().endsWith('/api/auth/logout') && r.ok());
  await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
  await (await signOut).finished();
  await page.getByRole('heading', { name: 'Business financial risk assessment' }).waitFor();
  assert.equal((await page.request.get(prefix + '/history')).status(), 401);
  const returned = await open(t, user, false);
  await history(returned);
  await returned.getByRole('button', { name: first.company_name, exact: true }).waitFor();
  if (evidence) writeFileSync(join(evidence, 'assessment-evidence.json'), JSON.stringify({
    snapshots, cohorts: { demonstration, research: researchGlobal }, chrome: browser.version(),
  }, null, 2));
});
