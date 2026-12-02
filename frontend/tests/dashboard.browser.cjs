// Run against the disposable loopback application using existing synthetic fixtures.
const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');
const {join} = require('node:path');
const {chromium, request} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');

const baseURL = process.env.BIZGUARD_TEST_URL;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const owner = 'owner33@fixture.test';
const viewer = 'viewer33@fixture.test';
const title = 'AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.';
const owned = 'Independent monthly test fixture';
let browser;
let ownedId;
let sparseId;

async function createMonthly(client, name) {
  const response = await client.post('/api/insights/businesses', {data: {name, currency_code: 'INR', accounting_basis: 'accrual'}});
  assert.equal(response.status(), 201);
  return (await response.json()).id;
}

async function seedObservation(client, id, offset, revenue, expenses) {
  const response = await client.post(`/api/insights/businesses/${id}/observations`, {data: {
    reporting_month: `2020-${String(offset + 1).padStart(2, '0')}`, revenue, total_expenses: expenses,
    source_type: 'accounting_ledger', source_reference: 'ARTIFICIAL UNIT FIXTURE ONLY', actuals_confirmed: true,
  }});
  assert.equal(response.status(), 201);
}

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const seed = await request.newContext({baseURL, extraHTTPHeaders: {Origin: baseURL}});
  try {
    for (const email of [viewer, owner]) {
      assert.equal((await seed.post('/api/auth/signup', {data: {name: 'Dashboard fixture', email, password}})).status(), 201);
    }
    ownedId = await createMonthly(seed, owned);
    for (let index = 0; index < 12; index++) {
      await seedObservation(seed, ownedId, index, String(index + 1), String(index * 2));
    }
    // Shares the assessment's display name. It has no identity link to the assessment.
    sparseId = await createMonthly(seed, 'Apex Retail Solutions Ltd.');
    await seedObservation(seed, sparseId, 0, '1', null);
    await seedObservation(seed, sparseId, 2, '3', '4');
    await createMonthly(seed, 'Empty monthly test fixture');
  } finally {
    await seed.dispose();
  }
  browser = await chromium.launch({executablePath: process.env.BIZGUARD_TEST_CHROME, headless: true});
});

after(async () => { if (browser) await browser.close(); });

async function open(t, options = {}) {
  const context = await browser.newContext({baseURL, locale: 'en-US', timezoneId: 'UTC', ...options});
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

async function login(page, email) {
  if (await page.getByLabel('Email Address').count() === 0) {
    await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  }
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await page.getByRole('heading', {name: /Enter Business Financial & Operational Data/}).waitFor();
  await clickWorkspacePage(page, 'Overview');
  await page.getByRole('heading', {name: 'Risk intelligence'}).waitFor();
}

const businessSelector = page => page.getByRole('combobox', {name: 'Monthly business'});
const readout = page => page.locator('.dash-chart-readout');

function contrast([a, b]) {
  const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).reduce((total, value, index) => {
    const channel = Number(value) / 255;
    const linear = channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    return total + linear * [.2126, .7152, .0722][index];
  }, 0);
  const [low, high] = [a, b].map(luminance).sort((x, y) => x - y);
  return (high + .05) / (low + .05);
}

