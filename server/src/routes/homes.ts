import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { homeCtx, requireAdmin, requireUser } from '../auth.ts';
import { tx, type Row } from '../db.ts';
import { HttpError, newId, randomToken, readableCode, requireStr, sha256, str } from '../util.ts';
import { CATEGORIES, LOCATIONS } from '../../../shared/catalog.ts';
import { body, flag, list, oneOf, text } from '../schemas.ts';
import { rateLimit } from '../security.ts';
import { DIETS, type Eater } from '../../../shared/diets.ts';
import { cleanTools } from '../../../shared/equipment.ts';

/** Pages a home can switch off. Home, Pantry, Recipes, Shopping and Settings always stay. */
export const HIDEABLE_PAGES = ['/plan', '/chef', '/mixologist', '/deals', '/feed'];

export type LabelKind = 'locations' | 'categories';
const DEFAULT_LABELS: Record<LabelKind, readonly string[]> = { locations: LOCATIONS, categories: CATEGORIES };

/** Everyone in the home with a diet or allergy, for recipe warnings and AI prompts. */
export function homeEaters(db: DatabaseSync, homeId: string): Eater[] {
  return (db.prepare(`SELECT u.name, m.diets, m.allergies FROM home_members m JOIN users u ON u.id = m.user_id
    WHERE m.home_id = ? AND (m.diets != '[]' OR m.allergies != '[]')`).all(homeId) as Row[])
    .map((r) => ({ name: r.name as string, diets: JSON.parse(r.diets as string), allergies: JSON.parse(r.allergies as string) }));
}

/** The kitchen tools a home owns. Empty when nobody has set them up. */
export function homeTools(db: DatabaseSync, homeId: string): string[] {
  const row = db.prepare('SELECT equipment FROM home_settings WHERE home_id = ?').get(homeId) as Row | undefined;
  try { return cleanTools(JSON.parse((row?.equipment as string) ?? '[]')); } catch { return []; }
}

/** A home's pantry locations and category labels, falling back to the built-in lists. */
export function homeLabels(db: DatabaseSync, homeId: string): Record<LabelKind, string[]> {
  const row = db.prepare('SELECT locations, categories FROM home_settings WHERE home_id = ?').get(homeId) as Row | undefined;
  const read = (k: LabelKind) => {
    try { const v = JSON.parse((row?.[k] as string) ?? 'null'); if (Array.isArray(v) && v.length) return v.map(String); } catch { /* use defaults */ }
    return [...DEFAULT_LABELS[k]];
  };
  return { locations: read('locations'), categories: read('categories') };
}

