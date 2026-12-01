import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { aiReady, estimateFood, foodIdeas, PROXY_URL, shrinkPhoto, type Estimate, type Idea } from '../ai';
import { Card, Chips, Sheet } from '../components';
import { addFoods, db, getProfile, setProfile, setTargets } from '../db';
import { ACTIVITY, calcTargets, cleanMacros, fits, g, searchFoods, type Food, type Usual } from '../food';
import type { FoodEntry, Macros, Profile, Targets } from '../types';

type NewFood = Omit<FoodEntry, 'id' | 'date' | 'at'>;

const fmtQty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0+$/, ''));
const kcalOf = (m: Macros, qty = 1) => Math.round(m.kcal * qty);

/** "P 12 · C 30 · F 8" (grams) for one serving × qty. */
function MacroLine({ m, qty = 1 }: { m: Macros; qty?: number }) {
  return (
    <span className="macros">
      <b>{kcalOf(m, qty)} kcal</b> · P {g(m.protein * qty)} · C {g(m.carbs * qty)} · F {g(m.fat * qty)}
    </span>
  );
}

function Qty({ value, onChange, min = 0.25 }: { value: number; onChange: (v: number) => void; min?: number }) {
  // Halves up to 2, then whole servings: ½ roti matters, 5½ eggs doesn't.
  const step = (dir: 1 | -1) => {
    const s = value < 2 || (value === 2 && dir < 0) ? 0.5 : 1;
    onChange(Math.max(min, Math.round((value + dir * s) * 4) / 4));
  };
  return (
    <div className="qty">
      <button className="qty-btn" onClick={() => step(-1)} disabled={value <= min} aria-label="Fewer servings">−</button>
      <span className="qty-v">{fmtQty(value)}×</span>
      <button className="qty-btn" onClick={() => step(1)} aria-label="More servings">+</button>
    </div>
  );
}

const toNew = (f: Food | Usual | Estimate | Idea, source: NewFood['source'], qty?: number): NewFood => ({
  name: f.name,
  serving: f.serving,
  qty: qty ?? ('qty' in f ? f.qty : 1),
  kcal: f.kcal,
  protein: f.protein,
  carbs: f.carbs,
  fat: f.fat,
  source,
});

/** Brief "Added X · Undo" after a one-tap add. */
function useUndo() {
  const [undo, setUndo] = useState<{ ids: number[]; label: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo]);
  const bar = undo && (
    <div className="undo" role="status">
      <span>Added {undo.label}</span>
      <button
        className="link"
        onClick={async () => {
          await db.foods.bulkDelete(undo.ids);
          setUndo(null);
        }}
      >
        Undo
      </button>
    </div>
  );
  return { show: setUndo, bar };
}

interface Review {
  items: Estimate[];
  note: string;
  preview?: string;
}

