// What the main routes answer with, for the API reference. The request side comes from each route's schema
// (schemas.ts); this file is the response side. openapi.test.ts calls these routes and checks every answer has
// exactly the fields written here, so the reference can't drift from what the server sends.
type Json = Record<string, unknown>;

const str = { type: 'string' };
const num = { type: 'number' };
const bool = { type: 'boolean' };
const nullable = (t: Json, description?: string): Json => ({ type: [t.type as string, 'null'], ...(description ? { description } : {}) });
const arr = (items: Json, description?: string): Json => ({ type: 'array', items, ...(description ? { description } : {}) });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
/** An object whose fields are all always present (null when empty). */
const obj = (properties: Record<string, Json>, description?: string): Json => ({
  type: 'object', properties, required: Object.keys(properties), ...(description ? { description } : {}),
});
const date = { type: 'string', description: 'YYYY-MM-DD' };
const time = { type: 'string', description: 'UTC, "YYYY-MM-DD HH:MM:SS"' };

export const SHAPES: Record<string, Json> = {
  Id: obj({ id: str }),
  Me: obj({
    user: obj({
      id: str, name: str, username: nullable(str), email: nullable(str), avatar: str, theme: str,
      units: { type: 'string', enum: ['us', 'metric'] }, isAdmin: bool, lastHomeId: nullable(str),
    }),
    homes: arr(obj({ id: str, name: str, role: { type: 'string', enum: ['manager', 'member'] }, currency: str, hiddenPages: arr(str) })),
  }),
  Home: obj({
    id: str, name: str, role: { type: 'string', enum: ['manager', 'member'] }, joinCode: nullable(str), calendarUrl: nullable(str),
    members: arr(obj({ id: str, name: str, avatar: str, role: str, joined_at: time, diets: arr(str), allergies: arr(str) })),
    settings: obj({
      zipCode: nullable(str), stores: arr(str), krogerLocationId: nullable(str), locations: arr(str), categories: arr(str),
      equipment: arr(str), hiddenPages: arr(str), currency: str,
      autoListLow: { type: 'boolean', description: 'Things that run low go on the shopping list by themselves' },
    }),
  }),
  Item: obj({
    id: str, name: str, category: str, location: str, icon: nullable(str), photo: nullable(str),
    quantity: num, unit: nullable(str, 'Null means a count'), lowThreshold: nullable(num), barcode: nullable(str),
    expiresOn: nullable(date), markedLow: bool, frozenOn: nullable(date), sizeQuantity: nullable(num, 'What one holds, e.g. 15 for a 15 oz can'),
    sizeUnit: nullable(str), isLow: { type: 'boolean', description: 'Marked low, or at or under lowThreshold' },
    onShoppingList: bool, updatedAt: time,
  }, 'A pantry item'),
  HistoryEntry: obj({
    id: num, itemId: nullable(str), itemName: str, delta: num, unit: nullable(str), quantityAfter: nullable(num),
    reason: { type: 'string', description: 'e.g. "bought", "cooked Omelette", "undo: bought"' }, createdAt: time, userName: nullable(str),
  }, 'One change to the pantry'),
  ShoppingList: obj({ id: str, name: str, open: { type: 'number', description: 'Things still to buy on it' }, main: bool }),
  ShoppingItem: obj({
    id: str, name: str, quantity: nullable(num), unit: nullable(str), category: str, note: nullable(str), checked: bool,
    createdAt: time, checkedAt: nullable(time), addedBy: nullable(str, 'Who added it'), price: nullable(num), store: nullable(str),
    lastPrice: nullable(num, 'What it cost last time'), listId: nullable(str),
  }),
  RecipeCard: obj({
    id: str, title: str, image: nullable(str), servings: nullable(num), tags: arr(str), totalMinutes: nullable(num),
    ingredientCount: num, isPublic: bool,
    ready: { type: 'string', enum: ['ready', 'almost', 'missing'], description: 'Whether the pantry has what it needs' },
    missing: arr(str), swappable: arr(str), favorite: bool, rating: nullable(num), collections: arr(str),
    costPerServing: nullable(num), usesExpiring: arr(str), dietWarnings: num, missingTools: arr(str),
  }, 'A recipe in the recipe list'),
  Ingredient: obj({
    name: str, quantity: nullable(num), unit: nullable(str), note: nullable(str), optional: bool,
    matched: arr(str, 'Pantry items it was matched to'), linked: bool,
    availability: { type: 'string', enum: ['have', 'low', 'missing', 'unknown'] },
  }),
  Recipe: obj({
    id: str, title: str, description: str, servings: nullable(num), prepMinutes: nullable(num), cookMinutes: nullable(num),
    sourceUrl: nullable(str), image: nullable(str), instructions: arr(str), tags: arr(str), isPublic: bool, noPublicShare: bool,
    shareSlug: nullable(str), createdAt: time, updatedAt: time, ingredients: arr(ref('Ingredient')),
    status: { type: 'string', enum: ['ready', 'almost', 'missing'] }, missing: arr(str), swappable: arr({ type: 'object' }), canAskGordy: bool,
    cost: { type: 'object', description: 'total, perServing, priced, of, unpriced' }, favorite: bool, rating: nullable(num), notes: str,
    collections: arr(str), cookCount: num, lastCooked: nullable(time), dietClashes: arr({ type: 'object' }), missingTools: arr(str),
    nutrition: { type: ['object', 'null'], description: 'Per serving, when known' }, parent: { type: ['object', 'null'], description: 'The recipe this is a variation of' },
    variations: arr({ type: 'object' }),
  }, 'One recipe in full, checked against the pantry'),
  CookResult: obj({
    used: arr(obj({ name: str, amount: num, unit: nullable(str) }), 'What came out of the pantry'),
    skipped: arr(str, 'Ingredients not in the pantry'),
    unmeasured: arr(str, "In the pantry, but in amounts the recipe's couldn't be worked out from, so left alone"),
    historyIds: arr(num, 'Pass to POST /history/undo to put it all back'),
  }),
  Meal: obj({
    id: str, date, slot: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] }, recipeId: nullable(str), title: nullable(str),
    image: nullable(str), note: nullable(str), cookedAt: nullable(time), cookId: nullable(str, 'Who is cooking'), cookName: nullable(str),
    nutrition: { type: ['object', 'null'], description: 'One serving of the recipe, when known' },
  }, 'A meal on the plan'),
  HaSummary: obj({
    shopping_count: num, shopping: arr(str), low_stock_count: num, low_stock: arr(str), out_of_stock_count: num, out_of_stock: arr(str),
    expiring_soon: arr(str), todays_meals: arr(str), tonight: nullable(str), tonight_cook: nullable(str), tonight_recipe_id: nullable(str),
    tonight_cooked: bool, ready_to_cook_count: num, recipe_count: num, item_count: num, ready_to_cook: arr(str),
  }, 'One sensor for Home Assistant'),
};

