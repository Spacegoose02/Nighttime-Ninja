import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convert, formatQuantity, parseQuantity, toUS, celsiusToFahrenheitText, normalizeUnit } from './units.ts';
import { parseIngredient, importAny, matchKey, parseDuration } from './recipe.ts';

test('parses quantities', () => {
  assert.equal(parseQuantity('1 1/2 cups').quantity, 1.5);
  assert.equal(parseQuantity('½ tsp').quantity, 0.5);
  assert.equal(parseQuantity('2½ cups').quantity, 2.5);
  assert.equal(parseQuantity('1-2 cloves').quantity, 2);
  assert.equal(parseQuantity('salt').quantity, null);
});

test('normalizes units', () => {
  assert.equal(normalizeUnit('Tbsp'), 'tbsp');
  assert.equal(normalizeUnit('T'), 'tbsp');
  assert.equal(normalizeUnit('t'), 'tsp');
  assert.equal(normalizeUnit('grams'), 'g');
  assert.equal(normalizeUnit('Cloves'), 'clove');
});

test('converts units', () => {
  assert.equal(convert(3, 'tsp', 'tbsp')?.toFixed(2), '1.00');
  assert.equal(convert(1, 'lb', 'oz')?.toFixed(1), '16.0');
  assert.equal(convert(1, 'cup', 'g'), null);
});

test('converts metric to US', () => {
  assert.deepEqual(toUS(500, 'g'), { quantity: 1.1, unit: 'lb' });
  assert.deepEqual(toUS(250, 'ml'), { quantity: 1.06, unit: 'cup' });
  assert.deepEqual(toUS(5, 'ml'), { quantity: 1.01, unit: 'tsp' });
  assert.equal(celsiusToFahrenheitText('Bake at 180°C for 20 min'), 'Bake at 355°F for 20 min');
});

test('formats quantities', () => {
  assert.equal(formatQuantity(1.5), '1 1/2');
  assert.equal(formatQuantity(0.333), '1/3');
  assert.equal(formatQuantity(2), '2');
});

test('parses ingredient lines', () => {
  assert.deepEqual(parseIngredient('1 1/2 cups all-purpose flour, sifted'), {
    name: 'all-purpose flour', quantity: 1.5, unit: 'cup', note: 'sifted', optional: false,
  });
  assert.deepEqual(parseIngredient('2 (14 oz) cans diced tomatoes'), {
    name: 'diced tomatoes', quantity: 2, unit: 'can', note: '14 oz', optional: false,
  });
  assert.equal(parseIngredient('3 eggs').name, 'eggs');
  assert.equal(parseIngredient('Salt to taste').quantity, null);
});

test('matches names loosely', () => {
  assert.equal(matchKey('Fresh Tomatoes'), matchKey('tomato'));
  assert.equal(matchKey('Cherries'), 'cherry');
});

test('parses durations', () => {
  assert.equal(parseDuration('PT1H30M'), 90);
  assert.equal(parseDuration('45 minutes'), 45);
});

test('imports JSON-LD from html', () => {
  const html = `<html><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Recipe","name":"Pancakes","recipeYield":"4 servings","recipeIngredient":["1 cup flour","2 eggs"],"recipeInstructions":[{"@type":"HowToStep","text":"Mix."},{"@type":"HowToStep","text":"Cook."}],"prepTime":"PT10M"}]}</script></html>`;
  const [r] = importAny(html);
  assert.equal(r.title, 'Pancakes');
  assert.equal(r.servings, 4);
  assert.equal(r.ingredients.length, 2);
  assert.deepEqual(r.instructions, ['Mix.', 'Cook.']);
});

test('imports plain text', () => {
  const [r] = importAny('Toast\nServes 2\nIngredients\n2 slices bread\n1 tbsp butter\nInstructions\n1. Toast bread.\n2. Butter it.');
  assert.equal(r.title, 'Toast');
  assert.equal(r.servings, 2);
  assert.equal(r.ingredients[1].unit, 'tbsp');
  assert.deepEqual(r.instructions, ['Toast bread.', 'Butter it.']);
});

