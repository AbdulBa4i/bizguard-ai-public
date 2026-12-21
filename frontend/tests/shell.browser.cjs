const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require(process.env.BIZGUARD_TEST_PLAYWRIGHT || 'playwright');
const { clickWorkspacePage } = require('./workspace-browser-helpers.cjs');

const baseURL = process.env.BIZGUARD_TEST_URL;
const screenshots = process.env.BIZGUARD_TEST_SCREENSHOTS;
const title = 'AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.';
const viewports = [[1440, 900], [1280, 800], [768, 1024], [390, 844]];

async function open(t) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ executablePath: process.env.BIZGUARD_TEST_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  await page.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto('/');
  page.setDefaultTimeout(7000);
  return page;
}

const toggle = page => page.getByRole('button', { name: 'Toggle workspace navigation' });
const navigation = page => page.getByRole('navigation', { name: 'Workspace pages' });

function contrast(first, second) {
  function luminance(rgb) {
    return rgb.match(/\d+/g).slice(0, 3).map(value => Number(value) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  }
  const [dark, light] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

async function assertShell(page) {
  assert.equal(await page.getByRole('banner').count(), 1);
  assert.equal(await page.getByRole('main').count(), 1);
  assert.equal(await page.getByRole('contentinfo').count(), 1);
  assert.equal(await page.getByRole('main').getByRole('heading', { level: 1 }).count(), 1);
  await page.getByRole('contentinfo').getByText(title, { exact: true }).waitFor();
  assert.equal(await page.locator('.workspace-sidebar, .dashboard-header, .dashboard-footer').count(), 0);
}

test('shared shell fits the four target viewports and supports keyboard and pointer navigation', { timeout: 30000 }, async t => {
  const page = await open(t);
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await assertShell(page);
    await toggle(page).press('Enter');
    await navigation(page).waitFor();
    assert.equal(await toggle(page).getAttribute('aria-expanded'), 'true');
    assert.equal(await navigation(page).locator('[aria-current="page"]').textContent(), 'Home');
    assert.equal(await navigation(page).getByRole('button', { name: 'Future Insights' }).count(), 0);
    assert.equal(await page.getByRole('navigation').count(), 1);
    await page.keyboard.press('Tab');
    assert.ok(await navigation(page).getByRole('button', { name: 'Home', exact: true })
      .evaluate(button => button === document.activeElement && button.matches(':focus-visible')));
    const layout = await page.evaluate(() => {
      const header = document.querySelector('.workspace-masthead');
      const controls = [...header.querySelectorAll('button')].map(button => button.getBoundingClientRect());
      const baseControls = [...header.querySelectorAll('.workspace-brand,.workspace-toggle,.workspace-account')]
        .map(button => button.getBoundingClientRect());
      return {
        width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
        controlsFit: controls.every(box => box.left >= 0 && box.right <= innerWidth && box.height >= 44),
        baseOverlap: baseControls.some((a, index) => baseControls.slice(index + 1).some(b =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
      };
    });
    assert.deepEqual(layout, { width, height, documentWidth: width, controlsFit: true, baseOverlap: false });
    if (screenshots) await page.screenshot({ path: join(screenshots, `workspace-open-${width}.png`) });
    await navigation(page).getByRole('button', { name: 'Home', exact: true }).press('Escape');
    assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false');
    assert.ok(await toggle(page).evaluate(button => button === document.activeElement && getComputedStyle(button).outlineStyle === 'solid'));
    t.diagnostic(`${width} × ${height}: one header/main/footer, menu controls >= 44px and fit, Escape restores visible focus`);
  }
  await toggle(page).click();
  await page.getByRole('heading', { level: 1 }).click();
  assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false');
  await clickWorkspacePage(page, 'Research workspace');
  await page.getByRole('heading', { name: 'Real-World Research Mode', exact: true }).waitFor();
  await toggle(page).click();
  assert.equal(await navigation(page).locator('[aria-current="page"]').textContent(), 'Research workspace');
  await clickWorkspacePage(page, 'Home');
  await page.getByRole('heading', { name: 'Business financial risk assessment' }).waitFor();
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  assert.ok(await page.getByRole('main').evaluate(main => main === document.activeElement));
  const pairs = await page.evaluate(() => {
    const css = selector => getComputedStyle(document.querySelector(selector));
    return {
      text: [css('body').color, css('body').backgroundColor],
      metadata: [css('.workspace-project-title').color, css('body').backgroundColor],
      action: [css('.workspace-toggle').color, css('.workspace-toggle').backgroundColor],
      controlBorder: [css('#data-mode').borderTopColor, css('#data-mode').backgroundColor],
    };
  });
  const ratios = Object.fromEntries(Object.entries(pairs).map(([name, colors]) => [name, contrast(...colors)]));
  for (const [name, ratio] of Object.entries(ratios)) assert.ok(ratio >= (name === 'controlBorder' ? 3 : 4.5), name);
  t.diagnostic(`Measured contrast ${JSON.stringify(ratios)}`);
});

test('auth and demo boundaries keep the correct destinations and history controls', { timeout: 30000 }, async t => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Explore Sample Dashboard' }).click();
  await page.getByRole('heading', { name: 'Apex Retail Solutions Ltd.' }).waitFor();
  await assertShell(page);
  await toggle(page).click();
  assert.equal(await navigation(page).locator('[aria-current="page"]').textContent(), 'Overview');
  assert.equal(await navigation(page).getByRole('button', { name: 'Future Insights' }).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Private history' }).count(), 0);
  await page.getByRole('button', { name: 'Exit demo' }).click();
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await assertShell(page);
  assert.ok(await page.getByLabel('Email Address').evaluate(control => control.labels.length === 1));
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  await assertShell(page);
  await page.getByLabel('Full Name').fill('Synthetic shell test');
  await page.getByLabel('Email Address').fill('shell39@fixture.test');
  await page.getByLabel('Password', { exact: true }).fill('Synthetic-shell-test-39!');
  await page.getByRole('button', { name: 'Create Account & Open Business Inputs' }).click();
  await page.getByRole('heading', { name: /Enter Business Financial & Operational Data/ }).waitFor();
  await toggle(page).click();
  assert.equal(await navigation(page).locator('[aria-current="page"]').textContent(), 'Business inputs');
  await clickWorkspacePage(page, 'Overview');
  await page.getByRole('link', { name: 'Private history' }).click();
  assert.match(page.url(), /#activity$/);
  await page.getByRole('heading', { name: 'Your analysis history starts here' }).waitFor();
  await clickWorkspacePage(page, 'Future Insights');
  await page.getByRole('heading', { name: 'Future Insights', exact: true }).waitFor();
  await assertShell(page);
  await toggle(page).click();
  assert.equal(await navigation(page).locator('[aria-current="page"]').textContent(), 'Future Insights');
  await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
  await page.getByRole('heading', { name: 'Business financial risk assessment' }).waitFor();
  await toggle(page).click();
  assert.equal(await navigation(page).getByRole('button', { name: 'Future Insights' }).count(), 0);
});

test('private deep links restore after sign-in, history restores pages and focus, and session errors stay visible', { timeout: 45000 }, async t => {
  const page = await open(t);
  await page.route('**/api/auth/me', route => route.fulfill({status: 503, body: '{}'}));
  await page.goto('/?view=analytics');
  await page.getByRole('alert').getByText('Could not restore your session. Please try signing in.').waitFor();
  await page.getByRole('button', {name: 'Dismiss', exact: true}).click();
  assert.equal(await page.getByRole('alert').count(), 0);
  await page.unroute('**/api/auth/me');
  await page.getByRole('main').getByRole('button', {name: 'Sign In', exact: true}).click();
  await page.getByRole('button', {name: 'Sign In to Business Analytics'}).waitFor();
  await page.reload();
  await page.getByRole('button', {name: 'Sign In to Business Analytics'}).waitFor();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByLabel('Full Name').fill('Navigation test fixture');
  await page.getByLabel('Email Address').fill('navigation@fixture.test');
  await page.getByLabel('Password', {exact: true}).fill('Navigation-test-fixture!');
  await page.getByRole('button', {name: 'Create Account & Open Business Analytics'}).click();
  await page.getByRole('heading', {name: 'Business Analytics', exact: true}).waitFor();
  assert.match(page.url(), /\?view=analytics$/);
  assert.ok(await page.getByRole('heading', {name: 'Business Analytics', exact: true})
    .evaluate(heading => heading === document.activeElement));
  await clickWorkspacePage(page, 'Predictive Analytics');
  await page.getByRole('heading', {name: 'Predictive Analytics', exact: true}).waitFor();
  await clickWorkspacePage(page, 'Future Insights');
  await page.getByRole('heading', {name: 'Future Insights', exact: true}).waitFor();
  await page.goBack();
  await page.getByRole('heading', {name: 'Predictive Analytics', exact: true}).waitFor();
  await page.goBack();
  await page.getByRole('heading', {name: 'Business Analytics', exact: true}).waitFor();
  await page.goForward();
  await page.getByRole('heading', {name: 'Predictive Analytics', exact: true}).waitFor();
  await page.goForward();
  await page.getByRole('heading', {name: 'Future Insights', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Sign Out', exact: true}).click();
  await page.getByRole('heading', {name: 'Business financial risk assessment'}).waitFor();
  await page.goBack();
  await page.getByRole('main').getByRole('button', {name: 'Sign In', exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Train and save forecast'}).count(), 0);
});