test('renders the approved dashboard with real API responses, at four viewport sizes', {timeout: 35000}, async t => {
  const {page, external} = await open(t, {hasTouch: true});
  await login(page, owner);
  const response = page.waitForResponse(r => r.url().endsWith('/api/predict') && r.ok());
  await page.getByRole('button', {name: 'Distressed Retailer (Critical Debt)', exact: true}).click();
  const assessment = await (await response).json();
  await page.getByRole('heading', {name: assessment.company_name}).waitFor();
  assert.deepEqual(await page.locator('.dash-ledger dd').allTextContents(), ['$4,200,000', '−$350,000', '−$180,000', '$3,800,000', '$3,200,000']);
  assert.equal(await page.locator('.dash-risk-score strong').textContent(), assessment.failure_probability_percent.toFixed(1) + '%');
  assert.equal(await page.locator('.dash-risk-label').textContent(), assessment.risk_level);
  await page.getByText(title, {exact: true}).waitFor();
  assert.equal(await page.title(), title);
  assert.equal(await businessSelector(page).inputValue(), '');
  assert.equal(await page.locator('.dash-chart').count(), 0);
  await businessSelector(page).selectOption(ownedId);
  await readout(page).getByRole('heading', {name: 'December 2020'}).waitFor();
  assert.deepEqual(await readout(page).locator('dd').allTextContents(), ['12.00 INR', '22.00 INR']);
  await page.getByRole('button', {name: `Replay ${assessment.company_name}`}).waitFor();

  for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1280, 800], ['tablet', 768, 1024], ['mobile', 390, 844]]) {
    await page.setViewportSize({width, height});
    const layout = await page.evaluate(() => {
      const pick = name => document.querySelector(name);
      const styles = name => getComputedStyle(pick(name));
      const coral = 'rgb(236, 103, 69)';
      const all = [...pick('.premium-dashboard').querySelectorAll('*')];
      const nav = pick('.workspace-masthead').getBoundingClientRect();
      return {
        width: document.documentElement.scrollWidth, heroWidth: pick('.dash-hero-art img').naturalWidth,
        deck: ['#overview', '#risk', '#trend', '#activity'].map(id => pick(id).getBoundingClientRect().top),
        canvas: styles('.premium-dashboard').backgroundColor, ink: styles('.premium-dashboard').color,
        coralText: all.filter(el => getComputedStyle(el).color === coral).map(el => el.textContent.trim()),
        coralFill: all.filter(el => getComputedStyle(el).backgroundColor === coral).map(el => el.className),
        navFits: nav.left >= 0 && nav.right <= document.documentElement.clientWidth,
        ledgerFits: [...pick('.dash-ledger').querySelectorAll('dd')].every(el => el.scrollWidth <= el.clientWidth),
        activityFits: pick('#activity .table-scroll').scrollWidth === pick('#activity .table-scroll').clientWidth,
        heroStacks: pick('.dash-hero-art').getBoundingClientRect().left === pick('.dash-hero-copy').getBoundingClientRect().left,
        contrastPairs: [
          [styles('.dash-highlight').color, styles('.dash-hero').backgroundColor],
          [styles('.dash-primary-action').color, styles('.dash-primary-action').backgroundColor],
          [styles('.premium-dashboard').color, styles('.premium-dashboard').backgroundColor],
          [styles('.dash-chart text').fill, styles('.dash-chart-frame').backgroundColor],
        ],
      };
    });
    assert.deepEqual(layout, {
      ...layout, width, heroWidth: 1120, canvas: 'rgb(243, 236, 233)', ink: 'rgb(35, 78, 75)',
      coralText: ['numbers'], coralFill: ['dash-primary-action'], navFits: true, ledgerFits: true, activityFits: true, heroStacks: name === 'mobile',
    });
    assert.ok(layout.deck.every((top, index) => index === 0 || top > layout.deck[index - 1]));
    const ratios = layout.contrastPairs.map(contrast);
    assert.ok(ratios.every((ratio, index) => ratio >= (index === 0 ? 3 : 4.5)));
    await page.evaluate(() => window.scrollTo(0, 0));
    if (process.env.BIZGUARD_TEST_SCREENSHOTS) {
      await page.screenshot({path: join(process.env.BIZGUARD_TEST_SCREENSHOTS, name + '.png'), fullPage: true, animations: 'disabled'});
    }
    t.diagnostic(`${name}: ${width}×${height}, no overflow, correct section order, local hero and palette. Contrast ${ratios.map(r => r.toFixed(2)).join(', ')}.`);
  }
  await page.getByRole('link', {name: 'Skip to main content'}).focus();
  await page.keyboard.press('Enter');
  assert.ok(page.url().endsWith('#page-content'));
  await page.getByRole('link', {name: 'Review risk assessment'}).focus();
  await page.keyboard.press('Enter');
  assert.ok(page.url().endsWith('#risk'));
  const workspace = page.getByRole('button', {name: 'Toggle workspace navigation'});
  await workspace.focus();
  await page.keyboard.press('Enter');
  assert.equal(await workspace.getAttribute('aria-expanded'), 'true');
  await page.getByRole('navigation', {name: 'Workspace pages'}).getByRole('button', {name: 'Business inputs'}).focus();
  await page.keyboard.press('Escape');
  assert.equal(await workspace.getAttribute('aria-expanded'), 'false');
  assert.ok(await workspace.evaluate(el => document.activeElement === el));
  const shap = page.getByText('How to read the SHAP explanation', {exact: true});
  await shap.focus();
  await page.keyboard.press('Enter');
  assert.equal(await shap.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  await page.getByRole('button', {name: 'View SHAP explanation'}).waitFor();
  const slider = page.getByRole('slider', {name: 'Choose reporting month'});
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  assert.match(await slider.getAttribute('aria-valuetext'), /February 2020, Revenue 2\.00 INR, Total expenses 2\.00 INR/);
  const chart = page.getByRole('img', {name: `Actual monthly revenue and expenses for ${owned}`});
  await chart.scrollIntoViewIfNeeded();
  const bounds = await chart.boundingBox();
  await page.touchscreen.tap(bounds.x + 61 / 648 * bounds.width, bounds.y + bounds.height / 2);
  await readout(page).getByRole('heading', {name: 'January 2020'}).waitFor();
  await page.getByText('View monthly values (INR)', {exact: true}).click();
  assert.equal(await page.getByRole('region', {name: 'Monthly operating values'}).getByRole('row').count(), 13);
  await businessSelector(page).selectOption(sparseId);
  await readout(page).getByRole('heading', {name: 'March 2020'}).waitFor();
  assert.equal(await page.locator('.dash-series-revenue path').getAttribute('d').then(d => d.includes('L')), false);
  await slider.focus();
  await page.keyboard.press('Home');
  assert.deepEqual(await readout(page).locator('dd').allTextContents(), ['1.00 INR', 'Not supplied']);
  await businessSelector(page).selectOption({label: 'Empty monthly test fixture · INR'});
  await page.getByText(/No monthly revenue or total expenses/).waitFor();
  assert.equal(await page.locator('.dash-chart').count(), 0);
  await page.getByLabel('Find an analysis').fill('no matching company');
  await page.getByRole('heading', {name: 'No matching analyses'}).waitFor();
  await page.getByLabel('Find an analysis').fill('');
  await page.getByLabel('Sort records').selectOption('risk');
  await page.getByRole('button', {name: `Replay ${assessment.company_name}`}).click();
  await page.getByText('More assessment inputs and financial ratios', {exact: true}).click();
  await page.getByRole('region', {name: 'Financial ratios table'}).waitFor();
  await page.getByRole('button', {name: 'View report', exact: true}).click();
  await page.locator('.report-document').getByText(title, {exact: true}).waitFor();
  assert.equal(await page.locator('.premium-dashboard').count(), 0);
  assert.deepEqual(external, []);
});

