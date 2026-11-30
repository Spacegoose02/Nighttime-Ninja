// Recipes shared from a phone's Share menu.
// The installed app is a share target (see web/public/manifest.webmanifest): the phone opens
// /recipes/import?title=…&text=…&url=… and the import page picks the recipe up from there.

export interface SharedRecipe {
  /** The recipe page's link, when there was one. */
  url?: string;
  /** Recipe text to read, when there was no link. */
  text?: string;
}

const KEY = 'nn-shared-recipe';
const LINK = /https?:\/\/[^\s<>"']+/i;

/** The first web link in some text, without trailing punctuation from the sentence around it. */
export function findLink(text: string): string | undefined {
  const m = text.match(LINK);
  return m ? m[0].replace(/[).,;:!?\]}'"]+$/, '') : undefined;
}

/**
 * What was shared, from the import page's query string. Apps disagree on where they put the link:
 * some use url, many put it in text ("Check out this recipe! https://…"), a few in title.
 */
export function readShare(search: string): SharedRecipe | null {
  const p = new URLSearchParams(search);
  const url = p.get('url')?.trim() ?? '';
  const text = p.get('text')?.trim() ?? '';
  const title = p.get('title')?.trim() ?? '';
  if (!url && !text && !title) return null;
  const link = findLink(url) ?? findLink(text) ?? findLink(title);
  if (link) return { url: link };
  const body = [title, text].filter(Boolean).join('\n\n');
  return body ? { text: body } : null;
}

/**
 * Keeps a share safe while someone signs in first, since signing in (and Google or SSO sign-in
 * especially) lands back on the home page and loses the address the phone opened.
 */
export function rememberShare(pathname: string, search: string): void {
  if (pathname !== '/recipes/import') return;
  const share = readShare(search);
  if (!share) return;
  try { sessionStorage.setItem(KEY, JSON.stringify(share)); } catch { /* private mode: nothing to keep it in */ }
}

/** A share kept from before sign-in, removed as it's read so it's only used once. */
export function takeRememberedShare(): SharedRecipe | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as SharedRecipe;
    return typeof v.url === 'string' || typeof v.text === 'string' ? v : null;
  } catch { return null; }
}

export function hasRememberedShare(): boolean {
  try { return sessionStorage.getItem(KEY) !== null; } catch { return false; }
}
