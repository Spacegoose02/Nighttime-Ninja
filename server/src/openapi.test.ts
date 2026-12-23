import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-test-'));
process.env.ALLOW_LOCAL_LOGIN = 'true';

const { openMemoryDb } = await import('./db.ts');
const { buildApp } = await import('./app.ts');
const { cleanComment, commentAbove, defaultSummary, firstSentence, tagFor } = await import('./openapi.ts');

test('the OpenAPI document lists every API route with its request fields', async () => {
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const res = await app.inject({ url: '/api/openapi.json' });
  assert.equal(res.statusCode, 200);
  const spec = JSON.parse(res.body);
  assert.equal(spec.openapi, '3.1.0');
  assert.match(spec.info.version, /^\d+\.\d+\.\d+/);

  const listed = new Set<string>();
  for (const [p, ops] of Object.entries(spec.paths as Record<string, Record<string, unknown>>)) {
    for (const m of Object.keys(ops)) listed.add(`${m.toUpperCase()} ${p}`);
  }
  assert.ok(listed.has('POST /api/homes/{homeId}/items'));
  assert.ok(listed.has('POST /api/homes/{homeId}/voice'));
  assert.ok(listed.has('GET /api/homes/{homeId}/ha/summary'));
  assert.ok(listed.size > 150, `only ${listed.size} routes`);

  // Request shapes come from schemas.ts, required fields included.
  const adjust = spec.paths['/api/homes/{homeId}/items/{itemId}/adjust'].post;
  const schema = adjust.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.required, ['delta']);
  assert.ok(schema.properties.delta);
  assert.equal(adjust.requestBody.required, true);
  assert.deepEqual(adjust.parameters.map((p: { name: string }) => p.name), ['homeId', 'itemId']);

  // The comment above a route becomes its summary.
  assert.match(spec.paths['/api/homes/{homeId}/ha/summary'].get.summary, /Home Assistant/);
  assert.equal(spec.paths['/api/homes/{homeId}/ha/summary'].get.tags[0], 'Home Assistant');

  // Operation ids are unique, so code generators can use them.
  const ids = Object.values(spec.paths as Record<string, Record<string, { operationId: string }>>).flatMap((ops) => Object.values(ops).map((o) => o.operationId));
  assert.equal(new Set(ids).size, ids.length);
});

test('the docs page is served with its own script and a strict content policy', async () => {
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const page = await app.inject({ url: '/api/docs' });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-type'] as string, /text\/html/);
  assert.match(page.headers['content-security-policy'] as string, /script-src 'self'/);
  assert.match(page.body, /\/api\/docs\/docs\.js/);
  const js = await app.inject({ url: '/api/docs/docs.js' });
  assert.equal(js.statusCode, 200);
  assert.match(js.headers['content-type'] as string, /javascript/);
  assert.equal((await app.inject({ url: '/api/docs/docs.css' })).statusCode, 200);
});

test('comments, summaries and groups', () => {
  const src = ['', '// A compact snapshot for dashboards.', '// More detail here.', "app.get('/x', h);", '/**', ' * Block comment.', ' */', "app.post('/y', h);", '}', "app.get('/z', h);"];
  assert.equal(commentAbove(src, 4), 'A compact snapshot for dashboards. More detail here.');
  assert.equal(commentAbove(src, 8), 'Block comment.');
  assert.equal(commentAbove(src, 10), '');
  assert.equal(cleanComment('----- passkeys -----'), '');
  assert.equal(cleanComment('----- password sign-in, then a code -----'), 'Password sign-in, then a code');
  assert.equal(cleanComment('{ url, token }'), '');
  assert.equal(cleanComment('listId moves the item'), 'listId moves the item');
  assert.equal(firstSentence('Copies a week, e.g. last week onto this one. Then more.'), 'Copies a week, e.g. last week onto this one');
  assert.equal(defaultSummary('GET', '/api/homes/:homeId/items'), 'List items');
  assert.equal(defaultSummary('POST', '/api/homes/:homeId/items'), 'Add item');
  assert.equal(defaultSummary('PATCH', '/api/homes/:homeId/items/:itemId'), 'Update item');
  assert.equal(defaultSummary('POST', '/api/homes/:homeId/recipes/:id/cook'), 'Cook (recipe)');
  assert.equal(tagFor('/api/homes/:homeId/items/:itemId'), 'Pantry');
  assert.equal(tagFor('/api/homes/:homeId'), 'Homes');
  assert.equal(tagFor('/api/auth/login'), 'Sign-in');
});

