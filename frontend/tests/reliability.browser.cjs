// Run against the disposable local server prepared by Milestone 27's check runner.
const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');
const {chromium, request} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const baseURL = process.env.BIZGUARD_TEST_URL;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const alice = 'alice27@fixture.test';
const bob = 'bob27@fixture.test';
const carol = 'carol27@fixture.test';
let browser;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const seed = await request.newContext({baseURL});
  try {
    for (const email of [alice, bob, carol]) {
      const res = await seed.post('/api/auth/signup', {data: {email, password, name: 'UI Test Fixture'}});
      assert.equal(res.status(), 201);
    }
  } finally {
    await seed.dispose();
  }
  browser = await chromium.launch({executablePath: process.env.BIZGUARD_TEST_CHROME, headless: true});
});

after(async () => {
  if (browser) await browser.close();
});

async function openPage(t) {
  const context = await browser.newContext({baseURL});
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto('/');
  return page;
}

async function signIn(page, email) {
  await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await page.getByRole('heading', {name: 'Enter Business Financial & Operational Data'}).waitFor();
}

async function createBusiness(page, name) {
  await clickWorkspacePage(page, 'Future Insights');
  await page.getByRole('textbox', {name: 'Business name'}).fill(name);
  await page.getByRole('button', {name: 'Create business', exact: true}).click();
  await page.getByRole('heading', {name: 'Add actual monthly observation'}).waitFor();
}

async function fillObservation(page, month, revenue) {
  await page.getByLabel('Completed reporting month').fill(month);
  await page.getByLabel('Source reference').fill('BROWSER TEST FIXTURE');
  await page.getByLabel('Revenue', {exact: true}).fill(revenue);
  await page.getByRole('checkbox', {name: /I confirm these are actual observations/}).check();
}

function observationRequest(req) {
  return /\/api\/insights\/businesses\/[^/]+\/observations(?:\/[^/]+\/update)?$/.test(req.url());
}

test('sign-out clears private state and a late history reply cannot reach the next account', {timeout: 30000}, async t => {
  const page = await openPage(t);
  await signIn(page, alice);
  const company = page.getByLabel('Company / Entity Name');
  const starterName = await company.inputValue();
  await createBusiness(page, 'ALICE PRIVATE BROWSER FIXTURE');
  await clickWorkspacePage(page, 'Business inputs');
  await company.fill('ALICE PRIVATE CLASSIFIER FIXTURE');
  await page.getByRole('button', {name: 'Run AI Risk Analysis'}).click();
  await page.getByRole('heading', {name: /Business Health & Risk Analysis/}).waitFor();
  await clickWorkspacePage(page, 'Analysis report');
  const title = 'AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.';
  await page.locator('.report-document').getByText(title, {exact: true}).waitFor();
  assert.equal(await page.title(), title);
  await clickWorkspacePage(page, 'Business inputs');

  let release;
  const wait = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  let captured;
  const pendingHistory = new Promise(resolve => { captured = resolve; });
  let delivered;
  const attemptedDelivery = new Promise(resolve => { delivered = resolve; });
  await page.route('**/api/history', async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    assert.ok((await response.text()).includes('ALICE PRIVATE CLASSIFIER FIXTURE'));
    captured();
    await wait;
    try { await route.fulfill({response}); }
    finally { delivered(); }
  }, {times: 1});

  await page.getByRole('button', {name: 'Run AI Risk Analysis'}).click();
  await pendingHistory;
  await company.fill('ALICE UNSAVED FORM FIXTURE');
  await page.getByRole('button', {name: 'Sign Out', exact: true}).click();
  await signIn(page, bob);
  release();
  await attemptedDelivery;
  assert.equal(await company.inputValue(), starterName);
  await clickWorkspacePage(page, 'Overview');
  await page.getByRole('heading', {name: 'Your analysis history starts here'}).waitFor();
  assert.equal(await page.getByText('ALICE PRIVATE CLASSIFIER FIXTURE', {exact: true}).count(), 0);
  await clickWorkspacePage(page, 'Future Insights');
  await page.getByRole('combobox', {name: 'Your businesses'}).waitFor();
  await page.waitForFunction(() => !document.querySelector('#insights-business').disabled);
  assert.equal(await page.getByRole('option', {name: /ALICE PRIVATE BROWSER FIXTURE/}).count(), 0);
});

