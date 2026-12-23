import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-test-'));
process.env.ALLOW_LOCAL_LOGIN = 'true';

const { openMemoryDb } = await import('./db.ts');
const { buildApp } = await import('./app.ts');
const { clearRateLimit } = await import('./security.ts');

async function setup() {
  // Every test signs people in from the same address; give each test its own sign-in allowance.
  clearRateLimit('local:ip:127.0.0.1');
  const app = await buildApp(openMemoryDb(), { serveWeb: false });
  const login = async (name: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/local', payload: { name } });
    assert.equal(res.statusCode, 200, res.body);
    const cookie = res.cookies.find((c) => c.name === 'nn_session')!;
    return { cookie: `nn_session=${cookie.value}` };
  };
  const call = async (headers: Record<string, string>, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as 'GET', url, payload: payload as object, headers });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  return { app, login, call };
}

test('homes, roles and joining', async () => {
  const { login, call } = await setup();
  const alice = await login('Alice');
  const bob = await login('Bob');
  const me = await call(alice, 'GET', '/api/me');
  assert.equal(me.body.user.isAdmin, true, 'first user is admin');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  const detail = await call(alice, 'GET', `/api/homes/${home.id}`);
  assert.equal(detail.body.role, 'manager');
  assert.equal((await call(bob, 'GET', `/api/homes/${home.id}`)).status, 404);
  await call(bob, 'POST', '/api/homes/join', { code: detail.body.joinCode });
  const bobView = await call(bob, 'GET', `/api/homes/${home.id}`);
  assert.equal(bobView.body.role, 'member');
  assert.equal((await call(bob, 'PATCH', `/api/homes/${home.id}`, { name: 'Mine' })).status, 403);
  // The only manager can't demote themselves.
  assert.equal((await call(alice, 'PATCH', `/api/homes/${home.id}/members/${me.body.user.id}`, { role: 'member' })).status, 400);
});

test('inventory, recipes, ready-to-cook and cooking', async () => {
  const { login, call } = await setup();
  const a = await login('Cook');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Kitchen' });
  const base = `/api/homes/${home.id}`;
  await call(a, 'POST', `${base}/items`, { name: 'Flour', quantity: 2, unit: 'cup' });
  await call(a, 'POST', `${base}/items`, { name: 'Eggs', quantity: 12 });
  const imported = await call(a, 'POST', `${base}/recipes/import`, {
    save: true,
    text: 'Pancakes\nServes 4\nIngredients\n1 cup flour\n2 eggs\n1 cup milk\nInstructions\nMix.\nCook.',
  });
  const id = imported.body.ids[0];
  let r = await call(a, 'GET', `${base}/recipes/${id}`);
  assert.equal(r.body.status, 'almost');
  assert.deepEqual(r.body.missing, ['milk']);
  await call(a, 'POST', `${base}/items`, { name: 'Milk', quantity: 1, unit: 'gallon' });
  r = await call(a, 'GET', `${base}/recipes/${id}`);
  assert.equal(r.body.status, 'ready');
  const cooked = await call(a, 'POST', `${base}/recipes/${id}/cook`, {});
  assert.equal(cooked.body.used.length, 3);
  const items = (await call(a, 'GET', `${base}/items`)).body;
  assert.equal(items.find((i: { name: string }) => i.name === 'Eggs').quantity, 10);
  assert.equal(items.find((i: { name: string }) => i.name === 'Flour').quantity, 1);
  const history = (await call(a, 'GET', `${base}/history`)).body;
  assert.ok(history.some((h: { reason: string }) => h.reason === 'cooked Pancakes'));
});

test('cooking takes cups and ounces out of things kept in cans, sticks and ones', async () => {
  const { login, call } = await setup();
  const a = await login('Sizer');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  // The pantry's own size: each jar holds 2 cups.
  const { body: salsa } = await call(a, 'POST', `${base}/items`, { name: 'Salsa', quantity: 2, unit: 'jar', sizeQuantity: 2, sizeUnit: 'cups' });
  assert.deepEqual([salsa.sizeQuantity, salsa.sizeUnit], [2, 'cup']);
  // Typical sizes the app already knows: an onion is about a cup chopped, a stick of butter is half a cup.
  await call(a, 'POST', `${base}/items`, { name: 'Onions', quantity: 3 });
  await call(a, 'POST', `${base}/items`, { name: 'Butter', quantity: 4, unit: 'stick' });
  // The size printed in the recipe: "1 (15 oz) can" out of beans kept by the ounce.
  await call(a, 'POST', `${base}/items`, { name: 'Black beans', quantity: 30, unit: 'oz' });
  const { body: rec } = await call(a, 'POST', `${base}/recipes`, {
    title: 'Nachos',
    ingredients: [
      { name: 'salsa', quantity: 1, unit: 'cup' },
      { name: 'chopped onion', quantity: 0.5, unit: 'cup' },
      { name: 'butter', quantity: 2, unit: 'tbsp' },
      { name: 'black beans', quantity: 1, unit: 'can', note: '15 oz' },
    ],
  });
  const r = await call(a, 'GET', `${base}/recipes/${rec.id}`);
  assert.deepEqual(r.body.ingredients.map((i: { availability: string }) => i.availability), ['have', 'have', 'have', 'have']);
  const cooked = await call(a, 'POST', `${base}/recipes/${rec.id}/cook`, {});
  assert.equal(cooked.body.used.length, 4);
  const items = (await call(a, 'GET', `${base}/items`)).body as { name: string; quantity: number }[];
  const qty = (name: string) => items.find((i) => i.name === name)!.quantity;
  assert.equal(qty('Salsa'), 1.5);
  assert.equal(qty('Onions'), 2.5);
  assert.equal(qty('Butter'), 3.75);
  assert.equal(qty('Black beans'), 15);
  // Clearing the size turns it off.
  const cleared = (await call(a, 'PATCH', `${base}/items/${salsa.id}`, { sizeQuantity: null })).body;
  assert.equal(cleared.sizeQuantity, null);
});

