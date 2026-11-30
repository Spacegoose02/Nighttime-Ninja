import { beforeEach, describe, expect, it } from 'vitest';
import { findLink, hasRememberedShare, readShare, rememberShare, takeRememberedShare } from './share.ts';

const q = (p: Record<string, string>) => `?${new URLSearchParams(p)}`;

describe('readShare', () => {
  it('uses the url field when the sharing app fills it in', () => {
    expect(readShare(q({ title: 'Pancakes', url: 'https://example.com/pancakes' }))).toEqual({ url: 'https://example.com/pancakes' });
  });

  it('finds the link inside the text, where most Android apps put it', () => {
    expect(readShare(q({ text: 'Check out this recipe! https://example.com/r/123?ref=share' }))).toEqual({ url: 'https://example.com/r/123?ref=share' });
  });

  it('finds a link in the title as a last resort', () => {
    expect(readShare(q({ title: 'https://example.com/soup' }))).toEqual({ url: 'https://example.com/soup' });
  });

  it('keeps plain recipe text when nothing in it is a link', () => {
    expect(readShare(q({ title: 'Toast', text: 'Ingredients\n1 slice bread' }))).toEqual({ text: 'Toast\n\nIngredients\n1 slice bread' });
  });

  it('ignores an ordinary visit to the import page', () => {
    expect(readShare('')).toBeNull();
    expect(readShare(q({ text: '   ' }))).toBeNull();
  });
});

describe('findLink', () => {
  it('leaves off punctuation from the sentence around the link', () => {
    expect(findLink('Try this (https://example.com/stew).')).toBe('https://example.com/stew');
    expect(findLink('"https://example.com/a"')).toBe('https://example.com/a');
  });

  it('ignores text that is not a web link', () => {
    expect(findLink('ftp://example.com/x and example.com')).toBeUndefined();
  });
});

describe('remembering a share through sign-in', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps a share sent to the import page and hands it over once', () => {
    rememberShare('/recipes/import', q({ text: 'Look https://example.com/pie' }));
    expect(hasRememberedShare()).toBe(true);
    expect(takeRememberedShare()).toEqual({ url: 'https://example.com/pie' });
    expect(takeRememberedShare()).toBeNull();
    expect(hasRememberedShare()).toBe(false);
  });

  it('ignores other pages and plain visits', () => {
    rememberShare('/', q({ url: 'https://example.com/pie' }));
    rememberShare('/recipes/import', '');
    expect(hasRememberedShare()).toBe(false);
  });
});
