import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Modal, useDialogs } from '../components/Dialog.tsx';
import { api, fileToDataUrl, type IngredientSwap, type Item, type Nutrition, type RecipeFull } from '../api.ts';
import { revalidate, useApp, useLoad } from '../state.tsx';
import { useListPicker } from '../components/ListPicker.tsx';
import { amount, minutes, todayIso } from '../format.ts';
import { celsiusToFahrenheitText } from '../../../shared/units.ts';
import { findTimers } from '../../../shared/timers.ts';
import { startTimer, useWakeLock } from '../components/Timers.tsx';
import { canListen, say, useVoice } from '../components/Voice.tsx';
import { ingredientMatches } from '../../../shared/recipe.ts';
import { READY_LABEL } from './Recipes.tsx';
import { Icon } from '../components/Icon.tsx';
import { recipeEmoji, recipeTint } from '../recipeArt.ts';
import { dollars } from '../components/Spending.tsx';
import { kidJobs, type KidJob } from '../../../shared/kidjobs.ts';
import { EmptyState } from '../components/EmptyState.tsx';
import { t } from '../i18n.ts';

/** Lets someone say "this ingredient is that pantry item". Saved for the whole home, so every recipe uses it. */
function MatchPicker({ ingredient, onClose }: { ingredient: string; onClose: (changed: boolean) => void }) {
  const { base, toast, me } = useApp();
  const [items] = useLoad<Item[]>(`${base}/items`);
  const [q, setQ] = useState('');
  const save = async (itemId: string | null, label: string) => {
    await api(`${base}/ingredient-links`, { method: 'PUT', body: { ingredient, itemId } });
    toast(label);
    onClose(true);
  };
  const shown = (items ?? []).filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal label="Match an ingredient" onClose={() => onClose(false)}>
      <h2>What do you use for “{ingredient}”?</h2>
      <p className="small muted" style={{ margin: 0 }}>Pick it once and every recipe that calls for {ingredient} will use it.</p>
      <input placeholder="Search the pantry" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="list" style={{ maxHeight: 340, overflow: 'auto' }}>
        {shown.map((i) => (
          <button key={i.id} className="list-item ghost" style={{ justifyContent: 'flex-start', borderRadius: 0 }} onClick={() => save(i.id, `${ingredient} → ${i.name}`)}>
            <span style={{ fontSize: '1.4rem' }}>{i.icon}</span>
            <span style={{ flex: 1, textAlign: 'left' }}>{i.name}</span>
            <span className="small muted">{amount(i.quantity, i.unit, me?.user.units)}</span>
          </button>
        ))}
        {items && !shown.length && <p className="muted">Nothing in the pantry matches that.</p>}
      </div>
      <div className="row">
        <button onClick={() => save(null, 'Back to automatic matching')}>Let the app decide</button>
        <span className="spacer" />
        <button className="ghost" onClick={() => onClose(false)}>Cancel</button>
      </div>
    </Modal>
  );
}

/** Tap-to-start timers for the times a step mentions. */
function StepTimers({ step, title }: { step: string; title: string }) {
  const found = findTimers(step);
  if (!found.length) return null;
  return (
    <span className="row" style={{ gap: 6, marginTop: 6 }}>
      {found.map((t) => (
        <button key={t.label} className="chip" onClick={() => startTimer(`${title}: ${t.label}`, t.seconds)}>
          ⏱ {t.label}
        </button>
      ))}
    </span>
  );
}

/** Where a nutrition count came from, in a sentence. */
function nutritionSource(n: Nutrition): string {
  const sources = [...new Set((n.counted ?? []).map((c) => (c.source === 'usda' ? 'USDA FoodData Central' : 'Open Food Facts')))].join(' and ');
  if (n.source === 'data') return `From ${sources} food data.`;
  if (n.source === 'mixed') return `From ${sources} food data, with an AI estimate for ${n.estimated?.join(', ')}.`;
  return 'An AI estimate from the ingredients, so treat it as approximate.';
}