test('shopping list quick-add, merge, check-off to inventory', async () => {
  const { login, call } = await setup();
  const a = await login('Shopper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(a, 'POST', `${base}/shopping`, { text: '2 lb chicken thighs\n1 lb chicken thighs, bananas' });
  const list = (await call(a, 'GET', `${base}/shopping`)).body;
  assert.equal(list.length, 2);
  const chicken = list.find((i: { name: string }) => i.name === 'chicken thighs');
  assert.equal(chicken.quantity, 3);
  await call(a, 'PATCH', `${base}/shopping/${chicken.id}`, { checked: true });
  const items = (await call(a, 'GET', `${base}/items`)).body;
  assert.equal(items[0].name, 'chicken thighs');
  assert.equal(items[0].category, 'Meat & Seafood');
  const sugg = (await call(a, 'GET', `${base}/shopping/suggestions`)).body;
  assert.equal(sugg[0].name, 'chicken thighs');
});

test('item suggestions cover the pantry, past shopping and deleted pantry items', async () => {
  const { login, call } = await setup();
  const a = await login('Suggester');
  const home = (await call(a, 'POST', '/api/homes', { name: 'Suggest Home' })).body;
  const base = `/api/homes/${home.id}`;
  const oats = (await call(a, 'POST', `${base}/items`, { name: 'Oats', quantity: 0, unit: 'lb', location: 'Pantry', category: 'Grains & Pasta' })).body;
  const tofu = (await call(a, 'POST', `${base}/items`, { name: 'Tofu', quantity: 2, unit: 'block' })).body;
  await call(a, 'DELETE', `${base}/items/${tofu.id}`);
  await call(a, 'POST', `${base}/shopping`, { text: 'bagels, oats' });
  for (const i of (await call(a, 'GET', `${base}/shopping`)).body) await call(a, 'PATCH', `${base}/shopping/${i.id}`, { checked: true, addToInventory: false });
  const sugg = (await call(a, 'GET', `${base}/item-suggestions`)).body as { name: string; source: string; unit: string | null; itemId?: string; timesBought: number }[];
  const by = (n: string) => sugg.find((s) => s.name.toLowerCase() === n);
  assert.equal(by('oats')?.source, 'pantry');
  assert.equal(by('oats')?.itemId, oats.id);
  assert.equal(by('oats')?.unit, 'lb');
  assert.equal(by('oats')?.timesBought, 1);
  assert.equal(sugg.filter((s) => s.name.toLowerCase() === 'oats').length, 1);
  assert.equal(by('bagels')?.source, 'bought');
  assert.equal(by('tofu')?.source, 'gone');
  assert.equal(by('tofu')?.unit, 'block');
});

test('more than one shopping list: Main, quick trips and long-term lists', async () => {
  const { login, call } = await setup();
  const a = await login('Lister');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  type List = { id: string; name: string; open: number; main: boolean };
  type Item = { id: string; name: string; quantity: number | null; checked: boolean; listId: string };

  // Every home starts with Main, and adding with no list (older apps) goes there.
  const [main] = (await call(a, 'GET', `${base}/shopping/lists`)).body as List[];
  assert.equal(main.name, 'Main');
  assert.equal(main.main, true);
  await call(a, 'POST', `${base}/shopping`, { text: '2 milk, bread' });

  const quick = (await call(a, 'POST', `${base}/shopping/lists`, { name: 'Quick trip' })).body as List;
  const longTerm = (await call(a, 'POST', `${base}/shopping/lists`, { name: 'Long term' })).body as List;
  assert.equal((await call(a, 'POST', `${base}/shopping/lists`, { name: 'quick TRIP' })).status, 409, 'names are unique');

  // Each list only shows its own items, and merging only happens inside one list.
  await call(a, 'POST', `${base}/shopping`, { text: '1 milk', listId: quick.id });
  await call(a, 'POST', `${base}/shopping`, { name: 'Stand mixer', listId: longTerm.id });
  const mainItems = (await call(a, 'GET', `${base}/shopping?list=${main.id}`)).body as Item[];
  const quickItems = (await call(a, 'GET', `${base}/shopping?list=${quick.id}`)).body as Item[];
  assert.deepEqual(mainItems.map((i) => i.name).sort(), ['bread', 'milk']);
  assert.equal(mainItems.find((i) => i.name === 'milk')!.quantity, 2);
  assert.deepEqual(quickItems.map((i) => [i.name, i.quantity]), [['milk', 1]]);
  assert.deepEqual(((await call(a, 'GET', `${base}/shopping`)).body as Item[]).map((i) => i.listId).filter((id) => id !== main.id), [], 'no list means Main');
  const counts = (await call(a, 'GET', `${base}/shopping/lists`)).body as List[];
  assert.deepEqual(counts.map((l) => [l.name, l.open]), [['Main', 2], ['Quick trip', 1], ['Long term', 1]]);

  // Moving milk from Main to the quick trip adds the amounts together there.
  const milk = mainItems.find((i) => i.name === 'milk')!;
  const moved = (await call(a, 'PATCH', `${base}/shopping/${milk.id}`, { listId: quick.id })).body as Item;
  assert.equal(moved.listId, quick.id);
  assert.equal(moved.quantity, 3);
  assert.equal(((await call(a, 'GET', `${base}/shopping?list=${quick.id}`)).body as Item[]).length, 1);

  // Ticking off on any list still stocks the pantry, and the pantry knows what's on any list.
  await call(a, 'PATCH', `${base}/shopping/${moved.id}`, { checked: true });
  await call(a, 'POST', `${base}/items`, { name: 'Stand mixer', quantity: 0 });
  const pantry = (await call(a, 'GET', `${base}/items`)).body as { name: string; quantity: number; onShoppingList: boolean }[];
  assert.equal(pantry.find((i) => i.name === 'milk')!.quantity, 3);
  assert.equal(pantry.find((i) => i.name === 'Stand mixer')!.onShoppingList, true);

  // Pantry "add to list" can pick a list.
  const mixer = pantry.find((i) => i.name === 'Stand mixer') as unknown as { id: string };
  const fromPantry = (await call(a, 'POST', `${base}/items/${mixer.id}/to-shopping`, { listId: quick.id })).body as Item;
  assert.equal(fromPantry.listId, quick.id);

  // Clearing the cart on one list leaves the others alone.
  await call(a, 'POST', `${base}/shopping/clear-checked`, { listId: main.id });
  assert.equal(((await call(a, 'GET', `${base}/shopping?list=${quick.id}`)).body as Item[]).filter((i) => i.checked).length, 1);

  // Renaming, then deleting: what was left to buy moves to Main, and the purchase history stays.
  assert.equal((await call(a, 'PATCH', `${base}/shopping/lists/${quick.id}`, { name: 'Corner shop' })).status, 200);
  const del = (await call(a, 'DELETE', `${base}/shopping/lists/${quick.id}`)).body as { moved: number };
  assert.equal(del.moved, 1);
  const after = (await call(a, 'GET', `${base}/shopping?list=${main.id}`)).body as Item[];
  assert.ok(after.some((i) => i.name === 'Stand mixer' && !i.checked));
  assert.ok(((await call(a, 'GET', `${base}/shopping/history`)).body as Item[]).some((i) => i.name === 'milk'));
  // A change that waited offline for a list that's gone lands on Main instead of being lost.
  const late = (await call(a, 'POST', `${base}/shopping`, { name: 'Butter', listId: quick.id })).body as Item[];
  assert.equal(late[0].listId, main.id);

  // The last list can't go.
  await call(a, 'DELETE', `${base}/shopping/lists/${longTerm.id}`);
  assert.equal((await call(a, 'DELETE', `${base}/shopping/lists/${main.id}`)).status, 400);
});

test('meal plan, calendar feed, public sharing and API tokens', async () => {
  const { login, call, app } = await setup();
  const a = await login('Planner');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  const { body: rec } = await call(a, 'POST', `${base}/recipes`, { title: 'Tacos', ingredients: [{ name: 'tortillas', quantity: 8, unit: null }], instructions: ['Fill'] });
  const today = new Date().toISOString().slice(0, 10);
  await call(a, 'POST', `${base}/mealplan`, { date: today, slot: 'dinner', recipeId: rec.id });
  const toShop = await call(a, 'POST', `${base}/mealplan/to-shopping`, { start: today });
  assert.equal(toShop.body.added, 1);
  const detail = (await call(a, 'GET', base)).body;
  const ics = await app.inject({ url: detail.calendarUrl });
  assert.match(ics.body, /SUMMARY:Dinner: Tacos/);

  const share = await call(a, 'POST', `${base}/recipes/${rec.id}/share`, {});
  const slug = share.body.shareUrl.split('/').pop();
  const pub = await app.inject({ url: `/api/public/recipes/${slug}` });
  assert.equal(JSON.parse(pub.body).title, 'Tacos');

  const { body: tok } = await call(a, 'POST', `${base}/tokens`, { name: 'Home Assistant' });
  const ha = await call({ authorization: `Bearer ${tok.token}` }, 'GET', `${base}/ha/summary`);
  assert.equal(ha.status, 200);
  assert.equal(ha.body.tonight, 'Tacos');
  assert.equal(ha.body.shopping_count, 1);
  assert.equal((await call({ authorization: `Bearer ${tok.token}` }, 'DELETE', base)).status, 403);
});

test('KitchenOwl export file import', async () => {
  const { login, call } = await setup();
  const a = await login('Mover');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  const data = {
    name: 'Old house',
    shoppinglists: ['Default'],
    items: [{ name: 'Milk', category: 'Dairy' }, { name: 'Apples', icon: 'apple' }],
    recipes: [{ name: 'Chili', description: '1. Brown\n2. Simmer', yields: 4, time: 60, photo: 'abc.jpg', items: [{ name: 'beef', description: '1 lb', optional: false }], tags: ['dinner'] }],
  };
  const res = await call(a, 'POST', `${base}/import/kitchenowl/file`, { data });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.recipes, 1);
  assert.equal(res.body.items, 2);
  const again = await call(a, 'POST', `${base}/import/kitchenowl/file`, { data: JSON.stringify(data) });
  assert.equal(again.body.recipesSkipped, 1);
  const recipes = (await call(a, 'GET', `${base}/recipes`)).body;
  assert.equal(recipes[0].title, 'Chili');
});

test('only home managers can make the server connect to a KitchenOwl server', async () => {
  const { login, call } = await setup();
  const a = await login('Owner');
  const b = await login('Guest');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(b, 'POST', '/api/homes/join', { code: (await call(a, 'GET', base)).body.joinCode });
  const { body: tok } = await call(a, 'POST', `${base}/tokens`, { name: 'Automation' });
  const target = { url: 'http://192.168.1.1:8080', token: 'x' };
  assert.equal((await call(b, 'POST', `${base}/import/kitchenowl/server`, target)).status, 403);
  assert.equal((await call({ authorization: `Bearer ${tok.token}` }, 'POST', `${base}/import/kitchenowl/server`, target)).status, 403);
});

test('pairing a device signs it in once', async () => {
  const { login, call, app } = await setup();
  const a = await login('Pairer');
  const { body } = await call(a, 'POST', '/api/auth/pair-code', {});
  const res = await app.inject({ method: 'POST', url: '/api/auth/pair', payload: { code: body.code.toLowerCase() } });
  assert.equal(res.statusCode, 200, res.body);
  const cookie = res.cookies.find((c) => c.name === 'nn_session')!;
  assert.equal(cookie.secure, undefined, 'plain-http requests must get a cookie the browser will keep');
  const me = await call({ cookie: `nn_session=${cookie.value}` }, 'GET', '/api/me');
  assert.equal(me.body.user.name, 'Pairer');
  const again = await app.inject({ method: 'POST', url: '/api/auth/pair', payload: { code: body.code } });
  assert.equal(again.statusCode, 400);
});

