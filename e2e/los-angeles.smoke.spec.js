import { expect, test } from '@playwright/test';
test('Los Angeles renders all units and guest visits persist', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('swiss-tracker-onboarding-done', 'true');
    window.localStorage.setItem('onboarding-dismissed', 'true');
    window.localStorage.setItem('swiss-tracker-guest', 'true');
  });
  await page.goto('/');
  await expect(page.getByTestId('world-map-container')).toBeVisible();
  await page.locator('.world-tracker-card').filter({ has: page.locator('.world-tracker-name', { hasText: '^Los Angeles$' === 'Los Angeles' ? 'Los Angeles' : 'Los Angeles' }) }).first().click();
  await expect(page.locator('.canton-item')).toHaveCount(99);
  await expect(page.locator('.leaflet-overlay-pane path').first()).toBeVisible();
  const row = page.locator('.canton-item').filter({ has: page.locator('.canton-name', { hasText: /^Arleta$/ }) }).first();
  const toggle = row.getByRole('checkbox');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('swiss-tracker-visited-los-angeles') || '[]'))).toContain('6');
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
});
