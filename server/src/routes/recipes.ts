import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { homeCtx } from '../auth.ts';
import { tx, type Row } from '../db.ts';
import { HttpError, localDate, newId, num, parseJson, randomToken, str } from '../util.ts';
import { importAny, ingredientMatches, matchKey, type Ingredient, type Recipe } from '../../../shared/recipe.ts';
import { convertFor, sizeInText, type ItemSize } from '../../../shared/units.ts';
import { publicFetch } from '../security.ts';
import { adjustItem, recordHistory } from './inventory.ts';
import { homeEaters, homeLabels, homeTools } from './homes.ts';
import { dietClashes } from '../../../shared/diets.ts';
import { missingTools } from '../../../shared/equipment.ts';
import { swapsInStock, type SwapInStock } from '../../../shared/substitutions.ts';
import { aiAvailable } from '../claude.ts';
import { body, flag, list, number, text } from '../schemas.ts';
import { addShoppingItem } from './shopping.ts';
import { listAdded } from '../push.ts';
import { latestPurchases, recipeCost } from '../cost.ts';

/** Things nobody tracks in inventory. */
const ALWAYS_HAVE = new Set(['water', 'ice', 'hot water', 'cold water', 'warm water', 'ice water']);

export function saveRecipe(db: DatabaseSync, homeId: string, r: Recipe, userId: string | null, id: string = newId()): string {
  tx(db, () => {
    db.prepare(`INSERT INTO recipes (id, home_id, title, description, servings, prep_minutes, cook_minutes, source_url, image, instructions, tags, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, description = excluded.description, servings = excluded.servings,
        prep_minutes = excluded.prep_minutes, cook_minutes = excluded.cook_minutes, source_url = excluded.source_url,
        image = excluded.image, instructions = excluded.instructions, tags = excluded.tags, nutrition = NULL, updated_at = datetime('now')`).run(
      id, homeId, (r.title || 'Untitled recipe').slice(0, 200), (r.description ?? '').slice(0, 5000),
      r.servings ?? null, r.prepMinutes ?? null, r.cookMinutes ?? null, r.sourceUrl ?? null, r.image ?? null,
      JSON.stringify((r.instructions ?? []).map(String).slice(0, 200)),
      JSON.stringify((r.tags ?? []).map((t) => String(t).toLowerCase()).slice(0, 30)),
      userId,
    );
    db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
    const ins = db.prepare('INSERT INTO recipe_ingredients (recipe_id, position, name, quantity, unit, note, optional) VALUES (?, ?, ?, ?, ?, ?, ?)');
    (r.ingredients ?? []).slice(0, 200).forEach((ing, i) => {
      if (!ing?.name) return;
      ins.run(id, i, String(ing.name).slice(0, 200), num(ing.quantity), ing.unit ?? null, ing.note ?? null, ing.optional ? 1 : 0);
    });
  });
  return id;
}

/** Marks a recipe as never publicly shareable (and takes back any share it had). One-way: nothing clears it. */
export function markNoPublicShare(db: DatabaseSync, id: string): void {
  db.prepare('UPDATE recipes SET no_public_share = 1, is_public = 0 WHERE id = ?').run(id);
}

const toIngredient = (i: Row): Ingredient => ({ name: i.name as string, quantity: i.quantity as number | null, unit: i.unit as string | null, note: i.note as string | null, optional: !!i.optional });

/** One recipe with its ingredients. Pass `ingredients` when they were already read in bulk (see loadRecipes). */
export function loadRecipe(db: DatabaseSync, row: Row, ingredients?: Ingredient[]) {
  ingredients ??= (db.prepare('SELECT name, quantity, unit, note, optional FROM recipe_ingredients WHERE recipe_id = ? ORDER BY position').all(row.id as string) as Row[]).map(toIngredient);
  return {
    id: row.id as string,
    title: row.title as string,
    description: row.description as string,
    servings: row.servings as number | null,
    prepMinutes: row.prep_minutes as number | null,
    cookMinutes: row.cook_minutes as number | null,
    sourceUrl: row.source_url as string | null,
    image: row.image as string | null,
    instructions: parseJson<string[]>(row.instructions, []),
    tags: parseJson<string[]>(row.tags, []),
    isPublic: !!row.is_public,
    /** Sent over by another app (BookBandit's cookbooks) that asked for it never to be shared publicly. */
    noPublicShare: !!row.no_public_share,
    shareSlug: row.share_slug as string | null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    ingredients,
  };
}

