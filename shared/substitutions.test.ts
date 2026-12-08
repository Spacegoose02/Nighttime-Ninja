import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapsFor, swapsInStock } from './substitutions.ts';

test('the swap table knows common ingredients, by more specific names too', () => {
  assert.match(swapsFor('buttermilk')[0].how, /lemon juice/);
  assert.match(swapsFor('low-fat buttermilk')[0].how, /lemon juice/);
  assert.ok(swapsFor('large eggs').length);
  assert.ok(swapsFor('light brown sugar').length);
  assert.ok(swapsFor('Chicken stock').length);
});

test('different foods that share a word do not get the wrong swaps', () => {
  assert.deepEqual(swapsFor('peanut butter'), []);
  assert.deepEqual(swapsFor('garlic powder'), []);
  assert.deepEqual(swapsFor('coconut milk'), []);
  assert.deepEqual(swapsFor('dragon fruit'), []);
  // Green onion gets its own swaps, not onion powder.
  assert.ok(swapsFor('green onions').every((s) => !/onion powder/.test(s.how)));
});

test('a swap never uses the ingredient it replaces', () => {
  for (const s of swapsFor('canola oil')) for (const alts of s.uses) assert.ok(!alts.includes('canola oil'));
});

test('swaps you can make from the pantry come first, and say what is missing otherwise', () => {
  const pantry = new Set(['plain yogurt', 'milk']);
  const swaps = swapsInStock('buttermilk', (n) => pantry.has(n));
  assert.equal(swaps[0].ready, true);
  assert.match(swaps[0].how, /yogurt/);
  assert.equal(swaps[1].ready, false);
  assert.deepEqual(swaps[1].short, ['lemon juice']);
});