/** Nutrition per serving from real food data, with the AI filling only what the databases can't match. */
function NutritionCard({ recipeId, nutrition, onChange }: { recipeId: string; nutrition: Nutrition | null; onChange: () => void }) {
  const { base, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const lookUp = async () => {
    setBusy(true);
    try { await api(`${base}/recipes/${recipeId}/nutrition`, { body: {} }); onChange(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const rows: [string, number | undefined, string][] = nutrition ? [
    ['Calories', nutrition.calories, ''], ['Protein', nutrition.proteinG, ' g'], ['Carbs', nutrition.carbsG, ' g'], ['Fat', nutrition.fatG, ' g'],
    ['Fiber', nutrition.fiberG, ' g'], ['Sugar', nutrition.sugarG, ' g'], ['Sodium', nutrition.sodiumMg, ' mg'],
  ] : [];
  const left = [...(nutrition?.missing ?? []), ...(nutrition?.skipped ?? [])];
  return (
    <div className="card stack">
      <div className="row">
        <h2 style={{ flex: 1, margin: 0 }}>Nutrition</h2>
        <button className="ghost" disabled={busy} onClick={lookUp}>{busy ? 'Looking it up…' : nutrition ? '↻ Look up again' : 'Look up'}</button>
      </div>
      {nutrition ? (
        <>
          <div className="nutrition">{rows.map(([k, v, u]) => <div key={k}><strong>{v}{u}</strong><span className="small muted">{k}</span></div>)}</div>
          <p className="small muted" style={{ margin: 0 }}>
            Per serving ({nutrition.servings} servings). {nutritionSource(nutrition)}
            {left.length > 0 && ` Not counted: ${left.join(', ')}.`}
          </p>
          {!!nutrition.counted?.length && (
            <details className="small">
              <summary>Which foods were used</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {nutrition.counted.map((c) => <li key={c.ingredient}>{c.ingredient}: {c.grams} g of <span className="muted">{c.food}</span></li>)}
              </ul>
            </details>
          )}
        </>
      ) : <p className="small muted" style={{ margin: 0 }}>Get calories, protein, carbs and fat per serving from USDA and Open Food Facts data.</p>}
    </div>
  );
}

const AVAIL = { have: ['ok', '✓'], unknown: ['ok', '✓'], low: ['warn', 'low'], missing: ['bad', 'need'] } as const;

/** One swap: what to use, and whether the pantry has it. */
function SwapLine({ swap }: { swap: IngredientSwap }) {
  return (
    <li>
      {swap.ready ? '✅ ' : ''}{swap.how}
      {!swap.ready && !!swap.short.length && <span className="muted"> (out of {swap.short.join(', ')})</span>}
    </li>
  );
}

/** Swaps for an ingredient the pantry is out of: the built-in table's, then Gordy's when the table has nothing you can make. */
function Swaps({ recipeId, ingredient, swaps, canAsk }: { recipeId: string; ingredient: string; swaps: IngredientSwap[]; canAsk: boolean }) {
  const { base, toast } = useApp();
  const [gordy, setGordy] = useState<IngredientSwap[] | null>(null);
  const [busy, setBusy] = useState(false);
  const askGordy = async () => {
    setBusy(true);
    try {
      const r = await api<{ swaps: IngredientSwap[] }>(`${base}/recipes/${recipeId}/swap`, { body: { ingredient } });
      setGordy(r.swaps);
      if (!r.swaps.length) toast(`Gordy has no swap for ${ingredient}`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const offerGordy = canAsk && gordy === null && !swaps.some((s) => s.ready);
  if (!swaps.length && !offerGordy && !gordy?.length) return null;
  return (
    <span className="small swaps" style={{ display: 'block' }}>
      {!!swaps.length && (
        <>
          <span className="muted">🔁 Swap:</span>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{swaps.map((s) => <SwapLine key={s.how} swap={s} />)}</ul>
        </>
      )}
      {!!gordy?.length && (
        <>
          <span className="muted">🦝 Gordy says:</span>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{gordy.map((s) => <SwapLine key={s.how} swap={s} />)}</ul>
        </>
      )}
      {offerGordy && <button className="ghost small" disabled={busy} onClick={askGordy}>{busy ? 'Asking Gordy…' : 'Ask Gordy for a swap'}</button>}
    </span>
  );
}

const AGES = [3, 5, 8, 11] as const;

interface DenKid { id: string; name: string; age: number | null }

/** With Den Duty linked: a button per kid old enough for the job, which sends it to them as a one-off chore for today. */
function AskKids({ recipeId, job, kids }: { recipeId: string; job: KidJob; kids: DenKid[] }) {
  const { base, toast } = useApp();
  const [asked, setAsked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const able = kids.filter((k) => k.age == null || k.age >= job.age);
  if (!able.length) return null;
  const ask = async (kid: DenKid) => {
    setBusy(kid.id);
    try {
      const r = await api<{ points: number }>(`${base}/denduty/chores`, { body: { kidId: kid.id, task: job.task, recipeId, dueDate: todayIso() } });
      setAsked((a) => [...a, kid.id]);
      toast(`Sent to ${kid.name} in Den Duty${r.points ? ` (${r.points} points)` : ''}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <span className="row" style={{ gap: 6, marginTop: 4, alignItems: 'center' }}>
      {able.map((k) => asked.includes(k.id)
        ? <button key={k.id} className="chip on" disabled style={{ opacity: 1 }} aria-live="polite">✓ Asked {k.name}</button>
        : <button key={k.id} className="chip" disabled={busy === k.id} onClick={() => void ask(k)}>🙋 Ask {k.name} to help</button>)}
    </span>
  );
}

/** Jobs kids can do on this recipe, for the age picked (remembered on this device). */
function KidJobs({ recipe }: { recipe: Pick<RecipeFull, 'id' | 'ingredients' | 'instructions'> }) {
  const { base } = useApp();
  const [den] = useLoad<{ linked: boolean }>(`${base}/denduty`);
  const [kids] = useLoad<DenKid[]>(den?.linked ? `${base}/denduty/kids` : null, [den?.linked]);
  const [age, setAge] = useState<KidJob['age'] | null>(() => {
    try { const a = Number(localStorage.getItem('nn-kid-age')); return (AGES as readonly number[]).includes(a) ? (a as KidJob['age']) : null; } catch { return null; }
  });
  const pick = (a: KidJob['age'] | null) => {
    setAge(a);
    try { if (a) localStorage.setItem('nn-kid-age', String(a)); else localStorage.removeItem('nn-kid-age'); } catch { /* private mode */ }
  };
  const jobs = age ? kidJobs(recipe, age) : [];
  return (
    <div className="card stack">
      <div className="row">
        <h2 style={{ margin: 0, flex: 1 }}>👧 Little helpers</h2>
        <div className="chips">
          {AGES.map((a) => (
            <button key={a} className={`chip${age === a ? ' on' : ''}`} aria-pressed={age === a} aria-label={`Helper aged ${a} and up`}
              onClick={() => pick(age === a ? null : a)}>{a}+</button>
          ))}
        </div>
      </div>
      {!age && <p className="small muted" style={{ margin: 0 }}>Cooking with kids? Pick their age for jobs they can do on this recipe.</p>}
      {age && (
        <ul style={{ margin: 0 }}>
          {jobs.map((j) => (
            <li key={j.task}>
              {j.task} <span className="small muted">({j.age}+)</span>
              {!!kids?.length && <AskKids recipeId={recipe.id} job={j} kids={kids} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RecipeDetail() {
  const { id } = useParams();
  const { base, me, toast } = useApp();
  const { pick, picker } = useListPicker();
  const dialogs = useDialogs();
  const nav = useNavigate();
  const [servings, setServings] = useState<number | null>(null);
  const [recipe, reload, loadError] = useLoad<RecipeFull>(`${base}/recipes/${id}${servings ? `?servings=${servings}` : ''}`, [servings]);
  const [cookMode, setCookMode] = useState(false);
  const [done, setDone] = useState<Set<number>>(new Set());
  /** Ingredients ticked off in cook mode, once they're measured out. */
  const [got, setGot] = useState<Set<number>>(new Set());
  const [stepAt, setStepAt] = useState(0);
  useWakeLock(cookMode);
  const [voice, setVoice] = useState(false);
  const voiceOn = cookMode && voice;
  const { heard, error: voiceError } = useVoice(voiceOn, (c) => {
    if (!recipe) return;
    const steps = recipe.instructions;
    const read = (n: number) => say(`Step ${n + 1}. ${units === 'us' ? celsiusToFahrenheitText(steps[n]) : steps[n]}`);
    if (c.kind === 'next') {
      if (stepAt < steps.length - 1) { setDone((d) => new Set(d).add(stepAt)); setStepAt(stepAt + 1); read(stepAt + 1); } else say("That's the last step. Enjoy!");
    } else if (c.kind === 'back') {
      if (stepAt > 0) { setStepAt(stepAt - 1); read(stepAt - 1); }
    } else if (c.kind === 'repeat') read(stepAt);
    else if (c.kind === 'ingredients') say(recipe.ingredients.map((i) => `${amount(i.quantity == null ? null : i.quantity * factor, i.unit, units)} ${i.name}`.trim()).join(', '));
    else if (c.kind === 'howMuch') {
      const i = recipe.ingredients.find((x) => ingredientMatches(x.name, c.what) || ingredientMatches(c.what, x.name));
      say(i ? `${amount(i.quantity == null ? null : i.quantity * factor, i.unit, units) || 'Some'} ${i.name}` : `I don't see ${c.what} in this recipe.`);
    } else if (c.kind === 'timer') { startTimer(`${recipe.title}: ${c.label}`, c.seconds); say(`Timer set for ${c.label}.`); }
    else if (c.kind === 'stepTimer') {
      const t = findTimers(steps[stepAt])[0];
      if (t) { startTimer(`${recipe.title}: ${t.label}`, t.seconds); say(`Timer set for ${t.label}.`); } else say('This step has no time in it. Say, set a timer for ten minutes.');
    } else if (c.kind === 'stop') { setVoice(false); say('Okay, I stopped listening.'); }
  });
  const [planDate, setPlanDate] = useState<string | null>(null);
  const [matching, setMatching] = useState<string | null>(null);

  // No "are you sure?": the recipe goes at once and the toast offers Undo for a few minutes, like the rest of the app.
  async function remove() {
    const title = recipe!.title;
    const r = await api<{ undo?: string }>(`${base}/recipes/${id}`, { method: 'DELETE' });
    revalidate(`${base}/recipes`);
    nav('/recipes');
    toast(t('Deleted {title}', { title }), r.undo ? async () => {
      await api(`${base}/recipes/restore`, { body: { undo: r.undo } });
      revalidate(`${base}/recipes`);
      nav(`/recipes/${id}`);
    } : undefined);
  }

  if (!recipe) {
    if (!loadError) return <div className="card">{t('Loading…')}</div>;
    return navigator.onLine
      ? <EmptyState art="🍽️" title={t('Recipe not found')} actions={<Link className="btn" to="/recipes">{t('Back to recipes')}</Link>}>{t('It may have been deleted, or the link is wrong.')}</EmptyState>
      : <EmptyState art="📡" title={t("This recipe isn't saved on this device")} actions={<><button onClick={() => void reload()}>{t('Try again')}</button><Link className="btn" to="/recipes">{t('Back to recipes')}</Link></>}>{t('Recipes you open while online stay available offline.')}</EmptyState>;
  }
  const factor = servings && recipe.servings ? servings / recipe.servings : 1;
  const units = me?.user.units ?? 'us';
  const [cls, label] = READY_LABEL[recipe.status];

  async function addPhoto(file: File | undefined) {
    if (!file) return;
    try {
      const { url } = await api<{ url: string }>(`${base}/uploads`, { body: { dataUrl: await fileToDataUrl(file, 1600, true) } });
      await api(`${base}/recipes/${id}/meta`, { method: 'PATCH', body: { image: url } });
      await reload();
      toast('Photo added');
    } catch (e) { toast((e as Error).message); }
  }

  async function cook() {
    if (!(await dialogs.confirm(`Take the ingredients for ${recipe!.title} out of the pantry?`, { okLabel: 'I cooked it' }))) return;
    const r = await api<{ used: unknown[]; skipped: string[]; unmeasured?: string[]; historyIds: number[] }>(`${base}/recipes/${id}/cook`, { body: { servings } });
    void reload();
    const left = await dialogs.prompt('Any leftovers? Say how many servings and they go in the fridge for 4 days.', '', { okLabel: 'Save leftovers' });
    const n = Number(left);
    let saved = '';
    if (left && n > 0) {
      try {
        await api(`${base}/recipes/${id}/leftovers`, { body: { servings: n } });
        saved = `. Saved ${n} serving${n === 1 ? '' : 's'} of leftovers`;
      } catch (e) {
        saved = `. Leftovers weren't saved: ${(e as Error).message}`;
      }
    }
    // Shown after the leftovers question, so its Undo isn't hidden behind that pop-up while it counts down.
    const unmeasured = r.unmeasured?.length ? `; check the amounts of ${r.unmeasured.join(', ')} (couldn't work them out)` : '';
    toast(`Used ${r.used.length} pantry items${r.skipped.length ? `; not in pantry: ${r.skipped.join(', ')}` : ''}${unmeasured}${saved}`,
      r.historyIds.length ? () => api(`${base}/history/undo`, { body: { ids: r.historyIds } }) : undefined);
  }

  async function toList(all: boolean) {
    const list = await pick();
    if (!list) return;
    const r = await api<{ added: unknown[] }>(`${base}/recipes/${id}/to-shopping`, { body: { servings, all, listId: list.id } });
    toast(r.added.length ? `Added ${r.added.length} items to ${list.label}` : 'You already have everything');
  }

  async function meta(change: { favorite?: boolean; rating?: number | null; notes?: string; collections?: string[] }) {
    await api(`${base}/recipes/${id}/meta`, { method: 'PATCH', body: change });
    void reload();
  }

  async function addToCollection() {
    const name = (await dialogs.prompt('Add to which collection? (e.g. Weeknight, Holidays)', '', { okLabel: 'Add' }))?.trim();
    if (name && !recipe!.collections.includes(name)) await meta({ collections: [...recipe!.collections, name] });
  }

  async function share() {
    const r = await api<{ isPublic: boolean; shareUrl: string | null }>(`${base}/recipes/${id}/share`, { body: { public: !recipe!.isPublic } });
    if (r.shareUrl) {
      const url = `${location.origin}${r.shareUrl}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      toast('Shared! Link copied.');
    } else toast('No longer shared');
    void reload();
  }

  async function plan() {
    await api(`${base}/mealplan`, { body: { date: planDate, slot: 'dinner', recipeId: id } });
    setPlanDate(null);
    toast('Added to the meal plan');
  }

  return (
    <div className={`stack${cookMode ? ' cook-mode' : ''}`}>
      {picker}
      <div className="topbar recipe-top">
        <button className="ghost" onClick={() => nav(-1)}>← Back</button>
        <h1>{recipe.title}</h1>
        <button onClick={() => { setCookMode(!cookMode); setStepAt(0); }}>{cookMode ? 'Exit cook mode' : <><Icon name="cook" /> Cook mode</>}</button>
        <Link className="btn" to={`/recipes/${id}/edit`}><Icon name="edit" /> Edit</Link>
        <button title="Save a copy to change, linked to this one" onClick={async () => {
          const { id: copy } = await api<{ id: string }>(`${base}/recipes/${id}/variation`, { body: {} });
          toast('Saved your own version. Change what you like.');
          nav(`/recipes/${copy}/edit`);
        }}>Make it my way</button>
      </div>
      {!cookMode && (recipe.parent || !!recipe.variations?.length) && (
        <p className="small muted" style={{ margin: 0 }}>
          {recipe.parent && <>A variation of <Link to={`/recipes/${recipe.parent.id}`}>{recipe.parent.title}</Link>. </>}
          {!!recipe.variations?.length && <>Variations: {recipe.variations.map((v, i) => <span key={v.id}>{i > 0 && ', '}<Link to={`/recipes/${v.id}`}>{v.title}</Link></span>)}.</>}
        </p>
      )}
      {recipe.image && !cookMode && <img src={recipe.image} alt="" style={{ borderRadius: 20, maxHeight: 380, objectFit: 'cover', width: '100%' }} />}
      {!recipe.image && !cookMode && (
        <div className="recipe-hero-empty" style={{ background: recipeTint(recipe.title) }}>
          <span aria-hidden>{recipeEmoji(recipe.title, recipe.tags)}</span>
          <label className="btn">
            Add a photo
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => void addPhoto(e.target.files?.[0])} />
          </label>
        </div>
      )}
      <div className="row">
        <span className={`pill ${cls}`}>{label}</span>
        {recipe.prepMinutes && <span className="pill">Prep {minutes(recipe.prepMinutes)}</span>}
        {recipe.cookMinutes && <span className="pill">Cook {minutes(recipe.cookMinutes)}</span>}
        {recipe.cost && recipe.cost.priced > 0 && (
          <span className="pill" title={recipe.cost.unpriced.length ? `No price yet for ${recipe.cost.unpriced.join(', ')}. Add prices as you check things off the shopping list.` : 'From what you last paid'}>
            {recipe.cost.priced < recipe.cost.of ? 'At least ' : 'About '}{dollars(recipe.cost.total)}
            {recipe.cost.perServing != null && ` · ${dollars(recipe.cost.perServing)} a serving`}
          </span>
        )}
        {recipe.tags.map((t) => <span key={t} className="pill">{t}</span>)}
        {recipe.sourceUrl && <a className="small" href={recipe.sourceUrl} target="_blank" rel="noreferrer">Original</a>}
      </div>
      {!cookMode && (
        <div className="row">
          <button className={`chip${recipe.favorite ? ' on' : ''}`} aria-pressed={recipe.favorite} onClick={() => meta({ favorite: !recipe.favorite })}>
            {recipe.favorite ? '★ Favorite' : '☆ Favorite'}
          </button>
          <fieldset className="stars"><legend className="sr-only">Rating</legend>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className="star" aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={recipe.rating === n}
                onClick={() => meta({ rating: recipe.rating === n ? null : n })}>{recipe.rating && n <= recipe.rating ? '★' : '☆'}</button>
            ))}
          </fieldset>
          <span className="chips">
            {recipe.collections.map((c) => (
              <button key={c} className="chip" onClick={() => meta({ collections: recipe.collections.filter((x) => x !== c) })} aria-label={`Take out of ${c}`}>📁 {c} ✕</button>
            ))}
            <button className="chip" onClick={addToCollection}>📁 ＋ Collection</button>
          </span>
          <span className="small muted">
            {recipe.cookCount ? `Cooked ${recipe.cookCount} time${recipe.cookCount === 1 ? '' : 's'}, last on ${new Date(`${recipe.lastCooked!.replace(' ', 'T')}Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'Not cooked yet'}
          </span>
        </div>
      )}
      {!!recipe.dietClashes.length && (
        <div className="card diet-warning" role="note">
          <strong>⚠️ Heads up</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
            {recipe.dietClashes.map((c) => <li key={`${c.ingredient}-${c.person}-${c.reason}`}>{c.ingredient}: {c.person}, {c.reason}</li>)}
          </ul>
        </div>
      )}
      {!!recipe.missingTools.length && !cookMode && (
        <div className="card" role="note">
          <strong>🍳 Needs gear you don't have:</strong> {recipe.missingTools.join(', ')}.{' '}
          <Link to={`/chef?ask=${encodeURIComponent(`How can I make ${recipe.title} without ${recipe.missingTools.join(' or ')}?`)}`}>Ask Gordy for a workaround</Link>
        </div>
      )}
      {recipe.description && !cookMode && <p style={{ whiteSpace: 'pre-wrap' }}>{recipe.description}</p>}
      {cookMode && recipe.instructions.length > 0 && (
        <div className="card cook-focus stack" aria-live="polite">
          <div className="muted small">Step {stepAt + 1} of {recipe.instructions.length}</div>
          <p className="cook-focus-step">{units === 'us' ? celsiusToFahrenheitText(recipe.instructions[stepAt]) : recipe.instructions[stepAt]}</p>
          <StepTimers step={recipe.instructions[stepAt]} title={recipe.title} />
          <div className="row">
            <button className="ghost" onClick={() => say(`Step ${stepAt + 1}. ${units === 'us' ? celsiusToFahrenheitText(recipe.instructions[stepAt]) : recipe.instructions[stepAt]}`)}>🔊 Read aloud</button>
            {canListen() && (
              <button className={voice ? 'primary' : 'ghost'} aria-pressed={voice} onClick={() => {
                if (!voice) say(`Listening. Say next, back, repeat, or set a timer. Step ${stepAt + 1}. ${recipe.instructions[stepAt]}`);
                setVoice(!voice);
              }}>{voice ? '🎙 Listening…' : '🎙 Hands-free'}</button>
            )}
          </div>
          {voiceOn && <div className="small muted">{voiceError ?? (heard ? `Heard: “${heard}”` : 'Try “next”, “back”, “repeat”, “how much flour” or “set a timer for 10 minutes”.')}</div>}
          <div className="row">
            <button disabled={stepAt === 0} onClick={() => setStepAt(stepAt - 1)}>← Back</button>
            <span className="spacer" />
            {stepAt < recipe.instructions.length - 1
              ? <button className="primary" onClick={() => { setDone((d) => new Set(d).add(stepAt)); setStepAt(stepAt + 1); }}>Next step →</button>
              : <button className="primary" onClick={() => { setDone((d) => new Set(d).add(stepAt)); void cook(); }}>🍳 Done, I cooked this</button>}
          </div>
        </div>
      )}
      <div className="row">
        <button className="primary" onClick={cook}><Icon name="cooked" /> I cooked this</button>
        <button onClick={() => toList(false)}><Icon name="shopping" /> Add missing to list</button>
        <button onClick={() => toList(true)}><Icon name="shopping" /> Add all</button>
        <button onClick={() => setPlanDate(todayIso())}><Icon name="plan" /> Plan it</button>
        {!recipe.noPublicShare && <button onClick={share}>{recipe.isPublic ? <><Icon name="globe" /> Stop sharing</> : <><Icon name="share" /> Share publicly</>}</button>}
        <button onClick={() => window.print()}><Icon name="print" /> Print</button>
      </div>
      {planDate !== null && (
        <div className="card row">
          <input type="date" aria-label="Day to cook it" value={planDate} onChange={(e) => setPlanDate(e.target.value)} style={{ maxWidth: 220 }} />
          <button className="primary" onClick={plan}>Add for dinner</button>
          <button className="ghost" onClick={() => setPlanDate(null)}>Cancel</button>
        </div>
      )}
      <div className="grid-2 recipe-body" style={{ alignItems: 'start' }}>
        <div className="card ingredients-card">
          <div className="row">
            <h2 style={{ margin: 0, flex: 1 }}>Ingredients</h2>
            {recipe.servings && (
              <div className="row">
                <button className="icon" onClick={() => setServings(Math.max(1, (servings ?? recipe.servings!) - 1))}>−</button>
                <span>{servings ?? recipe.servings} servings</span>
                <button className="icon" onClick={() => setServings((servings ?? recipe.servings!) + 1)}>+</button>
              </div>
            )}
          </div>
          <ul className="ingredients" style={{ paddingLeft: 0, listStyle: 'none' }}>
            {recipe.ingredients.map((i, n) => {
              const [c, l] = AVAIL[i.availability];
              const ticked = cookMode && got.has(n);
              return (
                <li key={n} className={`row${ticked ? ' got' : ''}`} style={{ flexWrap: 'nowrap' }}>
                  <button className={`pill ${c}`} style={{ minWidth: 56, minHeight: 36, justifyContent: 'center', border: 'none', cursor: 'pointer' }}
                    title="Choose which pantry item this is" onClick={() => setMatching(i.name)}>{l}</button>
                  {cookMode && (
                    <input type="checkbox" className="got-box" aria-label={`Got ${i.name} ready`} checked={ticked}
                      onChange={() => setGot((g) => { const x = new Set(g); if (x.has(n)) x.delete(n); else x.add(n); return x; })} />
                  )}
                  <span>
                    <strong>{amount(i.quantity == null ? null : i.quantity * factor, i.unit, units)}</strong> {i.name}
                    {i.note && <span className="muted">, {i.note}</span>}
                    {i.optional && <span className="muted"> (optional)</span>}
                    {!!i.matched?.length && i.matched.join().toLowerCase() !== i.name.toLowerCase() && (
                      <span className="small muted" style={{ display: 'block' }}>{i.linked ? '📌 ' : 'using '}{i.matched.join(', ')}</span>
                    )}
                    {!cookMode && !i.optional && (i.availability === 'missing' || i.availability === 'low') && (
                      <Swaps recipeId={recipe.id} ingredient={i.name} swaps={i.swaps ?? []} canAsk={!!recipe.canAskGordy} />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="card">
          <h2>Steps</h2>
          <ol className="steps">
            {recipe.instructions.map((s, n) => (
              <li key={n} className={done.has(n) ? 'done' : ''}>
                <button className="step" aria-pressed={done.has(n)} onClick={() => setDone((d) => { const x = new Set(d); if (x.has(n)) x.delete(n); else x.add(n); return x; })}>
                  {units === 'us' ? celsiusToFahrenheitText(s) : s}
                </button>
                <StepTimers step={s} title={recipe.title} />
              </li>
            ))}
          </ol>
          {!recipe.instructions.length && <p className="muted">No steps written down.</p>}
        </div>
      </div>
      {!cookMode && <NutritionCard recipeId={recipe.id} nutrition={recipe.nutrition} onChange={() => void reload()} />}
      {!cookMode && <KidJobs recipe={recipe} />}
      <label className="field card">📝 Our notes
        <textarea key={recipe.notes} defaultValue={recipe.notes} rows={3} placeholder="Double the garlic. Kids liked it with rice."
          onBlur={(e) => { if (e.target.value !== recipe.notes) void meta({ notes: e.target.value }); }} />
      </label>
      <div className="row">
        <span className="spacer" />
        <button className="danger" onClick={() => void remove()}>Delete recipe</button>
      </div>
      {matching && <MatchPicker ingredient={matching} onClose={(changed) => { setMatching(null); if (changed) void reload(); }} />}
      <div>
      </div>
    </div>
  );
}