/** Many recipes from one home, reading every ingredient in a single query instead of one query per recipe. */
export function loadRecipes(db: DatabaseSync, homeId: string, rows: Row[]) {
  const byRecipe = new Map<string, Ingredient[]>();
  const all = db.prepare(`SELECT ri.recipe_id, ri.name, ri.quantity, ri.unit, ri.note, ri.optional FROM recipe_ingredients ri
    JOIN recipes r ON r.id = ri.recipe_id WHERE r.home_id = ? ORDER BY ri.recipe_id, ri.position`).all(homeId) as Row[];
  for (const i of all) {
    const id = i.recipe_id as string;
    const list = byRecipe.get(id);
    if (list) list.push(toIngredient(i));
    else byRecipe.set(id, [toIngredient(i)]);
  }
  return rows.map((r) => loadRecipe(db, r, byRecipe.get(r.id as string) ?? []));
}

interface Stock { id: string; name: string; quantity: number; unit: string | null; sizes: ItemSize[] }

/** Sizes that help compare an ingredient with a pantry item: the item's own ("1 can = 15 oz") and the recipe's ("1 (15 oz) can"). */
function sizesFor(ing: Pick<Ingredient, 'unit' | 'note'>, s: Stock): ItemSize[] {
  const fromRecipe = sizeInText(ing.note, ing.unit);
  return fromRecipe ? [...s.sizes, fromRecipe] : s.sizes;
}

export interface StockIndex {
  byKey: Map<string, Stock[]>;
  byId: Map<string, Stock>;
  /** Ingredient key -> pantry item id, set by hand when automatic matching gets it wrong. */
  links: Map<string, string>;
}

export function stockIndex(db: DatabaseSync, homeId: string): StockIndex {
  const byKey = new Map<string, Stock[]>();
  const byId = new Map<string, Stock>();
  for (const row of db.prepare('SELECT id, name, quantity, unit, size_quantity, size_unit FROM items WHERE home_id = ?').all(homeId) as Row[]) {
    const sizeQty = Number(row.size_quantity);
    const r: Stock = {
      id: row.id as string, name: row.name as string, quantity: Number(row.quantity), unit: (row.unit as string | null) ?? null,
      sizes: sizeQty > 0 && row.size_unit ? [{ per: (row.unit as string | null) || 'each', quantity: sizeQty, unit: row.size_unit as string }] : [],
    };
    const k = matchKey(r.name);
    byKey.set(k, [...(byKey.get(k) ?? []), r]);
    byId.set(r.id, r);
  }
  const links = new Map<string, string>();
  for (const l of db.prepare('SELECT ingredient_key, item_id FROM ingredient_links WHERE home_id = ?').all(homeId) as Row[]) {
    links.set(l.ingredient_key as string, l.item_id as string);
  }
  return { byKey, byId, links };
}

function findStock(index: StockIndex, name: string): { stock: Stock[]; linked: boolean } {
  const key = matchKey(name);
  const linkedId = index.links.get(key);
  if (linkedId && index.byId.has(linkedId)) return { stock: [index.byId.get(linkedId)!], linked: true };
  if (index.byKey.has(key)) return { stock: index.byKey.get(key)!, linked: false };
  // Fuzzy: "cheddar or Monterey Jack cheese" finds "Extra Sharp Cheddar Cheese"; "boneless chicken thighs" finds "chicken thighs".
  const found: Stock[] = [];
  for (const list of index.byKey.values()) for (const s of list) if (ingredientMatches(name, s.name)) found.push(s);
  return { stock: found, linked: false };
}

/** Pantry items that are in stock and expire within the next 3 days. */
export function expiringIds(db: DatabaseSync, homeId: string): Set<string> {
  const rows = db.prepare("SELECT id FROM items WHERE home_id = ? AND quantity > 0 AND expires_on IS NOT NULL AND expires_on <= ?").all(homeId, localDate(3)) as Row[];
  return new Set(rows.map((r) => r.id as string));
}