test('imports KitchenOwl recipes', () => {
  const [r] = importAny(JSON.stringify({ recipes: [{ name: 'Chili', yields: 6, time: 60, description: 'Hearty.\n1. Brown beef\n2. Simmer', items: [{ name: 'ground beef', description: '1 lb' }, { name: 'beans', description: '', optional: true }], tags: [{ name: 'Dinner' }] }] }));
  assert.equal(r.title, 'Chili');
  assert.equal(r.ingredients[0].quantity, 1);
  assert.equal(r.ingredients[0].unit, 'lb');
  assert.equal(r.ingredients[1].optional, true);
  assert.deepEqual(r.instructions, ['Brown beef', 'Simmer']);
  assert.deepEqual(r.tags, ['dinner']);
});

test('matches recipe ingredients to pantry items loosely', async () => {
  const { ingredientMatches, ingredientAlternatives } = await import('./recipe.ts');
  assert.deepEqual(ingredientAlternatives('cheddar or Monterey Jack cheese'), ['cheddar cheese', 'Monterey Jack cheese']);
  const yes: [string, string][] = [
    ['cheddar or Monterey Jack cheese', 'Extra Sharp Cheddar Cheese'],
    ['cheddar or Monterey Jack cheese', 'Monterey Jack'],
    ['shredded cheddar cheese', 'Sharp Cheddar'],
    ['boneless skinless chicken thighs', 'Chicken Thighs'],
    ['chicken thighs', 'chicken'],
    ['unsalted butter, softened', 'Butter'],
    ['kosher salt', 'Salt'],
    ['large eggs', 'Eggs'],
    ['fresh basil leaves', 'Basil'],
    ['chicken stock', 'Chicken Broth'],
    ['low sodium chicken broth', 'Chicken Broth'],
    ['green onions', 'Green Onion'],
    ['garlic powder', 'Garlic Powder'],
    ['extra virgin olive oil', 'Olive Oil'],
  ];
  const no: [string, string][] = [
    ['butter', 'Peanut Butter'],
    ['cheddar cheese', 'Mozzarella Cheese'],
    ['chicken thighs', 'Chicken Breast'],
    ['black pepper', 'Red Pepper Flakes'],
    ['cheese', 'Cheddar Cheese'],
    ['chicken broth', 'Chicken'],
    ['chicken', 'Chicken Broth'],
    ['heavy cream', 'Cream Cheese'],
    ['garlic powder', 'Garlic'],
    ['garlic', 'Garlic Powder'],
    ['green onions', 'Onion'],
    ['apple juice', 'Apples'],
    ['tomato paste', 'Tomatoes'],
    ['brown sugar', 'Sugar'],
  ];
  for (const [want, have] of yes) assert.ok(ingredientMatches(want, have), `${want} should match ${have}`);
  for (const [want, have] of no) assert.ok(!ingredientMatches(want, have), `${want} should not match ${have}`);
});

test('bar measures', async () => {
  const { toFlOz, barConvert, batchDrink, bottlesOf750 } = await import('./bar.ts');
  assert.equal(toFlOz(1.5, 'oz'), 1.5, 'a bare oz in a drink is fluid ounces');
  assert.equal(toFlOz(2, 'shots'), 3);
  assert.equal(barConvert(1, 'oz', 'ml')?.toFixed(1), '29.6');
  assert.equal(barConvert(1, 'bottle', 'fl oz')?.toFixed(1), '25.4');
  assert.equal(toFlOz(2, 'lb'), null);
  const b = batchDrink([{ name: 'rum', quantity: 1.5, unit: 'oz' }, { name: 'lime', quantity: 0.5, unit: 'oz' }, { name: 'mint', quantity: null, unit: null }], 10);
  assert.equal(b.lines[0].quantity, 15);
  assert.equal(b.totalFlOz, 20);
  assert.equal(bottlesOf750(25.36), 1);
  assert.equal(bottlesOf750(26), 2);
});

test('liquor lands in the bar, not produce', async () => {
  const { guessItem } = await import('./catalog.ts');
  for (const n of ['Peachtree', 'Cruzan coconut rum', 'Parrot Bay pink lemonade Smirnoff', 'Blue Curaçao', 'triple sec', 'sweet n sour', 'Pinnacle whipped vodka', 'Espolòn tequila']) {
    assert.equal(guessItem(n).category, 'Bar', n);
  }
  assert.equal(guessItem('pineapple juice').category, 'Beverages');
  assert.equal(guessItem('berry punch').category, 'Beverages');
  assert.equal(guessItem('ginger ale').category, 'Beverages');
  assert.equal(guessItem('red wine vinegar').category, 'Pantry');
  assert.equal(guessItem('ginger').category, 'Produce');
  assert.equal(guessItem('limes').category, 'Produce');
});

