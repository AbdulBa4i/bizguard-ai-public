// Run with the disposable loopback test fixture and installed Chrome.
const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {clickWorkspacePage} = require('./workspace-browser-helpers.cjs');
const {chromium, request} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');

const baseURL = process.env.BIZGUARD_TEST_URL;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const email = 'business-input36@fixture.test';
const screenshots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const title = 'AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.';
let browser;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const seed = await request.newContext({baseURL});
  try {
    const signedOut = await seed.post('/api/predict', {data: {}});
    assert.equal(signedOut.status(), 401);
    const signup = await seed.post('/api/auth/signup', {data: {email, password, name: 'Synthetic Form Fixture'}});
    assert.equal(signup.status(), 201);
  } finally {
    await seed.dispose();
  }
  browser = await chromium.launch({executablePath: process.env.BIZGUARD_TEST_CHROME, headless: true});
});

after(async () => { if (browser) await browser.close(); });

async function openInput(t) {
  const context = await browser.newContext({baseURL, viewport: {width: 1440, height: 900}});
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Sign In to Business Inputs'}).click();
  await page.getByRole('heading', {name: 'Enter Business Financial & Operational Data'}).waitFor();
  return page;
}

async function capture(page, name) {
  if (screenshots) await page.screenshot({path: join(screenshots, name + '.png'), fullPage: true, animations: 'disabled'});
}

test('Business Input preserves all controls and ratio estimates at desktop, laptop, tablet and mobile sizes', {timeout: 30000}, async t => {
  const page = await openInput(t);
  const form = page.getByRole('form', {name: 'Business financial and operational data'});
  assert.equal(await page.title(), title);
  assert.deepEqual(await form.locator('legend').allTextContents(),
    ['Company details', 'Income and cash flow', 'Balance sheet', 'Operations and growth']);
  assert.equal(await form.locator('input:required').count(), 15);
  for (const name of ['Distressed Retailer', 'Scaling Tech Enterprise', 'Established Manufacturer']) {
    const preset = page.getByRole('button', {name: new RegExp(name)});
    await preset.click();
    assert.equal(await preset.getAttribute('aria-pressed'), 'true');
  }
  await page.getByRole('button', {name: /Distressed Retailer/}).click();
  assert.equal(await form.getByLabel('Gross Annual Revenue ($)').inputValue(), '4200000');
  assert.deepEqual(await page.locator('.business-input-ratios dd').allTextContents(),
    ['0.23', '4.33×', '-8.3%', '0.92×', '$87,500']);
  const disclosure = page.getByText('How the ratios are estimated', {exact: true});
  await disclosure.focus();
  await page.keyboard.press('Enter');
  assert.equal(await disclosure.evaluate(element => element.parentElement.open), true);
  assert.ok(await disclosure.evaluate(element => element.matches(':focus-visible')));
  await page.keyboard.press('Enter');

  for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1280, 800], ['tablet', 768, 1024], ['mobile', 390, 844]]) {
    await page.setViewportSize({width, height});
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    const geometry = await form.evaluate(element => ({
      width: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      inputs: [...element.querySelectorAll('input,button')].every(control => {
        const rect = control.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44;
      }),
      coral: getComputedStyle(element.querySelector('button')).backgroundColor,
      canvas: getComputedStyle(element.closest('.app-container')).backgroundColor,
    }));
    assert.deepEqual(geometry, {width, documentWidth: width, inputs: true, coral: 'rgb(236, 103, 69)', canvas: 'rgb(243, 236, 233)'});
    await capture(page, name);
  }
});

test('inline validation covers every section and focuses the first invalid field without sending a request', {timeout: 25000}, async t => {
  const page = await openInput(t);
  const action = page.getByRole('button', {name: 'Run AI Risk Analysis'});
  let posts = 0;
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/predict')) posts++; });
  const invalid = [
    ['industry', '   ', 'Enter a value.'],
    ['revenue', '-1', 'Enter a value from 0 to 1,000,000,000,000.'],
    ['total_assets', '0', 'Enter a value from 0.01 to 1,000,000,000,000.'],
    ['employee_count', '4.5', 'Enter a whole number.'],
    ['sales_growth_yoy', '1001', 'Enter a value from -100 to 1,000.'],
    ['ar_turnover', '', 'Enter a value.'],
  ];
  for (const [name, value] of invalid) await page.locator('#business-' + name).fill(value);
  await action.click();
  for (const [name, , message] of invalid) {
    const field = page.locator('#business-' + name);
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#business-' + name + '-error').textContent(), message);
  }
  assert.equal(await page.evaluate(() => document.activeElement.id), 'business-industry');
  assert.equal(posts, 0);
  await capture(page, 'validation-error');

  await page.getByRole('button', {name: /Scaling Tech Enterprise/}).click();
  assert.equal(await page.locator('input[aria-invalid="true"]').count(), 0);
  assert.equal(await page.getByLabel('Company / Entity Name').inputValue(), 'CloudMatrix Software Corp.');
});

