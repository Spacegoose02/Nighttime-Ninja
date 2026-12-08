import { expect, test } from '@playwright/test';
import { addRecipe, homeBase, signUp } from './helpers.ts';

// A saved recipe-site page: most sites carry the recipe as schema.org JSON-LD, which is what the importer reads.
const PAGE = `<!doctype html><html><head><title>Weeknight Chili | Some Food Blog</title>
<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Weeknight Chili',
  recipeYield: '4 servings',
  recipeIngredient: ['2 cups black beans', '1 onion, chopped', '1 tbsp chili powder'],
  recipeInstructions: [{ '@type': 'HowToStep', text: 'Soften the onion.' }, { '@type': 'HowToStep', text: 'Add the beans and chili powder and simmer.' }],
})}</script></head><body><h1>Weeknight Chili</h1><p>A long story about chili.</p></body></html>`;

test('a recipe page saved from a website imports with its ingredients and steps', async ({ page }) => {
  await signUp(page, 'Import Tester', 'importer', 'Import Kitchen');
  await page.goto('/recipes/import');
  await page.locator('input[type="file"][accept=".json,.txt,.html,.htm,.md"]')
    .setInputFiles({ name: 'chili.html', mimeType: 'text/html', buffer: Buffer.from(PAGE) });

  await expect(page.getByRole('heading', { name: 'Found 1 recipe' })).toBeVisible();
  await expect(page.getByText('3 ingredients · 2 steps · serves 4')).toBeVisible();
  await page.getByRole('button', { name: 'Save it' }).click();

  await expect(page.getByRole('heading', { name: 'Weeknight Chili' })).toBeVisible();
  await expect(page.getByText('black beans').first()).toBeVisible();
  await expect(page.getByText('Add the beans and chili powder and simmer.')).toBeVisible();
});

test('"I cooked this" takes the ingredients out of the pantry, and Undo puts them back', async ({ page }) => {
  await signUp(page, 'Cook Tester', 'cook', 'Cook Kitchen');
  const base = await homeBase(page);
  for (const item of [{ name: 'eggs', quantity: 12 }, { name: 'butter', quantity: 4, unit: 'tbsp' }]) {
    expect((await page.request.post(`${base}/items`, { data: item })).ok()).toBe(true);
  }
  const id = await addRecipe(page, 'Scrambled Eggs', [[4, null, 'eggs'], [1, 'tbsp', 'butter'], [1, 'pinch', 'salt']]);
  const pantry = async () => Object.fromEntries(((await (await page.request.get(`${base}/items`)).json()) as { name: string; quantity: number }[]).map((i) => [i.name, i.quantity]));

  await page.goto(`/recipes/${id}`);
  await page.getByRole('button', { name: 'I cooked this', exact: true }).click();
  await page.getByRole('button', { name: 'I cooked it' }).click();
  // The leftovers question comes next; there are none.
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByText(/Used 2 pantry items; not in pantry: salt/)).toBeVisible();
  await expect.poll(pantry).toMatchObject({ eggs: 8, butter: 3 });
  await expect(page.getByText(/Cooked 1 time/)).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(pantry).toMatchObject({ eggs: 12, butter: 4 });
});

test('a meal on the plan puts its missing ingredients on the shopping list', async ({ page }) => {
  await signUp(page, 'Plan Tester', 'planner', 'Plan Kitchen');
  const base = await homeBase(page);
  expect((await page.request.post(`${base}/items`, { data: { name: 'spaghetti', quantity: 2, unit: 'lb' } })).ok()).toBe(true);
  await addRecipe(page, 'Spaghetti Night', [[1, 'lb', 'spaghetti'], [24, 'oz', 'marinara sauce'], [1, null, 'parmesan']]);

  await page.goto('/plan');
  await page.getByRole('button', { name: '＋ Add' }).first().click();
  const plan = page.getByRole('dialog', { name: 'Plan a meal' });
  await plan.getByPlaceholder('Find a recipe').fill('spaghetti');
  await plan.getByRole('button', { name: /Spaghetti Night/ }).click();
  await expect(page.getByText('Spaghetti Night').first()).toBeVisible();

  await page.getByRole('button', { name: /Shop for this week/ }).click();
  // The pantry already has the spaghetti, so only the other two go on the list.
  await expect(page.getByText('Added 2 items for 1 meals to the shopping list')).toBeVisible();

  await page.goto('/shopping');
  await expect(page.getByRole('button', { name: 'Check off marinara sauce' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check off parmesan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check off spaghetti' })).toHaveCount(0);
});
