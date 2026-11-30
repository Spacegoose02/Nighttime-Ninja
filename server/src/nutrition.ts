// Nutrition from real food data: USDA FoodData Central first, Open Food Facts when USDA has nothing.
// Each ingredient is matched to a food, weighed in grams (from its unit, USDA's portion sizes, or a known density),
// and scaled from the per-100 g values. Whatever can't be matched is reported, so the AI can fill only those gaps.
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import type { Row } from './db.ts';
import { matchKey } from '../../shared/recipe.ts';
import { convert, density, normalizeUnit, parseQuantity, unitDimension } from '../../shared/units.ts';

export const NUTRIENT_KEYS = ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg'] as const;
export type Nutrients = Record<(typeof NUTRIENT_KEYS)[number], number>;

export interface Portion { label: string; grams: number }
export interface Food { source: 'usda' | 'off'; id: string; description: string; per100g: Nutrients; portions: Portion[] }

export interface IngredientLike { name: string; quantity: number | null; unit: string | null; optional?: boolean }

export const zero = (): Nutrients => ({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0, sugarG: 0, sodiumMg: 0 });

export function addInto(total: Nutrients, n: Nutrients, scale = 1): Nutrients {
  for (const k of NUTRIENT_KEYS) total[k] += (n[k] ?? 0) * scale;
  return total;
}

export function rounded(n: Nutrients): Nutrients {
  return Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, Math.max(0, Math.round(n[k]))])) as Nutrients;
}

// ---------- Reading the two data sources ----------

interface UsdaNutrient { nutrientNumber?: string; unitName?: string; value?: number }
interface UsdaMeasure { disseminationText?: string; gramWeight?: number }
export interface UsdaFood { fdcId: number; description: string; dataType?: string; foodNutrients?: UsdaNutrient[]; foodMeasures?: UsdaMeasure[] }

/** A USDA search hit in the app's shape. Energy is kcal (Foundation foods list it under the Atwater numbers). */
export function fromUsda(f: UsdaFood): Food | null {
  const ns = f.foodNutrients ?? [];
  const get = (...numbers: string[]) => {
    for (const n of numbers) {
      const hit = ns.find((x) => x.nutrientNumber === n && x.unitName?.toUpperCase() !== 'KJ' && typeof x.value === 'number');
      if (hit) return hit.value!;
    }
    return null;
  };
  const calories = get('208', '958', '957');
  if (calories == null) return null;
  const per100g: Nutrients = {
    calories, proteinG: get('203') ?? 0, carbsG: get('205') ?? 0, fatG: get('204') ?? 0,
    fiberG: get('291') ?? 0, sugarG: get('269', '269.3') ?? 0, sodiumMg: get('307') ?? 0,
  };
  const portions = (f.foodMeasures ?? [])
    .filter((m) => m.disseminationText && m.gramWeight && !/not specified/i.test(m.disseminationText))
    .map((m) => ({ label: m.disseminationText!.trim(), grams: m.gramWeight! }));
  return { source: 'usda', id: String(f.fdcId), description: f.description, per100g, portions };
}

export interface OffProduct { code?: string; product_name?: string; serving_quantity?: number | string; nutriments?: Record<string, number | string | undefined> }

/** An Open Food Facts product in the app's shape. Its sodium is in grams. */
export function fromOff(p: OffProduct): Food | null {
  const n = p.nutriments ?? {};
  const v = (k: string) => { const x = Number(n[k]); return Number.isFinite(x) ? x : null; };
  const calories = v('energy-kcal_100g') ?? (v('energy_100g') != null ? v('energy_100g')! / 4.184 : null);
  if (calories == null || !p.product_name) return null;
  const serving = Number(p.serving_quantity);
  return {
    source: 'off', id: p.code ?? p.product_name, description: p.product_name,
    per100g: {
      calories, proteinG: v('proteins_100g') ?? 0, carbsG: v('carbohydrates_100g') ?? 0, fatG: v('fat_100g') ?? 0,
      fiberG: v('fiber_100g') ?? 0, sugarG: v('sugars_100g') ?? 0, sodiumMg: (v('sodium_100g') ?? 0) * 1000,
    },
    portions: serving > 0 ? [{ label: '1 serving', grams: serving }] : [],
  };
}

// ---------- Matching ----------