test('ready to cook suggests ingredient swaps from the pantry, and Gordy for the rest', async () => {
  const { login, call } = await setup();
  const a = await login('Swapper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(a, 'POST', `${base}/items`, { name: 'Flour', quantity: 4, unit: 'cup' });
  await call(a, 'POST', `${base}/items`, { name: 'Whole milk', quantity: 1, unit: 'gallon' });
  await call(a, 'POST', `${base}/items`, { name: 'Lemon juice', quantity: 8, unit: 'fl oz' });
  const { body: rec } = await call(a, 'POST', `${base}/recipes`, {
    title: 'Biscuits',
    ingredients: [{ name: 'flour', quantity: 2, unit: 'cup' }, { name: 'buttermilk', quantity: 1, unit: 'cup' }, { name: 'dragon fruit', quantity: 1, unit: null }],
  });
  const r = await call(a, 'GET', `${base}/recipes/${rec.id}`);
  const buttermilk = r.body.ingredients.find((i: { name: string }) => i.name === 'buttermilk');
  assert.equal(buttermilk.availability, 'missing');
  assert.equal(buttermilk.swaps[0].ready, true);
  assert.match(buttermilk.swaps[0].how, /milk \+ 1 tbsp lemon juice/);
  assert.equal(r.body.ingredients.find((i: { name: string }) => i.name === 'flour').swaps, undefined);
  assert.equal(r.body.ingredients.find((i: { name: string }) => i.name === 'dragon fruit').swaps, undefined);
  assert.deepEqual(r.body.swappable, ['buttermilk']);
  const list = await call(a, 'GET', `${base}/recipes`);
  assert.deepEqual(list.body[0].swappable, ['buttermilk']);
  // Gordy only answers for an ingredient in the recipe, and needs AI set up.
  assert.equal((await call(a, 'POST', `${base}/recipes/${rec.id}/swap`, { ingredient: 'saffron' })).status, 400);
  if (!process.env.ANTHROPIC_API_KEY && !process.env.AI_BASE_URL) {
    assert.equal(r.body.canAskGordy, false);
    assert.equal((await call(a, 'POST', `${base}/recipes/${rec.id}/swap`, { ingredient: 'dragon fruit' })).status, 503);
  }
});

test('ingredients can be matched to a pantry item by hand', async () => {
  const { login, call } = await setup();
  const a = await login('Matcher');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  const { body: item } = await call(a, 'POST', `${base}/items`, { name: 'Tillamook Medium', quantity: 1 });
  const { body: rec } = await call(a, 'POST', `${base}/recipes`, { title: 'Mac', ingredients: [{ name: 'cheddar', quantity: null, unit: null }] });
  let r = await call(a, 'GET', `${base}/recipes/${rec.id}`);
  assert.equal(r.body.ingredients[0].availability, 'missing');
  await call(a, 'PUT', `${base}/ingredient-links`, { ingredient: 'Cheddar', itemId: item.id });
  r = await call(a, 'GET', `${base}/recipes/${rec.id}`);
  assert.equal(r.body.ingredients[0].availability, 'have');
  assert.equal(r.body.ingredients[0].linked, true);
  assert.deepEqual(r.body.ingredients[0].matched, ['Tillamook Medium']);
  const cooked = await call(a, 'POST', `${base}/recipes/${rec.id}/cook`, {});
  assert.equal(cooked.body.used[0].name, 'Tillamook Medium');
  await call(a, 'PUT', `${base}/ingredient-links`, { ingredient: 'cheddar', itemId: null });
  r = await call(a, 'GET', `${base}/recipes/${rec.id}`);
  assert.equal(r.body.ingredients[0].linked, false);
});

test('custom places and categories, and the running-low marker', async () => {
  const { login, call } = await setup();
  const a = await login('Organizer');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  let detail = (await call(a, 'GET', base)).body;
  assert.ok(detail.settings.locations.includes('Pantry'));
  const { body: item } = await call(a, 'POST', `${base}/items`, { name: 'Ice', location: 'Garage Freezer', quantity: 2 });
  detail = (await call(a, 'GET', base)).body;
  assert.ok(detail.settings.locations.includes('Garage Freezer'), 'typed places are remembered');
  await call(a, 'PUT', `${base}/labels`, { rename: { kind: 'locations', from: 'Garage Freezer', to: 'Chest Freezer' } });
  let items = (await call(a, 'GET', `${base}/items`)).body;
  assert.equal(items[0].location, 'Chest Freezer');
  assert.equal((await call(a, 'PUT', `${base}/labels`, { categories: [] })).status, 400);
  await call(a, 'PUT', `${base}/labels`, { categories: ['Snacks', 'Frozen'] });
  assert.deepEqual((await call(a, 'GET', base)).body.settings.categories, ['Snacks', 'Frozen']);

  await call(a, 'PATCH', `${base}/items/${item.id}`, { markedLow: true });
  items = (await call(a, 'GET', `${base}/items?low=true`)).body;
  assert.equal(items.length, 1);
  assert.equal(items[0].isLow, true);
  assert.equal((await call(a, 'GET', `${base}/ha/summary`)).body.low_stock_count, 1);
  await call(a, 'POST', `${base}/items/${item.id}/adjust`, { delta: -item.quantity });
  const summary = (await call(a, 'GET', `${base}/ha/summary`)).body;
  assert.equal(summary.out_of_stock_count, 1, 'an item at zero is out of stock');
  assert.deepEqual(summary.out_of_stock, [item.name]);
  await call(a, 'POST', `${base}/items/${item.id}/adjust`, { delta: 3 });
  items = (await call(a, 'GET', `${base}/items`)).body;
  assert.equal(items[0].markedLow, false, 'restocking clears the mark');
});

test('kitchen tools: anyone in the home can set them, recipes flag missing gear, and the AI hears about it', async () => {
  const { login, call } = await setup();
  const boss = await login('Boss');
  const kid = await login('Kid');
  const { body: home } = await call(boss, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  const { body: joined } = await call(boss, 'GET', base);
  await call(kid, 'POST', '/api/homes/join', { code: joined.joinCode });
  assert.deepEqual(joined.settings.equipment, []);
  const { body: rec } = await call(boss, 'POST', `${base}/recipes`, { title: 'Wings', ingredients: [{ name: 'wings', quantity: 2, unit: 'lb' }], instructions: ['Air fry at 380°F for 25 minutes.'] });
  assert.deepEqual((await call(boss, 'GET', `${base}/recipes`)).body[0].missingTools, [], 'nothing is flagged before tools are set up');
  const saved = await call(kid, 'PUT', `${base}/equipment`, { equipment: ['oven', 'stovetop', 'oven', 'Tortilla press'] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.equipment, ['oven', 'stovetop', 'Tortilla press']);
  assert.deepEqual((await call(boss, 'GET', base)).body.settings.equipment, ['oven', 'stovetop', 'Tortilla press']);
  assert.deepEqual((await call(boss, 'GET', `${base}/recipes`)).body[0].missingTools, ['Air fryer']);
  assert.deepEqual((await call(boss, 'GET', `${base}/recipes/${rec.id}`)).body.missingTools, ['Air fryer']);
  await call(boss, 'PUT', `${base}/equipment`, { equipment: ['oven', 'air-fryer'] });
  assert.deepEqual((await call(boss, 'GET', `${base}/recipes/${rec.id}`)).body.missingTools, []);
});

test('Gordy and Rocco see the kitchen tools once a home lists them', async () => {
  const db = openMemoryDb();
  const { createHome } = await import('./routes/homes.ts');
  const { stockForPrompt } = await import('./routes/mixologist.ts');
  db.prepare("INSERT INTO users (id, name) VALUES ('u1', 'Sam')").run();
  const homeId = createHome(db, 'u1', 'Den');
  assert.ok(!stockForPrompt(db, homeId).includes('Kitchen tools'));
  db.prepare("INSERT OR IGNORE INTO home_settings (home_id) VALUES (?)").run(homeId);
  db.prepare("UPDATE home_settings SET equipment = ? WHERE home_id = ?").run(JSON.stringify(['oven', 'cocktail-shaker']), homeId);
  const text = stockForPrompt(db, homeId);
  assert.match(text, /Kitchen tools this household owns[^\n]*\n- Oven, Cocktail shaker/);
  assert.match(text, /They do not have: .*Air fryer/);
});

test('only home managers can add or change places and categories', async () => {
  const { login, call } = await setup();
  const boss = await login('Boss');
  const kid = await login('Kid');
  const { body: home } = await call(boss, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(kid, 'POST', '/api/homes/join', { code: (await call(boss, 'GET', base)).body.joinCode });
  assert.equal((await call(kid, 'PUT', `${base}/labels`, { locations: ['Fridge'] })).status, 403);
  assert.equal((await call(kid, 'POST', `${base}/items`, { name: 'Soda', location: 'Secret Stash' })).status, 403);
  const ok = await call(kid, 'POST', `${base}/items`, { name: 'Soda', location: 'Fridge' });
  assert.equal(ok.status, 200);
  await call(boss, 'PUT', `${base}/labels`, { locations: ['Pantry', 'Garage'] });
  // The kid can still edit Soda even though "Fridge" was removed from the list.
  assert.equal((await call(kid, 'PATCH', `${base}/items/${ok.body.id}`, { name: 'Cola', location: 'Fridge' })).status, 200);
  assert.equal((await call(boss, 'POST', `${base}/items`, { name: 'Ice', location: 'Chest Freezer' })).status, 200);
  assert.ok((await call(boss, 'GET', base)).body.settings.locations.includes('Chest Freezer'));
});

test('mixologist: bar snapshot, saving drinks, and no key', async () => {
  const { login, call } = await setup();
  const a = await login('Bartender');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Tiki Bar' });
  const base = `/api/homes/${home.id}`;
  const rum = await call(a, 'POST', `${base}/items`, { name: 'Cruzan coconut rum', quantity: 1, unit: 'bottle' });
  assert.equal(rum.body.category, 'Bar');
  await call(a, 'POST', `${base}/items`, { name: 'Pineapple juice', quantity: 46, unit: 'fl oz' });
  await call(a, 'POST', `${base}/items`, { name: 'Old limes', quantity: 0 });

  const status = await call(a, 'GET', '/api/mixologist/status');
  assert.equal(status.body.available, false);
  const chat = await call(a, 'POST', `${base}/mixologist/chat`, { messages: [{ role: 'user', content: 'Make me something' }] });
  assert.equal(chat.status, 503);

  const saved = await call(a, 'POST', `${base}/mixologist/save`, {
    drink: {
      title: 'Blue Island Punch', description: 'Bright and tropical.', glass: 'Highball', garnish: 'Pineapple wedge', style: 'Tropical',
      ingredients: [
        { name: 'Cruzan coconut rum', quantity: 1.5, unit: 'oz', note: null, optional: false },
        { name: 'Pineapple juice', quantity: 2, unit: 'oz', note: null, optional: false },
        { name: 'Sprite', quantity: null, unit: null, note: 'top with', optional: false },
      ],
      instructions: ['Shake rum and juice with ice.', 'Strain into a tall glass and top with Sprite.'],
    },
  });
  const r = await call(a, 'GET', `${base}/recipes/${saved.body.id}`);
  assert.deepEqual(r.body.tags, ['cocktail', 'tropical']);
  assert.equal(r.body.ingredients[0].unit, 'fl oz', 'bar ounces are fluid ounces');
  assert.equal(r.body.ingredients[1].availability, 'have');
  assert.deepEqual(r.body.missing, ['Sprite']);
});

test('mixologist sees the bar first and skips empty stock', async () => {
  const db = openMemoryDb();
  const { createHome } = await import('./routes/homes.ts');
  const { stockForPrompt } = await import('./routes/mixologist.ts');
  db.prepare("INSERT INTO users (id, name) VALUES ('u1', 'Sam')").run();
  const homeId = createHome(db, 'u1', 'Den');
  const add = db.prepare('INSERT INTO items (id, home_id, name, category, location, quantity, unit) VALUES (?, ?, ?, ?, ?, ?, ?)');
  add.run('i1', homeId, 'Blue Curaçao', 'Bar', 'Pantry', 1, 'bottle');
  add.run('i2', homeId, 'Limes', 'Produce', 'Fridge', 4, null);
  add.run('i3', homeId, 'Grenadine', 'Bar', 'Bar', 0, 'bottle');
  const text = stockForPrompt(db, homeId);
  assert.ok(text.indexOf('Blue Curaçao (1 bottle)') < text.indexOf('Limes (4)'));
  assert.ok(!text.includes('Grenadine'));
});

test('admins pick the Mixologist model', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const { config } = await import('./config.ts');
  const saved = config.anthropic;
  config.anthropic = { apiKey: 'test-key', model: 'claude-opus-5-5' };
  try {
    const { login, call } = await setup();
    const admin = await login('Admin');
    const guest = await login('Guest');
    assert.equal((await call(guest, 'GET', '/api/admin/mixologist')).status, 403);
    assert.equal((await call(admin, 'GET', '/api/admin/mixologist')).body.model, 'claude-opus-5-5');
    assert.equal((await call(admin, 'PATCH', '/api/admin/mixologist', { model: 'gpt-4' })).status, 400);
    assert.equal((await call(admin, 'PATCH', '/api/admin/mixologist', { model: 'claude-sonnet-5-6' })).body.model, 'claude-sonnet-5-6');
    assert.equal((await call(admin, 'GET', '/api/mixologist/status')).body.model, 'claude-sonnet-5-6');
    assert.equal((await call(admin, 'PATCH', '/api/admin/mixologist', { model: 'claude-opus-5-5' })).body.model, 'claude-opus-5-5');

    // Web search is on until an admin turns it off, and only admins can.
    assert.equal((await call(admin, 'GET', '/api/admin/mixologist')).body.webAccess, true);
    assert.equal((await call(guest, 'PATCH', '/api/admin/mixologist', { webAccess: false })).status, 403);
    const off = await call(admin, 'PATCH', '/api/admin/mixologist', { webAccess: false });
    assert.deepEqual([off.body.webAccess, off.body.model], [false, 'claude-opus-5-5']);
    assert.equal((await call(admin, 'GET', '/api/admin/mixologist')).body.webAccess, false);
    assert.equal((await call(admin, 'PATCH', '/api/admin/mixologist', { webAccess: true })).body.webAccess, true);
  } finally {
    config.anthropic = saved;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('mixologist retries without the refusal fallback, and reports Claude errors in the body', async () => {
  const { config } = await import('./config.ts');
  const saved = config.anthropic;
  const realFetch = globalThis.fetch;
  config.anthropic = { apiKey: 'test-key', model: 'claude-opus-5-5' };
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const reply = (text: string) => new Response(
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
    + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }) + ev('message_stop', {}),
    { headers: { 'content-type': 'text/event-stream' } });
  const refuse = (message: string) => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }), { status: 400, headers: { 'content-type': 'application/json' } });
  let mode: 'no-fallback' | 'broken' = 'no-fallback';
  const sent: unknown[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).includes('anthropic.com')) return realFetch(url, init);
    const body = JSON.parse(String(init?.body));
    sent.push(body.fallbacks ?? null);
    if (mode === 'broken') return refuse('something is off');
    return body.fallbacks ? refuse('fallbacks: not available for this account') : reply('Try a **Mai Tai**.');
  }) as typeof fetch;
  try {
    const { app, login, call } = await setup();
    const a = await login('Sipper');
    const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Bar' });
    const ok = await call(a, 'POST', `/api/homes/${home.id}/mixologist/chat`, { messages: [{ role: 'user', content: 'Something tropical' }] });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.reply, 'Try a **Mai Tai**.');
    assert.deepEqual(sent, ['default', null]);

    mode = 'broken';
    sent.length = 0;
    const res = await app.inject({ method: 'POST', url: `/api/homes/${home.id}/mixologist/ideas`, payload: { style: 'Tropical' }, headers: a });
    assert.equal(sent.length, 1, 'a bad request that has nothing to do with the fallback is not sent twice');
    assert.equal(res.headers['x-nn-deferred'], '1');
    const err = JSON.parse(res.body);
    assert.equal(err.status, 502);
    assert.match(err.error, /something is off/);
  } finally {
    globalThis.fetch = realFetch;
    config.anthropic = saved;
  }
});

