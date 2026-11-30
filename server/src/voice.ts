// Turns what someone said to Siri, Google or Home Assistant ("add milk and eggs to the Costco list") into the
// items to add and the list they're for. Kept free of the database so it's easy to test.

/** Foods that have "and" in their name, so "mac and cheese" stays one item instead of two. */
const PAIRS = [
  'mac and cheese', 'macaroni and cheese', 'salt and pepper', 'salt and vinegar', 'half and half', 'peanut butter and jelly',
  'sweet and sour', 'fish and chips', 'chips and salsa', 'pork and beans', 'franks and beans', 'oil and vinegar',
  'cookies and cream', 'chicken and rice', 'rice and beans', 'beans and rice', 'surf and turf', 'bread and butter',
  'cheese and crackers', 'ham and cheese', 'sour cream and onion', 'biscuits and gravy', 'pb and j',
];

/** Words that only mean "the usual list". */
const MAIN_WORDS = new Set(['', 'shopping', 'grocery', 'groceries', 'main', 'kitchen', 'nighttime ninja', 'ninja']);

export type VoiceRequest = { items: string[]; list: string | null };

/**
 * Pulls the items and the list name out of a spoken sentence. Handles "add milk", "add milk to the list",
 * "put eggs on my Costco list", "we're out of butter", and lists of things joined by commas or "and".
 * list is null when no particular list was named (Main).
 */
export function parseVoice(said: string, listNames: readonly string[] = []): VoiceRequest {
  let s = said.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').trim();
  s = s.replace(/^(?:hey |ok |okay )?(?:siri|google|nabu|jarvis)[, ]+/i, '');
  s = s.replace(/^(?:please |can you |could you |would you )+/i, '');
  s = s.replace(/^(?:add|put|get|buy|pick up|we need|i need|we're out of|we are out of|were out of|i'm out of|i am out of|out of)\s+/i, '');
  s = s.replace(/[, ]+please$/i, '');
  if (/^(?:add|put|get|buy|add to(?: the)? list)$/i.test(s)) s = '';

  let list: string | null = null;
  const m = s.match(/^(.*?)\s+(?:to|on|onto|in|into|for)\s+(?:the|my|our)?\s*(.*?)\s*\blist$/i);
  if (m) {
    s = m[1];
    const name = m[2].trim().replace(/\s+(?:shopping|grocery)$/i, '').trim();
    list = MAIN_WORDS.has(name.toLowerCase()) ? null : name;
  } else {
    // "add milk to Costco", without saying "list": only when Costco really is one of the lists.
    const n = s.match(/^(.*?)\s+(?:to|on|onto)\s+(?:the|my|our)?\s*(.+)$/i);
    if (n && listNames.some((l) => l.toLowerCase() === n[2].toLowerCase())) {
      s = n[1];
      list = n[2];
    }
  }
  return { items: splitItems(s), list };
}

/** Splits "milk, eggs and bread" into three, keeping "mac and cheese" whole. */
export function splitItems(s: string): string[] {
  let t = s;
  const kept: string[] = [];
  for (const pair of PAIRS) {
    t = t.replace(new RegExp(`\\b${pair.replace(/ /g, '\\s+')}\\b`, 'gi'), (hit) => {
      kept.push(hit);
      return `\uE000${kept.length - 1}\uE000`;
    });
  }
  return t
    .split(/\s*(?:,|;|\s&\s|\band also\b|\band\b|\bplus\b)\s*/i)
    .map((p) => p.replace(/\uE000(\d+)\uE000/g, (_, i) => kept[Number(i)]).replace(/^(?:some|a few|a|an)\s+/i, '').trim())
    .filter(Boolean)
    .slice(0, 30);
}

/** The list a spoken name means: an exact match, else one that starts with it ("Costco" for "Costco run"). */
export function matchList<T extends { name: string }>(lists: readonly T[], spoken: string): T | null {
  const want = spoken.toLowerCase().replace(/^the\s+/, '').trim();
  return lists.find((l) => l.name.toLowerCase() === want)
    ?? lists.find((l) => l.name.toLowerCase().startsWith(want) || want.startsWith(`${l.name.toLowerCase()} `))
    ?? null;
}

/** "milk", "milk and eggs", "milk, eggs and bread": names joined the way you'd say them. */
export function sayList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
