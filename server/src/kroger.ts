// Kroger: live prices (deals.ts) and sending the shopping list to a Kroger cart for pickup or delivery.
//
// Prices only need the server's own Kroger app sign-in (client credentials). Putting things in a cart needs a person's
// Kroger account: a home manager connects one once (Settings → Connections → Kroger), and then anyone in the home can
// send a list to that cart. The permission asked for (cart.basic:write) can only add to the cart. It can't see what's
// in it, check out, or see orders, so the person still reviews and pays on kroger.com or in the Kroger app.
//
// Each list item is matched to a product at the home's Kroger store. People can pick a different one, and the pick is
// remembered for that item name next time.
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { cookieOpts, homeCtx } from './auth.ts';
import { config } from './config.ts';
import type { Row } from './db.ts';
import { seal, unseal } from './gcal.ts';
import { body, list, number, oneOf, text } from './schemas.ts';
import { rateLimit } from './security.ts';
import { HttpError, nowIso, randomToken, str } from './util.ts';

const API = 'https://api.kroger.com/v1';
const COOKIE = 'nn_kroger';
const CART_SCOPE = 'cart.basic:write';
const MAX_ITEMS = 50;

// Tests swap in a fake Kroger.
type Http = (url: string, init?: RequestInit) => Promise<Response>;
let http: Http = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15e3) });
export function useKrogerForTests(fake: Http | null): void {
  http = fake ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15e3) }));
  appToken = null;
  userTokens.clear();
}

class KrogerError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const basicAuth = (): string => {
  if (!config.kroger) throw new HttpError(404, 'Kroger is not set up on this server');
  return `Basic ${Buffer.from(`${config.kroger.clientId}:${config.kroger.clientSecret}`).toString('base64')}`;
};

async function tokenRequest(form: Record<string, string>): Promise<Row> {
  const res = await http(`${API}/connect/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basicAuth() },
    body: new URLSearchParams(form).toString(),
  });
  const out = (await res.json().catch(() => ({}))) as Row;
  if (!res.ok) throw new KrogerError(res.status, String(out.error_description ?? out.error ?? `Kroger answered ${res.status}`));
  return out;
}

// ---------- the server's own sign-in, for products, prices and stores ----------

let appToken: { value: string; expires: number } | null = null;

/** A GET with the server's app sign-in: products, prices and store locations. */
export async function krogerGet<T>(path: string): Promise<T> {
  if (!config.kroger) throw new HttpError(404, 'Kroger is not set up on this server');
  if (!appToken || appToken.expires < Date.now()) {
    let j: Row;
    try {
      j = await tokenRequest({ grant_type: 'client_credentials', scope: 'product.compact' });
    } catch {
      throw new HttpError(502, 'Kroger sign-in failed. Check KROGER_CLIENT_ID and KROGER_CLIENT_SECRET.');
    }
    appToken = { value: String(j.access_token), expires: Date.now() + (Number(j.expires_in) - 60) * 1000 };
  }
  const res = await http(`${API}${path}`, { headers: { authorization: `Bearer ${appToken.value}`, accept: 'application/json' } });
  if (!res.ok) throw new HttpError(502, `Kroger answered ${res.status}`);
  return (await res.json()) as T;
}

export interface KrogerProduct {
  productId: string;
  upc?: string;
  description: string;
  brand?: string;
  images?: { perspective: string; sizes: { size: string; url: string }[] }[];
  items?: { itemId?: string; size?: string; price?: { regular: number; promo: number }; fulfillment?: Record<string, boolean> }[];
}

export function searchProducts(term: string, locationId: string, limit: number): Promise<{ data: KrogerProduct[] }> {
  return krogerGet(`/products?filter.term=${encodeURIComponent(term)}&filter.locationId=${encodeURIComponent(locationId)}&filter.limit=${limit}`);
}

export const productImage = (p: KrogerProduct): string | null => {
  const front = p.images?.find((i) => i.perspective === 'front') ?? p.images?.[0];
  return front?.sizes.find((s) => s.size === 'medium')?.url ?? front?.sizes[0]?.url ?? null;
};

// ---------- a person's Kroger account, for the cart ----------

/** Access tokens last about half an hour. Kept in memory only; the refresh token is sealed in the database. */
const userTokens = new Map<string, { value: string; expires: number }>();

async function cartToken(db: DatabaseSync, homeId: string): Promise<string> {
  const cached = userTokens.get(homeId);
  if (cached && cached.expires > Date.now()) return cached.value;
  const link = db.prepare('SELECT refresh_token FROM kroger_links WHERE home_id = ?').get(homeId) as Row | undefined;
  if (!link) throw new HttpError(409, 'Kroger is not connected. A home manager can connect it in Settings → Connections.');
  let j: Row;
  try {
    j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: unseal(String(link.refresh_token)) });
  } catch (err) {
    if (err instanceof KrogerError && (err.status === 400 || err.status === 401)) {
      db.prepare('UPDATE kroger_links SET last_error = ? WHERE home_id = ?').run('Kroger turned off this connection. Connect again.', homeId);
      throw new HttpError(409, 'Kroger turned off this connection. A home manager can connect it again in Settings → Connections.');
    }
    throw new HttpError(502, `Couldn't reach Kroger: ${(err as Error).message}`);
  }
  // Kroger hands out a new refresh token with each refresh; keep the newest.
  if (j.refresh_token) db.prepare('UPDATE kroger_links SET refresh_token = ? WHERE home_id = ?').run(seal(String(j.refresh_token)), homeId);
  const value = String(j.access_token);
  userTokens.set(homeId, { value, expires: Date.now() + (Number(j.expires_in || 1800) - 60) * 1000 });
  return value;
}