test('Chef Gordy explains when there is no Claude key', async () => {
  const { login, call } = await setup();
  const a = await login('Hungry');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const r = await call(a, 'POST', `/api/homes/${home.id}/chef/chat`, { messages: [{ role: 'user', content: 'Biscuits please' }] });
  if (process.env.ANTHROPIC_API_KEY) return;
  assert.equal(r.status, 503);
  assert.equal((await call(a, 'POST', `/api/homes/${home.id}/chef/chat`, { messages: [] })).status, 400);
});

test("Gordy's perfect-my-recipe needs a recipe, and his recipes can be saved or replace the original", async () => {
  const { login, call } = await setup();
  const a = await login('Perfectionist');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  assert.equal((await call(a, 'POST', `${base}/chef/perfect`, {})).status, 400);
  assert.equal((await call(a, 'POST', `${base}/chef/perfect`, { recipeId: 'nope' })).status, 404);
  if (!process.env.ANTHROPIC_API_KEY) assert.equal((await call(a, 'POST', `${base}/chef/perfect`, { text: 'Biscuits\n2 cups flour' })).status, 503);
  const { body: orig } = await call(a, 'POST', `${base}/recipes`, { title: 'Biscuits', ingredients: [{ name: 'flour', quantity: 2, unit: 'cup' }], instructions: ['Bake'] });
  const better = { title: 'Better Biscuits', description: 'Fluffier', servings: 8, prepMinutes: 15, cookMinutes: 12, ingredients: [{ name: 'self-rising flour', quantity: 2, unit: 'cup', note: null, optional: false }], instructions: ['Fold', 'Bake hot'] };
  const copy = await call(a, 'POST', `${base}/chef/save`, { recipe: better });
  assert.notEqual(copy.body.id, orig.id);
  await call(a, 'POST', `${base}/chef/save`, { recipe: better, replaceId: orig.id });
  const r = await call(a, 'GET', `${base}/recipes/${orig.id}`);
  assert.equal(r.body.title, 'Better Biscuits');
  assert.ok(r.body.tags.includes('gordy'));
});

test('pantry items know when they are on the shopping list', async () => {
  const { login, call } = await setup();
  const a = await login('Stocker');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(a, 'POST', `${base}/items`, { name: 'Eggs', quantity: 6 });
  await call(a, 'POST', `${base}/items`, { name: 'Milk', quantity: 1 });
  await call(a, 'POST', `${base}/shopping`, { text: '1 dozen eggs' });
  const items = (await call(a, 'GET', `${base}/items`)).body as { name: string; onShoppingList: boolean }[];
  assert.equal(items.find((i) => i.name === 'Eggs')!.onShoppingList, true);
  assert.equal(items.find((i) => i.name === 'Milk')!.onShoppingList, false);
});

test('AI chat history starts empty and the chat route needs a Claude key', async () => {
  const { login, call } = await setup();
  const a = await login('Chatter');
  const b = await login('Snoop');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Home' });
  const base = `/api/homes/${home.id}`;
  await call(b, 'POST', '/api/homes/join', { code: (await call(a, 'GET', base)).body.joinCode });
  assert.deepEqual((await call(a, 'GET', `${base}/ai-chats?kind=chef`)).body, []);
  assert.equal((await call(a, 'GET', `${base}/ai-chats/nope`)).status, 404);
  const sent = await call(a, 'POST', `${base}/chef/chat`, { messages: [{ role: 'user', content: 'Save my biscuits' }] });
  assert.equal(sent.status, process.env.ANTHROPIC_API_KEY ? 200 : 503);
});

test('recipe import and feeds refuse links into the home network, even through a redirect', async () => {
  const { isBlockedAddress, publicFetch } = await import('./security.ts');
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.20.0.1', '169.254.169.254', '0.0.0.0', '::1', '::ffff:192.168.1.1', 'fd00::1', 'ff02::1',
    // The same private addresses written other ways: hex IPv4-mapped, IPv4-compatible, NAT64, 6to4, long form.
    '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:c0a8:101', '::7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::1',
    '0:0:0:0:0:ffff:7f00:1', '0000:0000:0000:0000:0000:0000:0000:0001', 'fe80::1%eth0']) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '2606:4700::1111']) assert.equal(isBlockedAddress(ip), false, ip);

  const { login, call } = await setup();
  const a = await login('Prober');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Probe' });
  const imp = await call(a, 'POST', `/api/homes/${home.id}/recipes/import`, { url: 'http://192.168.1.1/admin' });
  assert.equal(imp.status, 400);
  assert.match(imp.body.error, /private network/);
  const feed = await call(a, 'POST', `/api/homes/${home.id}/feeds`, { url: 'http://[::1]:8080/feed.xml' });
  assert.equal(feed.status, 400);
  const mapped = await call(a, 'POST', `/api/homes/${home.id}/recipes/import`, { url: 'http://[::ffff:127.0.0.1]:8080/api/health' });
  assert.equal(mapped.status, 400);
  assert.match(mapped.body.error, /private network/);

  const { setPublicFetchTransport } = await import('./security.ts');
  const hits: string[] = [];
  setPublicFetchTransport(async (url) => {
    hits.push(String(url));
    if (String(url).includes('127.0.0.1')) return new Response('secret');
    return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9000/secret' } });
  });
  try {
    await assert.rejects(publicFetch('http://93.184.216.34/recipe'), /private network/);
    assert.deepEqual(hits, ['http://93.184.216.34/recipe']);
    // Self-hosters who import from their own LAN servers can turn the check off.
    assert.equal((await publicFetch('http://93.184.216.34/recipe', {}, true)).status, 200);
  } finally {
    setPublicFetchTransport(null);
  }
});

