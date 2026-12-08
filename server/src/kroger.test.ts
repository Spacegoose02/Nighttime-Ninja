import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-test-'));
process.env.ALLOW_LOCAL_LOGIN = 'true';

const { openMemoryDb } = await import('./db.ts');
const { buildApp } = await import('./app.ts');
const { config } = await import('./config.ts');
const kroger = await import('./kroger.ts');

/** Just enough of Kroger's token endpoint, product search and cart, kept in memory. */
function fakeKroger() {
  const calls: string[] = [];
  const cart: { upc: string; quantity: number; modality: string }[] = [];
  let refreshes = 0;
  let revoked = false;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const product = (upc: string, description: string, price: number) => ({
    productId: `p${upc}`, upc, description, brand: 'Kroger',
    items: [{ size: '1 gal', price: { regular: price, promo: 0 }, fulfillment: { curbside: true, delivery: true, inStore: true } }],
  });
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    const u = new URL(url);
    calls.push(`${method} ${u.pathname}`);
    const auth = String((init?.headers as Record<string, string>)?.authorization);
    if (u.pathname === '/v1/connect/oauth2/token') {
      assert.equal(auth, `Basic ${Buffer.from('test-client:test-secret').toString('base64')}`);
      const form = new URLSearchParams(String(init?.body));
      if (form.get('grant_type') === 'client_credentials') return json({ access_token: 'app-token', expires_in: 1800 });
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('code'), 'the-code');
        assert.match(String(form.get('redirect_uri')), /\/api\/kroger\/callback$/);
        return json({ access_token: 'user-1', refresh_token: 'rt-secret-1', expires_in: 1800 });
      }
      if (revoked) return json({ error: 'invalid_grant' }, 400);
      assert.equal(form.get('refresh_token'), `rt-secret-${refreshes + 1}`);
      refreshes++;
      return json({ access_token: `user-${refreshes + 1}`, refresh_token: `rt-secret-${refreshes + 1}`, expires_in: 1800 });
    }
    if (u.pathname === '/v1/products') {
      assert.equal(auth, 'Bearer app-token');
      assert.equal(u.searchParams.get('filter.locationId'), '01400943');
      const term = u.searchParams.get('filter.term');
      if (term === 'milk') return json({ data: [product('0001111041700', 'Kroger 2% Milk', 3.49), product('0001111041600', 'Kroger Whole Milk', 3.59)] });
      if (term === 'lemons') return json({ data: [product('0000000004053', 'Lemon', 0.69)] });
      return json({ data: [] });
    }
    if (u.pathname === '/v1/cart/add' && method === 'PUT') {
      assert.match(auth, /^Bearer user-/);
      for (const i of (JSON.parse(String(init?.body)) as { items: typeof cart }).items) cart.push(i);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${method} ${u.pathname}`);
  };
  return { fetch, calls, cart, revoke: () => { revoked = true; } };
}

test('cart quantities and item name keys', () => {
  assert.equal(kroger.cartQuantity(3, null), 3);
  assert.equal(kroger.cartQuantity(2, 'lb'), 1);
  assert.equal(kroger.cartQuantity(null, null), 1);
  assert.equal(kroger.cartQuantity(0.5, null), 1);
  assert.equal(kroger.cartQuantity(500, null), 99);
  assert.equal(kroger.nameKey('  2% Milk! '), '2 milk');
});

test('Kroger cart: connect, match the list, send, remember picks, disconnect', async () => {
  const fake = fakeKroger();
  kroger.useKrogerForTests(fake.fetch);
  const saved = config.kroger;
  config.kroger = { clientId: 'test-client', clientSecret: 'test-secret' };
  try {
    const db = openMemoryDb();
    const app = await buildApp(db, { serveWeb: false });
    const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name: 'Shopper' } });
    const cookie = `nn_session=${res.cookies.find((c) => c.name === 'nn_session')!.value}`;
    const call = async (method: string, url: string, payload?: unknown) => {
      const r = await app.inject({ method: method as 'GET', url, payload: payload as object, headers: { cookie } });
      return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
    };
    const { body: home } = await call('POST', '/api/homes', { name: 'Den' });
    const base = `/api/homes/${home.id}`;
    await call('POST', `${base}/shopping`, { text: 'milk' });
    await call('POST', `${base}/shopping`, { text: '3 lemons' });
    await call('POST', `${base}/shopping`, { text: 'unicorn dust' });

    let status = await call('GET', `${base}/kroger`);
    assert.deepEqual([status.body.available, status.body.connected, status.body.storeSet], [true, false, false]);

    // Matching needs a store; sending needs a connected account.
    assert.equal((await call('POST', `${base}/kroger/match`, {})).status, 409);
    await call('PATCH', base, { krogerLocationId: '01400943' });
    assert.equal((await call('POST', `${base}/kroger/cart`, { items: [{ upc: '0001111041700' }] })).status, 409);

    // Connecting goes to Kroger and back, asking only to add to the cart.
    const go = await app.inject({ method: 'GET', url: `${base}/kroger/connect`, headers: { cookie } });
    assert.equal(go.statusCode, 302);
    const to = new URL(go.headers.location as string);
    assert.equal(to.origin + to.pathname, 'https://api.kroger.com/v1/connect/oauth2/authorize');
    assert.equal(to.searchParams.get('scope'), 'cart.basic:write');
    const state = to.searchParams.get('state')!;
    const flow = go.cookies.find((c) => c.name === 'nn_kroger')!;
    // A wrong state is turned away.
    const bad = await app.inject({ method: 'GET', url: '/api/kroger/callback?code=the-code&state=nope', headers: { cookie: `${cookie}; nn_kroger=${flow.value}` } });
    assert.equal(bad.headers.location, '/settings/connections?kroger=expired');
    const back = await app.inject({ method: 'GET', url: `/api/kroger/callback?code=the-code&state=${state}`, headers: { cookie: `${cookie}; nn_kroger=${flow.value}` } });
    assert.equal(back.headers.location, '/settings/connections?kroger=connected');
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM kroger_links').all()).includes('rt-secret'));
    status = await call('GET', `${base}/kroger`);
    assert.deepEqual([status.body.connected, status.body.by, status.body.storeSet], [true, 'Shopper', true]);

    // Each item gets the best match and a few others to choose from.
    const { body: match } = await call('POST', `${base}/kroger/match`, {});
    const byName = Object.fromEntries((match.items as { name: string }[]).map((i) => [i.name, i])) as unknown as Record<string, { pick: string | null; quantity: number; choices: { upc: string }[] }>;
    assert.equal(byName.milk.pick, '0001111041700');
    assert.equal(byName.milk.choices.length, 2);
    assert.deepEqual([byName.lemons.pick, byName.lemons.quantity], ['0000000004053', 3]);
    assert.equal(byName['unicorn dust'].pick, null);

    // Send whole milk instead of 2%, for pickup.
    const sent = await call('POST', `${base}/kroger/cart`, {
      modality: 'PICKUP',
      items: [{ upc: '0001111041600', quantity: 1, name: 'milk' }, { upc: '0000000004053', quantity: 3, name: 'lemons' }],
    });
    assert.equal(sent.status, 200);
    assert.equal(sent.body.added, 2);
    assert.deepEqual(fake.cart, [
      { upc: '0001111041600', quantity: 1, modality: 'PICKUP' },
      { upc: '0000000004053', quantity: 3, modality: 'PICKUP' },
    ]);
    assert.ok((await call('GET', `${base}/kroger`)).body.lastSent);

    // Next time, milk is matched to the one picked last time.
    const again = await call('POST', `${base}/kroger/match`, {});
    assert.equal((again.body.items as { name: string; pick: string }[]).find((i) => i.name === 'milk')!.pick, '0001111041600');

    // Bad product codes are turned away before reaching Kroger.
    assert.equal((await call('POST', `${base}/kroger/cart`, { items: [{ upc: 'abc' }] })).status, 400);
    assert.equal((await call('POST', `${base}/kroger/cart`, { modality: 'SHIP', items: [{ upc: '0001111041600' }] })).status, 400);

    // When Kroger turns off the sign-in, the home is told to connect again.
    kroger.useKrogerForTests(fake.fetch); // forget the access token in memory
    fake.revoke();
    assert.equal((await call('POST', `${base}/kroger/cart`, { items: [{ upc: '0001111041600' }] })).status, 409);
    assert.match((await call('GET', `${base}/kroger`)).body.error, /Connect again/);

    assert.equal((await call('DELETE', `${base}/kroger`)).status, 200);
    assert.equal((await call('GET', `${base}/kroger`)).body.connected, false);
    await app.close();
  } finally {
    config.kroger = saved;
    kroger.useKrogerForTests(null);
  }
});
