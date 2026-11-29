// Type-ahead for item names: as you type, it lists what the home has or has had (pantry, bought before,
// deleted pantry items) so a past item is one tap away, with its details ready to fill in.
import { useId, useState, type InputHTMLAttributes } from 'react';
import type { PastItem } from '../api.ts';
import { useApp } from '../state.tsx';
import { amount } from '../format.ts';
import { guessItem } from '../../../shared/catalog.ts';
import { t } from '../i18n.ts';

const SOURCE_RANK = { pantry: 0, bought: 1, gone: 2 } as const;

/** The best few past items for what's typed: an exact name first, then names starting with it, then a word starting with it, then anywhere. */
export function rankPastItems(list: readonly PastItem[], query: string, opts: { skip?: (name: string) => boolean; limit?: number } = {}): PastItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { s: PastItem; score: number }[] = [];
  for (const s of list) {
    const name = s.name.toLowerCase();
    const at = name.indexOf(q);
    if (at < 0 || opts.skip?.(s.name)) continue;
    const score = name === q ? -1 : at === 0 ? 0 : /\W/.test(name[at - 1]) ? 1 : 2;
    scored.push({ s, score });
  }
  scored.sort((a, b) => a.score - b.score || SOURCE_RANK[a.s.source] - SOURCE_RANK[b.s.source]
    || b.s.timesBought - a.s.timesBought || a.s.name.length - b.s.name.length || a.s.name.localeCompare(b.s.name));
  return scored.slice(0, opts.limit ?? 8).map((x) => x.s);
}

function detail(s: PastItem, units: 'us' | 'metric' | 'original' | undefined): string {
  if (s.source === 'pantry') {
    const where = s.location ? ` · ${s.location}` : '';
    return (s.quantity ? t('In the pantry: {amount}', { amount: amount(s.quantity, s.unit, units) }) : t('Out of stock')) + where;
  }
  if (s.source === 'bought') return t('Bought {n}× before', { n: s.timesBought });
  return t('Had it before');
}

/**
 * A text input with a dropdown of matching past items. `query` is the part of the text to match on
 * (the whole value unless given), and `onPick` is called with the chosen item.
 */
export function ItemSuggest({ value, onChange, onPick, items, query, skip, inputProps }: {
  value: string; onChange: (v: string) => void; onPick: (s: PastItem) => void; items: readonly PastItem[] | null;
  query?: string; skip?: (name: string) => boolean; inputProps?: InputHTMLAttributes<HTMLInputElement>;
}) {
  const { me } = useApp();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const matches = open && items ? rankPastItems(items, query ?? value, { skip }) : [];
  // Nothing to offer when the only match is exactly what's typed and it isn't a pantry item to open.
  const q = (query ?? value).trim().toLowerCase();
  const shown = matches.length === 1 && matches[0].name.toLowerCase() === q && matches[0].source !== 'pantry' ? [] : matches;
  const pick = (s: PastItem) => { setOpen(false); setAt(-1); onPick(s); };
  return (
    <span className="suggest">
      <input
        {...inputProps}
        value={value}
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={at >= 0 && shown[at] ? `${id}-${at}` : undefined}
        autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setAt(-1); }}
        onFocus={(e) => { setOpen(true); inputProps?.onFocus?.(e); }}
        onBlur={(e) => { setOpen(false); inputProps?.onBlur?.(e); }}
        onKeyDown={(e) => {
          if (shown.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((at + 1) % shown.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt(at <= 0 ? shown.length - 1 : at - 1); return; }
            if (e.key === 'Enter' && at >= 0 && shown[at]) { e.preventDefault(); pick(shown[at]); return; }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
          }
          inputProps?.onKeyDown?.(e);
        }}
      />
      {shown.length > 0 && (
        <span id={`${id}-list`} className="suggest-list" role="listbox" aria-label={t('Items you have or had')}>
          {shown.map((s, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Enter work in the box itself, as a combobox should.
            <span
              key={s.name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              tabIndex={-1}
              className={`command-item${i === at ? ' on' : ''}`}
              // Keep focus in the box so the tap lands before blur closes the list.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
            >
              <span aria-hidden>{s.icon ?? guessItem(s.name).icon}</span>
              <span className="suggest-text">
                <span className="command-label">{s.name}</span>
                <span className="small muted">{detail(s, me?.user.units)}</span>
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