test('publicFetch checks the address it actually connects to, so DNS rebinding cannot reach the home network', async () => {
  const http = await import('node:http');
  const { defaultTransport, publicFetch } = await import('./security.ts');
  const server = http.createServer((_req, res) => res.end('secret')).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const { port } = server.address() as { port: number };
    // Skipping publicFetch's up-front check: the connection itself looks localhost up and refuses 127.0.0.1.
    await assert.rejects(defaultTransport(new URL(`http://localhost:${port}/`), {}, false), (err: { cause?: { code?: string } }) => err.cause?.code === 'EPRIVATELINK');
    await assert.rejects(publicFetch(`http://localhost:${port}/`), /private network/);
    // With the check turned off the same server answers, so the refusal above came from the address check.
    assert.equal(await (await publicFetch(`http://localhost:${port}/`, {}, true)).text(), 'secret');
  } finally {
    server.close();
  }
});

test('AI requests are capped per person per hour', async () => {
  const { config } = await import('./config.ts');
  const saved = config.anthropic;
  const realFetch = globalThis.fetch;
  config.anthropic = { apiKey: 'limit-key', model: 'claude-haiku-5-5' };
  process.env.AI_MESSAGES_PER_HOUR = '2';
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).includes('anthropic.com')) return realFetch(url, init);
    return new Response(
      ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Cheers' } })
      + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }) + ev('message_stop', {}),
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  try {
    const { login, call } = await setup();
    const a = await login('Thirsty');
    const b = await login('Patient');
    const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Limits' });
    const chat = (who: Record<string, string>) => call(who, 'POST', `/api/homes/${home.id}/mixologist/chat`, { messages: [{ role: 'user', content: 'Surprise me' }] });
    assert.equal((await chat(a)).body.reply, 'Cheers');
    assert.equal((await chat(a)).body.reply, 'Cheers');
    const third = await chat(a);
    assert.equal(third.status, 429);
    assert.match(third.body.error, /try again in/);
    // Someone else in the house still gets their own allowance.
    const { body: join } = await call(a, 'GET', `/api/homes/${home.id}`);
    await call(b, 'POST', '/api/homes/join', { code: join.joinCode });
    assert.equal((await chat(b)).body.reply, 'Cheers');
  } finally {
    globalThis.fetch = realFetch;
    config.anthropic = saved;
    delete process.env.AI_MESSAGES_PER_HOUR;
  }
});

test('AI chat streams its reply as lines of JSON when the browser asks for it', async () => {
  const { config } = await import('./config.ts');
  const saved = config.anthropic;
  const realFetch = globalThis.fetch;
  config.anthropic = { apiKey: 'stream-key', model: 'claude-haiku-5-5' };
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).includes('anthropic.com')) return realFetch(url, init);
    return new Response(
      ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Try a ' } })
      + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Daiquiri.' } })
      + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }) + ev('message_stop', {}),
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  try {
    const { app, login, call } = await setup();
    const a = await login('Streamer');
    const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Stream' });
    const res = await app.inject({
      method: 'POST', url: `/api/homes/${home.id}/mixologist/chat`,
      headers: { ...a, accept: 'application/x-ndjson' }, payload: { messages: [{ role: 'user', content: 'Rum?' }] },
    });
    assert.match(String(res.headers['content-type']), /ndjson/);
    const lines = res.body.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
    assert.ok(lines.every((l) => l.type !== 'error'), res.body);
    assert.deepEqual(lines.filter((l) => l.type === 'text').map((l) => l.text), ['Try a ', 'Daiquiri.']);
    const done = lines.at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.reply, 'Try a Daiquiri.');
    assert.ok(done.chatId);
  } finally {
    globalThis.fetch = realFetch;
    config.anthropic = saved;
  }
});

test('changes in a home reach every open screen in that home, and only that home', async () => {
  const { subscribe } = await import('./live.ts');
  const { app, login, call } = await setup();
  const a = await login('Shopper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Live' });
  const { body: other } = await call(a, 'POST', '/api/homes', { name: 'Elsewhere' });
  const heard: { area: string; by: string | null }[] = [];
  const off = subscribe(home.id, (c) => heard.push(c));
  try {
    await app.inject({ method: 'POST', url: `/api/homes/${home.id}/shopping`, payload: { name: 'Milk' }, headers: { ...a, 'x-nn-client': 'tab-1' } });
    await call(a, 'POST', `/api/homes/${other.id}/shopping`, { name: 'Eggs' });
    await call(a, 'GET', `/api/homes/${home.id}/shopping`);
    await call(a, 'POST', `/api/homes/${home.id}/shopping`, {});
    assert.deepEqual(heard, [{ area: 'shopping', by: 'tab-1' }]);
  } finally {
    off();
  }
  // Someone outside the home can't listen in.
  const stranger = await login('Stranger');
  const res = await app.inject({ method: 'GET', url: `/api/homes/${home.id}/events`, headers: stranger });
  assert.equal(res.statusCode, 404);
});

test('request bodies are checked before they reach a handler', async () => {
  const { login, call } = await setup();
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  const items = `/api/homes/${home.id}/items`;
  // Wrong shapes are turned away with a message that names the field.
  const bad = await call(alice, 'POST', items, { name: 'Rice', quantity: [3] });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'quantity should be a number');
  assert.equal((await call(alice, 'POST', items, ['Rice'])).status, 400, 'a list is not a body');
  assert.equal((await call(alice, 'POST', `/api/homes/${home.id}/recipes`, ['x'])).status, 400, 'every route wants an object');
  assert.match((await call(alice, 'PATCH', `/api/homes/${home.id}/members/x`, { role: 'owner' })).body.error, /role should be one of/);
  // Numbers typed into forms arrive as text, and still work.
  const ok = await call(alice, 'POST', items, { name: 'Rice', quantity: '3', lowThreshold: '' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.quantity, 3);
  assert.equal(ok.body.lowThreshold, null);
});

test('use it up and leftovers', async () => {
  const { login, call } = await setup();
  const a = await login('Saver');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Fridge Watch' });
  const base = `/api/homes/${home.id}`;
  const soon = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await call(a, 'POST', `${base}/items`, { name: 'Spinach', quantity: 1, expiresOn: soon });
  await call(a, 'POST', `${base}/items`, { name: 'Rice', quantity: 2, unit: 'lb', expiresOn: '2099-01-01' });
  const { body: saved } = await call(a, 'POST', `${base}/recipes/import`, {
    save: true, text: 'Spinach Rice\nServes 2\nIngredients\n1 cup rice\n2 cups spinach\nInstructions\nCook.',
  });
  await call(a, 'POST', `${base}/recipes/import`, { save: true, text: 'Plain Rice\nIngredients\n1 cup rice\nInstructions\nBoil.' });
  const list = (await call(a, 'GET', `${base}/recipes`)).body as { title: string; usesExpiring: string[] }[];
  assert.deepEqual(list.find((r) => r.title === 'Spinach Rice')?.usesExpiring, ['Spinach']);
  assert.deepEqual(list.find((r) => r.title === 'Plain Rice')?.usesExpiring, []);

  assert.equal((await call(a, 'POST', `${base}/recipes/${saved.ids[0]}/leftovers`, { servings: 0 })).status, 400);
  const left = await call(a, 'POST', `${base}/recipes/${saved.ids[0]}/leftovers`, { servings: 2 });
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.equal(left.body.location, 'Fridge');
  const item = (await call(a, 'GET', `${base}/items`)).body.find((i: { name: string }) => i.name === 'Leftover Spinach Rice');
  assert.equal(item.quantity, 2);
  assert.ok(item.expiresOn > new Date().toISOString().slice(0, 10));
});

test('favorites, ratings, notes, cook count, undo and barcodes', async () => {
  const { login, call } = await setup();
  const a = await login('Rater');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Stars' });
  const base = `/api/homes/${home.id}`;
  const { body: egg } = await call(a, 'POST', `${base}/items`, { name: 'Eggs', quantity: 6, barcode: '012345678905' });
  const { body: saved } = await call(a, 'POST', `${base}/recipes/import`, { save: true, text: 'Scramble\nIngredients\n2 eggs\nInstructions\nWhisk and cook.' });
  const id = saved.ids[0];

  await call(a, 'PATCH', `${base}/recipes/${id}/meta`, { favorite: true, rating: 4, notes: 'Add chives' });
  let r = (await call(a, 'GET', `${base}/recipes/${id}`)).body;
  assert.equal(r.favorite, true);
  assert.equal(r.rating, 4);
  assert.equal(r.notes, 'Add chives');
  assert.equal(r.cookCount, 0);
  assert.equal((await call(a, 'PATCH', `${base}/recipes/${id}/meta`, { rating: 9 })).body.rating, null, 'out-of-range ratings clear');

  const cooked = (await call(a, 'POST', `${base}/recipes/${id}/cook`, {})).body;
  assert.equal(cooked.historyIds.length, 1);
  r = (await call(a, 'GET', `${base}/recipes/${id}`)).body;
  assert.equal(r.cookCount, 1);
  const eggs = () => call(a, 'GET', `${base}/items`).then((x) => x.body.find((i: { name: string }) => i.name === 'Eggs').quantity);
  assert.equal(await eggs(), 4);
  assert.equal((await call(a, 'POST', `${base}/history/undo`, { ids: cooked.historyIds })).body.undone, 1);
  assert.equal(await eggs(), 6);
  assert.equal((await call(a, 'POST', `${base}/history/undo`, { ids: cooked.historyIds })).body.undone, 0, 'undo only once');

  const scan = (await call(a, 'GET', `${base}/barcode/012345678905`)).body;
  assert.equal(scan.item.id, egg.id);
  assert.equal((await call(a, 'GET', `${base}/barcode/not-a-code`)).status, 400);
  const bumped = (await call(a, 'POST', `${base}/items/${egg.id}/adjust`, { delta: 1 })).body;
  assert.equal(bumped.quantity, 7);
  await call(a, 'POST', `${base}/history/undo`, { ids: [bumped.historyId] });
  assert.equal(await eggs(), 6);
});