test('monthly saves retain the returned revision and refresh failures retry only reads', {timeout: 30000}, async t => {
  const page = await openPage(t);
  await signIn(page, carol);
  await createBusiness(page, 'MONTHLY BROWSER FIXTURE');
  const saveButton = page.getByRole('button', {name: 'Save observation', exact: true});
  let posts = 0;
  page.on('request', req => {
    if (observationRequest(req) && req.method() === 'POST') posts++;
  });

  await fillObservation(page, '2025-01', '100.00');
  const form = page.locator('form').filter({has: saveButton});
  await form.evaluate(element => { element.requestSubmit(); element.requestSubmit(); });
  await page.getByText('Observation saved.', {exact: true}).waitFor();
  await page.getByRole('row').filter({hasText: '2025-01'}).getByText('100.00', {exact: true}).waitFor();
  await page.waitForFunction(() => !document.querySelector('#insights-month').disabled);
  assert.equal(posts, 1);
  assert.equal(await page.getByRole('button', {name: 'Retry refresh'}).count(), 0);

  let failRefresh = true;
  await page.route('**/observations', route => {
    if (route.request().method() === 'GET' && failRefresh && observationRequest(route.request())) {
      return route.fulfill({status: 503, json: {detail: 'Fixture refresh failure'}});
    }
    return route.fallback();
  });
  await page.getByRole('button', {name: 'Correct 2025-01'}).click();
  await fillObservation(page, '2025-01', '90.00');
  const correction = page.waitForResponse(r => observationRequest(r.request()) && r.request().method() === 'POST');
  await page.getByRole('button', {name: 'Save correction', exact: true}).click();
  const res = await correction;
  assert.equal(res.status(), 200);
  assert.equal((await res.json()).revision, 2);
  await page.getByText('Observation saved.', {exact: true}).waitFor();
  await page.getByText('Displayed information could not be refreshed.', {exact: false}).waitFor();
  await page.getByRole('row').filter({hasText: '2025-01'}).getByText('90.00', {exact: true}).waitFor();
  assert.equal(await page.getByRole('heading', {name: 'Correct monthly observation'}).count(), 0);
  assert.equal(posts, 2);

  await page.getByRole('button', {name: 'Correct 2025-01'}).click();
  assert.equal(await page.getByLabel('Revenue', {exact: true}).inputValue(), '90.00');
  await page.getByRole('checkbox', {name: /I confirm these are actual observations/}).check();
  const revisionRequest = page.waitForRequest(req => observationRequest(req) && req.method() === 'POST');
  await page.getByLabel('Revenue', {exact: true}).fill('90.000000000000000000000000000001');
  await page.getByRole('button', {name: 'Save correction', exact: true}).click();
  assert.equal((await revisionRequest).postDataJSON().expected_revision, 2);
  await page.getByText('revenue: INR supports 2 decimal places.', {exact: true}).waitFor();
  assert.equal(await page.getByText('Observation saved.', {exact: true}).count(), 0);
  assert.equal(await page.getByLabel('Revenue', {exact: true}).inputValue(), '90.000000000000000000000000000001');
  await page.getByRole('row').filter({hasText: '2025-01'}).getByText('90.00', {exact: true}).waitFor();

  failRefresh = false;
  await page.getByRole('button', {name: 'Retry refresh'}).click();
  await page.getByRole('button', {name: 'Retry refresh'}).waitFor({state: 'detached'});
  assert.equal(posts, 3);
});