export interface CartLine { upc: string; quantity: number }

/** Adds to the connected Kroger cart. Kroger adds to what's there: sending milk twice makes two milks. */
async function addToCart(db: DatabaseSync, homeId: string, lines: CartLine[], modality: 'PICKUP' | 'DELIVERY'): Promise<void> {
  const send = async (token: string) => http(`${API}/cart/add`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ items: lines.map((l) => ({ upc: l.upc, quantity: l.quantity, modality })) }),
  });
  let res = await send(await cartToken(db, homeId));
  if (res.status === 401) {
    userTokens.delete(homeId);
    res = await send(await cartToken(db, homeId));
  }
  if (!res.ok) {
    const out = (await res.json().catch(() => ({}))) as Row;
    const why = (out.errors as Row | undefined)?.reason ?? out.error_description ?? out.message;
    db.prepare('UPDATE kroger_links SET last_error = ? WHERE home_id = ?').run(`Kroger answered ${res.status}${why ? `: ${String(why).slice(0, 200)}` : ''}`, homeId);
    throw new HttpError(502, `Kroger didn't take the items (${res.status}). Try again in a minute.`);
  }
  db.prepare('UPDATE kroger_links SET last_sent = ?, last_error = NULL WHERE home_id = ?').run(nowIso(), homeId);
}

// ---------- matching list items to products ----------

/** "2 Milk!" and "milk" remember the same pick. */
export const nameKey = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * How many to put in the cart. A plain count ("3 lemons") is that many; anything measured ("2 lb chicken",
 * "1 gallon milk") is one package, since Kroger sells packages, not pounds.
 */
export function cartQuantity(quantity: number | null, unit: string | null): number {
  if (unit || quantity == null || !Number.isFinite(quantity) || quantity < 1) return 1;
  return Math.min(Math.round(quantity), 99);
}

interface Choice { upc: string; name: string; brand: string | null; size: string | null; price: number | null; salePrice: number | null; image: string | null; url: string; pickup: boolean | null; delivery: boolean | null }

function toChoice(p: KrogerProduct): Choice | null {
  if (!p.upc) return null;
  const item = p.items?.[0];
  const regular = item?.price?.regular || null;
  const promo = item?.price?.promo || null;
  const f = item?.fulfillment;
  return {
    upc: p.upc,
    name: p.description,
    brand: p.brand ?? null,
    size: item?.size ?? null,
    price: regular,
    salePrice: promo && regular && promo < regular ? promo : null,
    image: productImage(p),
    url: `https://www.kroger.com/p/${p.productId}`,
    pickup: f ? !!f.curbside || !!f.inStore : null,
    delivery: f ? !!f.delivery : null,
  };
}