test('failure feedback preserves the draft and retry sends signed decimals to the genuine prediction endpoint', {timeout: 30000}, async t => {
  const page = await openInput(t);
  const action = page.getByRole('button', {name: 'Run AI Risk Analysis'});
  const entity = 'Synthetic Precision Fixture M36';
  await page.getByLabel('Company / Entity Name').fill(entity);
  const amounts = {revenue: '4200000.123456', net_profit: '-350000.125', operating_cash_flow: '-180000.12345', working_capital: '-120000.01'};
  for (const [name, value] of Object.entries(amounts)) {
    await page.locator('#business-' + name).fill(value);
    assert.equal(await page.locator('#business-' + name).inputValue(), value);
  }
  const expected = await page.getByRole('form', {name: 'Business financial and operational data'}).locator('input').evaluateAll(
    inputs => Object.fromEntries(inputs.map(input => [input.name, input.type === 'number' ? input.valueAsNumber : input.value])),
  );

  await page.route('**/api/predict', route => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({detail: 'Synthetic server unavailable. Try again.'}),
  }), {times: 1});
  await action.click();
  await page.locator('.business-input-submit').getByText('Synthetic server unavailable. Try again.', {exact: true}).waitFor();
  assert.equal(await page.getByLabel('Company / Entity Name').inputValue(), entity);
  assert.equal(await action.isEnabled(), true);
  await capture(page, 'request-error');

  let release;
  const hold = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  await page.route('**/api/predict', async route => {
    await hold;
    await route.continue();
  }, {times: 1});
  const sent = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/predict'));
  const completed = page.waitForResponse(res => res.url().endsWith('/api/predict') && res.status() === 200);
  await action.click();
  const submitted = await sent;
  assert.deepEqual(submitted.postDataJSON(), expected);
  const busy = page.getByRole('button', {name: 'Running XGBoost & SHAP…'});
  assert.equal(await busy.isDisabled(), true);
  await capture(page, 'loading');
  release();

  const result = await (await completed).json();
  assert.deepEqual(result.inputs, expected);
  assert.ok(result.shap_factors.length > 0);
  const resultHeading = page.getByRole('heading', {name: 'Business Health & Risk Analysis: ' + entity});
  await resultHeading.waitFor();
  assert.ok(await resultHeading.evaluate(heading => document.activeElement === heading));
  await capture(page, 'success');
  await page.getByRole('button', {name: 'Edit Parameters'}).click();
  for (const [name, value] of Object.entries(amounts)) {
    assert.equal(await page.locator('#business-' + name).inputValue(), value);
  }
});

test('replayed report prints the original case after a different submission', {timeout: 35000}, async t => {
  const page = await openInput(t);
  const originalName = 'Synthetic Appendix Original';
  async function submit(name, profit) {
    await page.getByLabel('Company / Entity Name').fill(name);
    await page.locator('#business-net_profit').fill(profit);
    await page.locator('#business-inventory').fill('0');
    const response = page.waitForResponse(r => r.url().endsWith('/api/predict') && r.status() === 200);
    await page.getByRole('button', {name: 'Run AI Risk Analysis'}).click();
    await page.getByRole('heading', {name: 'Business Health & Risk Analysis: ' + name}).waitFor();
    return (await response).json();
  }
  const original = await submit(originalName, '-350000.125');
  const profitEvidence = original.recommendations.flatMap(review => review.matched_conditions)
    .find(condition => condition.startsWith('Reported net profit was negative'));
  assert.match(profitEvidence, /-350,000\.125 USD/);
  await clickWorkspacePage(page, 'Review & simulate');
  await page.getByText(profitEvidence, {exact: true}).waitFor();
  await clickWorkspacePage(page, 'Business inputs');

  await submit('Synthetic Appendix Second', '12500.25');
  await clickWorkspacePage(page, 'Overview');
  await page.getByRole('button', {name: 'Replay ' + originalName}).click();
  await clickWorkspacePage(page, 'Analysis report');
  const appendix = page.getByRole('region', {name: 'Appendix A. Inputs used for this assessment'});
  await appendix.waitFor();
  await page.getByText(profitEvidence, {exact: true}).waitFor();
  const rows = appendix.locator('tbody tr');
  assert.equal(await rows.count(), Object.keys(original.inputs).length);
  for (const [name, value] of Object.entries(original.inputs)) {
    assert.equal(await rows.locator('[data-input="' + name + '"]').textContent(), String(value));
  }
  assert.ok((await appendix.innerText()).includes(original.model_version));
  await page.emulateMedia({media:'print'});
  assert.ok(await appendix.isVisible());
  assert.ok(await page.getByText(profitEvidence, {exact: true}).isVisible());
  const reviewBreaks = await page.locator('.report-recommendation')
    .evaluateAll(reviews => reviews.map(review => getComputedStyle(review).breakInside));
  assert.deepEqual(reviewBreaks, original.recommendations.map(() => 'avoid'));
  if (screenshots) {
    await page.pdf({path: join(screenshots, 'replayed-assessment.pdf'), format:'A4', printBackground:true});
    await page.emulateMedia({media:'screen'});
    await appendix.screenshot({path: join(screenshots, 'replayed-appendix.png')});
  }
});