test('the documented response shapes match what the routes really send', async () => {
  const { RESPONSES, SHAPES } = await import('./apishapes.ts');
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const signIn = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name: 'Shapes' } });
  const headers = { cookie: `nn_session=${signIn.cookies.find((c) => c.name === 'nn_session')!.value}` };
  const call = async (method: string, url: string, payload?: object) => {
    const res = await app.inject({ method: method as 'GET', url, payload, headers });
    assert.equal(res.statusCode, 200, `${method} ${url}: ${res.body}`);
    return JSON.parse(res.body);
  };
  type Schema = { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; $ref?: string };
  const resolve = (s: Schema): Schema => (s.$ref ? SHAPES[s.$ref.split('/').at(-1)!] as Schema : s);
  // Every field written down is sent, and nothing is sent that isn't written down, all the way into lists and objects.
  const check = (value: unknown, schema: Schema, where: string): void => {
    const s = resolve(schema);
    if (value === null || !s.properties && !s.items) return;
    if (s.items) {
      assert.ok(Array.isArray(value), `${where} should be a list`);
      for (const [n, v] of (value as unknown[]).entries()) check(v, s.items, `${where}[${n}]`);
      return;
    }
    assert.deepEqual(Object.keys(value as object).sort(), Object.keys(s.properties!).sort(), `${where} fields`);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) check(v, s.properties![k], `${where}.${k}`);
  };
  const shapeFor = (key: string): Schema => {
    const r = RESPONSES[key];
    assert.ok(r, `${key} has no documented shape`);
    return Array.isArray(r) ? { items: { $ref: `#/x/${r[0]}` } } : { $ref: `#/x/${r}` };
  };
  const seen = new Set<string>();
  const run = async (method: string, route: string, url: string, payload?: object) => {
    const body = await call(method, url, payload);
    check(body, shapeFor(`${method} ${route}`), `${method} ${route}`);
    seen.add(`${method} ${route}`);
    return body;
  };

  await run('GET', '/api/me', '/api/me');
  const home = await run('POST', '/api/homes', '/api/homes', { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  const H = '/api/homes/:homeId';
  await run('GET', H, b);
  await run('POST', `${H}/items`, `${b}/items`, { name: 'Eggs', quantity: 12 });
  await run('GET', `${H}/items`, `${b}/items`);
  const recipe = await run('POST', `${H}/recipes`, `${b}/recipes`, { title: 'Omelette', ingredients: [{ name: 'eggs', quantity: 3, unit: null, note: null, optional: false }], instructions: ['Cook.'], tags: ['eggs'] });
  await run('GET', `${H}/recipes`, `${b}/recipes`);
  await run('GET', `${H}/recipes/:id`, `${b}/recipes/${recipe.id}`);
  await run('POST', `${H}/recipes/:id/cook`, `${b}/recipes/${recipe.id}/cook`, {});
  await run('GET', `${H}/history`, `${b}/history`);
  const [milk] = await run('POST', `${H}/shopping`, `${b}/shopping`, { text: 'milk' });
  await run('GET', `${H}/shopping`, `${b}/shopping`);
  await run('PATCH', `${H}/shopping/:id`, `${b}/shopping/${milk.id}`, { checked: true });
  await run('GET', `${H}/shopping/history`, `${b}/shopping/history`);
  await run('GET', `${H}/shopping/lists`, `${b}/shopping/lists`);
  await run('POST', `${H}/mealplan`, `${b}/mealplan`, { date: '2030-01-01', recipeId: recipe.id });
  await run('GET', `${H}/mealplan`, `${b}/mealplan?start=2030-01-01`);
  await run('GET', `${H}/ha/summary`, `${b}/ha/summary`);
  assert.deepEqual([...seen].sort(), Object.keys(RESPONSES).sort(), 'every documented route is checked');

  // And the reference carries them.
  const spec = JSON.parse((await app.inject({ url: '/api/openapi.json' })).body);
  assert.equal(spec.paths['/api/homes/{homeId}/items'].get.responses[200].content['application/json'].schema.items.$ref, '#/components/schemas/Item');
  assert.ok(spec.components.schemas.Recipe);
});
