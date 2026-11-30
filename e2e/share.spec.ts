import { expect, test } from '@playwright/test';
import { signUp } from './helpers.ts';

// What a phone opens when someone picks Nighttime Ninja in its Share menu (see web/public/manifest.webmanifest).
// Text keeps the test off the network; a link goes through the same importer as the "From a link" box.
const RECIPE = 'Buttered Toast\nServes 1\n\nIngredients\n1 slice bread\n1 tbsp butter\n\nInstructions\n1. Toast the bread.\n2. Butter it.';
const shareUrl = `/recipes/import?${new URLSearchParams({ title: 'Buttered Toast', text: RECIPE })}`;

test('the installed app offers itself in the Share menu', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.share_target).toMatchObject({ action: '/recipes/import', method: 'GET', params: { text: 'text', url: 'url' } });
});

test('a recipe shared from the phone is read straight away and saves in one tap', async ({ page }) => {
  await signUp(page, 'Share Tester', 'sharer', 'Share Kitchen');

  await page.goto(shareUrl);
  await expect(page.getByRole('heading', { name: 'Found 1 recipe' })).toBeVisible();
  await expect(page.getByText('Buttered Toast').first()).toBeVisible();
  // The shared bits leave the address, so going back or reloading doesn't import it again.
  await expect(page).toHaveURL(/\/recipes\/import$/);

  await page.getByRole('button', { name: 'Save it' }).click();
  await expect(page.getByRole('heading', { name: 'Buttered Toast' })).toBeVisible();
});

test('a share sent while signed out waits until after sign-in', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(shareUrl);
  await page.getByPlaceholder('Username').fill('sharer');
  await page.getByPlaceholder('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Found 1 recipe' })).toBeVisible();
});
