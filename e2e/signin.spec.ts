import { type Browser, expect, type Page, test } from '@playwright/test';
import { signUp, totp } from './helpers.ts';

const PASSWORD = 'correct horse battery';

async function signIn(browser: Browser, username: string, baseURL?: string): Promise<Page> {
  const page = await (await browser.newContext(baseURL ? { baseURL } : {})).newPage();
  await page.goto('/');
  await page.getByPlaceholder('Username').fill(username);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  return page;
}

test('two-factor codes: turn them on, then signing in asks for a code or a recovery code', async ({ page, browser }) => {
  await signUp(page, 'Twofa Tester', 'twofa', 'Twofa Kitchen');
  await page.goto('/settings/security');
  await page.getByLabel(/Current password/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up two-factor' }).click();
  await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
  const secret = (await page.locator('code').filter({ hasText: /^[A-Z2-7]{16,}=*$/ }).textContent())!.trim();
  await page.getByPlaceholder('6-digit code').fill(await totp(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  // The codes appear once the server answers; allTextContents() doesn't wait, so wait for them first.
  await expect(page.locator('code span').first()).toBeVisible();
  const recovery = (await page.locator('code span').allTextContents()).map((c) => c.trim());
  expect(recovery.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'I saved them' }).click();

  // A password alone is no longer enough.
  const phone = await signIn(browser, 'twofa');
  const code = phone.getByLabel('Two-factor or recovery code');
  await expect(code).toBeVisible();
  await code.fill('000000');
  await phone.getByRole('button', { name: 'Verify' }).click();
  await expect(phone.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  // The code from turning it on can't be used again, so use the next one (the server accepts one step ahead).
  await code.fill(await totp(secret, 1));
  await phone.getByRole('button', { name: 'Verify' }).click();
  await expect(phone.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();

  // Lost the phone: a recovery code works once.
  const tablet = await signIn(browser, 'twofa');
  await tablet.getByLabel('Two-factor or recovery code').fill(recovery[0]);
  await tablet.getByRole('button', { name: 'Verify' }).click();
  await expect(tablet.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
});

// Passkeys only work at PUBLIC_URL, which defaults to http://localhost:<port>, so this test uses that address.
test('passkeys: add one in Settings, then sign in with it and no password', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://localhost:8098' });
  const page = await context.newPage();
  // A virtual authenticator stands in for the fingerprint reader.
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await signUp(page, 'Passkey Tester', 'passkey', 'Passkey Kitchen');
  await page.goto('/settings/security');
  await page.getByLabel(/Current password/).fill(PASSWORD);
  await page.getByRole('button', { name: '＋ Add a passkey' }).click();
  await page.getByLabel('Name this passkey').fill('Test phone');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Test phone')).toBeVisible();

  await context.clearCookies();
  await page.goto('/');
  await page.getByRole('button', { name: /Sign in with a passkey/ }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
  await page.goto('/settings/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
});