test('converts cups to pounds for pantry staples', async () => {
  const { convertFor } = await import('./units.ts');
  assert.equal(convertFor(2, 'cup', 'lb', 'all-purpose flour')?.toFixed(2), '0.53');
  assert.equal(convertFor(1, 'lb', 'cup', 'sugar')?.toFixed(2), '2.27');
  assert.equal(convertFor(1, 'cup', 'lb', 'unsalted butter')?.toFixed(2), '0.50', 'butter, not salt');
  assert.equal(convertFor(1, 'cup', 'g', 'rice vinegar')?.toFixed(0), '240', 'vinegar, not rice');
  assert.equal(convertFor(3, 'tsp', 'tbsp', 'anything')?.toFixed(2), '1.00');
  assert.equal(convertFor(1, 'cup', 'lb', 'mystery powder'), null);
});

test('converts through item sizes', async () => {
  const { convertFor, sizeInText, typicalSizes } = await import('./units.ts');
  // Typical sizes: an onion is about a cup chopped, garlic heads hold cloves, sticks of butter are half a cup.
  assert.equal(convertFor(0.5, 'cup', null, 'chopped onion'), 0.5);
  assert.equal(convertFor(1, null, 'cup', 'medium onion'), 1);
  assert.equal(convertFor(1, 'cup', null, 'onion powder'), null, 'not for onion powder');
  assert.equal(convertFor(5, 'clove', 'head', 'garlic'), 0.5);
  assert.equal(convertFor(1, 'tsp', 'head', 'garlic')?.toFixed(2), '0.10', 'two steps: tsp to clove to head');
  assert.equal(convertFor(1, 'stick', 'lb', 'unsalted butter')?.toFixed(2), '0.25', 'stick to cup, then cup to pound');
  assert.equal(convertFor(30, 'oz', 'can', 'black beans'), 2);
  assert.equal(convertFor(1, 'can', 'oz', 'tomato paste'), 6);
  assert.equal(convertFor(1, 'cup', null, 'mystery'), null);
  // A size given for the item wins over the typical one.
  assert.equal(convertFor(1, 'can', 'oz', 'black beans', [{ per: 'can', quantity: 29, unit: 'oz' }]), 29);
  assert.equal(convertFor(1, 'cup', 'jar', 'salsa', [{ per: 'jar', quantity: 2, unit: 'cup' }]), 0.5);
  assert.equal(convertFor(1, 'tin', 'g', 'tomatoes', [{ per: 'can', quantity: 400, unit: 'g' }]), 400, 'tin is a can');
  // Sizes written in a recipe line.
  assert.deepEqual(sizeInText('15 oz', 'can'), { per: 'can', quantity: 15, unit: 'oz' });
  assert.deepEqual(sizeInText('14.5-ounce', 'cans'), { per: 'cans', quantity: 14.5, unit: 'oz' });
  assert.deepEqual(sizeInText('13.5 fl oz', 'can'), { per: 'can', quantity: 13.5, unit: 'fl oz' });
  assert.equal(sizeInText('15 oz', 'cup'), null, 'only for counted units');
  assert.equal(sizeInText('drained', 'can'), null);
  assert.deepEqual(typicalSizes('garlic').map((s) => s.per), ['clove', 'head']);
});

test('quick add understands words for amounts', async () => {
  const { parseIngredient } = await import('./recipe.ts');
  assert.deepEqual([parseIngredient('a dozen eggs').name, parseIngredient('a dozen eggs').quantity, parseIngredient('a dozen eggs').unit], ['eggs', 12, null]);
  assert.equal(parseIngredient('2 dozen eggs').quantity, 24);
  assert.deepEqual([parseIngredient('a pinch of salt').quantity, parseIngredient('a pinch of salt').unit, parseIngredient('a pinch of salt').name], [1, 'pinch', 'salt']);
  assert.equal(parseIngredient('an onion').quantity, 1);
  assert.equal(parseIngredient('A1 steak sauce').name, 'A1 steak sauce');
  assert.equal(parseIngredient('apples').name, 'apples');
});
