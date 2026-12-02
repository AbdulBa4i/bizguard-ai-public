// Disposable Chrome regression. Every account, business and observation is synthetic.
const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');
const {join} = require('node:path');
const {chromium, request} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');

const baseURL = process.env.BIZGUARD_TEST_URL;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const alice = 'owner34-a@fixture.test';
const bob = 'owner34-b@fixture.test';
const operating = 'Milestone 34 synthetic operating series';
const empty = 'Milestone 34 synthetic empty business';
const other = 'Milestone 34 synthetic owner B';
const isolation = 'Milestone 34 synthetic owner A isolation';
const source = 'SYNTHETIC UI TEST ONLY';
const fixture = [
  ['2025-01', '120.50', '60.25', '60.25', '20.00'],
  ['2025-02', '0.00', '4.00', '-4.00', '-5.00'],
  ['2025-03', '100.25', '0.00', '100.25', '40.00'],
  ['2025-05', '112.75', null, null, null],
];
let browser;
let isolationId;

async function seedBusiness(client, name) {
  const response = await client.post('/api/insights/businesses', {data: {name, currency_code: 'INR', accounting_basis: 'accrual'}});
  assert.equal(response.status(), 201);
  return (await response.json()).id;
}

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const client = await request.newContext({baseURL, extraHTTPHeaders: {Origin: baseURL}});
  try {
    for (const email of [bob, alice]) {
      assert.equal((await client.post('/api/auth/signup', {data: {name: 'Synthetic Milestone 34 account', email, password}})).status(), 201);
      if (email === bob) await seedBusiness(client, other);
    }
    await seedBusiness(client, empty);
    isolationId = await seedBusiness(client, isolation);
    assert.equal((await client.post(`/api/insights/businesses/${isolationId}/observations`, {data: {
      reporting_month: '2025-01', revenue: '7.20', total_expenses: '0.00',
      source_type: 'accounting_ledger', source_reference: source, actuals_confirmed: true,
    }})).status(), 201);
  } finally {
    await client.dispose();
  }
  browser = await chromium.launch({executablePath: process.env.BIZGUARD_TEST_CHROME, headless: true});
});

after(async () => { if (browser) await browser.close(); });

async function open(t) {
  const context = await browser.newContext({baseURL, locale: 'en-US', timezoneId: 'UTC', viewport: {width: 1440, height: 900}});
  t.after(() => context.close());
  const external = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto('/');
  return {page, external};
}

async function capture(page, label) {
  if (process.env.BIZGUARD_TEST_SCREENSHOTS) {
    await page.evaluate(() => {
      document.activeElement?.blur();
      window.scrollTo(0, 0);
    });
    await page.screenshot({path: join(process.env.BIZGUARD_TEST_SCREENSHOTS, label + '.png'), fullPage: true, animations: 'disabled'});
  }
}

async function login(page, email) {
  await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByRole('heading', {name: 'Sign in to BizGuard AI'}).waitFor();
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await page.getByRole('heading', {name: /Enter Business Financial & Operational Data/}).waitFor();
}

async function failOnce(page, glob, assertLoading) {
  let respond;
  let intercepted;
  const wait = new Promise(resolve => { respond = resolve; });
  const seen = new Promise(resolve => { intercepted = resolve; });
  await page.route(glob, async route => {
    assert.equal(route.request().method(), 'GET');
    intercepted();
    await wait;
    await route.fulfill({status: 503, json: {detail: 'Synthetic verification read failure'}});
  }, {times: 1});
  return async () => {
    try {
      await seen;
      await assertLoading.waitFor();
    } finally { respond(); }
  };
}

const trend = page => page.getByRole('region', {name: 'Monthly operating trend'});
const selector = page => trend(page).getByLabel('Monthly business');
const readout = page => trend(page).locator('.dash-chart-readout');