test('meal plan repeats, copying a week, who is cooking, and store orders', async () => {
  const { login, call } = await setup();
  const a = await login('Planner');
  const b = await login('Helper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Plans' });
  const base = `/api/homes/${home.id}`;
  const detail = (await call(a, 'GET', base)).body;
  await call(b, 'POST', '/api/homes/join', { code: detail.joinCode });
  const helper = (await call(b, 'GET', '/api/me')).body.user.id;

  await call(a, 'POST', `${base}/mealplan`, { date: '2030-01-01', slot: 'dinner', title: 'Tacos', repeatWeeks: 3, cookId: helper });
  let plan = (await call(a, 'GET', `${base}/mealplan?start=2030-01-01&days=21`)).body;
  assert.deepEqual(plan.map((m: { date: string }) => m.date), ['2030-01-01', '2030-01-08', '2030-01-15']);
  assert.equal(plan[0].cookName, 'Helper');

  const stranger = await login('Stranger');
  const strangerId = (await call(stranger, 'GET', '/api/me')).body.user.id;
  const moved = (await call(a, 'PATCH', `${base}/mealplan/${plan[0].id}`, { date: '2029-12-31', cookId: strangerId })).body;
  assert.equal(moved.date, '2029-12-31');
  assert.equal(moved.cookId, null, 'only people in the home can cook');

  await call(a, 'POST', `${base}/mealplan`, { date: '2030-01-02', title: 'Soup' });
  const copied = (await call(a, 'POST', `${base}/mealplan/copy`, { from: '2030-01-01', to: '2030-01-08', days: 7 })).body;
  assert.equal(copied.copied, 1, 'only Soup: the first Tacos moved out of that week');
  plan = (await call(a, 'GET', `${base}/mealplan?start=2030-01-08&days=7`)).body;
  assert.deepEqual(plan.map((m: { title: string }) => m.title).sort(), ['Soup', 'Tacos']);

  const saved = (await call(a, 'PUT', `${base}/store-layouts`, { layouts: [{ name: 'Kroger', categories: ['Bakery', 'Produce'] }, { name: '' }] })).body;
  assert.deepEqual(saved, [{ name: 'Kroger', categories: ['Bakery', 'Produce'] }]);
  assert.deepEqual((await call(b, 'GET', `${base}/store-layouts`)).body, saved);
});

test('sample kitchen, freezer dates, collections, and cups out of a bag in pounds', async () => {
  const { login, call } = await setup();
  const a = await login('Starter');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Fresh' });
  const base = `/api/homes/${home.id}`;
  assert.equal((await call(a, 'GET', `${base}/ha/summary`)).body.recipe_count, 0);
  const sample = await call(a, 'POST', `${base}/sample-data`, {});
  assert.equal(sample.status, 200, JSON.stringify(sample.body));
  assert.equal((await call(a, 'POST', `${base}/sample-data`, {})).status, 409, 'only once, into an empty kitchen');

  const items = (await call(a, 'GET', `${base}/items`)).body as { name: string; quantity: number; frozenOn: string | null }[];
  assert.ok(items.find((i) => i.name === 'Chicken thighs')?.frozenOn, 'freezer items have a frozen-on date');
  const flour = items.find((i) => i.name === 'All-purpose flour')!;
  const recipes = (await call(a, 'GET', `${base}/recipes`)).body as { id: string; title: string }[];
  const pancakes = recipes.find((r) => r.title === 'Buttermilk Pancakes')!;
  await call(a, 'POST', `${base}/recipes/${pancakes.id}/cook`, {});
  const after = (await call(a, 'GET', `${base}/items`)).body.find((i: { name: string }) => i.name === 'All-purpose flour');
  assert.equal(Math.round((flour.quantity - after.quantity) * 100) / 100, 0.53, '2 cups of flour is about 0.53 lb');

  const { body: milk } = await call(a, 'POST', `${base}/items`, { name: 'Milk', location: 'Fridge' });
  assert.equal(milk.frozenOn, null);
  const frozen = (await call(a, 'PATCH', `${base}/items/${milk.id}`, { location: 'Freezer' })).body;
  assert.equal(frozen.frozenOn, new Date().toISOString().slice(0, 10));
  assert.equal((await call(a, 'PATCH', `${base}/items/${milk.id}`, { location: 'Fridge' })).body.frozenOn, null);

  const meta = (await call(a, 'PATCH', `${base}/recipes/${pancakes.id}/meta`, { collections: ['Weekend', 'Weekend', ' '] })).body;
  assert.deepEqual(meta.collections, ['Weekend']);
  assert.deepEqual((await call(a, 'GET', `${base}/recipes`)).body.find((r: { id: string }) => r.id === pancakes.id).collections, ['Weekend']);
});

test('shopping and cooking keep the pantry right', async () => {
  const { login, call } = await setup();
  const a = await login('Shopper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Pantry' });
  const base = `/api/homes/${home.id}`;
  const qty = async (name: string) => (await call(a, 'GET', `${base}/items`)).body.find((i: { name: string }) => i.name === name)?.quantity;

  // Cooking with chicken broth and heavy cream leaves the chicken and the cream cheese alone.
  await call(a, 'POST', `${base}/items`, { name: 'Chicken', quantity: 2, unit: 'lb' });
  await call(a, 'POST', `${base}/items`, { name: 'Cream cheese', quantity: 8, unit: 'oz' });
  const soup = await call(a, 'POST', `${base}/recipes/import`, { save: true, text: 'Soup\nServes 4\nIngredients\n4 cups chicken broth\n1 cup heavy cream\nInstructions\nCook.' });
  const cooked = await call(a, 'POST', `${base}/recipes/${soup.body.ids[0]}/cook`, {});
  assert.deepEqual(cooked.body.used, []);
  assert.equal(await qty('Chicken'), 2);
  assert.equal(await qty('Cream cheese'), 8);

  // Ticking off by mistake and unticking leaves the pantry as it was; ticking again adds it once.
  const [milk] = (await call(a, 'POST', `${base}/shopping`, { text: 'Milk' })).body;
  await call(a, 'PATCH', `${base}/shopping/${milk.id}`, { checked: true });
  await call(a, 'PATCH', `${base}/shopping/${milk.id}`, { checked: false });
  assert.equal(await qty('Milk'), 0);
  await call(a, 'PATCH', `${base}/shopping/${milk.id}`, { checked: true });
  assert.equal(await qty('Milk'), 1);

  // Bought items go onto the pantry tile that's already there, even when written differently.
  await call(a, 'POST', `${base}/items`, { name: 'Avocado', quantity: 1 });
  const [avo] = (await call(a, 'POST', `${base}/shopping`, { text: '3 avocados' })).body;
  await call(a, 'PATCH', `${base}/shopping/${avo.id}`, { checked: true });
  assert.equal(await qty('Avocado'), 4);
  assert.equal(await qty('avocados'), undefined);

  // Clearing the cart hides bought items but keeps the day they were bought.
  await call(a, 'POST', `${base}/shopping/clear-checked`, {});
  assert.equal((await call(a, 'GET', `${base}/shopping`)).body.filter((s: { checked: boolean }) => s.checked).length, 0);
  const history = (await call(a, 'GET', `${base}/shopping/history`)).body;
  assert.equal(history[0].checkedAt.slice(0, 10), new Date().toISOString().slice(0, 10));

  // Adding the week's meals to the list twice doesn't double anything.
  const tacos = await call(a, 'POST', `${base}/recipes/import`, { save: true, text: 'Tacos\nServes 4\nIngredients\n1 lb ground beef\n2 tomatoes\nInstructions\nCook.' });
  const chili = await call(a, 'POST', `${base}/recipes/import`, { save: true, text: 'Chili\nServes 4\nIngredients\n1 lb ground beef\nInstructions\nCook.' });
  const today = new Date().toISOString().slice(0, 10);
  await call(a, 'POST', `${base}/mealplan`, { date: today, slot: 'dinner', recipeId: tacos.body.ids[0] });
  await call(a, 'POST', `${base}/mealplan`, { date: today, slot: 'lunch', recipeId: chili.body.ids[0] });
  await call(a, 'POST', `${base}/mealplan/to-shopping`, { start: today, days: 7 });
  const again = await call(a, 'POST', `${base}/mealplan/to-shopping`, { start: today, days: 7 });
  assert.equal(again.body.added, 0);
  const open = (await call(a, 'GET', `${base}/shopping`)).body.filter((s: { checked: boolean }) => !s.checked);
  assert.deepEqual(open.map((s: { name: string; quantity: number }) => [s.name, s.quantity]).sort(), [['ground beef', 2], ['tomatoes', 2]]);
});