/** Runs fn over items a few at a time, so a long list doesn't fire 50 searches at once. */
async function inBatches<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.allSettled(items.slice(i, i + size).map(fn)));
  return out;
}

// ---------- routes ----------

export function krogerCartRoutes(app: FastifyInstance, db: DatabaseSync): void {
  const redirectUri = () => `${config.publicUrl}/api/kroger/callback`;
  const location = (homeId: string) =>
    (db.prepare('SELECT kroger_location_id FROM home_settings WHERE home_id = ?').get(homeId) as Row | undefined)?.kroger_location_id as string | null | undefined;

  app.get('/api/homes/:homeId/kroger', async (req) => {
    const ctx = homeCtx(db, req);
    const link = db.prepare('SELECT l.*, u.name AS by_name FROM kroger_links l LEFT JOIN users u ON u.id = l.user_id WHERE l.home_id = ?').get(ctx.homeId) as Row | undefined;
    return {
      available: !!config.kroger,
      connected: !!link,
      by: link?.by_name ?? null,
      storeSet: !!location(ctx.homeId),
      lastSent: link?.last_sent ?? null,
      error: link?.last_error ?? null,
    };
  });

  // Sends a home manager to Kroger to sign in and say yes. Opened as a page, not with fetch.
  app.get('/api/homes/:homeId/kroger/connect', async (req, reply) => {
    const ctx = homeCtx(db, req, 'manager');
    if (!config.kroger) throw new HttpError(400, 'Kroger is not set up on this server. See the Kroger section of the settings docs.');
    rateLimit(`kroger-connect:${ctx.homeId}`, 20, 3600e3);
    const state = randomToken(24);
    const url = new URL(`${API}/connect/oauth2/authorize`);
    url.search = new URLSearchParams({
      client_id: config.kroger.clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: CART_SCOPE,
      state,
    }).toString();
    reply.setCookie(COOKIE, JSON.stringify({ state, homeId: ctx.homeId, userId: ctx.user!.id }), { ...cookieOpts(reply), maxAge: 600 });
    return reply.redirect(url.href);
  });

  app.get('/api/kroger/callback', async (req, reply) => {
    const raw = req.cookies[COOKIE];
    const un = raw ? req.unsignCookie(raw) : null;
    reply.clearCookie(COOKIE, { path: '/' });
    if (!un?.valid || !un.value) return reply.redirect('/settings/connections?kroger=expired');
    const saved = JSON.parse(un.value) as { state: string; homeId: string; userId: string };
    const q = req.query as { code?: string; state?: string; error?: string };
    if (q.error || !q.code) return reply.redirect('/settings/connections?kroger=cancelled');
    if (q.state !== saved.state) return reply.redirect('/settings/connections?kroger=expired');
    // Still a manager of that home?
    const role = db.prepare('SELECT role FROM home_members WHERE home_id = ? AND user_id = ?').get(saved.homeId, saved.userId) as Row | undefined;
    if (role?.role !== 'manager' && !db.prepare('SELECT 1 FROM users WHERE id = ? AND is_admin = 1').get(saved.userId)) return reply.redirect('/settings/connections?kroger=expired');
    try {
      const tokens = await tokenRequest({ grant_type: 'authorization_code', code: q.code, redirect_uri: redirectUri() });
      if (!tokens.refresh_token) throw new Error('Kroger did not give a lasting sign-in');
      db.prepare(`INSERT INTO kroger_links (home_id, user_id, refresh_token, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(home_id) DO UPDATE SET user_id = excluded.user_id, refresh_token = excluded.refresh_token,
        last_sent = NULL, last_error = NULL, created_at = excluded.created_at`)
        .run(saved.homeId, saved.userId, seal(String(tokens.refresh_token)), nowIso());
      userTokens.set(saved.homeId, { value: String(tokens.access_token), expires: Date.now() + (Number(tokens.expires_in || 1800) - 60) * 1000 });
    } catch (err) {
      req.log.warn({ err }, 'Connecting Kroger failed');
      return reply.redirect('/settings/connections?kroger=failed');
    }
    return reply.redirect('/settings/connections?kroger=connected');
  });

  // Forgets the Kroger sign-in. Whatever is already in the Kroger cart stays there.
  app.delete('/api/homes/:homeId/kroger', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    db.prepare('DELETE FROM kroger_links WHERE home_id = ?').run(ctx.homeId);
    userTokens.delete(ctx.homeId);
    return { ok: true };
  });

  // Matches each item still to buy on a list to a product at the home's Kroger store, for people to check first.
  app.post('/api/homes/:homeId/kroger/match', { schema: body({ listId: text }) }, async (req) => {
    const ctx = homeCtx(db, req);
    if (!config.kroger) throw new HttpError(404, 'Kroger is not set up on this server');
    const loc = location(ctx.homeId);
    if (!loc) throw new HttpError(409, 'Pick your Kroger store first, in Settings → Connections → Stores.');
    rateLimit(`kroger-match:${ctx.homeId}`, 30, 3600e3);
    const listId = str((req.body as Row | null)?.listId, 60);
    const items = db.prepare(`SELECT id, name, quantity, unit FROM shopping_items WHERE home_id = ? AND checked = 0
      ${listId ? 'AND list_id = ?' : ''} ORDER BY created_at LIMIT ${MAX_ITEMS}`)
      .all(...(listId ? [ctx.homeId, listId] : [ctx.homeId])) as Row[];
    const picks = new Map((db.prepare('SELECT name_key, upc FROM kroger_picks WHERE home_id = ?').all(ctx.homeId) as Row[]).map((r) => [r.name_key as string, r.upc as string]));
    const results = await inBatches(items, 5, (i) => searchProducts(String(i.name), loc, 6));
    return {
      items: items.map((i, n) => {
        const r = results[n];
        const choices = r.status === 'fulfilled' ? r.value.data.map(toChoice).filter((c): c is Choice => !!c) : [];
        const remembered = picks.get(nameKey(String(i.name)));
        const pick = choices.find((c) => c.upc === remembered) ?? choices[0] ?? null;
        return {
          id: i.id,
          name: i.name,
          quantity: cartQuantity(i.quantity as number | null, i.unit as string | null),
          pick: pick?.upc ?? null,
          choices,
          error: r.status === 'rejected' ? "Couldn't search Kroger for this one" : null,
        };
      }),
    };
  });

  // Puts the checked products in the Kroger cart.
  app.post('/api/homes/:homeId/kroger/cart', {
    schema: body({
      modality: oneOf('PICKUP', 'DELIVERY'),
      items: list({ type: 'object', properties: { upc: text, quantity: number, name: text }, required: ['upc'] }, MAX_ITEMS),
    }, ['items']),
  }, async (req) => {
    const ctx = homeCtx(db, req);
    if (!config.kroger) throw new HttpError(404, 'Kroger is not set up on this server');
    rateLimit(`kroger-cart:${ctx.homeId}`, 30, 3600e3);
    const b = req.body as { modality?: 'PICKUP' | 'DELIVERY'; items: { upc: string | null; quantity?: number | null; name?: string | null }[] };
    const lines: CartLine[] = [];
    for (const i of b.items) {
      const upc = str(i.upc, 20);
      if (!upc || !/^\d{8,14}$/.test(upc)) throw new HttpError(400, 'Each item needs a Kroger product code (UPC)');
      lines.push({ upc, quantity: Math.max(1, Math.min(99, Math.round(Number(i.quantity) || 1))) });
    }
    if (!lines.length) throw new HttpError(400, 'Pick at least one item to send');
    await addToCart(db, ctx.homeId, lines, b.modality ?? 'PICKUP');
    // Remember each pick for next time.
    const remember = db.prepare(`INSERT INTO kroger_picks (home_id, name_key, upc) VALUES (?, ?, ?)
      ON CONFLICT(home_id, name_key) DO UPDATE SET upc = excluded.upc`);
    for (const i of b.items) {
      const key = nameKey(str(i.name, 200) ?? '');
      if (key) remember.run(ctx.homeId, key, str(i.upc, 20));
    }
    return { added: lines.length, cartUrl: 'https://www.kroger.com/cart' };
  });
}