const NOISE = /\b(fresh(ly)?|large|small|medium|chopped|diced|minced|sliced|ground black|finely|roughly|thinly|to taste|for serving|divided|softened|melted|packed|optional|plus more|or more|room temperature|peeled|grated|shredded|crushed|cubed|rinsed|drained|boneless|skinless|organic|about)\b/g;

/** The words to search a food database for: "2 large eggs, beaten" → "egg". */
export function searchTerm(name: string): string {
  const base = name.toLowerCase().split(/[,(]/)[0].replace(NOISE, ' ');
  return matchKey(base).split(' ').filter((w) => w.length > 1).slice(0, 4).join(' ');
}

const COOKED = /\b(cooked|boiled|roasted|fried|baked|grilled|canned|steamed|braised)\b/;

/** How well a database description fits an ingredient. Plain, raw, short descriptions beat prepared dishes. */
export function score(term: string, description: string): number {
  const d = description.toLowerCase();
  const words = term.split(' ').filter(Boolean);
  const first = d.split(',')[0];
  let s = 0;
  for (const w of words) {
    if (new RegExp(`\\b${w}`).test(first)) s += 3;
    else if (new RegExp(`\\b${w}`).test(d)) s += 1;
    else s -= 3;
  }
  if (!COOKED.test(term) && /\braw\b/.test(d)) s += 1;
  if (!COOKED.test(term) && COOKED.test(d)) s -= 1;
  if (/\b(babyfood|infant|restaurant|fast food|school lunch)\b/.test(d)) s -= 4;
  return s - d.split(/[,\s]+/).length * 0.15;
}

export function pickBest<T extends { description: string }>(term: string, foods: T[]): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const f of foods) {
    const s = score(term, f.description);
    if (s > bestScore) { best = f; bestScore = s; }
  }
  return best && bestScore > 0 ? best : null;
}

// ---------- Weighing ----------

const LIQUID = /\b(water|milk|broth|stock|juice|wine|beer|vinegar|cream|soda|coffee|tea)\b/;

