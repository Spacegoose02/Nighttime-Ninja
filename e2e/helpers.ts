import { expect, type Page } from '@playwright/test';

/** Makes a new account and home. The tests share one server, so after the first account the sign-in form shows first. */
export async function signUp(page: Page, name: string, username: string, homeName: string): Promise<void> {
  await page.goto('/');
  const create = page.getByRole('button', { name: 'Create an account' });
  await expect(page.getByPlaceholder('Your name').or(create)).toBeVisible();
  if (await create.isVisible()) await create.click();
  await page.getByPlaceholder('Your name').fill(name);
  await page.getByPlaceholder('Username').fill(username);
  await page.getByPlaceholder(/^Password/).fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByPlaceholder('Home name').fill(homeName);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
}

/** The API address of the signed-in person's current home. page.request shares the page's cookies. */
export async function homeBase(page: Page): Promise<string> {
  const me = await (await page.request.get('/api/me')).json();
  return `/api/homes/${me.user.lastHomeId ?? me.homes[0].id}`;
}

/** Adds a recipe straight through the API, for tests about what happens after a recipe exists. */
export async function addRecipe(page: Page, title: string, ingredients: [number | null, string | null, string][]): Promise<string> {
  const res = await page.request.post(`${await homeBase(page)}/recipes`, {
    data: {
      title, description: '', servings: 2, prepMinutes: null, cookMinutes: null, sourceUrl: null, image: null, tags: [],
      ingredients: ingredients.map(([quantity, unit, name]) => ({ quantity, unit, name, note: null, optional: false })),
      instructions: ['Cook it.'],
    },
  });
  expect(res.ok()).toBe(true);
  return (await res.json()).id;
}

/** The 6-digit code an authenticator app would show for a base32 secret, `ahead` 30-second steps from now. */
export async function totp(secret: string, ahead = 0): Promise<string> {
  const { createHmac } = await import('node:crypto');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + ahead));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
