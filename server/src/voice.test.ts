import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { matchList, parseVoice, sayList } from './voice.ts';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-test-'));
process.env.ALLOW_LOCAL_LOGIN = 'true';

test('understands the ways people ask to add things', () => {
  assert.deepEqual(parseVoice('Add milk to the list.'), { items: ['milk'], list: null });
  assert.deepEqual(parseVoice('milk'), { items: ['milk'], list: null });
  assert.deepEqual(parseVoice('add milk, eggs and bread to my shopping list'), { items: ['milk', 'eggs', 'bread'], list: null });
  assert.deepEqual(parseVoice('put 2 lb chicken thighs on the Costco list'), { items: ['2 lb chicken thighs'], list: 'Costco' });
  assert.deepEqual(parseVoice('add bananas to the Costco shopping list'), { items: ['bananas'], list: 'Costco' });
  assert.deepEqual(parseVoice("we're out of butter"), { items: ['butter'], list: null });
  assert.deepEqual(parseVoice('please add some mac and cheese and a dozen eggs'), { items: ['mac and cheese', 'dozen eggs'], list: null });
  assert.deepEqual(parseVoice('Hey Siri, add half and half to the grocery list'), { items: ['half and half'], list: null });
  assert.deepEqual(parseVoice('add coffee filters to the kitchen list'), { items: ['coffee filters'], list: null });
  assert.deepEqual(parseVoice(''), { items: [], list: null });
});

test('a list named without the word "list" only counts when it exists', () => {
  assert.deepEqual(parseVoice('add milk to Costco', ['Main', 'Costco']), { items: ['milk'], list: 'Costco' });
  // "to go" isn't a list here, so it's part of what to buy.
  assert.deepEqual(parseVoice('add coffee to go cups', ['Main']), { items: ['coffee to go cups'], list: null });
});

test('finds the list someone meant and reads back what was added', () => {
  const lists = [{ name: 'Main' }, { name: 'Costco run' }, { name: 'Target' }];
  assert.equal(matchList(lists, 'target')?.name, 'Target');
  assert.equal(matchList(lists, 'Costco')?.name, 'Costco run');
  assert.equal(matchList(lists, 'Aldi'), null);
  assert.equal(sayList(['milk']), 'milk');
  assert.equal(sayList(['milk', 'eggs']), 'milk and eggs');
  assert.equal(sayList(['milk', 'eggs', 'bread']), 'milk, eggs and bread');
});

test('voice endpoint adds with a home token and answers with a sentence', async () => {
  const { openMemoryDb } = await import('./db.ts');
  const { buildApp } = await import('./app.ts');
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name: 'Voice' } });
  const cookie = `nn_session=${res.cookies.find((c) => c.name === 'nn_session')!.value}`;
  const call = async (headers: Record<string, string>, method: string, url: string, payload?: unknown) => {
    const r = await app.inject({ method: method as 'GET', url, payload: payload as object, headers });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  const me = { cookie };
  const { body: home } = await call(me, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  const { body: costco } = await call(me, 'POST', `${base}/shopping/lists`, { name: 'Costco' });
  const { body: tok } = await call(me, 'POST', `${base}/tokens`, { name: 'Siri' });
  const bearer = { authorization: `Bearer ${tok.token}` };

  const one = await call(bearer, 'POST', `${base}/voice`, { text: 'Add milk and eggs to the list' });
  assert.equal(one.status, 200);
  assert.equal(one.body.speech, 'Added milk and eggs to the list.');
  assert.deepEqual((await call(me, 'GET', `${base}/shopping`)).body.map((i: { name: string }) => i.name).sort(), ['eggs', 'milk']);

  const two = await call(bearer, 'POST', `${base}/voice`, { text: 'put 2 lb chicken on my costco list' });
  assert.equal(two.body.speech, 'Added 2 lb chicken to the Costco list.');
  const onCostco = (await call(me, 'GET', `${base}/shopping?list=${costco.id}`)).body;
  assert.equal(onCostco[0].name, 'chicken');
  assert.equal(onCostco[0].quantity, 2);

  // A list picked by the shortcut itself, and one that doesn't exist (nothing is lost).
  assert.equal((await call(bearer, 'POST', `${base}/voice`, { text: 'bread', list: 'Costco' })).body.list, 'Costco');
  const missing = await call(bearer, 'POST', `${base}/voice`, { text: 'add rice to the Aldi list' });
  assert.equal(missing.body.ok, true);
  assert.equal(missing.body.list, 'Main');
  assert.match(missing.body.speech, /couldn't find a list called Aldi/);

  const empty = await call(bearer, 'POST', `${base}/voice`, { text: 'add' });
  assert.equal(empty.body.ok, false);
  assert.equal((await call({}, 'POST', `${base}/voice`, { text: 'milk' })).status, 401);
});