/** One portion's size per unit, e.g. "1 cup, chopped" 160 g → { unit: "cup", grams: 160 }. */
function portionUnits(portions: Portion[]) {
  return portions.map((p) => {
    const { quantity, rest } = parseQuantity(p.label);
    const word = rest.toLowerCase().split(/[\s,(]+/)[0] ?? '';
    return { unit: normalizeUnit(word) ?? word, words: rest.toLowerCase(), grams: p.grams / (quantity && quantity > 0 ? quantity : 1) };
  });
}

/** How many grams an ingredient line weighs, or null when there's no sound way to tell. */
export function gramsFor(ing: IngredientLike, food: Food): number | null {
  const qty = ing.quantity;
  if (qty == null || !(qty > 0)) return null;
  const unit = normalizeUnit(ing.unit) ?? (ing.unit?.trim().toLowerCase() || null);
  const dim = unit ? unitDimension(unit) : 'count';
  if (dim === 'mass') return convert(qty, unit, 'g');
  const portions = portionUnits(food.portions);
  if (dim === 'volume') {
    const ml = convert(qty, unit, 'ml')!;
    const same = portions.find((p) => p.unit === unit);
    if (same) return qty * same.grams;
    const vol = portions.find((p) => unitDimension(p.unit) === 'volume' && normalizeUnit(p.unit));
    if (vol) return ml * (vol.grams / convert(1, vol.unit, 'ml')!);
    const d = density(ing.name);
    if (d) return ml * d;
    return LIQUID.test(ing.name.toLowerCase()) ? ml : null;
  }
  // Counted things: "2 eggs", "3 cloves garlic", "1 dozen eggs".
  const count = unit === 'dozen' ? qty * 12 : qty;
  const wanted = unit && unit !== 'dozen' && unit !== 'each' ? unit : null;
  const countable = portions.filter((p) => unitDimension(p.unit) === 'count');
  if (wanted) {
    const hit = countable.find((p) => p.unit === wanted || p.words.includes(wanted));
    return hit ? count * hit.grams : null;
  }
  const hit = countable.find((p) => /\bmedium\b/.test(p.words)) ?? countable.find((p) => /\b(large|whole|each|item|fruit|egg)\b/.test(p.words))
    ?? countable.find((p) => !/\b(cup|slice|serving|package|container|oz|lb|tbsp|tsp|pat|stick)\b/.test(p.words));
  return hit ? count * hit.grams : null;
}

// ---------- Looking foods up (with a cache) ----------

type FetchJson = (url: string) => Promise<unknown>;

const realFetch: FetchJson = async (url) => {
  const res = await fetch(url, { headers: { 'user-agent': 'NighttimeNinja/1.0 (self-hosted kitchen app)' }, signal: AbortSignal.timeout(10000) });
  if (res.status === 429) throw new RateLimited();
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
};

export class RateLimited extends Error {}

function ensureCache(db: DatabaseSync): void {
  // A cache, not household data: safe to drop, so it's made here rather than as a migration.
  db.exec(`CREATE TABLE IF NOT EXISTS nutrition_foods (
    term TEXT PRIMARY KEY,
    food TEXT,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
}

async function searchUsda(term: string, get: FetchJson): Promise<Food | null> {
  const n = config.nutrition;
  const q = new URLSearchParams({ api_key: n.usdaKey, query: term, dataType: 'Foundation,SR Legacy', pageSize: '25', requireAllWords: 'true' });
  const data = await get(`${n.usdaUrl}/foods/search?${q}`) as { foods?: UsdaFood[] };
  const foods = (data.foods ?? []).map(fromUsda).filter((f): f is Food => !!f);
  return pickBest(term, foods);
}

async function searchOff(term: string, get: FetchJson): Promise<Food | null> {
  const q = new URLSearchParams({ search_terms: term, search_simple: '1', action: 'process', json: '1', page_size: '10', fields: 'code,product_name,serving_quantity,nutriments' });
  const data = await get(`${config.nutrition.offUrl}/cgi/search.pl?${q}`) as { products?: OffProduct[] };
  const foods = (data.products ?? []).map(fromOff).filter((f): f is Food => !!f);
  return pickBest(term, foods);
}

/** The best food for an ingredient name, from the cache, USDA, then Open Food Facts. */
export async function findFood(db: DatabaseSync, name: string, get: FetchJson = realFetch): Promise<Food | null> {
  const term = searchTerm(name);
  if (!term) return null;
  ensureCache(db);
  // Hits are kept; misses are tried again after a week, in case the name or the databases changed.
  const cached = db.prepare("SELECT food FROM nutrition_foods WHERE term = ? AND (food IS NOT NULL OR fetched_at > datetime('now', '-7 days'))").get(term) as Row | undefined;
  if (cached) return cached.food ? JSON.parse(cached.food as string) as Food : null;
  let food = await searchUsda(term, get);
  // "yellow onion" → "onion" when the full name finds nothing.
  const last = term.split(' ').at(-1)!;
  if (!food && last !== term) food = await searchUsda(last, get);
  if (!food) food = await searchOff(term, get).catch((e) => { if (e instanceof RateLimited) throw e; return null; });
  db.prepare('INSERT OR REPLACE INTO nutrition_foods (term, food) VALUES (?, ?)').run(term, food ? JSON.stringify(food) : null);
  return food;
}

export interface Counted { ingredient: string; food: string; source: 'usda' | 'off'; grams: number }
export interface Lookup {
  total: Nutrients; counted: Counted[]; missing: IngredientLike[]; skipped: string[];
  /** Why lookups stopped partway: USDA's hourly limit, or the databases couldn't be reached. */
  unavailable: 'rate-limit' | 'offline' | null;
}

/** Adds up a recipe's ingredients from food data. Lines without an amount (salt to taste) are skipped, not guessed. */
export async function lookupIngredients(db: DatabaseSync, ingredients: IngredientLike[], get: FetchJson = realFetch): Promise<Lookup> {
  const out: Lookup = { total: zero(), counted: [], missing: [], skipped: [], unavailable: null };
  for (const ing of ingredients) {
    if (ing.optional) continue;
    if (ing.quantity == null || !(ing.quantity > 0)) { out.skipped.push(ing.name); continue; }
    if (!config.nutrition.lookups || out.unavailable) { out.missing.push(ing); continue; }
    let food: Food | null = null;
    try {
      food = await findFood(db, ing.name, get);
    } catch (e) {
      // Don't keep waiting on a database that's down or out of lookups for the hour.
      out.unavailable = e instanceof RateLimited ? 'rate-limit' : 'offline';
    }
    const grams = food ? gramsFor(ing, food) : null;
    if (!food || grams == null) { out.missing.push(ing); continue; }
    addInto(out.total, food.per100g, grams / 100);
    out.counted.push({ ingredient: ing.name, food: food.description, source: food.source, grams: Math.round(grams) });
  }
  return out;
}
