// Ingredient swaps: what to use when the pantry is out of something a recipe needs. Like the units table, it's a
// hand-kept list of common, reliable kitchen swaps; Gordy covers anything it doesn't know.
import { ingredientMatches } from './recipe.ts';

export interface Swap {
  /** Pantry items the swap uses. Each entry lists alternatives: any one of them will do. */
  uses: string[][];
  /** How to do it, written per unit of the ingredient it replaces. */
  how: string;
}

interface SwapEntry {
  /** Names the ingredient goes by. A recipe ingredient matches when it is this food or a more specific kind of it. */
  names: string[];
  swaps: Swap[];
}

const SWAPS: SwapEntry[] = [
  // Dairy
  { names: ['buttermilk'], swaps: [
    { uses: [['milk'], ['lemon juice', 'white vinegar', 'lemon']], how: '1 cup milk + 1 tbsp lemon juice or white vinegar per cup. Let it sit 5 minutes.' },
    { uses: [['plain yogurt', 'greek yogurt'], ['milk']], how: '3/4 cup plain yogurt + 1/4 cup milk per cup, stirred smooth.' },
  ] },
  { names: ['sour cream'], swaps: [
    { uses: [['greek yogurt', 'plain yogurt']], how: 'The same amount of plain Greek yogurt.' },
  ] },
  { names: ['plain yogurt', 'greek yogurt'], swaps: [
    { uses: [['sour cream']], how: 'The same amount of sour cream.' },
  ] },
  { names: ['heavy cream', 'heavy whipping cream', 'whipping cream'], swaps: [
    { uses: [['milk'], ['butter']], how: '3/4 cup milk + 1/4 cup melted butter per cup. Good for cooking and baking, but it won\'t whip.' },
    { uses: [['half and half']], how: 'The same amount of half and half for sauces and soups. It won\'t whip.' },
  ] },
  { names: ['half and half', 'half & half', 'half-and-half'], swaps: [
    { uses: [['milk'], ['heavy cream', 'whipping cream']], how: '1/2 cup milk + 1/2 cup heavy cream per cup.' },
    { uses: [['milk'], ['butter']], how: '1 cup milk + 1 tbsp melted butter per cup.' },
  ] },
  { names: ['milk'], swaps: [
    { uses: [['evaporated milk']], how: '1/2 cup evaporated milk + 1/2 cup water per cup.' },
    { uses: [['powdered milk', 'dry milk']], how: 'Mix powdered milk with water as the package says.' },
    { uses: [['half and half']], how: '1/2 cup half and half + 1/2 cup water per cup.' },
  ] },
  { names: ['evaporated milk'], swaps: [
    { uses: [['milk']], how: 'Simmer 2 1/4 cups milk gently until it is down to 1 cup.' },
  ] },
  { names: ['ricotta'], swaps: [
    { uses: [['cottage cheese']], how: 'The same amount of cottage cheese, blended or mashed smooth.' },
  ] },
  { names: ['parmesan', 'parmesan cheese', 'parmigiano reggiano'], swaps: [
    { uses: [['pecorino', 'pecorino romano', 'romano cheese']], how: 'The same amount of Pecorino Romano. It\'s a little saltier.' },
  ] },
  { names: ['butter'], swaps: [
    { uses: [['vegetable oil', 'canola oil']], how: '3/4 cup oil per cup of melted butter. Best in muffins and quick breads, not cookies.' },
    { uses: [['coconut oil']], how: 'The same amount of coconut oil.' },
  ] },
  { names: ['mayonnaise', 'mayo'], swaps: [
    { uses: [['greek yogurt', 'plain yogurt', 'sour cream']], how: 'The same amount of plain Greek yogurt or sour cream, in dressings and dips.' },
  ] },

  // Eggs (for baking)
  { names: ['egg'], swaps: [
    { uses: [['ground flaxseed', 'flaxseed meal', 'flax seed']], how: '1 tbsp ground flaxseed + 3 tbsp water per egg. Let it sit 5 minutes. For baking.' },
    { uses: [['applesauce']], how: '1/4 cup unsweetened applesauce per egg. For baking.' },
    { uses: [['banana']], how: '1/4 cup mashed ripe banana per egg. For baking; it tastes of banana.' },
  ] },

  // Baking
  { names: ['brown sugar'], swaps: [
    { uses: [['sugar', 'white sugar', 'granulated sugar'], ['molasses']], how: '1 cup white sugar + 1 tbsp molasses per cup.' },
    { uses: [['sugar', 'white sugar', 'granulated sugar']], how: 'The same amount of white sugar. A little less chewy.' },
  ] },
  { names: ['powdered sugar', 'confectioners sugar', 'icing sugar'], swaps: [
    { uses: [['sugar', 'white sugar', 'granulated sugar'], ['cornstarch']], how: 'Blend 1 cup sugar + 1 tbsp cornstarch until fine as dust, per cup.' },
  ] },
  { names: ['baking powder'], swaps: [
    { uses: [['baking soda'], ['cream of tartar']], how: '1/4 tsp baking soda + 1/2 tsp cream of tartar per tsp.' },
  ] },
  { names: ['self-rising flour', 'self rising flour'], swaps: [
    { uses: [['all-purpose flour', 'flour'], ['baking powder'], ['salt']], how: '1 cup flour + 1 1/2 tsp baking powder + 1/4 tsp salt per cup.' },
  ] },
  { names: ['cake flour'], swaps: [
    { uses: [['all-purpose flour', 'flour'], ['cornstarch']], how: '1 cup flour, take out 2 tbsp, add 2 tbsp cornstarch and sift, per cup.' },
  ] },
  { names: ['cornstarch', 'corn starch'], swaps: [
    { uses: [['all-purpose flour', 'flour']], how: '2 tbsp flour per tbsp cornstarch, for thickening.' },
  ] },
  { names: ['cream of tartar'], swaps: [
    { uses: [['lemon juice', 'white vinegar']], how: 'Twice as much lemon juice or white vinegar.' },
  ] },
  { names: ['honey'], swaps: [
    { uses: [['maple syrup', 'agave', 'agave nectar']], how: 'The same amount of maple syrup or agave.' },
  ] },
  { names: ['maple syrup'], swaps: [
    { uses: [['honey']], how: 'The same amount of honey.' },
  ] },
  { names: ['molasses'], swaps: [
    { uses: [['honey', 'maple syrup', 'dark corn syrup']], how: 'The same amount of honey or maple syrup. Lighter flavor.' },
  ] },
  { names: ['vanilla extract'], swaps: [
    { uses: [['maple syrup']], how: 'The same amount of maple syrup.' },
  ] },
  { names: ['pumpkin pie spice'], swaps: [
    { uses: [['cinnamon'], ['ginger'], ['nutmeg']], how: '1/2 tsp cinnamon + 1/4 tsp ginger + 1/8 tsp nutmeg per tsp.' },
  ] },
  { names: ['bread crumbs', 'breadcrumbs', 'panko'], swaps: [
    { uses: [['crackers', 'saltines']], how: 'The same amount of crackers, crushed fine.' },
    { uses: [['rolled oats', 'oats']], how: 'The same amount of oats, pulsed in a blender.' },
  ] },

  // Savory
  { names: ['garlic'], swaps: [
    { uses: [['garlic powder']], how: '1/8 tsp garlic powder per clove.' },
  ] },
  { names: ['onion'], swaps: [
    { uses: [['onion powder']], how: '1 tbsp onion powder per medium onion.' },
  ] },
  { names: ['shallot'], swaps: [
    { uses: [['onion']], how: 'The same amount of onion, chopped fine. A little stronger.' },
  ] },
  { names: ['green onion', 'scallion', 'spring onion'], swaps: [
    { uses: [['shallot', 'onion']], how: 'Half as much shallot or onion, chopped fine.' },
  ] },
  { names: ['lemon juice'], swaps: [
    { uses: [['lime juice', 'lime']], how: 'The same amount of lime juice.' },
    { uses: [['white vinegar', 'apple cider vinegar']], how: 'Half as much vinegar.' },
  ] },
  { names: ['lime juice'], swaps: [
    { uses: [['lemon juice', 'lemon']], how: 'The same amount of lemon juice.' },
  ] },
  { names: ['rice vinegar', 'rice wine vinegar'], swaps: [
    { uses: [['apple cider vinegar', 'white wine vinegar']], how: 'The same amount of apple cider or white wine vinegar.' },
  ] },
  { names: ['red wine vinegar'], swaps: [
    { uses: [['white wine vinegar', 'apple cider vinegar']], how: 'The same amount of white wine or apple cider vinegar.' },
  ] },
  { names: ['apple cider vinegar'], swaps: [
    { uses: [['white wine vinegar', 'white vinegar', 'lemon juice']], how: 'The same amount of white wine vinegar or lemon juice.' },
  ] },
  { names: ['white wine'], swaps: [
    { uses: [['chicken broth', 'vegetable broth']], how: 'The same amount of broth, plus a splash of vinegar or lemon juice.' },
  ] },
  { names: ['red wine'], swaps: [
    { uses: [['beef broth']], how: 'The same amount of beef broth, plus a splash of red wine vinegar.' },
  ] },
  { names: ['chicken broth', 'chicken stock'], swaps: [
    { uses: [['vegetable broth']], how: 'The same amount of vegetable broth.' },
    { uses: [['chicken bouillon', 'bouillon']], how: '1 bouillon cube or 1 tsp bouillon paste + 1 cup hot water per cup.' },
  ] },
  { names: ['beef broth', 'beef stock'], swaps: [
    { uses: [['beef bouillon', 'bouillon']], how: '1 bouillon cube or 1 tsp bouillon paste + 1 cup hot water per cup.' },
    { uses: [['chicken broth', 'vegetable broth']], how: 'The same amount of chicken or vegetable broth. Lighter flavor.' },
  ] },
  { names: ['vegetable broth', 'vegetable stock'], swaps: [
    { uses: [['chicken broth']], how: 'The same amount of chicken broth (not vegetarian).' },
  ] },
  { names: ['soy sauce'], swaps: [
    { uses: [['tamari', 'coconut aminos']], how: 'The same amount of tamari or coconut aminos.' },
  ] },
  { names: ['worcestershire sauce'], swaps: [
    { uses: [['soy sauce']], how: 'The same amount of soy sauce.' },
  ] },
  { names: ['tomato paste'], swaps: [
    { uses: [['tomato sauce']], how: '3 tbsp tomato sauce per tbsp paste; cook it down a little longer.' },
    { uses: [['ketchup']], how: 'The same amount of ketchup. A bit sweeter.' },
  ] },
  { names: ['tomato sauce'], swaps: [
    { uses: [['tomato paste']], how: '1/2 cup tomato paste + 1/2 cup water per cup.' },
  ] },
  { names: ['dijon mustard'], swaps: [
    { uses: [['yellow mustard']], how: 'The same amount of yellow mustard. Milder.' },
  ] },
  { names: ['vegetable oil', 'canola oil'], swaps: [
    { uses: [['olive oil', 'avocado oil', 'canola oil', 'vegetable oil']], how: 'The same amount of another oil.' },
    { uses: [['butter']], how: 'The same amount of melted butter, in baking.' },
  ] },
];

/** The swaps the table knows for a recipe ingredient, best first. Empty when it knows none. */
export function swapsFor(ingredient: string): Swap[] {
  const entry = SWAPS.find((e) => e.names.some((n) => ingredientMatches(ingredient, n)));
  if (!entry) return [];
  // A swap can't use the ingredient it replaces (canola oil for canola oil).
  return entry.swaps
    .map((s) => ({ ...s, uses: s.uses.map((alts) => alts.filter((a) => !ingredientMatches(ingredient, a))) }))
    .filter((s) => s.uses.every((alts) => alts.length));
}

export interface SwapInStock extends Swap {
  /** True when the pantry has something for every part of the swap. */
  ready: boolean;
  /** Parts the pantry is out of, named by their first choice. */
  short: string[];
}

/** The table's swaps for an ingredient, checked against the pantry; the ones you can make now come first. */
export function swapsInStock(ingredient: string, have: (name: string) => boolean): SwapInStock[] {
  return swapsFor(ingredient)
    .map((s) => {
      const short = s.uses.filter((alts) => !alts.some(have)).map((alts) => alts[0]);
      return { ...s, ready: short.length === 0, short };
    })
    .sort((a, b) => Number(b.ready) - Number(a.ready));
}
