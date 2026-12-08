import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.ts';
import { useApp, useLoad } from '../state.tsx';
import { Modal, useDialogs } from './Dialog.tsx';
import { Icon } from './Icon.tsx';
import { dollars } from './Spending.tsx';
import { t } from '../i18n.ts';

export interface KrogerStatus { available: boolean; connected: boolean; by: string | null; storeSet: boolean; lastSent: string | null; error: string | null }

interface Choice { upc: string; name: string; brand: string | null; size: string | null; price: number | null; salePrice: number | null; image: string | null; url: string; pickup: boolean | null; delivery: boolean | null }
interface Match { id: string; name: string; quantity: number; pick: string | null; choices: Choice[]; error: string | null }
interface Row { send: boolean; upc: string | null; quantity: number }

/** What happened on the way back from Kroger. */
function resultText(result: string): string {
  if (result === 'connected') return t('Kroger is connected. Send a list from Shopping → List options.');
  if (result === 'cancelled') return t('Kroger was not connected.');
  if (result === 'expired') return t('That took too long. Try connecting again.');
  return t("Kroger couldn't be connected. Try again.");
}

/** Settings → Connections: connect a Kroger account so shopping lists can go to its cart. */
export function KrogerConnect({ isManager }: { isManager: boolean }) {
  const { base, toast } = useApp();
  const dialogs = useDialogs();
  const [status, reload] = useLoad<KrogerStatus>(`${base}/kroger`);
  const [params, setParams] = useSearchParams();

  useEffect(() => {
    const result = params.get('kroger');
    if (!result) return;
    toast(resultText(result));
    params.delete('kroger');
    setParams(params, { replace: true });
    void reload();
  }, [params, setParams, toast, reload]);

  if (!status?.available) return null;
  if (!status.connected) {
    return (
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>{t('Connect a Kroger account to send your shopping list to its cart for pickup or delivery. It can only add to the cart: you still check out on Kroger.')}</p>
        {isManager
          ? <div><a className="btn" href={`${base}/kroger/connect`}>{t('Connect Kroger')}</a></div>
          : <p className="small muted" style={{ margin: 0 }}>{t('A home manager can connect it.')}</p>}
      </div>
    );
  }
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        ✅ {t('Kroger cart connected')}{status.by ? ` (${status.by})` : ''}.{' '}
        {!status.storeSet && <span className="small muted">{t('Pick your Kroger store above so items can be matched.')}</span>}
      </p>
      {status.error && <p className="small" role="alert" style={{ margin: 0, color: 'var(--danger)' }}>{status.error}</p>}
      {isManager && (
        <div className="row">
          <a className="btn" href={`${base}/kroger/connect`}>{t('Connect again')}</a>
          <button className="ghost danger" onClick={async () => {
            if (!(await dialogs.confirm(t('Disconnect Kroger? Anything already in the Kroger cart stays there.'), { okLabel: t('Disconnect'), danger: true }))) return;
            await api(`${base}/kroger`, { method: 'DELETE' });
            await reload();
          }}>{t('Disconnect')}</button>
        </div>
      )}
    </div>
  );
}

const MODALITY_KEY = 'nn-kroger-modality';

