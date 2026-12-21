// Runs against the milestone's disposable loopback server and auth fixture.
const {after, before, test} = require('node:test');
const assert = require('node:assert/strict');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');
const {createHash} = require('node:crypto');
const {realpathSync} = require('node:fs');
const {resolve} = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {chromium, request} = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');

const baseURL = process.env.BIZGUARD_TEST_URL;
const password = require('node:crypto').randomBytes(18).toString('hex') + '!Aa1';
const [alice, bob, carol] = ['alice28@fixture.test', 'bob28@fixture.test', 'carol28@fixture.test'];
let browser;

before(async () => {
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const seed = await request.newContext({baseURL});
  try {
    for (const email of [alice, bob, carol]) {
      const res = await seed.post('/api/auth/signup', {data: {email, password, name: 'Session Test Fixture'}});
      assert.equal(res.status(), 201);
    }
  } finally {
    await seed.dispose();
  }
  browser = await chromium.launch({headless: true, executablePath: process.env.BIZGUARD_TEST_CHROME});
});

after(async () => { if (browser) await browser.close(); });

async function profile(t) {
  const context = await browser.newContext({baseURL});
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL
    ? route.continue() : route.abort());
  return context;
}

async function tab(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  await page.goto('/');
  return page;
}

function insights(page) {
  return page.locator('#workspace-navigation').getByRole('button', {name: 'Future Insights', exact: true, includeHidden: true});
}

async function login(page, email) {
  if (!await page.getByLabel('Email Address').isVisible()) {
    await page.getByRole('button', {name: 'Sign In', exact: true}).click();
  }
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel('Password', {exact: true}).fill(password);
  const next = new URL(page.url()).searchParams.get('next');
  await page.getByRole('button', {name: next === 'insights' ? 'Sign In to Future Insights' : 'Sign In to Business Inputs'}).click();
  if (next === 'insights') {
    await page.getByRole('heading', {name: 'Future Insights', exact: true}).waitFor();
    await clickWorkspacePage(page, 'Business inputs');
  }
  await page.getByRole('heading', {name: 'Enter Business Financial & Operational Data'}).waitFor();
}

function signOut(page) {
  return page.getByRole('button', {name: 'Sign Out', exact: true}).click();
}

function sessionResponse(page) {
  return page.waitForResponse(response => response.url().endsWith('/api/auth/me'));
}

test('shared profile propagates logout and replacement login, and rejects a delayed private reply', {timeout: 35000}, async t => {
  const context = await profile(t);
  const a = await tab(context);
  await login(a, alice);
  await clickWorkspacePage(a, 'Future Insights');
  await a.getByRole('textbox', {name: 'Business name'}).fill('ALICE28 MONTHLY FIXTURE');
  await a.getByRole('button', {name: 'Create business', exact: true}).click();
  await a.getByRole('heading', {name: 'Add actual monthly observation'}).waitFor();
  const b = await tab(context);
  await clickWorkspacePage(b, 'Future Insights');
  await b.getByRole('heading', {name: 'Add actual monthly observation'}).waitFor();
  assert.equal(await b.getByRole('combobox', {name: 'Your businesses'}).locator('option:checked').textContent(),
    'ALICE28 MONTHLY FIXTURE · INR');

  await clickWorkspacePage(a, 'Business inputs');
  await a.getByLabel('Company / Entity Name').fill('ALICE28 CLASSIFIER FIXTURE');
  let release, capture, delivered;
  const pending = new Promise(resolve => { release = resolve; });
  const captured = new Promise(resolve => { capture = resolve; });
  const attempted = new Promise(resolve => { delivered = resolve; });
  t.after(() => release());
  await a.route('**/api/history', async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    assert.ok((await response.text()).includes('ALICE28 CLASSIFIER FIXTURE'));
    capture();
    await pending;
    try { await route.fulfill({response}); }
    finally { delivered(); }
  }, {times: 1});
  await a.getByRole('button', {name: 'Run AI Risk Analysis'}).click();
  await captured;
  await signOut(a);
  await b.getByLabel('Email Address').waitFor();
  assert.equal(await b.getByRole('option', {name: /ALICE28 MONTHLY FIXTURE/}).count(), 0);
  const loggedOut = sessionResponse(b);
  await b.reload();
  assert.equal((await loggedOut).status(), 401);
  assert.equal(await insights(b).count(), 0);

  await login(a, bob);
  await insights(b).waitFor({state: 'attached'});
  release();
  await attempted;
  for (const page of [a, b]) {
    await clickWorkspacePage(page, 'Overview');
    await page.getByRole('heading', {name: 'Your analysis history starts here'}).waitFor();
    assert.equal(await page.getByText('ALICE28 CLASSIFIER FIXTURE', {exact: true}).count(), 0);
    await clickWorkspacePage(page, 'Future Insights');
    await page.getByRole('combobox', {name: 'Your businesses'}).waitFor();
    await page.waitForFunction(() => !document.querySelector('#insights-business').disabled);
    assert.equal(await page.getByRole('option', {name: /ALICE28 MONTHLY FIXTURE/}).count(), 0);
  }
});

async function setExpiry(context, expiresAt) {
  const path = realpathSync(process.env.BIZGUARD_TEST_DB);
  assert.equal(path, resolve(process.cwd(), '../../tmp/auth-fixture.db'));
  assert.match(path, /bizguard-milestone(?:28-session-privacy|29-deployment-security)-[\w-]+\/scratch-[\w-]+\/tmp\/auth-fixture\.db$/);
  const cookie = (await context.cookies()).find(row => row.name === 'bizguard_session');
  assert.ok(cookie?.httpOnly);
  const db = new DatabaseSync(path);
  try {
    const hash = createHash('sha256').update(cookie.value).digest('hex');
    assert.equal(db.prepare('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?').run(expiresAt, hash).changes, 1);
  } finally {
    db.close();
  }
}

test('protected 401 and announced expiry clear private UI and reload requires reauthentication', {timeout: 35000}, async t => {
  const context = await profile(t);
  const page = await tab(context);
  await login(page, carol);
  await setExpiry(context, Date.now() / 1000 - 1);
  const rejected = page.waitForResponse(response => response.url().endsWith('/api/insights/businesses'));
  await clickWorkspacePage(page, 'Future Insights');
  assert.equal((await rejected).status(), 401);
  await page.getByLabel('Email Address').waitFor();
  assert.equal((await context.request.get('/api/history')).status(), 401);
  const afterRefresh = sessionResponse(page);
  await page.reload();
  assert.equal((await afterRefresh).status(), 401);
  assert.equal(await insights(page).count(), 0);

  await login(page, carol);
  await setExpiry(context, Date.now() / 1000 + 3);
  const confirmed = sessionResponse(page);
  await page.reload();
  const response = await confirmed;
  assert.equal(response.status(), 200);
  const remaining = (await response.json()).session_remaining_ms;
  assert.ok(remaining > 0 && remaining <= 3000);
  await insights(page).waitFor({state: 'attached'});
  await page.getByLabel('Email Address').waitFor();
  assert.equal((await context.request.get('/api/history')).status(), 401);
});

test('storage fallback notifies another tab without leaving a persisted value', {timeout: 25000}, async t => {
  const context = await profile(t);
  await context.addInitScript(() => { window.BroadcastChannel = undefined; });
  const a = await tab(context);
  await login(a, alice);
  const b = await tab(context);
  await insights(b).waitFor({state: 'attached'});
  await signOut(a);
  await b.getByLabel('Email Address').waitFor();
  assert.equal(await b.evaluate(() => localStorage.getItem('bizguard:auth-changed')), null);
});
