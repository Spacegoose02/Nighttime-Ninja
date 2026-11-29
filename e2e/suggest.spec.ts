import { expect, test } from '@playwright/test';
import { signUp } from './helpers.ts';

test('adding an item offers what the home has or had', async ({ page }) => {
  await signUp(page, 'Suggest Tester', 'suggest', 'Suggest Kitchen');

  // Something in the pantry already.
  await page.goto('/inventory');
  await page.getByRole('button', { name: /Add item/ }).click();
  await page.getByRole('combobox', { name: 'Name' }).fill('Oat milk');
  await page.getByLabel('Unit').fill('carton');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Oat milk').first()).toBeVisible();

  // On the shopping list, typing part of it offers it; one tap adds it.
  const tabs = page.getByRole('navigation', { name: 'Main' }).last();
  await tabs.getByRole('link', { name: /Shopping/ }).click();
  await page.getByPlaceholder(/Quick add/).fill('2 oat');
  await expect(page.getByRole('option', { name: /Oat milk/ })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/shopping.png` });
  await page.getByRole('option', { name: /Oat milk/ }).click();
  await expect(page.getByRole('button', { name: 'Check off Oat milk' })).toBeVisible();

  // Adding to the pantry: picking something already there opens it instead of making a second one.
  await page.goto('/inventory');
  await page.getByRole('button', { name: /Add item/ }).click();
  await page.getByRole('combobox', { name: 'Name' }).fill('oat');
  await expect(page.getByRole('option', { name: /Oat milk/ })).toContainText('In the pantry');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pantry.png` });
  await page.getByRole('option', { name: /Oat milk/ }).click();
  await expect(page.getByRole('heading', { name: 'Oat milk' })).toBeVisible();
});
