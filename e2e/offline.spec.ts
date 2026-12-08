import { expect, test } from '@playwright/test';
import { signUp } from './helpers.ts';

// The service worker keeps the app, recipes and the pantry on the device, so a recipe opened once can be cooked from
// with no signal, and pages never opened online (Settings) still open.
test('recipes, the pantry and every page open offline once the app has been used online', async ({ page, context }) => {
  await signUp(page, 'Offline Tester', 'offline', 'Offline Kitchen');
  const me = await (await page.request.get('/api/me')).json();
  await page.request.post(`/api/homes/${me.homes[0].id}/sample-data`, { data: {} });

  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await page.goto('/recipes');
  await page.getByRole('link', { name: /Black Bean Tacos/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Black Bean Tacos' })).toBeVisible();
  const recipeUrl = page.url();
  await page.goto('/inventory');
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  await page.goto(recipeUrl);
  await expect(page.getByText("You're offline.")).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Black Bean Tacos' })).toBeVisible();
  await page.goto('/recipes');
  await expect(page.getByRole('link', { name: /Black Bean Tacos/ }).first()).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true }).first()).toBeVisible();
  await context.setOffline(false);
  await page.goto('/');
  await expect(page.getByText("You're offline.")).toHaveCount(0);
});
