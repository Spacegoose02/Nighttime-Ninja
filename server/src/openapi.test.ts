import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-test-'));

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