/** "METHOD /fastify/url" -> what a 200 holds: a shape's name, or [name] for a list of them. */
export const RESPONSES: Record<string, string | [string]> = {
  'GET /api/me': 'Me',
  'POST /api/homes': 'Id',
  'GET /api/homes/:homeId': 'Home',
  'GET /api/homes/:homeId/items': ['Item'],
  'POST /api/homes/:homeId/items': 'Item',
  'GET /api/homes/:homeId/history': ['HistoryEntry'],
  'GET /api/homes/:homeId/recipes': ['RecipeCard'],
  'POST /api/homes/:homeId/recipes': 'Id',
  'GET /api/homes/:homeId/recipes/:id': 'Recipe',
  'POST /api/homes/:homeId/recipes/:id/cook': 'CookResult',
  'GET /api/homes/:homeId/shopping': ['ShoppingItem'],
  'POST /api/homes/:homeId/shopping': ['ShoppingItem'],
  'PATCH /api/homes/:homeId/shopping/:id': 'ShoppingItem',
  'GET /api/homes/:homeId/shopping/lists': ['ShoppingList'],
  'GET /api/homes/:homeId/shopping/history': ['ShoppingItem'],
  'GET /api/homes/:homeId/mealplan': ['Meal'],
  'POST /api/homes/:homeId/mealplan': 'Meal',
  'GET /api/homes/:homeId/ha/summary': 'HaSummary',
};

/** The OpenAPI schema for a route's 200, or null when it isn't written down yet. */
export function responseSchema(method: string, url: string): Json | null {
  const r = RESPONSES[`${method} ${url}`];
  if (!r) return null;
  return Array.isArray(r) ? { type: 'array', items: ref(r[0]) } : ref(r);
}
