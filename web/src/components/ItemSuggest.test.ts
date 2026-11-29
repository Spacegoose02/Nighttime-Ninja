import { describe, expect, it } from 'vitest';
import type { PastItem } from '../api.ts';
import { rankPastItems } from './ItemSuggest.tsx';
import { typingName } from '../pages/Shopping.tsx';

const p = (name: string, source: PastItem['source'], timesBought = 0): PastItem => ({ name, source, category: 'Other', unit: null, timesBought });

describe('past item suggestions', () => {
  const list = [p('Almond milk', 'bought', 9), p('Milk', 'gone'), p('Buttermilk', 'pantry'), p('Milk chocolate', 'pantry'), p('Eggs', 'pantry')];
  it('puts the exact name, then names that start with what was typed first, then word starts, then the middle', () => {
    expect(rankPastItems(list, 'milk').map((s) => s.name)).toEqual(['Milk', 'Milk chocolate', 'Almond milk', 'Buttermilk']);
  });
  it('offers nothing for an empty box, and skips what the caller says to', () => {
    expect(rankPastItems(list, '  ')).toEqual([]);
    expect(rankPastItems(list, 'milk', { skip: (n) => n === 'Milk' }).map((s) => s.name)).not.toContain('Milk');
  });
  it('favours what gets bought most among equal matches', () => {
    expect(rankPastItems([p('Bananas', 'bought', 1), p('Bagels', 'bought', 7)], 'ba').map((s) => s.name)).toEqual(['Bagels', 'Bananas']);
  });
});

describe('quick-add typing', () => {
  it('matches only the name of the line being typed', () => {
    expect(typingName('mi')).toEqual({ before: '', name: 'mi' });
    expect(typingName('2 lb chi')).toEqual({ before: '2 lb ', name: 'chi' });
    expect(typingName('eggs, 3 avo')).toEqual({ before: 'eggs, 3 ', name: 'avo' });
    expect(typingName('')).toEqual({ before: '', name: '' });
  });
});