test('CSV download, preview, cancellation and confirm preserve the original prediction workflow', {timeout: 35000}, async t => {
  const page = await openInput(t);
  const form = page.getByRole('form', {name: 'Business financial and operational data'});
  const company = form.getByLabel('Company / Entity Name');
  const importer = page.getByRole('button', {name: 'Import CSV', exact: true});
  let predictions = 0;
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/predict')) predictions++; });
  await company.fill('Existing manual draft');
  const download = page.waitForEvent('download');
  await page.getByRole('link', {name: 'Download Sample CSV Template'}).click();
  const sample = await download;
  assert.equal(sample.suggestedFilename(), 'bizguard-business-input-template.csv');
  const stream = await sample.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const header = Buffer.concat(chunks).toString('utf8').split('\r\n')[0];
  assert.equal(header.split(',').length, 15);
  assert.match(header, /^company_name,industry,revenue,/);

  const name = 'Synthetic CSV Import';
  const record = `${name},Retail,4200000.123456,3100000,-350000.125,-180000.12345,6000000,5100000,3900000,-120000.01,0,48,-4.5,6,8.5`;
  const load = (values, fileName = 'input.csv') => page.getByLabel('Upload CSV').setInputFiles({
    name: fileName, mimeType: 'text/csv', buffer: Buffer.from(`${header}\n${values}\n`),
  });
  await importer.focus();
  await page.keyboard.press('Enter');
  assert.equal(await importer.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'business-input-import-file');
  await load(record, 'input.txt');
  await page.getByText('Choose a .csv file.', {exact: true}).waitFor();
  await load(record.replace('4200000.123456', 'bad'));
  await page.getByText(/Row 2, column 3 \(revenue\)/).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Confirm import'}).count(), 0);

  await load(record);
  await page.getByRole('heading', {name: 'Preview imported values'}).waitFor();
  assert.equal(await company.inputValue(), 'Existing manual draft');
  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.getByRole('button', {name: 'Cancel import'}).click();
  assert.equal(await importer.getAttribute('aria-expanded'), 'false');
  assert.equal(await importer.evaluate(button => document.activeElement === button), true);
  assert.equal(await company.inputValue(), 'Existing manual draft');
  assert.equal(predictions, 0);

  await importer.click();
  await load(record);
  await page.getByRole('button', {name: 'Confirm import'}).click();
  await page.getByText(/CSV imported\. Review or edit the form/).waitFor();
  const expected = {
    company_name: name, industry: 'Retail', revenue: 4200000.123456, operating_expenses: 3100000,
    net_profit: -350000.125, operating_cash_flow: -180000.12345, total_assets: 6000000,
    total_liabilities: 5100000, total_debt: 3900000, working_capital: -120000.01,
    inventory: 0, employee_count: 48, sales_growth_yoy: -4.5, business_age: 6, ar_turnover: 8.5,
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(await form.locator('#business-' + key).inputValue(), String(value), key);
  }
  assert.equal(predictions, 0);
  await form.locator('#business-net_profit').fill('-350001.125');
  expected.net_profit = -350001.125;
  const request = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/predict'));
  const response = page.waitForResponse(res => res.url().endsWith('/api/predict') && res.status() === 200);
  await form.getByRole('button', {name: 'Run AI Risk Analysis'}).click();
  assert.deepEqual((await request).postDataJSON(), expected);
  const result = await (await response).json();
  assert.deepEqual(result.inputs, expected);
  assert.ok(result.shap_factors.length > 0);
  assert.equal(predictions, 1);
  await page.getByRole('heading', {name: 'Business Health & Risk Analysis: ' + name}).waitFor();
});