/** Names of the soon-to-expire pantry items a recipe would use up. */
export function usesExpiring(index: StockIndex, ingredients: Ingredient[], expiring: Set<string>): string[] {
  if (!expiring.size) return [];
  const names = new Set<string>();
  for (const ing of ingredients) for (const s of findStock(index, ing.name).stock) if (expiring.has(s.id)) names.add(s.name);
  return [...names];
}

export type Availability = 'have' | 'low' | 'missing' | 'unknown';

/** Works out whether each ingredient is covered by inventory, after unit conversion and scaling. */
export function checkIngredients(index: StockIndex, ingredients: Ingredient[], factor = 1) {
  return ingredients.map((ing) => {
    if (ALWAYS_HAVE.has(ing.name.toLowerCase().trim())) return { ...ing, availability: 'have' as Availability, matched: [] as string[], linked: false };
    const { stock, linked } = findStock(index, ing.name);
    const base = { ...ing, matched: stock.map((s) => s.name), linked };
    const total = stock.reduce((sum, s) => sum + s.quantity, 0);
    if (!stock.length || total <= 0) return { ...base, availability: 'missing' as Availability };
    if (ing.quantity == null) return { ...base, availability: 'have' as Availability };
    const need = ing.quantity * factor;
    let have = 0;
    let comparable = false;
    for (const s of stock) {
      const c = convertFor(s.quantity, s.unit, ing.unit, ing.name, sizesFor(ing, s));
      if (c != null) { have += c; comparable = true; }
    }
    // Units we can't compare (e.g. "2 cloves" vs "1 head") count as present.
    if (!comparable) return { ...base, availability: 'unknown' as Availability };
    return { ...base, availability: (have + 1e-9 >= need ? 'have' : 'low') as Availability };
  });
}

/** True when the pantry has some of this in stock. */
export function inStock(index: StockIndex, name: string): boolean {
  if (ALWAYS_HAVE.has(name.toLowerCase().trim())) return true;
  return findStock(index, name).stock.some((s) => s.quantity > 0);
}

/** Adds the swaps the substitution table knows to each ingredient the pantry is out of or short on. */
export function withSwaps<T extends ReturnType<typeof checkIngredients>[number]>(index: StockIndex, checked: T[]): (T & { swaps?: SwapInStock[] })[] {
  return checked.map((i) => {
    if (i.availability !== 'missing' && i.availability !== 'low') return i;
    const swaps = swapsInStock(i.name, (n) => inStock(index, n));
    return swaps.length ? { ...i, swaps } : i;
  });
}

/** Missing ingredients with a swap the pantry can make right now. */
function swappable(checked: { name: string; optional?: boolean; swaps?: SwapInStock[] }[]): string[] {
  return checked.filter((i) => !i.optional && i.swaps?.some((s) => s.ready)).map((i) => i.name);
}

function readiness(checked: ReturnType<typeof checkIngredients>) {
  const required = checked.filter((i) => !i.optional);
  const missing = required.filter((i) => i.availability === 'missing' || i.availability === 'low').map((i) => i.name);
  const status = missing.length === 0 ? 'ready' : missing.length <= Math.max(1, Math.floor(required.length / 4)) ? 'almost' : 'missing';
  return { status, missing };
}

export async function fetchPage(url: string): Promise<string> {
  let u: URL;
  try { u = new URL(url); } catch { throw new HttpError(400, 'That is not a valid link'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(400, 'Only http and https links can be imported');
  const res = await publicFetch(u, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; NighttimeNinja/0.1; +https://github.com/)', accept: 'text/html,application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new HttpError(502, `The site answered ${res.status}`);
  const text = await res.text();
  return text.slice(0, 3_000_000);
}

interface Deleted { homeId: string; at: number; recipe: Row; ingredients: Row[]; cooks: Row[]; meals: string[] }

/** Recently deleted recipes, kept in memory for a few minutes so the Undo button can bring them back. */
const recentlyDeleted = new Map<string, Deleted>();
const UNDO_MS = 10 * 60_000;

/** Puts back a row read with SELECT *, so its column names come from the database itself. */
function insertRow(db: DatabaseSync, table: string, row: Row): void {
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c] as string | number | null));
}

/**
 * "I cooked this": takes the recipe's ingredients out of the pantry (scaled to servings), and marks the planned meal
 * cooked. Says what wasn't in the pantry, and what it couldn't measure. Shared by the app and AI assistants (MCP).
 */