function cleanLabels(v: unknown): string[] {
  if (!Array.isArray(v)) throw new HttpError(400, 'Send a list');
  const out: string[] = [];
  for (const x of v) {
    const s = str(x, 40);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  if (!out.length) throw new HttpError(400, 'Keep at least one');
  return out.slice(0, 60);
}

function saveLabels(db: DatabaseSync, homeId: string, kind: LabelKind, list: string[]): void {
  db.prepare('INSERT OR IGNORE INTO home_settings (home_id) VALUES (?)').run(homeId);
  db.prepare(`UPDATE home_settings SET ${kind} = ? WHERE home_id = ?`).run(JSON.stringify(list), homeId);
}

/**
 * Checks a place or category picked on an item. A new one (e.g. "Garage Freezer") is added to the home's list
 * when a home manager or admin uses it; everyone else has to pick from the list.
 */
export function useLabel(db: DatabaseSync, homeId: string, kind: LabelKind, value: string | null, canManage: boolean): void {
  if (!value) return;
  const list = homeLabels(db, homeId)[kind];
  if (list.some((l) => l.toLowerCase() === value.toLowerCase())) return;
  if (!canManage) throw new HttpError(403, `"${value}" isn't one of this home's ${kind === 'locations' ? 'places' : 'categories'}. Ask a home manager to add it.`);
  saveLabels(db, homeId, kind, [...list, value]);
}

export function createHome(db: DatabaseSync, userId: string, name: string): string {
  const id = newId();
  tx(db, () => {
    db.prepare('INSERT INTO homes (id, name, join_code, calendar_token) VALUES (?, ?, ?, ?)')
      .run(id, name, readableCode(8), randomToken(24));
    db.prepare("INSERT INTO home_members (home_id, user_id, role) VALUES (?, ?, 'manager')").run(id, userId);
    db.prepare('INSERT INTO home_settings (home_id) VALUES (?)').run(id);
    db.prepare('UPDATE users SET last_home_id = ? WHERE id = ?').run(id, userId);
  });
  return id;
}

export function homeRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.post('/api/homes', { schema: body({ name: text }) }, async (req) => {
    const user = requireUser(req);
    const name = requireStr((req.body as Row)?.name, 'Home name', 80);
    return { id: createHome(db, user.id, name) };
  });

  app.post('/api/homes/join', { schema: body({ code: text }) }, async (req) => {
    const user = requireUser(req);
    // Join codes are the only thing between a signed-in account and someone else's home, so guessing is slowed down.
    rateLimit(`join:${user.id}`, 10, 15 * 60e3);
    const code = requireStr((req.body as Row)?.code, 'Join code', 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const home = db.prepare('SELECT id FROM homes WHERE join_code = ?').get(code) as Row | undefined;
    if (!home) throw new HttpError(404, 'No home has that join code');
    db.prepare("INSERT OR IGNORE INTO home_members (home_id, user_id, role) VALUES (?, ?, 'member')").run(home.id as string, user.id);
    db.prepare('UPDATE users SET last_home_id = ? WHERE id = ?').run(home.id as string, user.id);
    return { id: home.id };
  });

  app.get('/api/homes/:homeId', async (req) => {
    const ctx = homeCtx(db, req);
    const home = db.prepare('SELECT id, name, join_code, calendar_token, created_at FROM homes WHERE id = ?').get(ctx.homeId) as Row;
    const members = db.prepare(`
      SELECT u.id, u.name, u.avatar, m.role, m.joined_at, m.diets, m.allergies FROM home_members m JOIN users u ON u.id = m.user_id
      WHERE m.home_id = ? ORDER BY m.role, u.name`).all(ctx.homeId) as Row[];
    const settings = db.prepare('SELECT zip_code, stores, kroger_location_id FROM home_settings WHERE home_id = ?').get(ctx.homeId) as Row | undefined;
    const isManager = ctx.role === 'manager';
    return {
      id: home.id,
      name: home.name,
      role: ctx.role,
      // An API token (Home Assistant, MCP) can't invite people, so it doesn't get the join code.
      joinCode: ctx.viaToken ? null : home.join_code,
      calendarUrl: isManager || !ctx.viaToken ? `/api/calendar/${home.calendar_token}.ics` : null,
      members: members.map((m) => ({ ...m, diets: JSON.parse(m.diets as string), allergies: JSON.parse(m.allergies as string) })),
      settings: {
        zipCode: settings?.zip_code ?? null,
        stores: JSON.parse((settings?.stores as string) ?? '[]'),
        krogerLocationId: settings?.kroger_location_id ?? null,
        ...homeLabels(db, ctx.homeId),
        equipment: homeTools(db, ctx.homeId),
        hiddenPages: JSON.parse(String((db.prepare('SELECT hidden_pages FROM home_settings WHERE home_id = ?').get(ctx.homeId) as Row | undefined)?.hidden_pages ?? '[]')),
        currency: String((db.prepare('SELECT currency FROM home_settings WHERE home_id = ?').get(ctx.homeId) as Row | undefined)?.currency ?? 'USD'),
        autoListLow: !!(db.prepare('SELECT auto_list_low FROM home_settings WHERE home_id = ?').get(ctx.homeId) as Row | undefined)?.auto_list_low,
      },
    };
  });

  app.patch('/api/homes/:homeId', { schema: body({ name: text, zipCode: text, stores: list(text, 20), krogerLocationId: text, hiddenPages: list(text, 20), currency: text, autoListLow: flag }) }, async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const b = (req.body ?? {}) as Row;
    const name = str(b.name, 80);
    if (name) db.prepare('UPDATE homes SET name = ? WHERE id = ?').run(name, ctx.homeId);
    db.prepare('INSERT OR IGNORE INTO home_settings (home_id) VALUES (?)').run(ctx.homeId);
    if ('zipCode' in b) db.prepare('UPDATE home_settings SET zip_code = ? WHERE home_id = ?').run(str(b.zipCode, 10), ctx.homeId);
    if (Array.isArray(b.stores)) db.prepare('UPDATE home_settings SET stores = ? WHERE home_id = ?').run(JSON.stringify(b.stores.map(String).slice(0, 20)), ctx.homeId);
    if ('krogerLocationId' in b) db.prepare('UPDATE home_settings SET kroger_location_id = ? WHERE home_id = ?').run(str(b.krogerLocationId, 20), ctx.homeId);
    if (typeof b.currency === 'string') {
      const currency = b.currency.toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Currency should be a 3-letter code such as USD, EUR or GBP');
      db.prepare('UPDATE home_settings SET currency = ? WHERE home_id = ?').run(currency, ctx.homeId);
    }
    // Running low goes on the shopping list by itself.
    if (typeof b.autoListLow === 'boolean') db.prepare('UPDATE home_settings SET auto_list_low = ? WHERE home_id = ?').run(b.autoListLow ? 1 : 0, ctx.homeId);
    if (Array.isArray(b.hiddenPages)) {
      const pages = (b.hiddenPages as unknown[]).map(String).filter((p) => HIDEABLE_PAGES.includes(p));
      db.prepare('UPDATE home_settings SET hidden_pages = ? WHERE home_id = ?').run(JSON.stringify([...new Set(pages)]), ctx.homeId);
    }
    return { ok: true };
  });

  // Home managers (and server admins) manage pantry places and category labels. Renaming also updates the items using them.
  app.put('/api/homes/:homeId/labels', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const b = (req.body ?? {}) as Row;
    tx(db, () => {
      for (const kind of ['locations', 'categories'] as const) {
        if (kind in b) saveLabels(db, ctx.homeId, kind, cleanLabels(b[kind]));
      }
      const r = b.rename as { kind?: string; from?: string; to?: string } | undefined;
      if (r && (r.kind === 'locations' || r.kind === 'categories')) {
        const from = requireStr(r.from, 'Old name', 40);
        const to = requireStr(r.to, 'New name', 40);
        const col = r.kind === 'locations' ? 'location' : 'category';
        db.prepare(`UPDATE items SET ${col} = ? WHERE home_id = ? AND ${col} = ? COLLATE NOCASE`).run(to, ctx.homeId, from);
        if (col === 'category') {
          db.prepare('UPDATE shopping_items SET category = ? WHERE home_id = ? AND category = ? COLLATE NOCASE').run(to, ctx.homeId, from);
          db.prepare('UPDATE shopping_history SET category = ? WHERE home_id = ? AND category = ? COLLATE NOCASE').run(to, ctx.homeId, from);
        }
        const list = homeLabels(db, ctx.homeId)[r.kind];
        saveLabels(db, ctx.homeId, r.kind, cleanLabels(list.map((l) => (l.toLowerCase() === from.toLowerCase() ? to : l))));
      }
    });
    return homeLabels(db, ctx.homeId);
  });

  // Kitchen tools: anyone in the home can tick off the gear they have.
  app.put('/api/homes/:homeId/equipment', { schema: body({ equipment: list(text, 150) }, ['equipment']) }, async (req) => {
    const ctx = homeCtx(db, req);
    const equipment = cleanTools((req.body as Row).equipment);
    db.prepare('INSERT OR IGNORE INTO home_settings (home_id) VALUES (?)').run(ctx.homeId);
    db.prepare('UPDATE home_settings SET equipment = ? WHERE home_id = ?').run(JSON.stringify(equipment), ctx.homeId);
    return { equipment };
  });

  app.delete('/api/homes/:homeId', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    db.prepare('DELETE FROM homes WHERE id = ?').run(ctx.homeId);
    return { ok: true };
  });

  app.post('/api/homes/:homeId/join-code', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const code = readableCode(8);
    db.prepare('UPDATE homes SET join_code = ? WHERE id = ?').run(code, ctx.homeId);
    return { joinCode: code };
  });

  app.post('/api/homes/:homeId/calendar-token', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const token = randomToken(24);
    db.prepare('UPDATE homes SET calendar_token = ? WHERE id = ?').run(token, ctx.homeId);
    return { calendarUrl: `/api/calendar/${token}.ics` };
  });

  app.patch('/api/homes/:homeId/members/:userId', { schema: body({ role: oneOf('manager', 'member') }, ['role']) }, async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const { userId } = req.params as { userId: string };
    const role = (req.body as Row)?.role;
    if (role !== 'manager' && role !== 'member') throw new HttpError(400, 'Role must be manager or member');
    if (role === 'member') assertNotLastManager(db, ctx.homeId, userId);
    db.prepare('UPDATE home_members SET role = ? WHERE home_id = ? AND user_id = ?').run(role, ctx.homeId, userId);
    return { ok: true };
  });

  // Diets and allergies: people set their own; managers can set them for anyone (kids without accounts of their own).
  app.put('/api/homes/:homeId/members/:userId/diet', { schema: body({ diets: list(text, 10), allergies: list(text, 20) }) }, async (req) => {
    const { userId } = req.params as { userId: string };
    const ctx = homeCtx(db, req, userId === req.user?.id ? 'member' : 'manager');
    if (!db.prepare('SELECT 1 FROM home_members WHERE home_id = ? AND user_id = ?').get(ctx.homeId, userId)) throw new HttpError(404, 'Not in this home');
    const b = (req.body ?? {}) as Row;
    const clean = (v: unknown, max: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, 40)).filter((x): x is string => !!x))].slice(0, max);
    const diets = clean(b.diets, 10).filter((d) => (DIETS as readonly string[]).includes(d));
    const allergies = clean(b.allergies, 20);
    db.prepare('UPDATE home_members SET diets = ?, allergies = ? WHERE home_id = ? AND user_id = ?').run(JSON.stringify(diets), JSON.stringify(allergies), ctx.homeId, userId);
    return { diets, allergies };
  });

  app.delete('/api/homes/:homeId/members/:userId', async (req) => {
    const { userId } = req.params as { userId: string };
    // Anyone can leave; managers can remove others.
    const ctx = homeCtx(db, req, userId === req.user?.id ? 'member' : 'manager');
    assertNotLastManager(db, ctx.homeId, userId);
    db.prepare('DELETE FROM home_members WHERE home_id = ? AND user_id = ?').run(ctx.homeId, userId);
    return { ok: true };
  });

  // API tokens for Home Assistant and other automations.
  app.get('/api/homes/:homeId/tokens', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const rows = db.prepare('SELECT id, name, read_only, last_used_at, created_at FROM api_tokens WHERE home_id = ? ORDER BY created_at DESC').all(ctx.homeId) as Row[];
    return rows.map((r) => ({ ...r, read_only: !!r.read_only }));
  });

  app.post('/api/homes/:homeId/tokens', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    const name = requireStr((req.body as Row)?.name, 'Token name', 60);
    const token = `nnk_${randomToken(30)}`;
    const readOnly = (req.body as Row)?.readOnly === true;
    db.prepare('INSERT INTO api_tokens (id, home_id, name, token_hash, created_by, read_only) VALUES (?, ?, ?, ?, ?, ?)')
      .run(newId(), ctx.homeId, name, sha256(token), ctx.user?.id ?? null, readOnly ? 1 : 0);
    // The plain token is shown exactly once.
    return { token };
  });

  app.delete('/api/homes/:homeId/tokens/:tokenId', async (req) => {
    const ctx = homeCtx(db, req, 'manager');
    db.prepare('DELETE FROM api_tokens WHERE id = ? AND home_id = ?').run((req.params as { tokenId: string }).tokenId, ctx.homeId);
    return { ok: true };
  });

  // Server administration.
  app.get('/api/admin/overview', async (req) => {
    requireAdmin(req);
    const users = db.prepare(`
      SELECT u.id, u.name, u.username, u.email, u.is_admin, u.disabled, u.totp_enabled, u.created_at,
        (u.password_hash IS NOT NULL) AS has_password, (u.google_sub IS NOT NULL) AS has_google,
        (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys,
        (SELECT GROUP_CONCAT(o.name, ', ') FROM oidc_links l JOIN oidc_providers o ON o.id = l.provider_id WHERE l.user_id = u.id) AS sso,
        (SELECT COUNT(*) FROM home_members m WHERE m.user_id = u.id) AS homes
      FROM users u ORDER BY u.created_at`).all();
    const homes = db.prepare(`
      SELECT h.id, h.name, h.created_at,
        (SELECT COUNT(*) FROM home_members m WHERE m.home_id = h.id) AS members,
        (SELECT COUNT(*) FROM recipes r WHERE r.home_id = h.id) AS recipes
      FROM homes h ORDER BY h.name`).all();
    return { users, homes };
  });

  app.patch('/api/admin/users/:userId', { schema: body({ isAdmin: flag }, ['isAdmin']) }, async (req) => {
    const admin = requireAdmin(req);
    const { userId } = req.params as { userId: string };
    const isAdmin = (req.body as Row)?.isAdmin;
    if (typeof isAdmin !== 'boolean') throw new HttpError(400, 'isAdmin must be true or false');
    if (!isAdmin && userId === admin.id) throw new HttpError(400, "You can't remove your own admin rights");
    db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, userId);
    return { ok: true };
  });

  app.delete('/api/admin/users/:userId', async (req) => {
    const admin = requireAdmin(req);
    const { userId } = req.params as { userId: string };
    if (userId === admin.id) throw new HttpError(400, "You can't delete yourself");
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return { ok: true };
  });
}

function assertNotLastManager(db: DatabaseSync, homeId: string, userId: string): void {
  const managers = db.prepare("SELECT user_id FROM home_members WHERE home_id = ? AND role = 'manager'").all(homeId) as Row[];
  if (managers.length === 1 && managers[0].user_id === userId) {
    throw new HttpError(400, 'A home needs at least one manager. Promote someone else first.');
  }
}
