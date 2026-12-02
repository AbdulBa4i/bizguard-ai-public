async function clickWorkspacePage(page, name) {
  if (name === 'Future Insights') {
    await page.getByRole('button', { name: 'Sign Out', exact: true }).waitFor();
  }
  const toggle = page.getByRole('button', { name: 'Toggle workspace navigation' });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await page.getByRole('navigation', { name: 'Workspace pages' })
    .getByRole('button', { name, exact: true }).click();
}

module.exports = { clickWorkspacePage };