test('recipes move in from Mealie and out as a Paprika file', async () => {
  const { app, login, call } = await setup();
  const { zip, unzip } = await import('./zip.ts');
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  const file = zip([{ name: 'recipes/tacos/tacos.json', data: Buffer.from(JSON.stringify({
    name: 'Tacos', recipeIngredient: ['1 lb ground beef', '8 tortillas'], recipeInstructions: [{ text: 'Cook.' }],
  })) }]).toString('base64');
  const first = await call(alice, 'POST', `/api/homes/${home.id}/import/archive`, { file, filename: 'mealie.zip' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body, { format: 'mealie', recipes: 1, recipesSkipped: 0, photos: 0 });
  // Importing again skips what's already there.
  assert.equal((await call(alice, 'POST', `/api/homes/${home.id}/import/archive`, { file })).body.recipesSkipped, 1);
  assert.equal((await call(alice, 'POST', `/api/homes/${home.id}/import/archive`, { file: Buffer.from('nope').toString('base64') })).status, 422);

  const out = await app.inject({ method: 'GET', url: `/api/homes/${home.id}/export/paprika`, headers: alice });
  assert.equal(out.statusCode, 200);
  assert.match(String(out.headers['content-disposition']), /den\.paprikarecipes/);
  assert.deepEqual(unzip(out.rawPayload).map((e) => e.name), ['Tacos.paprikarecipe']);
});

test('MCP server: an assistant can read the kitchen and add to the list with a home token', async () => {
  const { app, login, call } = await setup();
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  await call(alice, 'POST', `/api/homes/${home.id}/items`, { name: 'Eggs', quantity: 12 });
  await call(alice, 'POST', `/api/homes/${home.id}/recipes`, { title: 'Omelette', ingredients: [{ name: 'eggs', quantity: 3, unit: null, note: null, optional: false }], instructions: ['Whisk.', 'Cook.'], tags: ['breakfast'] });
  const { body: tok } = await call(alice, 'POST', `/api/homes/${home.id}/tokens`, { name: 'Claude' });
  const bearer = { authorization: `Bearer ${tok.token}` };
  const rpc = async (method: string, params?: object, id: number | null = 1) => {
    const res = await app.inject({ method: 'POST', url: '/api/mcp', headers: bearer, payload: { jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  assert.equal((await app.inject({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'ping' } })).statusCode, 401);
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal((await rpc('notifications/initialized', undefined, null)).status, 202);
  const tools = (await rpc('tools/list')).body.result.tools.map((t: { name: string }) => t.name);
  assert.ok(tools.includes('add_to_shopping_list') && tools.includes('list_pantry'));

  const pantry = await rpc('tools/call', { name: 'list_pantry', arguments: { search: 'egg' } });
  assert.equal(pantry.body.result.structuredContent.results[0].name, 'Eggs');
  const found = await rpc('tools/call', { name: 'search_recipes', arguments: { query: 'omel' } });
  const recipeId = found.body.result.structuredContent.results[0].id;
  const recipe = await rpc('tools/call', { name: 'get_recipe', arguments: { id: recipeId } });
  assert.deepEqual(recipe.body.result.structuredContent.instructions, ['Whisk.', 'Cook.']);
  await rpc('tools/call', { name: 'add_to_shopping_list', arguments: { items: ['2 lb chicken thighs', 'milk'] } });
  const list = await rpc('tools/call', { name: 'get_shopping_list', arguments: {} });
  assert.deepEqual(list.body.result.structuredContent.items.map((i: { name: string }) => i.name).sort(), ['chicken thighs', 'milk']);
  const bad = await rpc('tools/call', { name: 'get_recipe', arguments: { id: 'nope' } });
  assert.equal(bad.body.result.isError, true);
  assert.equal((await rpc('nope/nope')).body.error.code, -32601);
});

test('MCP server: an assistant can keep the pantry, list and plan, and a read-only token only looks', async () => {
  const { app, login, call } = await setup();
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', `/api/homes`, { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  await call(alice, 'POST', `${b}/items`, { name: 'Eggs', quantity: 12 });
  await call(alice, 'POST', `${b}/items`, { name: 'Flour', quantity: 2, unit: 'lb' });
  const soon = new Date(Date.now() + 86400e3);
  const ymd = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  await call(alice, 'POST', `${b}/items`, { name: 'Milk', quantity: 1, expiresOn: ymd });
  const { body: omelette } = await call(alice, 'POST', `${b}/recipes`, { title: 'Omelette', ingredients: [{ name: 'eggs', quantity: 3, unit: null, note: null, optional: false }], instructions: ['Cook.'] });
  await call(alice, 'POST', `${b}/recipes`, { title: 'Steak', ingredients: [{ name: 'ribeye', quantity: 1, unit: null, note: null, optional: false }], instructions: ['Grill.'] });
  const { body: tok } = await call(alice, 'POST', `${b}/tokens`, { name: 'Claude' });
  const { body: ro } = await call(alice, 'POST', `${b}/tokens`, { name: 'Dashboard', readOnly: true });
  const tool = async (token: string, name: string, args: object = {}) => {
    const res = await app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${token}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
    // biome-ignore lint/suspicious/noExplicitAny: tool results are checked field by field below
    return JSON.parse(res.body).result as { isError: boolean; structuredContent: any };
  };

  const ready = await tool(tok.token, 'what_can_i_make');
  assert.deepEqual(ready.structuredContent.results.map((r: { title: string }) => r.title), ['Omelette']);
  const nearly = await tool(tok.token, 'what_can_i_make', { maxMissing: 1 });
  assert.equal(nearly.structuredContent.results.length, 2);
  const alerts = await tool(tok.token, 'pantry_alerts', { days: 3 });
  assert.deepEqual(alerts.structuredContent.expiring.map((i: { name: string }) => i.name), ['Milk']);

  const used = await tool(tok.token, 'update_pantry', { items: [{ name: 'flour', change: -1, unit: 'lb' }, { name: 'Butter', change: 2 }, { name: 'caviar', change: -1 }] });
  assert.deepEqual(used.structuredContent.changed.map((c: { name: string; quantity: number }) => `${c.name} ${c.quantity}`), ['Flour 1', 'Butter 2']);
  assert.equal(used.structuredContent.problems.length, 1);
  await tool(tok.token, 'mark_running_low', { names: ['butter'] });
  assert.deepEqual((await tool(tok.token, 'list_pantry', { lowOnly: true })).structuredContent.results.map((i: { name: string }) => i.name), ['Butter']);

  await call(alice, 'POST', `${b}/shopping/lists`, { name: 'Costco' });
  assert.equal((await tool(tok.token, 'add_to_shopping_list', { items: ['ribeye'], list: 'nope' })).isError, true);
  await tool(tok.token, 'add_to_shopping_list', { items: ['ribeye'], list: 'costco', forRecipe: 'Steak' });
  const checked = await tool(tok.token, 'check_off_shopping_items', { names: ['Ribeye', 'kale'] });
  assert.deepEqual([checked.structuredContent.checked, checked.structuredContent.notFound], [['ribeye'], ['kale']]);
  assert.equal((await tool(tok.token, 'what_can_i_make')).structuredContent.results.length, 2, 'the ribeye went in the pantry');

  const planned = await tool(tok.token, 'plan_meal', { date: ymd, recipeId: omelette.id });
  const plan = await tool(tok.token, 'get_meal_plan', { start: ymd, days: 1 });
  assert.equal(plan.structuredContent.results[0].id, planned.structuredContent.id);
  const cooked = await tool(tok.token, 'cook_recipe', { id: omelette.id, mealPlanId: planned.structuredContent.id });
  assert.deepEqual(cooked.structuredContent.used, [{ name: 'Eggs', amount: 3, unit: null }]);
  assert.equal((await tool(tok.token, 'get_meal_plan', { start: ymd, days: 1 })).structuredContent.results[0].cooked, true);
  const recipe = await tool(tok.token, 'get_recipe', { id: omelette.id });
  assert.equal(recipe.structuredContent.ingredients[0].pantry, 'have');
  const imported = await tool(tok.token, 'import_recipe', { text: 'Pancakes\n\nIngredients\n1 cup flour\n1 egg\n\nInstructions\nMix.\nFry.' });
  assert.equal(imported.isError, false, JSON.stringify(imported));
  assert.equal((await tool(tok.token, 'search_recipes', { query: 'pancakes' })).structuredContent.results[0].id, imported.structuredContent.saved[0].id);

  // Read-only: only the looking tools are listed, the rest are refused, and so is the REST API's changes.
  const listed = JSON.parse((await app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${ro.token}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).body);
  const names = listed.result.tools.map((t: { name: string }) => t.name);
  assert.ok(names.includes('list_pantry') && !names.includes('add_to_shopping_list') && !names.includes('import_recipe'));
  assert.equal((await tool(ro.token, 'add_to_shopping_list', { items: ['milk'] })).isError, true);
  assert.equal((await tool(ro.token, 'list_pantry')).isError, false);
  const roHeaders = { authorization: `Bearer ${ro.token}` };
  assert.equal((await app.inject({ method: 'GET', url: `${b}/items`, headers: roHeaders })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: `${b}/shopping`, headers: roHeaders, payload: { name: 'milk' } })).statusCode, 403);
  const tokens = (await call(alice, 'GET', `${b}/tokens`)).body as { name: string; read_only: boolean }[];
  assert.deepEqual(tokens.map((t) => [t.name, t.read_only]).sort(), [['Claude', false], ['Dashboard', true]]);
});

test('food waste log, recipe variations and fridge stock-take', async () => {
  const { login, call } = await setup();
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', `/api/homes`, { name: 'Den' });
  const base = `/api/homes/${home.id}`;
  const { body: spinach } = await call(alice, 'POST', `${base}/items`, { name: 'Spinach', quantity: 2, unit: 'bag' });
  await call(alice, 'POST', `${base}/items/${spinach.id}/adjust`, { delta: -1, reason: 'wasted' });
  const waste = await call(alice, 'GET', `${base}/waste?days=30`);
  assert.equal(waste.body.count, 1);
  assert.deepEqual([waste.body.items[0].name, waste.body.items[0].amount], ['Spinach', 1]);

  const { body: r } = await call(alice, 'POST', `${base}/recipes`, { title: 'Chili', ingredients: [], instructions: ['Simmer.'], tags: [] });
  const { body: v } = await call(alice, 'POST', `${base}/recipes/${r.id}/variation`, {});
  const { body: v2 } = await call(alice, 'POST', `${base}/recipes/${v.id}/variation`, { title: 'Chili, extra hot' });
  const original = await call(alice, 'GET', `${base}/recipes/${r.id}`);
  assert.deepEqual(original.body.variations.map((x: { title: string }) => x.title), ['Chili (my way)', 'Chili, extra hot']);
  assert.equal((await call(alice, 'GET', `${base}/recipes/${v2.id}`)).body.parent.title, 'Chili');

  const applied = await call(alice, 'POST', `${base}/pantry/photo/apply`, { items: [
    { name: 'Spinach', quantity: 3, itemId: spinach.id },
    { name: 'Frozen peas', quantity: 2, unit: 'bag', location: 'Freezer' },
  ] });
  assert.deepEqual(applied.body, { added: 1, updated: 1 });
  const items = (await call(alice, 'GET', `${base}/items`)).body as { name: string; quantity: number; location: string }[];
  assert.equal(items.find((i) => i.name === 'Spinach')?.quantity, 3);
  assert.equal(items.find((i) => i.name === 'Frozen peas')?.location, 'Freezer');
});

test('the recipe list reads ingredients in bulk and keeps each recipe its own', async () => {
  const { login, call } = await setup();
  const alice = await login('Alice');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  const base = `/api/homes/${home.id}`;
  const ing = (name: string) => ({ name, quantity: 1, unit: null, note: null, optional: false });
  await call(alice, 'POST', `${base}/recipes`, { title: 'Toast', ingredients: [ing('bread'), ing('butter')], instructions: ['Toast it.'], tags: [] });
  await call(alice, 'POST', `${base}/recipes`, { title: 'Water', ingredients: [], instructions: ['Pour.'], tags: [] });
  await call(alice, 'POST', `${base}/recipes`, { title: 'Omelette', ingredients: [ing('eggs'), ing('milk'), ing('salt')], instructions: ['Cook.'], tags: [] });
  await call(alice, 'POST', `${base}/items`, { name: 'bread', quantity: 1 });
  await call(alice, 'POST', `${base}/items`, { name: 'butter', quantity: 1 });
  const list = (await call(alice, 'GET', `${base}/recipes`)).body as { title: string; ingredientCount: number; ready: string }[];
  assert.deepEqual(list.map((r) => [r.title, r.ingredientCount]), [['Omelette', 3], ['Toast', 2], ['Water', 0]]);
  assert.equal(list.find((r) => r.title === 'Toast')?.ready, 'ready');
  assert.notEqual(list.find((r) => r.title === 'Omelette')?.ready, 'ready');
});

test('answers are compressed for browsers that ask', async () => {
  const { app, login } = await setup();
  const alice = await login('Alice');
  const res = await app.inject({ method: 'GET', url: '/api/openapi.json', headers: { ...alice, 'accept-encoding': 'gzip' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-encoding'], 'gzip');
  const plain = await app.inject({ method: 'GET', url: '/api/openapi.json', headers: alice });
  assert.equal(plain.headers['content-encoding'], undefined);
});

test('a deleted recipe can be put back exactly as it was', async () => {
  const { login, call } = await setup();
  const alice = await login('Alice');
  const bob = await login('Bob');
  const { body: home } = await call(alice, 'POST', '/api/homes', { name: 'Den' });
  const { body: other } = await call(bob, 'POST', '/api/homes', { name: 'Other' });
  const base = `/api/homes/${home.id}`;
  const { body: r } = await call(alice, 'POST', `${base}/recipes`, { title: 'Toast', ingredients: [{ name: 'bread', quantity: 2, unit: null, note: null, optional: false }], instructions: ['Toast it.'], tags: ['breakfast'] });
  await call(alice, 'PATCH', `${base}/recipes/${r.id}/meta`, { favorite: true, rating: 5 });
  const today = new Date().toISOString().slice(0, 10);
  await call(alice, 'POST', `${base}/mealplan`, { date: today, slot: 'dinner', recipeId: r.id });

  const del = await call(alice, 'DELETE', `${base}/recipes/${r.id}`);
  assert.equal(typeof del.body.undo, 'string');
  assert.equal((await call(alice, 'GET', `${base}/recipes/${r.id}`)).status, 404);
  // Only the home it came from can put it back.
  assert.equal((await call(bob, 'POST', `/api/homes/${other.id}/recipes/restore`, { undo: del.body.undo })).status, 410);

  const back = await call(alice, 'POST', `${base}/recipes/restore`, { undo: del.body.undo });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.id, r.id);
  const again = (await call(alice, 'GET', `${base}/recipes/${r.id}`)).body;
  assert.equal(again.title, 'Toast');
  assert.deepEqual(again.ingredients.map((i: { name: string }) => i.name), ['bread']);
  const summary = (await call(alice, 'GET', `${base}/recipes`)).body.find((x: { id: string }) => x.id === r.id);
  assert.equal(summary.favorite, true);
  assert.equal(summary.rating, 5);
  const meals = (await call(alice, 'GET', `${base}/mealplan?start=${today}&days=1`)).body as { recipeId: string | null }[];
  assert.equal(meals[0]?.recipeId, r.id, 'the meal plan points at it again');
  assert.equal((await call(alice, 'POST', `${base}/recipes/restore`, { undo: del.body.undo })).status, 410, 'only once');
});

test('amounts that cannot be added together stay on their own line', async () => {
  const { call, login } = await setup();
  const a = await login('Shopper');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  await call(a, 'POST', `${b}/shopping`, { text: '2 lb chicken' });
  await call(a, 'POST', `${b}/shopping`, { text: '1 pack chicken' });
  await call(a, 'POST', `${b}/shopping`, { text: '8 oz chicken' });
  await call(a, 'POST', `${b}/shopping`, { text: '1 pack chicken' });
  const list = (await call(a, 'GET', `${b}/shopping`)).body as { name: string; quantity: number; unit: string }[];
  const chicken = list.filter((i) => i.name === 'chicken').map((i) => `${i.quantity} ${i.unit}`).sort();
  assert.deepEqual(chicken, ['2 package', '2.5 lb']);
});

test('cooking says which pantry amounts it could not work out', async () => {
  const { call, login } = await setup();
  const a = await login('Cook');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  await call(a, 'POST', `${b}/items`, { name: 'Tortillas', quantity: 2, unit: 'bag' });
  await call(a, 'POST', `${b}/items`, { name: 'Eggs', quantity: 12 });
  const { body: r } = await call(a, 'POST', `${b}/recipes`, {
    title: 'Breakfast tacos', instructions: ['Cook.'],
    ingredients: [{ name: 'tortillas', quantity: 2, unit: 'cup', note: null, optional: false }, { name: 'eggs', quantity: 3, unit: null, note: null, optional: false }],
  });
  const cooked = (await call(a, 'POST', `${b}/recipes/${r.id}/cook`, {})).body;
  assert.deepEqual(cooked.unmeasured, ['tortillas']);
  assert.deepEqual(cooked.used.map((u: { name: string }) => u.name), ['Eggs']);
});

test('with the setting on, things that run low go on the shopping list by themselves, once', async () => {
  const { call, login } = await setup();
  const a = await login('Stocker');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  const { body: eggs } = await call(a, 'POST', `${b}/items`, { name: 'Eggs', quantity: 6, lowThreshold: 2 });
  const { body: milk } = await call(a, 'POST', `${b}/items`, { name: 'Milk', quantity: 1 });
  const { body: flour } = await call(a, 'POST', `${b}/items`, { name: 'Flour', quantity: 5, unit: 'lb' });
  const names = async () => ((await call(a, 'GET', `${b}/shopping`)).body as { name: string; note: string | null }[]).map((i) => `${i.name}${i.note ? ` (${i.note})` : ''}`).sort();

  // Off by default.
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -5 });
  assert.deepEqual(await names(), []);
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: 5 });

  assert.equal((await call(a, 'PATCH', b, { autoListLow: true })).status, 200);
  assert.equal((await call(a, 'GET', b)).body.settings.autoListLow, true);
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -3 });
  assert.deepEqual(await names(), [], 'still above the warning level');
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -2 });
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -1 });
  await call(a, 'PATCH', `${b}/items/${milk.id}`, { quantity: 0 });
  await call(a, 'PATCH', `${b}/items/${flour.id}`, { markedLow: true });
  assert.deepEqual(await names(), ['Eggs (running low)', 'Flour (running low)', 'Milk (running low)'], 'each once, and only when it first runs low');

  // Bought and used up again: back on the list, once.
  const eggLine = ((await call(a, 'GET', `${b}/shopping`)).body as { id: string; name: string }[]).find((i) => i.name === 'Eggs')!;
  await call(a, 'PATCH', `${b}/shopping/${eggLine.id}`, { checked: true, addToInventory: false });
  await call(a, 'POST', `${b}/shopping/clear-checked`, {});
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: 12 });
  const used = (await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -11 })).body;
  await call(a, 'POST', `${b}/items/${eggs.id}/adjust`, { delta: -1 });
  assert.deepEqual(await names(), ['Eggs (running low)', 'Flour (running low)', 'Milk (running low)']);
  // The pantry change can still be undone by its history id.
  assert.equal((await call(a, 'GET', `${b}/history`)).body.find((h: { id: number }) => h.id === used.historyId).delta, -11);
});

