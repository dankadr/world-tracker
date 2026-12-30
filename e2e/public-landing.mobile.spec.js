import { test } from '@playwright/test';
import { assertLandingScroll } from './public-landing-check.js';

test('logged-out landing scrolls by touch, returns to sign-in, and enters guest map', async ({ page, browserName }) => {
  await assertLandingScroll(page, browserName, true);
});