/** Type or snap what you ate; usual foods are one tap away. */
export function FoodLogger({ date, usual, prefs }: { date: string; usual: Usual[]; prefs: string }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<null | 'text' | 'photo'>(null);
  const [error, setError] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [manual, setManual] = useState<NewFood | null>(null);
  const photo = useRef<HTMLInputElement>(null);
  const undo = useUndo();
  const ai = aiReady();
  const matches = searchFoods(q, usual);
  const quick = usual.slice(0, 8);

  const log = async (items: NewFood[], label: string) => {
    undo.show({ ids: await addFoods(date, items), label });
  };

  const estimate = async (image?: { data: string; preview: string }) => {
    if (!q.trim() && !image) return;
    setBusy(image ? 'photo' : 'text');
    setError('');
    try {
      const { items, note } = await estimateFood({ text: q, image: image?.data }, prefs);
      if (items.length) setReview({ items, note, preview: image?.preview });
      else setError(note || 'Claude didn’t find any food in that.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onPhoto = async (file?: File) => {
    if (photo.current) photo.current.value = '';
    if (!file) return;
    try {
      await estimate(await shrinkPhoto(file));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const submit = () => {
    if (!q.trim()) return;
    if (ai) void estimate();
    else setManual({ name: q.trim(), serving: '1 serving', qty: 1, ...cleanMacros({}), source: 'manual' });
  };

  const accept = async () => {
    if (!review) return;
    const items = review.items.map((i) => toNew(i, 'ai'));
    await log(items, items.length === 1 ? items[0].name : `${items.length} foods`);
    setReview(null);
    setQ('');
  };

  return (
    <Card>
      <h2>Log food</h2>
      <form
        className="food-input"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          className="select"
          type="text"
          placeholder={ai ? 'What did you eat? e.g. 2 rotis, dal, salad' : 'Search your foods or snacks'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          enterKeyHint={ai ? 'send' : 'search'}
          autoComplete="off"
          aria-label="Food"
        />
        {ai && (
          <button type="button" className="btn ghost icon" onClick={() => photo.current?.click()} disabled={!!busy} aria-label="Log from a photo">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path fill="currentColor" d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9Zm3 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
            </svg>
          </button>
        )}
        <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      </form>

      {busy && <div className="thinking">{busy === 'photo' ? 'Reading the photo…' : 'Working out the calories…'}</div>}
      {error && (
        <div className="warn small">
          {error}{' '}
          <button className="link" onClick={() => setManual({ name: q.trim(), serving: '1 serving', qty: 1, ...cleanMacros({}), source: 'manual' })}>Enter manually</button>
        </div>
      )}

      {review && (
        <div className="review">
          {review.preview && <img className="review-photo" src={review.preview} alt="Your photo" />}
          {review.items.map((it, i) => (
            <div key={i} className="review-row">
              <div className="review-main">
                <strong>{it.name}</strong> <span className="muted">{it.serving}</span>
                <div className="muted"><MacroLine m={it} qty={it.qty} /></div>
              </div>
              <Qty value={it.qty} onChange={(qty) => setReview({ ...review, items: review.items.map((x, k) => (k === i ? { ...x, qty } : x)) })} />
              <button className="x" aria-label={`Remove ${it.name}`} onClick={() => setReview(review.items.length > 1 ? { ...review, items: review.items.filter((_, k) => k !== i) } : null)}>×</button>
            </div>
          ))}
          {review.note && <p className="muted small">{review.note}</p>}
          <div className="row">
            <button className="btn ghost" onClick={() => setReview(null)}>Cancel</button>
            <button className="btn primary grow" onClick={accept}>
              Add · {review.items.reduce((s, i) => s + kcalOf(i, i.qty), 0)} kcal
            </button>
          </div>
          <p className="muted small">AI estimates — check portions, and fix any number after adding.</p>
        </div>
      )}

      {q.trim() ? (
        <ul className="pick-list foods">
          {matches.map((f) => (
            <li key={`${f.name}|${f.serving}`}>
              <button onClick={() => log([toNew(f, 'score' in f ? 'history' : 'catalog')], f.name).then(() => setQ(''))}>
                <span className="lib-name">
                  <span>{f.name} <span className="muted">{f.serving}</span></span>
                  <span className="muted"><MacroLine m={f} />{'count' in f && ` · had ${f.count}×`}</span>
                </span>
                <span className="lib-add">+</span>
              </button>
            </li>
          ))}
          <li>
            {ai ? (
              <button onClick={() => estimate()} disabled={!!busy}>
                <span className="lib-name">
                  <span>✨ Estimate “{q.trim()}”</span>
                  <span className="muted">Claude works out the calories and macros</span>
                </span>
              </button>
            ) : (
              <button onClick={submit}>
                <span className="lib-name">
                  <span>+ Add “{q.trim()}” manually</span>
                  <span className="muted">{PROXY_URL ? 'Add your friend code' : 'Add a Claude API key'} in Settings to log by description or photo</span>
                </span>
              </button>
            )}
          </li>
        </ul>
      ) : (
        quick.length > 0 && (
          <>
            <div className="muted small">Your usuals — tap to add</div>
            <div className="quick">
              {quick.map((f) => (
                <button key={`${f.name}|${f.serving}`} className="quick-chip" onClick={() => log([toNew(f, 'history')], f.name)}>
                  <span>{f.name}{f.qty !== 1 && ` ×${fmtQty(f.qty)}`}</span>
                  <span className="muted">{kcalOf(f, f.qty)}</span>
                </button>
              ))}
            </div>
          </>
        )
      )}
      {!q.trim() && !quick.length && !review && (
        <p className="muted small">
          {ai ? 'Describe a meal or tap the camera to snap it. ' : 'Search snacks or add foods manually. '}
          Foods you log show up here for one-tap adding.
        </p>
      )}
      {undo.bar}

      {manual && (
        <FoodForm
          title="Add food"
          initial={manual}
          onSave={async (f) => {
            await log([f], f.name);
            setManual(null);
            setQ('');
          }}
          onClose={() => setManual(null)}
        />
      )}
    </Card>
  );
}

/** Today's diary. Tap an entry to fix it. */
export function FoodList({ entries }: { entries: FoodEntry[] }) {
  const [editing, setEditing] = useState<FoodEntry | null>(null);
  if (!entries.length) return null;
  return (
    <Card>
      <div className="row">
        <h2>Eaten</h2>
        <span className="muted">{entries.length} item{entries.length > 1 ? 's' : ''}</span>
      </div>
      <ul className="food-list">
        {entries.map((e) => (
          <li key={e.id}>
            <button onClick={() => setEditing(e)}>
              <span className="lib-name">
                <span>{e.name}{e.qty !== 1 && <span className="muted"> ×{fmtQty(e.qty)}</span>}</span>
                <span className="muted small">
                  {e.serving} · {new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · P {g(e.protein * e.qty)} · C {g(e.carbs * e.qty)} · F {g(e.fat * e.qty)}
                </span>
              </span>
              <span className="food-kcal">{kcalOf(e, e.qty)}</span>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <FoodForm
          title="Edit food"
          initial={editing}
          onSave={async (f) => {
            await db.foods.update(editing.id!, f);
            setEditing(null);
          }}
          onDelete={async () => {
            await db.foods.delete(editing.id!);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function FoodForm(props: { title: string; initial: NewFood; onSave: (f: NewFood) => void; onDelete?: () => void; onClose: () => void }) {
  const { title, initial, onSave, onDelete, onClose } = props;
  const [f, setF] = useState(initial);
  const [nums, setNums] = useState(() => ({
    kcal: initial.kcal ? String(initial.kcal) : '',
    protein: initial.protein ? String(initial.protein) : '',
    carbs: initial.carbs ? String(initial.carbs) : '',
    fat: initial.fat ? String(initial.fat) : '',
  }));
  const parsed = cleanMacros(Object.fromEntries(Object.entries(nums).map(([k, v]) => [k, parseFloat(v.replace(',', '.'))])));
  const field = (k: keyof typeof nums, label: string) => (
    <label>
      {label}
      <input type="text" inputMode="decimal" value={nums[k]} onChange={(e) => setNums({ ...nums, [k]: e.target.value })} placeholder="0" />
    </label>
  );
  const valid = f.name.trim() && parsed.kcal > 0;
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="card flat">
        <label>
          Food
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Cadbury Flake" />
        </label>
        <label>
          One serving is
          <input value={f.serving} onChange={(e) => setF({ ...f, serving: e.target.value })} placeholder="e.g. 1 bar (32 g)" />
        </label>
        <div className="grid2">
          {field('kcal', 'kcal per serving')}
          {field('protein', 'Protein (g)')}
          {field('carbs', 'Carbs (g)')}
          {field('fat', 'Fat (g)')}
        </div>
        <div className="row">
          <span className="muted">Servings eaten</span>
          <Qty value={f.qty} onChange={(qty) => setF({ ...f, qty })} />
        </div>
        <div className="muted">Total: <MacroLine m={parsed} qty={f.qty} /></div>
      </div>
      <button className="btn primary" disabled={!valid} onClick={() => onSave({ ...f, name: f.name.trim(), serving: f.serving.trim() || '1 serving', ...parsed })}>
        Save
      </button>
      {onDelete && <button className="btn ghost danger" onClick={() => confirm(`Remove ${f.name}?`) && onDelete()}>Remove from diary</button>}
    </Sheet>
  );
}

/**
 * What still fits today: protein to close the gap, a treat if there's room
 * (the Flake question), and usual foods — instant and offline. Claude can
 * add more ideas on request.
 */
export function RoomFor(props: { date: string; targets: Targets; eaten: Macros; reservedFor?: string; usual: Usual[]; prefs: string }) {
  const { date, targets, eaten, reservedFor, usual, prefs } = props;
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const undo = useUndo();
  const f = fits(targets, eaten, usual);
  const { left } = f;
  const ai = aiReady();

  const add = async (food: Food | Usual | Idea, source: NewFood['source']) => {
    // One serving: that's what was checked against what's left.
    undo.show({ ids: await addFoods(date, [toNew(food, source, 1)]), label: food.name });
    setIdeas((list) => list?.filter((i) => i !== food) ?? null);
  };

  const ask = async () => {
    setBusy(true);
    setError('');
    try {
      setIdeas(await foodIdeas(left, usual.slice(0, 12).map((u) => u.name), prefs));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (left.kcal < 60) {
    return (
      <Card>
        <h2>That’s today’s calories</h2>
        <p className="muted">
          {reservedFor
            ? left.kcal < -100
              ? `With your planned ${reservedFor} still to come, today would end ~${-Math.round(left.kcal)} kcal over — swap one for something lighter, or skip the sweet.`
              : `Your planned ${reservedFor} fill the rest of today.`
            : left.kcal < -100
              ? `${-Math.round(left.kcal)} kcal over — no stress, one day doesn’t matter; the weekly average does.`
              : 'Right on target.'}
          {left.protein >= 10 && ` Still ${Math.round(left.protein)} g protein short — a whey shake in water or a 0% Greek yogurt is the cheapest fix (~100 kcal).`}
        </p>
        {undo.bar}
      </Card>
    );
  }

  const row = (fit: { food: Food | Usual | Idea; kcalAfter: number }, source: NewFood['source'], why?: string) => {
    const food = fit.food;
    return (
      <div key={`${food.name}|${food.serving}`} className="fit-row">
        <div className="fit-main">
          <strong>{food.name}</strong> <span className="muted">{food.serving}</span>
          <div className="muted small">
            <MacroLine m={food} /> · {Math.round(fit.kcalAfter)} left after
            {'count' in food && food.count > 1 && ` · had ${food.count}×`}
            {why && ` · ${why}`}
          </div>
        </div>
        <button className="btn ghost add" onClick={() => add(food, source)} aria-label={`Add ${food.name}`}>+ Add</button>
      </div>
    );
  };
  const source = (food: Food | Usual) => ('score' in food ? 'history' : 'catalog') as NewFood['source'];

  return (
    <Card className="room">
      <h2>Room for more</h2>
      <p className="muted">
        <b className="accent">{Math.round(left.kcal).toLocaleString()} kcal left</b>
        {left.protein >= 1 ? ` · ${Math.round(left.protein)} g protein to go` : ' · protein done'} · {Math.max(0, Math.round(left.carbs))} g carbs · {Math.max(0, Math.round(left.fat))} g fat
        {reservedFor && <> — after your planned {reservedFor}</>}
      </p>
      {f.protein.length > 0 && (
        <>
          <h3 className="lib-group">Close the protein gap</h3>
          {f.protein.map((x) => row(x, source(x.food)))}
        </>
      )}
      {f.treats.length > 0 && (
        <>
          <h3 className="lib-group">Treats that fit</h3>
          {f.treats.map((x) => row(x, source(x.food)))}
        </>
      )}
      {f.other.length > 0 && (
        <>
          <h3 className="lib-group">Your usuals that fit</h3>
          {f.other.map((x) => row(x, 'history'))}
        </>
      )}
      {!f.protein.length && !f.treats.length && !f.other.length && <p className="muted">Nothing in your usuals or the snack list fits what’s left — fat or carbs are nearly used up. Fruit or a protein shake are the usual fits.</p>}
      {ideas && (
        <>
          <h3 className="lib-group">Ideas from Claude</h3>
          {ideas.map((i) => row({ food: i, kcalAfter: left.kcal - i.kcal }, 'ai', i.why))}
          {!ideas.length && <p className="muted">All added.</p>}
        </>
      )}
      {error && <p className="warn small">{error}</p>}
      {ai && !ideas && (
        <button className="btn ghost" onClick={ask} disabled={busy}>{busy ? 'Thinking…' : '✨ More ideas from Claude'}</button>
      )}
      {undo.bar}
    </Card>
  );
}

/** Mifflin-St Jeor calculator; saves the profile so it can be re-run as weight changes. */
export function TargetCalculator({ weight, onDone }: { weight?: number; onDone: () => void }) {
  const saved = useLiveQuery(getProfile);
  if (saved === undefined) return null;
  return <CalcForm initial={saved} weight={weight} onDone={onDone} />;
}

function CalcForm({ initial, weight, onDone }: { initial: Profile | null; weight?: number; onDone: () => void }) {
  const [sex, setSex] = useState<Profile['sex']>(initial?.sex ?? 'male');
  const [goal, setGoal] = useState<Profile['goal']>(initial?.goal ?? 'maintain');
  const [activity, setActivity] = useState(initial?.activity ?? 1.375);
  const [age, setAge] = useState(initial ? String(initial.age) : '');
  const [height, setHeight] = useState(initial ? String(initial.heightCm) : '');
  const [kg, setKg] = useState(weight ? String(weight) : initial ? String(initial.weightKg) : '');
  const n = (s: string) => parseFloat(s.replace(',', '.'));
  const profile: Profile = { sex, goal, activity, age: n(age), heightCm: n(height), weightKg: n(kg) };
  const ok = profile.age >= 14 && profile.age <= 100 && profile.heightCm >= 120 && profile.heightCm <= 230 && profile.weightKg >= 35 && profile.weightKg <= 250;
  const t = ok ? calcTargets(profile) : null;

  return (
    <div className="stack">
      <Chips<Profile['sex']> options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }]} value={sex} onChange={setSex} />
      <div className="grid3">
        <label>Age<input type="text" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} placeholder="30" /></label>
        <label>Height (cm)<input type="text" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="170" /></label>
        <label>Weight (kg)<input type="text" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} placeholder="70" /></label>
      </div>
      <label>
        Activity
        <select value={activity} onChange={(e) => setActivity(parseFloat(e.target.value))}>
          {ACTIVITY.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </label>
      <div className="muted small">Goal</div>
      <Chips<Profile['goal']>
        options={[{ value: 'lose', label: 'Lose fat' }, { value: 'maintain', label: 'Maintain' }, { value: 'gain', label: 'Build' }]}
        value={goal}
        onChange={setGoal}
      />
      {t ? (
        <p className="calc-out">
          <b>{t.kcal.toLocaleString()} kcal</b> · {t.protein} g protein · {t.carbs} g carbs · {t.fat} g fat
        </p>
      ) : (
        <p className="muted small">Fill in age, height and weight.</p>
      )}
      <button
        className="btn primary"
        disabled={!t}
        onClick={async () => {
          await setProfile(profile);
          await setTargets(t);
          onDone();
        }}
      >
        Use these targets
      </button>
      <p className="muted small">A starting point: weigh in a few mornings a week and adjust by ~100–150 kcal if the weekly average isn’t moving the way you want.</p>
    </div>
  );
}
