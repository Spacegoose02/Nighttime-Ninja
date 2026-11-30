import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nn-nutrition-test-'));

const { openMemoryDb } = await import('./db.ts');
const { fromOff, fromUsda, gramsFor, lookupIngredients, pickBest, RateLimited, searchTerm } = await import('./nutrition.ts');

// Trimmed from real FoodData Central search results (SR Legacy).
const usda = (fdcId: number, description: string, per100: Record<string, number>, measures: [string, number][] = []) => ({
  fdcId, description, dataType: 'SR Legacy',
  foodNutrients: Object.entries(per100).map(([nutrientNumber, value]) => ({ nutrientNumber, value, unitName: nutrientNumber === '208' ? 'KCAL' : nutrientNumber === '307' ? 'MG' : 'G' })),
  foodMeasures: measures.map(([disseminationText, gramWeight]) => ({ disseminationText, gramWeight })),
});
const FLOUR = usda(168894, 'Wheat flour, white, all-purpose, enriched, bleached', { 208: 364, 203: 10.3, 205: 76.3, 204: 0.98, 291: 2.7, 269: 0.27, 307: 2 }, [['1 cup', 125]]);
const EGG = usda(171287, 'Egg, whole, raw, fresh', { 208: 143, 203: 12.6, 205: 0.72, 204: 9.51, 291: 0, 269: 0.37, 307: 142 }, [['1 large', 50], ['1 medium', 44], ['1 cup (4.86 large eggs)', 243]]);
const EGG_DISH = usda(172185, 'Egg, whole, cooked, scrambled', { 208: 149 });
const GARLIC = usda(169230, 'Garlic, raw', { 208: 149, 203: 6.4, 205: 33 }, [['1 cup', 136], ['1 clove', 3]]);
const MILK = usda(171265, 'Milk, whole, 3.25% milkfat, with added vitamin D', { 208: 61, 203: 3.15, 205: 4.8, 204: 3.25, 307: 43 }, [['1 cup', 244]]);

test('reads USDA and Open Food Facts foods per 100 g', () => {
  const egg = fromUsda(EGG)!;
  assert.equal(egg.per100g.calories, 143);
  assert.equal(egg.per100g.sodiumMg, 142);
  assert.deepEqual(egg.portions[0], { label: '1 large', grams: 50 });
  // Foundation foods list energy under the Atwater number instead of 208.
  assert.equal(fromUsda(usda(1, 'Kale, raw', { 958: 35 }))!.per100g.calories, 35);
  assert.equal(fromUsda(usda(2, 'No energy', { 203: 1 })), null);

  const off = fromOff({ code: '123', product_name: 'Crunchy Granola', serving_quantity: 45, nutriments: { 'energy-kcal_100g': 471, proteins_100g: 10, sodium_100g: 0.2 } })!;
  assert.equal(off.per100g.sodiumMg, 200);
  assert.deepEqual(off.portions, [{ label: '1 serving', grams: 45 }]);
});

test('searches for the food, not how it is cut', () => {
  assert.equal(searchTerm('large eggs, beaten'), 'egg');
  assert.equal(searchTerm('Garlic cloves (minced)'), 'garlic clove');
  assert.equal(searchTerm('all-purpose flour'), 'all purpose flour');
  assert.equal(pickBest('egg', [EGG_DISH, EGG].map((f) => fromUsda(f)!))?.description, 'Egg, whole, raw, fresh');
  assert.equal(pickBest('salmon', [fromUsda(FLOUR)!]), null, 'nothing alike is no match');
});

test('weighs ingredient lines in grams', () => {
  const flour = fromUsda(FLOUR)!;
  const egg = fromUsda(EGG)!;
  const garlic = fromUsda(GARLIC)!;
  assert.equal(gramsFor({ name: 'flour', quantity: 2, unit: 'cups' }, flour), 250, "USDA's own cup weight");
  assert.equal(Math.round(gramsFor({ name: 'flour', quantity: 2, unit: 'tbsp' }, flour)!), 16, 'scaled from the cup');
  assert.equal(gramsFor({ name: 'flour', quantity: 500, unit: 'g' }, flour), 500);
  assert.equal(Math.round(gramsFor({ name: 'flour', quantity: 1, unit: 'lb' }, flour)!), 454);
  assert.equal(gramsFor({ name: 'eggs', quantity: 2, unit: null }, egg), 88, 'a medium egg when no size is given');
  assert.equal(gramsFor({ name: 'eggs', quantity: 1, unit: 'dozen' }, egg), 528);
  assert.equal(gramsFor({ name: 'garlic', quantity: 3, unit: 'cloves' }, garlic), 9);
  assert.equal(gramsFor({ name: 'garlic', quantity: 1, unit: 'can' }, garlic), null, "no can size, so don't guess");
  assert.equal(gramsFor({ name: 'salt', quantity: null, unit: null }, flour), null);
  // No volume portion: falls back to a known density, then to water for liquids.
  const bare = { ...flour, portions: [] };
  assert.equal(Math.round(gramsFor({ name: 'sugar', quantity: 1, unit: 'cup' }, bare)!), 200);
  assert.equal(Math.round(gramsFor({ name: 'chicken broth', quantity: 1, unit: 'l' }, bare)!), 1014);
  assert.equal(gramsFor({ name: 'mystery', quantity: 1, unit: 'cup' }, bare), null);
});

test('adds up a recipe, caches lookups, and reports what it could not count', async () => {
  const db = openMemoryDb();
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const q = new URL(url).searchParams;
    const term = q.get('query') ?? q.get('search_terms');
    if (url.includes('openfoodfacts') || url.includes('search.pl')) return { products: [] };
    return { foods: { egg: [EGG_DISH, EGG], 'all purpose flour': [FLOUR], milk: [MILK] }[term!] ?? [] };
  };
  const ingredients = [
    { name: 'all-purpose flour', quantity: 1, unit: 'cup' },
    { name: 'eggs', quantity: 2, unit: null },
    { name: 'whole milk', quantity: 1, unit: 'cup' },
    { name: 'dragonfruit powder', quantity: 1, unit: 'tbsp' },
    { name: 'salt', quantity: null, unit: null },
    { name: 'sprinkles', quantity: 1, unit: 'tbsp', optional: true },
  ];
  const r = await lookupIngredients(db, ingredients, get);
  assert.deepEqual(r.counted.map((c) => [c.ingredient, c.grams]), [['all-purpose flour', 125], ['eggs', 88], ['whole milk', 244]]);
  assert.equal(Math.round(r.total.calories), Math.round(364 * 1.25 + 143 * 0.88 + 61 * 2.44));
  assert.deepEqual(r.missing.map((i) => i.name), ['dragonfruit powder']);
  assert.deepEqual(r.skipped, ['salt']);
  assert.ok(asked.some((u) => u.includes('api_key=DEMO_KEY')));

  const before = asked.length;
  await lookupIngredients(db, ingredients, get);
  assert.equal(asked.length, before, 'second time comes from the cache, misses included');

  // When USDA says the hour's lookups are used up, stop asking and say so.
  let calls = 0;
  const limited = await lookupIngredients(db, [{ name: 'butter', quantity: 1, unit: 'tbsp' }, { name: 'sugar', quantity: 1, unit: 'cup' }], async () => { calls++; throw new RateLimited(); });
  assert.equal(limited.unavailable, 'rate-limit');
  assert.equal(limited.missing.length, 2);
  assert.equal(calls, 1);
});