/** Shopping → List options → Send to Kroger cart: check the matched products, then add them to the cart. */
export function KrogerCartDialog({ listId, onClose }: { listId: string | null; onClose: () => void }) {
  const { base, toast } = useApp();
  const [items, setItems] = useState<Match[] | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modality, setModality] = useState<'PICKUP' | 'DELIVERY'>(() => {
    try { return localStorage.getItem(MODALITY_KEY) === 'DELIVERY' ? 'DELIVERY' : 'PICKUP'; } catch { return 'PICKUP'; }
  });
  useEffect(() => { try { localStorage.setItem(MODALITY_KEY, modality); } catch { /* private mode */ } }, [modality]);

  useEffect(() => {
    let live = true;
    api<{ items: Match[] }>(`${base}/kroger/match`, { body: { listId } })
      .then((r) => {
        if (!live) return;
        setItems(r.items);
        setRows(Object.fromEntries(r.items.map((i) => [i.id, { send: !!i.pick, upc: i.pick, quantity: i.quantity }])));
      })
      .catch((err) => { if (live) setError((err as Error).message); });
    return () => { live = false; };
  }, [base, listId]);

  const set = (id: string, change: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...change } }));
  const chosen = (items ?? []).filter((i) => rows[i.id]?.send && rows[i.id]?.upc);

  async function send() {
    setBusy(true);
    try {
      const r = await api<{ added: number; cartUrl: string }>(`${base}/kroger/cart`, {
        body: { modality, items: chosen.map((i) => ({ upc: rows[i.id].upc, quantity: rows[i.id].quantity, name: i.name })) },
      });
      toast(t('Added {count} items to your Kroger cart', { count: String(r.added) }));
      window.open(r.cartUrl, '_blank', 'noopener');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <Modal label={t('Send to Kroger cart')} onClose={onClose} className="kroger-cart">
      <h2>{t('Send to Kroger cart')}</h2>
      <div className="chips">
        <button aria-pressed={modality === 'PICKUP'} className={`chip${modality === 'PICKUP' ? ' on' : ''}`} onClick={() => setModality('PICKUP')}>{t('Pickup')}</button>
        <button aria-pressed={modality === 'DELIVERY'} className={`chip${modality === 'DELIVERY' ? ' on' : ''}`} onClick={() => setModality('DELIVERY')}>{t('Delivery')}</button>
      </div>
      {error && <p className="small" role="alert" style={{ margin: 0, color: 'var(--danger)' }}>{error}</p>}
      {!items && !error && <p className="muted">{t('Finding your items at Kroger…')}</p>}
      {items && !items.length && <p className="muted">{t('Nothing left to buy on this list.')}</p>}
      {items && items.length > 0 && (
        <div className="list">
          {items.map((i) => {
            const row = rows[i.id];
            const pick = i.choices.find((c) => c.upc === row?.upc) ?? null;
            return (
              <div key={i.id} className="list-item" style={{ alignItems: 'flex-start', gap: 10 }}>
                <input type="checkbox" checked={!!row?.send} disabled={!i.choices.length} onChange={(e) => set(i.id, { send: e.target.checked })}
                  aria-label={t('Send {item}', { item: i.name })} style={{ width: 22, minHeight: 22, marginTop: 6 }} />
                {pick?.image ? <img src={pick.image} alt="" width={44} height={44} style={{ objectFit: 'contain', borderRadius: 'var(--radius-sm, 6px)' }} /> : <span style={{ width: 44 }} />}
                <div className="stack" style={{ flex: 1, gap: 4, minWidth: 0 }}>
                  <strong>{i.name}</strong>
                  {i.choices.length ? (
                    <select value={row?.upc ?? ''} onChange={(e) => set(i.id, { upc: e.target.value, send: true })} aria-label={t('Kroger product for {item}', { item: i.name })}>
                      {i.choices.map((c) => (
                        <option key={c.upc} value={c.upc}>
                          {c.name}{c.size ? ` · ${c.size}` : ''}{c.price != null ? ` · ${dollars(c.salePrice ?? c.price)}` : ''}
                        </option>
                      ))}
                    </select>
                  ) : <span className="small muted">{i.error ? t("Couldn't search Kroger for this one") : t('No match at your Kroger store')}</span>}
                  {pick && modality === 'DELIVERY' && pick.delivery === false && <span className="small muted">{t('Not offered for delivery at this store')}</span>}
                  {pick && modality === 'PICKUP' && pick.pickup === false && <span className="small muted">{t('Not offered for pickup at this store')}</span>}
                </div>
                {i.choices.length > 0 && (
                  <input type="number" min={1} max={99} value={row?.quantity ?? 1} inputMode="numeric" style={{ width: 64 }}
                    aria-label={t('How many {item}', { item: i.name })}
                    onChange={(e) => set(i.id, { quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })} />
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>{t('Items are added to what’s already in your Kroger cart. Check out on Kroger when you’re ready.')}</p>
      <div className="row">
        <span className="spacer" />
        <button onClick={onClose}>{t('Cancel')}</button>
        <button className="primary" disabled={busy || !chosen.length} onClick={send}>
          <Icon name="shopping" /> {busy ? t('Sending…') : t('Add {count} to cart', { count: String(chosen.length) })}
        </button>
      </div>
    </Modal>
  );
}