test('guest preview has no private data or chart and can exit', {timeout: 20000}, async t => {
  const {page} = await open(t);
  const privateRequests = [];
  page.on('request', request => { if (request.url().includes('/api/insights/') || request.url().endsWith('/api/history')) privateRequests.push(request.url()); });
  await page.getByRole('button', {name: 'Open sample analysis', exact: true}).click();
  await page.getByRole('heading', {name: 'Apex Retail Solutions Ltd.'}).waitFor();
  await page.getByText(/Sign in to view monthly revenue and expenses/).waitFor();
  assert.equal(await page.locator('.dash-chart').count(), 0);
  assert.deepEqual(privateRequests, []);
  await page.getByRole('button', {name: 'Exit demo', exact: true}).click();
  await page.getByRole('button', {name: 'Open sample analysis', exact: true}).waitFor();
});

test('a delayed monthly reply cannot repopulate the next account dashboard', {timeout: 30000}, async t => {
  const {page} = await open(t);
  await login(page, owner);
  let release;
  let captured;
  let attempted;
  const hold = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { captured = resolve; });
  const delivered = new Promise(resolve => { attempted = resolve; });
  t.after(() => release());
  await page.route(`**/api/insights/businesses/${ownedId}/observations`, async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    captured();
    await hold;
    try { await route.fulfill({response}); } finally { attempted(); }
  }, {times: 1});
  await businessSelector(page).selectOption(ownedId);
  await requested;
  await page.getByRole('button', {name: 'Sign Out', exact: true}).click();
  await login(page, viewer);
  release();
  await delivered;
  await page.getByText(/Create a business in Future Insights/).waitFor();
  assert.equal(await page.getByText(owned, {exact: true}).count(), 0);
  assert.equal(await page.locator('.dash-chart').count(), 0);
  assert.equal(await page.getByRole('option', {name: /Monthly.*fixture/i}).count(), 0);
});