export function cookRecipe(
  db: DatabaseSync, homeId: string, recipeId: string,
  opts: { servings?: number | null; mealPlanId?: string | null; userId: string | null },
): { used: { name: string; amount: number; unit: string | null }[]; skipped: string[]; unmeasured: string[]; historyIds: number[] } {
  const row = db.prepare('SELECT * FROM recipes WHERE id = ? AND home_id = ?').get(recipeId, homeId) as Row | undefined;
  if (!row) throw new HttpError(404, 'Recipe not found');
  const full = loadRecipe(db, row);
  const servings = opts.servings ?? null;
  const factor = servings && full.servings ? servings / full.servings : 1;
  const index = stockIndex(db, homeId);
  const used: { name: string; amount: number; unit: string | null }[] = [];
  const skipped: string[] = [];
  // In the pantry, but in amounts the recipe's can't be worked out from ("2 cups" against "1 bag"): left alone, and said so.
  const unmeasured: string[] = [];
  const before = Number((db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM inventory_history').get() as Row).id);
  tx(db, () => {
    db.prepare('INSERT INTO recipe_cooks (home_id, recipe_id, user_id) VALUES (?, ?, ?)').run(homeId, full.id, opts.userId);
    for (const ing of full.ingredients) {
      if (ALWAYS_HAVE.has(ing.name.toLowerCase())) continue;
      const stock = findStock(index, ing.name).stock.filter((s) => s.quantity > 0);
      if (!stock.length) { if (!ing.optional) skipped.push(ing.name); continue; }
      let remaining = ing.quantity == null ? null : ing.quantity * factor;
      let took = false;
      for (const s of stock) {
        if (remaining == null) {
          // No amount given: use one unit of a counted item, otherwise leave the stock alone.
          if (!s.unit || s.unit === 'each') { adjustItem(db, homeId, s.id, -1, `cooked ${full.title}`, opts.userId); used.push({ name: s.name, amount: 1, unit: s.unit }); took = true; }
          break;
        }
        const inStockUnits = convertFor(remaining, ing.unit, s.unit, ing.name, sizesFor(ing, s));
        if (inStockUnits == null) continue;
        const take = Math.min(s.quantity, inStockUnits);
        adjustItem(db, homeId, s.id, -take, `cooked ${full.title}`, opts.userId);
        s.quantity -= take;
        took = true;
        used.push({ name: s.name, amount: Math.round(take * 100) / 100, unit: s.unit });
        remaining -= convertFor(take, s.unit, ing.unit, ing.name, sizesFor(ing, s)) ?? remaining;
        if (remaining <= 1e-9) break;
      }
      if (!took) unmeasured.push(ing.name);
    }
    const mealId = opts.mealPlanId ?? null;
    if (mealId) db.prepare("UPDATE meal_plan SET cooked_at = datetime('now') WHERE id = ? AND home_id = ?").run(mealId, homeId);
  });
  // So the app can offer to put it all back.
  const historyIds = (db.prepare('SELECT id FROM inventory_history WHERE home_id = ? AND id > ?').all(homeId, before) as Row[]).map((h) => Number(h.id));
  return { used, skipped, unmeasured, historyIds };
}

export function recipeRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/homes/:homeId/recipes', async (req) => {
    const ctx = homeCtx(db, req);
    const q = req.query as Row;
    const args: string[] = [ctx.homeId];
    let where = 'home_id = ?';
    if (q.q) { where += ' AND (title LIKE ? OR tags LIKE ?)'; args.push(`%${q.q}%`, `%${q.q}%`); }
    const rows = db.prepare(`SELECT * FROM recipes WHERE ${where} ORDER BY title COLLATE NOCASE`).all(...args) as Row[];
    const index = stockIndex(db, ctx.homeId);
    const expiring = expiringIds(db, ctx.homeId);
    const eaters = homeEaters(db, ctx.homeId);
    const tools = homeTools(db, ctx.homeId);
    const purchases = latestPurchases(db, ctx.homeId);
    const list = loadRecipes(db, ctx.homeId, rows).map((full, n) => {
      const r = rows[n];
      const checked = withSwaps(index, checkIngredients(index, full.ingredients));
      const { status, missing } = readiness(checked);
      const cost = purchases.length ? recipeCost(full.ingredients, full.servings, purchases) : null;
      return {
        costPerServing: cost && cost.priced === cost.of ? cost.perServing : null,
        usesExpiring: usesExpiring(index, full.ingredients, expiring),
        dietWarnings: dietClashes(full.ingredients.filter((i) => !i.optional), eaters).length,
        missingTools: missingTools(full, tools),
        id: full.id, title: full.title, image: full.image, servings: full.servings, tags: full.tags,
        totalMinutes: (full.prepMinutes ?? 0) + (full.cookMinutes ?? 0) || null,
        ingredientCount: full.ingredients.length, isPublic: full.isPublic, ready: status, missing,
        swappable: swappable(checked),
        favorite: !!r.favorite, rating: r.rating as number | null, collections: parseJson<string[]>(r.collections, []),
      };
    });
    return q.ready === 'true' ? list.filter((r) => r.ready === 'ready') : list;
  });

  app.get('/api/homes/:homeId/recipes/:id', async (req) => {
    const ctx = homeCtx(db, req);
    const row = db.prepare('SELECT * FROM recipes WHERE id = ? AND home_id = ?').get((req.params as { id: string }).id, ctx.homeId) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recipe not found');
    const full = loadRecipe(db, row);
    const servings = num((req.query as Row).servings);
    const factor = servings && full.servings ? servings / full.servings : 1;
    const index = stockIndex(db, ctx.homeId);
    const checked = withSwaps(index, checkIngredients(index, full.ingredients, factor));
    const cooks = db.prepare('SELECT COUNT(*) AS n, MAX(cooked_at) AS last FROM recipe_cooks WHERE recipe_id = ?').get(full.id) as Row;
    const scaled = full.ingredients.map((i) => ({ ...i, quantity: i.quantity == null ? null : i.quantity * factor }));
    return {
      ...full, ingredients: checked, ...readiness(checked), swappable: swappable(checked), canAskGordy: aiAvailable(),
      cost: recipeCost(scaled, servings ?? full.servings, latestPurchases(db, ctx.homeId)),
      favorite: !!row.favorite, rating: row.rating as number | null, notes: row.notes as string, collections: parseJson<string[]>(row.collections, []),
      cookCount: Number(cooks.n), lastCooked: cooks.last as string | null,
      dietClashes: dietClashes(full.ingredients, homeEaters(db, ctx.homeId)),
      missingTools: missingTools(full, homeTools(db, ctx.homeId)),
      nutrition: parseJson<Record<string, number> | null>(row.nutrition, null),
      parent: row.parent_id ? (db.prepare('SELECT id, title FROM recipes WHERE id = ? AND home_id = ?').get(row.parent_id as string, ctx.homeId) as { id: string; title: string } | undefined) ?? null : null,
      variations: db.prepare('SELECT id, title FROM recipes WHERE parent_id = ? AND home_id = ? ORDER BY created_at').all(full.id, ctx.homeId) as { id: string; title: string }[],
    };
  });

  // "Make it my way": a copy to change freely, kept linked to the original so both show the other.
  app.post('/api/homes/:homeId/recipes/:id/variation', async (req) => {
    const ctx = homeCtx(db, req);
    const row = db.prepare('SELECT * FROM recipes WHERE id = ? AND home_id = ?').get((req.params as { id: string }).id, ctx.homeId) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recipe not found');
    const { id: _id, isPublic: _p, shareSlug: _s, createdAt: _c, updatedAt: _u, ...recipe } = loadRecipe(db, row);
    const title = str((req.body as Row | undefined)?.title, 200) ?? `${recipe.title} (my way)`;
    const id = saveRecipe(db, ctx.homeId, { ...recipe, title }, ctx.user?.id ?? null);
    // A variation of a variation still points at the first recipe, so they all sit together.
    db.prepare('UPDATE recipes SET parent_id = ? WHERE id = ?').run((row.parent_id as string | null) ?? row.id as string, id);
    // A take on a recipe that mustn't be shared can't be shared either.
    if (row.no_public_share) markNoPublicShare(db, id);
    return { id };
  });

  app.post('/api/homes/:homeId/recipes', async (req) => {
    const ctx = homeCtx(db, req);
    const r = req.body as Recipe & { noPublicShare?: unknown };
    if (!r?.title) throw new HttpError(400, 'Title is required');
    const { noPublicShare, ...recipe } = r;
    const id = saveRecipe(db, ctx.homeId, recipe, ctx.user?.id ?? null);
    if (noPublicShare === true) markNoPublicShare(db, id);
    return { id };
  });

  app.put('/api/homes/:homeId/recipes/:id', async (req) => {
    const ctx = homeCtx(db, req);
    const { id } = req.params as { id: string };
    if (!db.prepare('SELECT 1 FROM recipes WHERE id = ? AND home_id = ?').get(id, ctx.homeId)) throw new HttpError(404, 'Recipe not found');
    const r = req.body as Recipe;
    if (!r?.title) throw new HttpError(400, 'Title is required');
    saveRecipe(db, ctx.homeId, r, ctx.user?.id ?? null, id);
    return { id };
  });

  app.delete('/api/homes/:homeId/recipes/:id', async (req) => {
    const ctx = homeCtx(db, req);
    const id = (req.params as { id: string }).id;
    const recipe = db.prepare('SELECT * FROM recipes WHERE id = ? AND home_id = ?').get(id, ctx.homeId) as Row | undefined;
    if (!recipe) return { ok: true };
    const snapshot: Deleted = {
      homeId: ctx.homeId,
      at: Date.now(),
      recipe,
      ingredients: db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id) as Row[],
      cooks: db.prepare('SELECT * FROM recipe_cooks WHERE recipe_id = ?').all(id) as Row[],
      meals: (db.prepare('SELECT id FROM meal_plan WHERE recipe_id = ?').all(id) as Row[]).map((m) => m.id as string),
    };
    db.prepare('DELETE FROM recipes WHERE id = ? AND home_id = ?').run(id, ctx.homeId);
    const undo = randomToken();
    for (const [k, v] of recentlyDeleted) if (Date.now() - v.at > UNDO_MS) recentlyDeleted.delete(k);
    recentlyDeleted.set(undo, snapshot);
    return { ok: true, undo };
  });

  // Undo for a delete: puts the recipe back exactly as it was (same link, photo, ratings, cook history and meal plan spots).
  app.post('/api/homes/:homeId/recipes/restore', { schema: body({ undo: text }, ['undo']) }, async (req) => {
    const ctx = homeCtx(db, req);
    const token = String((req.body as Row).undo ?? '');
    const d = recentlyDeleted.get(token);
    if (!d || d.homeId !== ctx.homeId || Date.now() - d.at > UNDO_MS) throw new HttpError(410, 'Too late to undo that delete');
    const id = d.recipe.id as string;
    if (db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(id)) throw new HttpError(409, 'That recipe is already back');
    tx(db, () => {
      insertRow(db, 'recipes', d.recipe);
      for (const i of d.ingredients) insertRow(db, 'recipe_ingredients', i);
      for (const c of d.cooks) insertRow(db, 'recipe_cooks', c);
      const relink = db.prepare('UPDATE meal_plan SET recipe_id = ? WHERE id = ? AND home_id = ? AND recipe_id IS NULL');
      for (const m of d.meals) relink.run(id, m, ctx.homeId);
    });
    recentlyDeleted.delete(token);
    return { id };
  });

  // Parse without saving (preview), or save when save=true.
  app.post('/api/homes/:homeId/recipes/import', async (req) => {
    const ctx = homeCtx(db, req);
    const b = (req.body ?? {}) as Row;
    const url = str(b.url, 2000);
    const input = url ? await fetchPage(url) : String(b.text ?? '');
    const recipes = importAny(input, url);
    if (!recipes.length) throw new HttpError(422, url ? "Couldn't find a recipe on that page" : "Couldn't read a recipe from that");
    if (b.save) {
      const ids = recipes.map((r) => saveRecipe(db, ctx.homeId, r, ctx.user?.id ?? null));
      // Another app's recipes it doesn't want on the open web (BookBandit sends cookbook recipes this way).
      if (b.noPublicShare === true) for (const id of ids) markNoPublicShare(db, id);
      return { ids };
    }
    return { recipes };
  });

  app.post('/api/homes/:homeId/recipes/:id/cook', async (req) => {
    const ctx = homeCtx(db, req);
    const b = (req.body ?? {}) as Row;
    return cookRecipe(db, ctx.homeId, (req.params as { id: string }).id, { servings: num(b.servings), mealPlanId: str(b.mealPlanId, 60), userId: ctx.user?.id ?? null });
  });

  // The household's own take on a recipe: favorite, 1 to 5 stars, notes ("double the garlic").
  app.patch('/api/homes/:homeId/recipes/:id/meta', { schema: body({ favorite: flag, rating: number, notes: text, collections: list(text, 20), image: text }) }, async (req) => {
    const ctx = homeCtx(db, req);
    const id = (req.params as { id: string }).id;
    if (!db.prepare('SELECT 1 FROM recipes WHERE id = ? AND home_id = ?').get(id, ctx.homeId)) throw new HttpError(404, 'Recipe not found');
    const b = (req.body ?? {}) as Row;
    if ('favorite' in b) db.prepare('UPDATE recipes SET favorite = ? WHERE id = ?').run(b.favorite ? 1 : 0, id);
    if ('rating' in b) {
      const r = num(b.rating);
      db.prepare('UPDATE recipes SET rating = ? WHERE id = ?').run(r && r >= 1 && r <= 5 ? Math.round(r) : null, id);
    }
    if ('notes' in b) db.prepare('UPDATE recipes SET notes = ? WHERE id = ?').run(str(b.notes, 4000) ?? '', id);
    // A photo taken in the app (from the uploads endpoint), or null to take it away.
    if ('image' in b) {
      const image = str(b.image, 300);
      if (image && !/^\/uploads\/[\w.-]+$/.test(image)) throw new HttpError(400, 'Upload the photo first');
      db.prepare('UPDATE recipes SET image = ? WHERE id = ?').run(image ?? null, id);
    }
    if (Array.isArray(b.collections)) {
      const names = [...new Set((b.collections as unknown[]).map((c) => str(c, 40)).filter((c): c is string => !!c))];
      db.prepare('UPDATE recipes SET collections = ? WHERE id = ?').run(JSON.stringify(names), id);
    }
    const row = db.prepare('SELECT favorite, rating, notes, collections FROM recipes WHERE id = ?').get(id) as Row;
    return { favorite: !!row.favorite, rating: row.rating, notes: row.notes, collections: parseJson<string[]>(row.collections, []) };
  });

  // Puts what's left after a meal in the fridge as its own item, good for 4 days, so it shows up in "use it up".
  app.post('/api/homes/:homeId/recipes/:id/leftovers', async (req) => {
    const ctx = homeCtx(db, req);
    const row = db.prepare('SELECT title FROM recipes WHERE id = ? AND home_id = ?').get((req.params as { id: string }).id, ctx.homeId) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recipe not found');
    const servings = num((req.body as Row)?.servings);
    if (!servings || servings <= 0 || servings > 100) throw new HttpError(400, 'How many servings are left?');
    const locations = homeLabels(db, ctx.homeId).locations;
    const location = locations.find((l) => /fridge|refrigerator/i.test(l)) ?? locations[0] ?? 'Fridge';
    const name = `Leftover ${String(row.title)}`.slice(0, 120);
    const id = newId();
    db.prepare(`INSERT INTO items (id, home_id, name, category, location, icon, quantity, unit, expires_on)
      VALUES (?, ?, ?, 'Other', ?, '🍱', ?, 'serving', ?)`).run(id, ctx.homeId, name, location, servings, localDate(4));
    recordHistory(db, { homeId: ctx.homeId, itemId: id, itemName: name, delta: servings, unit: 'serving', after: servings, reason: 'leftovers', userId: ctx.user?.id ?? null });
    return { id, name, location };
  });

  app.post('/api/homes/:homeId/recipes/:id/to-shopping', async (req) => {
    const ctx = homeCtx(db, req);
    const row = db.prepare('SELECT * FROM recipes WHERE id = ? AND home_id = ?').get((req.params as { id: string }).id, ctx.homeId) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recipe not found');
    const full = loadRecipe(db, row);
    const b = (req.body ?? {}) as Row;
    const servings = num(b.servings);
    const factor = servings && full.servings ? servings / full.servings : 1;
    const checked = checkIngredients(stockIndex(db, ctx.homeId), full.ingredients, factor);
    const wanted = b.all ? checked.filter((i) => !i.optional) : checked.filter((i) => !i.optional && (i.availability === 'missing' || i.availability === 'low'));
    const added = wanted.map((i) => addShoppingItem(db, ctx.homeId, {
      name: i.name, quantity: i.quantity == null ? null : Math.round(i.quantity * factor * 100) / 100, unit: i.unit, note: `for ${full.title}`,
      listId: str(b.listId, 64),
    }, ctx.user?.id ?? null));
    listAdded(db, ctx.homeId, ctx.user?.id ?? null, added, req.tokenName);
    return { added };
  });

  // Pin an ingredient name to a pantry item for every recipe in this home, or pass itemId null to go back to automatic.
  app.put('/api/homes/:homeId/ingredient-links', async (req) => {
    const ctx = homeCtx(db, req);
    const b = (req.body ?? {}) as Row;
    const key = matchKey(String(b.ingredient ?? ''));
    if (!key) throw new HttpError(400, 'Which ingredient?');
    const itemId = str(b.itemId, 60);
    if (!itemId) {
      db.prepare('DELETE FROM ingredient_links WHERE home_id = ? AND ingredient_key = ?').run(ctx.homeId, key);
      return { ok: true, itemId: null };
    }
    if (!db.prepare('SELECT 1 FROM items WHERE id = ? AND home_id = ?').get(itemId, ctx.homeId)) throw new HttpError(404, 'That pantry item is gone');
    db.prepare(`INSERT INTO ingredient_links (home_id, ingredient_key, item_id) VALUES (?, ?, ?)
      ON CONFLICT (home_id, ingredient_key) DO UPDATE SET item_id = excluded.item_id, created_at = datetime('now')`).run(ctx.homeId, key, itemId);
    return { ok: true, itemId };
  });

  app.post('/api/homes/:homeId/recipes/:id/share', async (req) => {
    const ctx = homeCtx(db, req);
    const { id } = req.params as { id: string };
    const row = db.prepare('SELECT share_slug, no_public_share FROM recipes WHERE id = ? AND home_id = ?').get(id, ctx.homeId) as Row | undefined;
    if (!row) throw new HttpError(404, 'Recipe not found');
    const makePublic = (req.body as Row)?.public !== false;
    if (makePublic && row.no_public_share) throw new HttpError(403, "This recipe came from a book in your library, so it can't be shared publicly");
    const slug = (row.share_slug as string | null) ?? randomToken(9);
    db.prepare('UPDATE recipes SET is_public = ?, share_slug = ? WHERE id = ?').run(makePublic ? 1 : 0, slug, id);
    return { isPublic: makePublic, shareUrl: makePublic ? `/r/${slug}` : null };
  });

  app.post('/api/homes/:homeId/recipes/copy/:slug', async (req) => {
    const ctx = homeCtx(db, req);
    const row = db.prepare('SELECT * FROM recipes WHERE share_slug = ? AND is_public = 1 AND no_public_share = 0').get((req.params as { slug: string }).slug) as Row | undefined;
    if (!row) throw new HttpError(404, 'That recipe is not shared');
    const { id: _id, isPublic: _p, shareSlug: _s, createdAt: _c, updatedAt: _u, ...recipe } = loadRecipe(db, row);
    return { id: saveRecipe(db, ctx.homeId, recipe, ctx.user?.id ?? null) };
  });

  // Public, no sign-in needed.
  app.get('/api/public/recipes', async (req) => {
    const q = str((req.query as Row).q, 100);
    const rows = db.prepare(`
      SELECT r.title, r.image, r.share_slug, r.tags, r.servings, h.name AS home_name FROM recipes r JOIN homes h ON h.id = r.home_id
      WHERE r.is_public = 1 AND r.no_public_share = 0 ${q ? 'AND r.title LIKE ?' : ''} ORDER BY r.updated_at DESC LIMIT 200`).all(...(q ? [`%${q}%`] : [])) as Row[];
    return rows.map((r) => ({ title: r.title, image: r.image, slug: r.share_slug, tags: parseJson(r.tags, []), servings: r.servings, from: r.home_name }));
  });

  app.get('/api/public/recipes/:slug', async (req) => {
    const row = db.prepare('SELECT * FROM recipes WHERE share_slug = ? AND is_public = 1 AND no_public_share = 0').get((req.params as { slug: string }).slug) as Row | undefined;
    if (!row) throw new HttpError(404, 'That recipe is not shared');
    const { id: _id, ...rest } = loadRecipe(db, row);
    return rest;
  });
}
