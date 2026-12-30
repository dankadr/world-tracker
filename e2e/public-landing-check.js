import { expect } from '@playwright/test';

export async function assertLandingScroll(page, browserName, mobile = false) {
  // Only local app resources; no Google login, analytics, tiles or live data.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.continue()
      : route.abort();
  });
  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('swiss-tracker-onboarding-done', 'true');
    window.localStorage.setItem('onboarding-dismissed', 'true');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const landing = page.locator('.landing');
  const closing = page.getByRole('heading', { name: 'Start building your visited countries map.' });
  await expect(landing).toBeVisible();
  await expect(closing).toBeAttached();

  // Exercise real wheel and mobile touch paths, not scrollIntoView/forced clicks.
  const size = page.viewportSize();
  if (mobile && browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const x = Math.round(size.width / 2);
    for (let j = 0; j < 5; j++) {
      const startY = Math.round(size.height * .8);
      const endY = Math.round(size.height * .2);
      await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y:startY}]});
      for (let i=1; i<=10; i++) {
        const y = Math.round(startY + (endY - startY) * i / 10);
        await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x,y}]});
      }
      await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      await page.waitForTimeout(150);
    }
    await cdp.detach();
  } else {
    await page.mouse.move(size.width / 2, size.height * .7);
    for (let i=0; i<3; i++) {
      await page.mouse.wheel(0, size.height);
      await page.waitForTimeout(150);
    }
  }
  await expect.poll(() => landing.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(closing).toBeInViewport();

  const cta = page.getByRole('button', { name: 'Sign in to get started →' });
  await cta.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => landing.evaluate(el => el.scrollTop)).toBe(0);
  const hero = page.getByRole('heading',{name:'Your travels, beautifully mapped.'});
  await expect(hero).toBeInViewport();
  await expect(hero).toBeFocused();
  await page.getByRole('button', { name: 'Continue without account' }).click();
  await expect(page.getByTestId('world-map-container')).toBeVisible();
  await expect(landing).toHaveCount(0);
  expect(await page.locator('#root').evaluate(el => getComputedStyle(el).overflowY)).toBe('hidden');
}