test('spending compares what things cost per pound at each store', async () => {
  const { call, login } = await setup();
  const a = await login('Saver');
  const { body: home } = await call(a, 'POST', '/api/homes', { name: 'Den' });
  const b = `/api/homes/${home.id}`;
  const buy = async (text: string, price: number, store: string) => {
    const [line] = (await call(a, 'POST', `${b}/shopping`, { text })).body;
    await call(a, 'PATCH', `${b}/shopping/${line.id}`, { price, store, checked: true, addToInventory: false });
    await call(a, 'POST', `${b}/shopping/clear-checked`, {});
  };
  await buy('3 lb chicken', 8.97, 'Costco');
  await buy('16 oz chicken', 3.49, 'Kroger');
  await buy('2 avocados', 2, 'Kroger');
  const { body } = await call(a, 'GET', `${b}/shopping/spending`);
  const chicken = body.unitPrices.find((u: { name: string }) => u.name === 'chicken');
  assert.equal(chicken.unit, 'lb');
  assert.deepEqual(chicken.stores.map((s: { store: string; perUnit: number }) => [s.store, s.perUnit]), [['Costco', 2.99], ['Kroger', 3.49]]);
  const avocado = body.unitPrices.find((u: { name: string }) => u.name === 'avocados');
  assert.deepEqual([avocado.unit, avocado.stores[0].perUnit], ['each', 1]);

  await call(a, 'PATCH', '/api/me', { units: 'metric' });
  const metric = (await call(a, 'GET', `${b}/shopping/spending`)).body.unitPrices.find((u: { name: string }) => u.name === 'chicken');
  assert.deepEqual([metric.unit, metric.stores[0].perUnit], ['kg', 6.59]);
});