test('authenticates, stores synthetic monthly data and verifies calendar gaps, errors, retries and responsive accessibility', {timeout: 60000}, async t => {
  const {page, external} = await open(t);
  assert.equal(await page.locator('.app-container').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(243, 236, 233)');
  assert.match(await page.locator('.landing-intro h1').evaluate(el => getComputedStyle(el).fontFamily), /Georgia/);
  await page.getByRole('button', {name: 'Toggle workspace navigation'}).waitFor();
  await capture(page, 'landing-desktop');

  await page.getByRole('button', {name: 'Analyze Custom Business'}).click();
  await page.getByRole('heading', {name: 'Sign in to BizGuard AI'}).waitFor();
  assert.match(await page.locator('.auth-intro h1').evaluate(el => getComputedStyle(el).fontFamily), /Georgia/);
  assert.equal(await page.locator('.auth-submit').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(35, 78, 75)');
  await capture(page, 'sign-in-desktop');
  await page.getByLabel('Email Address').fill(alice);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await page.getByRole('heading', {name: /Enter Business Financial & Operational Data/}).waitFor();
  await clickWorkspacePage(page, 'Future Insights');
  await page.getByRole('textbox', {name: 'Business name'}).fill(operating);
  const newBusiness = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/insights/businesses'));
  await page.getByRole('button', {name: 'Create business', exact: true}).click();
  const created = await newBusiness;
  assert.equal(created.status(), 201);
  const id = (await created.json()).id;
  const savedTable = page.getByRole('region', {name: 'Monthly observations table'});
  for (const [month, revenue, expenses, profit, cash] of fixture) {
    await page.getByLabel('Completed reporting month').fill(month);
    await page.getByLabel('Source reference').fill(source);
    for (const [label, amount] of [['Revenue', revenue], ['Total expenses', expenses], ['Reported net profit', profit], ['Net cash flow (all activities)', cash]]) {
      if (amount !== null) await page.getByLabel(label, {exact: true}).fill(amount);
    }
    await page.getByRole('checkbox', {name: /I confirm these are actual observations/}).check();
    const saving = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/${id}/observations`));
    await page.getByRole('button', {name: 'Save observation', exact: true}).click();
    const response = await saving;
    assert.equal(response.status(), 201);
    const saved = await response.json();
    assert.deepEqual([saved.reporting_month, saved.revenue, saved.total_expenses, saved.net_profit, saved.net_cash_flow],
      [month, revenue, expenses, profit, cash]);
    await savedTable.getByRole('row', {name: new RegExp(month)}).waitFor();
    await page.waitForFunction(() => !document.querySelector('#insights-month')?.disabled);
  }
  const february = savedTable.getByRole('row', {name: /2025-02/});
  for (const amount of ['0.00', '-4.00', '-5.00']) await february.getByText(amount, {exact: true}).waitFor();

  const finishListFailure = await failOnce(page, '**/api/insights/businesses', trend(page).getByRole('status').filter({hasText: 'Loading monthly businesses'}));
  await clickWorkspacePage(page, 'Overview');
  await finishListFailure();
  await trend(page).getByRole('alert').filter({hasText: 'Could not load your monthly businesses'}).waitFor();
  await trend(page).getByRole('button', {name: 'Retry monthly businesses'}).press('Enter');
  await selector(page).waitFor();
  const options = await selector(page).getByRole('option').allTextContents();
  assert.deepEqual(options, ['Choose a business', `${empty} · INR`, `${isolation} · INR`, `${operating} · INR`]);

  const prediction = page.waitForResponse(r => r.url().endsWith('/api/predict') && r.ok());
  await page.getByRole('button', {name: 'Distressed Retailer (Critical Debt)', exact: true}).click();
  const score = await (await prediction).json();
  await page.getByRole('heading', {name: score.company_name, exact: true}).waitFor();
  await selector(page).waitFor();
  assert.equal(await selector(page).inputValue(), '');
  assert.equal(await page.locator('.dash-risk-score strong').textContent(), score.failure_probability_percent.toFixed(1) + '%');
  assert.equal(await page.locator('.dash-ledger dd').first().textContent(), '$4,200,000');
  assert.equal(await page.locator('.dash-ledger dd').nth(1).textContent(), '−$350,000');

  await selector(page).selectOption({label: `${empty} · INR`});
  await trend(page).getByRole('status').filter({hasText: 'No monthly revenue or total expenses'}).waitFor();
  assert.equal(await trend(page).getByRole('img').count(), 0);
  const finishRowsFailure = await failOnce(page, `**/api/insights/businesses/${id}/observations`,
    trend(page).getByRole('status').filter({hasText: 'Loading monthly observations'}));
  await selector(page).selectOption(id);
  await finishRowsFailure();
  await trend(page).getByRole('alert').filter({hasText: 'Could not load monthly observations'}).waitFor();
  const retryRead = page.waitForResponse(r => r.url().endsWith(`/${id}/observations`) && r.ok());
  await trend(page).getByRole('button', {name: 'Retry monthly observations'}).press('Enter');
  const records = await (await retryRead).json();
  assert.deepEqual(records.map(r => [r.reporting_month, r.revenue, r.total_expenses, r.net_profit, r.net_cash_flow]), fixture);
  await readout(page).getByRole('heading', {name: 'May 2025'}).waitFor();
  assert.deepEqual(await readout(page).locator('dd').allTextContents(), ['112.75 INR', 'Not supplied']);
  const graph = trend(page).getByRole('img', {name: `Actual monthly revenue and expenses for ${operating}`});
  assert.match(await graph.locator('desc').textContent(), /Unreported periods and missing amounts break the lines/);
  const revPath = await graph.locator('.dash-series-revenue path').getAttribute('d');
  assert.equal((revPath.match(/M/g) || []).length, 2);
  assert.equal((revPath.match(/L/g) || []).length, 2);
  const expensePath = await graph.locator('.dash-series-total_expenses path').getAttribute('d');
  assert.equal((expensePath.match(/L/g) || []).length, 2);

  const slider = trend(page).getByRole('slider', {name: 'Choose reporting month'});
  await slider.press('Home');
  await slider.press('ArrowRight');
  assert.match(await slider.getAttribute('aria-valuetext'), /February 2025, Revenue 0\.00 INR, Total expenses 4\.00 INR/);
  assert.deepEqual(await readout(page).locator('dd').allTextContents(), ['0.00 INR', '4.00 INR']);
  const summary = trend(page).getByText('View monthly values (INR)', {exact: true});
  await summary.press('Enter');
  const rows = trend(page).getByRole('region', {name: 'Monthly operating values'}).getByRole('row');
  assert.equal(await rows.count(), 5);
  assert.deepEqual(await rows.nth(2).getByRole('cell').allTextContents(), ['0.00 INR', '4.00 INR']);
  assert.equal(await rows.filter({hasText: 'April 2025'}).count(), 0);
  assert.equal(await summary.evaluate(el => el.parentElement.open), true);
  await summary.press('Enter');
  assert.equal(await summary.evaluate(el => el.parentElement.open), false);
  await slider.press('ArrowRight');
  assert.match(await slider.getAttribute('aria-valuetext'), /March 2025, Revenue 100\.25 INR, Total expenses 0\.00 INR/);
  await page.getByRole('navigation', {name: 'Dashboard sections'}).waitFor();
  assert.equal(await page.getByRole('heading', {level: 1}).count(), 1);
  await page.getByRole('img', {name: 'Financial statements, a calculator and a pen on a dark green desk.'}).waitFor();
  await page.getByRole('link', {name: 'Skip to main content'}).press('Enter');
  assert.ok(page.url().endsWith('#page-content'));
  assert.equal(await page.locator('main').evaluate(el => document.activeElement === el), true);
  await page.getByRole('button', {name: `Replay ${score.company_name}`}).waitFor();

  for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1280, 800], ['tablet', 768, 1024], ['mobile', 390, 844]]) {
    await page.setViewportSize({width, height});
    assert.ok(await page.evaluate(() => {
      const container = document.querySelector('.premium-dashboard');
      const headingFits = [...container.querySelectorAll('h1,h2,h3')].every(el => el.scrollWidth <= el.clientWidth);
      const controls = [...container.querySelectorAll('.dashboard-sections > *, .dash-workflow button')].map(el => el.getBoundingClientRect());
      const overlap = controls.some((a, index) => controls.slice(index + 1).some(b =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      const frame = getComputedStyle(container.querySelector('.dash-chart-frame'));
      const chart = container.querySelector('.dash-chart').getBoundingClientRect();
      return document.documentElement.scrollWidth === document.documentElement.clientWidth && headingFits && !overlap
        && frame.borderTopWidth === '1px' && ['Left', 'Right', 'Bottom'].every(side => frame['border' + side + 'Width'] === '0px')
        && chart.width > 280 && chart.height > 90;
    }), name);
    await capture(page, name);
    t.diagnostic(`${name}: ${width}×${height}, layout, thin divider, chart and actions fit`);
  }
  assert.deepEqual(external, []);
});

test('clears the authenticated chart at sign-out and rejects a delayed reply after account switch', {timeout: 35000}, async t => {
  const {page} = await open(t);
  await login(page, alice);
  await clickWorkspacePage(page, 'Overview');
  await selector(page).selectOption(isolationId);
  await readout(page).getByText('7.20 INR', {exact: true}).waitFor();
  await selector(page).selectOption('');
  let release;
  let captured;
  let delivered;
  const held = new Promise(resolve => { release = resolve; });
  const received = new Promise(resolve => { captured = resolve; });
  const attemptedDelivery = new Promise(resolve => { delivered = resolve; });
  t.after(() => release());
  await page.route(`**/api/insights/businesses/${isolationId}/observations`, async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    assert.equal((await response.json())[0].revenue, '7.20');
    captured();
    await held;
    try { await route.fulfill({response}); } finally { delivered(); }
  }, {times: 1});
  await selector(page).selectOption(isolationId);
  await received;
  await page.getByRole('button', {name: 'Sign Out', exact: true}).click();
  const guestWrites = [];
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/predict')) guestWrites.push(req.url()); });
  await page.getByRole('button', {name: 'Open sample analysis', exact: true}).click();
  await trend(page).getByText(/Sign in to view monthly revenue and expenses/).waitFor();
  assert.equal(await selector(page).count(), 0);
  assert.equal(await trend(page).getByRole('img').count(), 0);
  await page.getByRole('button', {name: 'Exit demo', exact: true}).click();
  assert.deepEqual(guestWrites, []);
  await login(page, bob);
  await clickWorkspacePage(page, 'Overview');
  await selector(page).getByRole('option', {name: `${other} · INR`, exact: true}).waitFor({state: 'attached'});
  release();
  await attemptedDelivery;
  assert.deepEqual(await selector(page).getByRole('option').allTextContents(), ['Choose a business', `${other} · INR`]);
  assert.equal(await trend(page).getByRole('img').count(), 0);
  assert.equal(await page.getByText('7.20 INR', {exact: true}).count(), 0);
  assert.equal(await page.getByText(isolation, {exact: true}).count(), 0);
});
