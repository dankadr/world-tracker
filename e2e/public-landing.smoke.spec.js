import { test } from '@playwright/test';
import { assertLandingScroll } from './public-landing-check.js';

test('logged-out landing scrolls by wheel, returns to sign-in, and enters guest map', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await assertLandingScroll(page, browserName);
});
