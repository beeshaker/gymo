import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Bar, Card } from '../components';
import { dinnerSuggestions, PHASES, recipe, RECIPES, SLOTS, TIPS, totals, type Phase, type Recipe } from '../diet';
import {
  clearShopTicks, dayOf, db, dietDay, foodsOn, getDietPhase, getFoodPrefs, getMealPlan, getShopTicks, getTargets, getWeekPlan, recentFoods, resetWeekPlan, setMeal, setWater,
  setWeekMeal, todayISO, toggleShopTick,
} from '../db';
import { add, sum, usualFoods, ZERO } from '../food';
import { CATS, PANTRY, recipeText, shareOnWhatsApp, shoppingList, shoppingText } from '../shopping';
import { DAYS, type DietDay, type Slot, type Targets } from '../types';
import { FoodList, FoodLogger, RoomFor, TargetCalculator } from './Food';

type View = 'today' | 'week' | 'shop';
const VIEWS: Record<View, string> = { today: 'Today', week: 'Week plan', shop: 'Shopping' };

export default function Diet() {
  const [view, setView] = useState<View>(() => {
    try {
      return (sessionStorage.getItem('dietView') as View) || 'today';
    } catch {
      return 'today';
    }
  });
  const pick = (v: View) => {
    setView(v);
    try {
      sessionStorage.setItem('dietView', v);
    } catch {
      /* ignore */
    }
  };
  const phase = PHASES[useLiveQuery(getDietPhase, [], 'arms')];
  const mealPlan = useLiveQuery(getMealPlan);
  const targets = useLiveQuery(getTargets);
  if (mealPlan === undefined || targets === undefined) return null;
  const shown = mealPlan ? view : 'today';

  return (
    <>
      <header className="head">
        <div className="kicker">
          {mealPlan && `${phase.label} · `}
          {targets ? `${targets.kcal.toLocaleString()} kcal · ${targets.protein} g protein` : 'Food diary'}
        </div>
        <h1>Diet</h1>
      </header>
      {mealPlan && (
        <div className="days">
          {(Object.keys(VIEWS) as View[]).map((v) => (
            <button key={v} className={`day ${shown === v ? 'on' : ''}`} onClick={() => pick(v)}>{VIEWS[v]}</button>
          ))}
        </div>
      )}
      {shown === 'today' && <Today phase={phase} mealPlan={mealPlan} targets={targets} />}
      {shown === 'week' && <Week phase={phase} />}
      {shown === 'shop' && <Shopping />}
    </>
  );
}

const shiftDate = (iso: string, days: number) => {
  const d = new Date(iso + 'T12:00');
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('en-CA');
};

const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

function Today({ phase, mealPlan, targets }: { phase: Phase; mealPlan: boolean; targets: Targets | null }) {
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [calc, setCalc] = useState(false);
  const day = useLiveQuery(() => dietDay(date), [date]);
  const foods = useLiveQuery(() => foodsOn(date), [date]);
  const recent = useLiveQuery(() => recentFoods(90), []);
  const week = useLiveQuery(getWeekPlan);
  const prefs = useLiveQuery(getFoodPrefs, [], '');
  const weight = useLiveQuery(async () => (await db.checkins.orderBy('week').reverse().toArray()).find((c) => c.avgWeight)?.avgWeight);
  const usual = useMemo(() => usualFoods(recent ?? []), [recent]);
  if (!day || !foods || !recent || !week) return null;

  const planned = week[dayOf(date)];
  const logged = sum(foods);
  const eaten = add(mealPlan ? totals(day) : ZERO, logged);
  const water = day.water;
  const waterGlasses = mealPlan ? phase.waterGlasses : 8;
  const done = SLOTS.filter((s) => day.meals[s.slot]).length;
  const kcalTarget = targets?.kcal ?? phase.kcal;

  // Today, keep room for planned meals not ticked yet before suggesting extras.
  let reserved = ZERO;
  const reservedFor: string[] = [];
  if (mealPlan && date === today) {
    for (const { slot } of SLOTS) {
      const r = !day.meals[slot] ? recipe(planned[slot]) : undefined;
      if (r) {
        reserved = add(reserved, r);
        reservedFor.push(slot === 'snack' ? 'shake' : slot);
      }
    }
  }

  const label =
    date === today ? 'Today' : date === shiftDate(today, -1) ? 'Yesterday' : new Date(date + 'T12:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });

  return (
    <>
      <Card>
        <div className="date-nav">
          <button className="btn ghost" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">‹</button>
          <button className="date-label" onClick={() => setDate(today)} disabled={date === today}>{label}</button>
          <button className="btn ghost" onClick={() => setDate(shiftDate(date, 1))} disabled={date >= today} aria-label="Next day">›</button>
        </div>
        {targets ? (
          <>
            <Bar label="Calories" value={eaten.kcal} target={targets.kcal} unit="kcal" over />
            <div className="macro-grid">
              <Bar label="Protein" value={eaten.protein} target={targets.protein} unit="g" />
              <Bar label="Carbs" value={eaten.carbs} target={targets.carbs} unit="g" over />
              <Bar label="Fat" value={eaten.fat} target={targets.fat} unit="g" over />
            </div>
          </>
        ) : (
          <div className="setup">
            <strong>Set your daily targets</strong>
            <p className="muted">Calories and macros, so the app can show what’s left and what still fits.</p>
            {calc ? <TargetCalculator weight={weight} onDone={() => setCalc(false)} /> : <button className="btn primary" onClick={() => setCalc(true)}>Work out my targets</button>}
            {!calc && <p className="muted small">Or type your own in Settings → Daily targets.</p>}
          </div>
        )}
        <Bar label="Water" value={water * 0.25} target={waterGlasses * 0.25} unit="L" />
        {mealPlan && (
          <div className="muted">
            {done}/{SLOTS.length} meals ticked
            {done >= 4 && eaten.kcal < kcalTarget - 150 && <> · {Math.round(kcalTarget - eaten.kcal)} kcal short: add a fruit, a glass of milk or 1 more roti</>}
          </div>
        )}
      </Card>

      <FoodLogger date={date} usual={usual} prefs={prefs} />
      <FoodList entries={foods} />
      {targets && date === today && (
        <RoomFor date={date} targets={targets} eaten={add(eaten, reserved)} reservedFor={reservedFor.length ? andList(reservedFor) : undefined} usual={usual} prefs={prefs} />
      )}

      <Card>
        <div className="row">
          <h2>Water</h2>
          <span className="muted">{water} × 250 ml</span>
        </div>
        <div className="glasses">
          {Array.from({ length: Math.max(waterGlasses, water) }, (_, i) => (
            <button
              key={i}
              className={`glass ${i < water ? 'on' : ''}`}
              aria-label={`${i + 1} glasses`}
              onClick={() => setWater(date, i + 1 === water ? i : i + 1)}
            />
          ))}
        </div>
        <div className="row">
          <button className="btn ghost" disabled={!water} onClick={() => setWater(date, water - 1)}>− 1</button>
          <button className="btn primary" onClick={() => setWater(date, water + 1)}>+ 1 glass</button>
        </div>
      </Card>

      {mealPlan &&
        SLOTS.map(({ slot, label, hint }) => (
          <Card key={slot}>
            <div className="row">
              <h2>{label}</h2>
              {day.meals[slot] ? <span className="tag tag-increase">done</span> : hint && <span className="muted">{hint}</span>}
            </div>
            {slot === 'dinner' && day.meals.breakfast && day.meals.lunch && !day.meals.dinner && (
              // Foods logged outside the plan come off what dinner has to cover.
              <DinnerPicks
                day={day}
                phase={{ ...phase, kcal: kcalTarget - logged.kcal, protein: (targets?.protein ?? phase.protein) - logged.protein }}
                onPick={(id) => setMeal(date, 'dinner', id)}
              />
            )}
            {RECIPES.filter((r) => r.slot === slot).map((r) => (
              <Option key={r.id} r={r} planned={planned?.[slot] === r.id} checked={day.meals[slot] === r.id} onToggle={(on) => setMeal(date, slot as Slot, on ? r.id : null)} />
            ))}
          </Card>
        ))}

      {mealPlan && (
        <Card>
          <h2>Tips</h2>
          <ul className="tips">
            {TIPS.map((t) => <li key={t}>{t}</li>)}
          </ul>
          <p className="muted">{phase.note}</p>
          <p className="muted">
            Targets: {kcalTarget} kcal · {targets?.protein ?? phase.protein} g protein · {(phase.waterGlasses * 0.25).toFixed(1)} L water. Change them in Settings.
          </p>
        </Card>
      )}
    </>
  );
}

function Option({ r, planned, checked, onToggle }: { r: Recipe; planned: boolean; checked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <div className={`meal ${checked ? 'on' : ''}`}>
      <button className="meal-check" role="checkbox" aria-checked={checked} aria-label={`Ate ${r.name}`} onClick={() => onToggle(!checked)}>
        {checked ? '✓' : ''}
      </button>
      <details className="meal-body">
        <summary>
          <span className="meal-name">{r.name}{planned && <span className="tag tag-confirm">planned</span>}</span>
          <span className="muted">{r.kcal} kcal · {r.protein} g protein</span>
        </summary>
        <h3>Ingredients</h3>
        <ul>{r.ingredients.map((x) => <li key={x}>{x}</li>)}</ul>
        <h3>Steps</h3>
        <ol>{r.steps.map((x) => <li key={x}>{x}</li>)}</ol>
        {r.note && <p className="warn">{r.note}</p>}
        <button className="btn ghost wa" onClick={() => shareOnWhatsApp(recipeText(r))}>Share on WhatsApp</button>
      </details>
      <ShareIcon r={r} />
    </div>
  );
}

/** Always-visible WhatsApp share for one recipe. */
function ShareIcon({ r }: { r: Recipe }) {
  return (
    <button className="share-icon" aria-label={`Share ${r.name} on WhatsApp`} title="Share on WhatsApp" onClick={() => shareOnWhatsApp(recipeText(r))}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.6 0-3.1-.4-4.4-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 2.9 2.9 0 0 0-.9 2.2 5.1 5.1 0 0 0 1 2.7 11.6 11.6 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.5-.3Z"
        />
      </svg>
    </button>
  );
}

function DinnerPicks({ day, phase, onPick }: { day: DietDay; phase: Phase; onPick: (id: string) => void }) {
  const { kcalLeft, proteinLeft, reservedShake, reservedSweet, fits } = dinnerSuggestions(day, phase);
  const kept = [reservedShake && 'the shake', reservedSweet && 'a sweet'].filter(Boolean).join(' and ');
  return (
    <div className="suggest">
      <div className="suggest-head">
        Left for dinner: <strong>{Math.max(0, kcalLeft)} kcal · {proteinLeft} g protein</strong>
        {kept && <span className="muted"> (keeping room for {kept})</span>}
      </div>
      {fits.slice(0, 3).map(({ recipe: r, kcalDiff, proteinShort }, i) => (
        <button key={r.id} className="suggest-row" onClick={() => onPick(r.id)}>
          <span>
            {i === 0 && <span className="tag tag-increase">best fit</span>} <strong>{r.name}</strong>
            <span className="muted">
              {' '}{r.kcal} kcal · {r.protein} g
              {' · '}{Math.abs(kcalDiff) <= 50 ? 'right on calories' : kcalDiff > 0 ? `${kcalDiff} kcal over` : `${-kcalDiff} kcal under`}
              {proteinShort > 0 ? ` · ${proteinShort} g protein short` : ' · protein covered'}
            </span>
          </span>
          <span className="suggest-pick">Pick</span>
        </button>
      ))}
      {fits[0].kcalDiff < -150 && <div className="muted">Still under: add a roti, a fruit or a glass of milk.</div>}
      {fits[0].proteinShort > 0 && <div className="muted">Protein short: add 10 g whey per ~7 g, or 100 g curd (~4 g).</div>}
    </div>
  );
}

function Week({ phase }: { phase: Phase }) {
  const week = useLiveQuery(getWeekPlan);
  const today = dayOf(todayISO());
  if (!week) return null;
  return (
    <>
      <p className="muted">The default week. Change any meal and the shopping list updates with it. Today’s plan shows as “planned” on the Today screen.</p>
      {DAYS.map((d) => {
        const t = totals({ meals: week[d] });
        const off = t.kcal - phase.kcal;
        return (
          <Card key={d} className={d === today ? 'today-card' : ''}>
            <div className="row">
              <h2>{d}{d === today && <span className="tag tag-increase">today</span>}</h2>
              <span className={`muted ${t.protein < phase.protein - 10 ? 'warn' : ''}`}>
                {t.kcal} kcal ({off >= 0 ? '+' : ''}{off}) · {t.protein} g
              </span>
            </div>
            {SLOTS.map(({ slot, label }) => {
              const chosen = recipe(week[d][slot]);
              return (
                <div key={slot} className="plan-row">
                  <span className="muted">{label}</span>
                  <div className="plan-pick">
                    <select aria-label={`${d} ${label}`} value={week[d][slot] ?? ''} onChange={(e) => setWeekMeal(d, slot as Slot, e.target.value || null)}>
                      <option value="">—</option>
                      {RECIPES.filter((r) => r.slot === slot).map((r) => (
                        <option key={r.id} value={r.id}>{r.name} · {r.kcal} kcal · {r.protein} g</option>
                      ))}
                    </select>
                    {chosen && <ShareIcon r={chosen} />}
                  </div>
                </div>
              );
            })}
          </Card>
        );
      })}
      <button className="btn ghost danger" onClick={() => confirm('Reset the week to the default plan?') && resetWeekPlan()}>Reset to default week</button>
    </>
  );
}

function Shopping() {
  const week = useLiveQuery(getWeekPlan);
  const ticks = new Set(useLiveQuery(getShopTicks, [], []));
  if (!week) return null;
  const list = shoppingList(week);
  const left = list.filter((l) => !ticks.has(l.item)).length;
  return (
    <>
      <Card>
        <div className="row">
          <h2>This week</h2>
          <span className="muted">{left} of {list.length} left to buy</span>
        </div>
        <p className="muted">Worked out from your week plan; edit the plan and this list follows. Weights are rounded up.</p>
        <button className="btn primary wa" onClick={() => shareOnWhatsApp(shoppingText(list.filter((l) => !ticks.has(l.item))))}>
          Share on WhatsApp{ticks.size ? ' (items left)' : ''}
        </button>
        {ticks.size > 0 && <button className="btn ghost" onClick={clearShopTicks}>Untick all</button>}
      </Card>
      {CATS.map((cat) => {
        const lines = list.filter((l) => l.cat === cat);
        if (!lines.length) return null;
        return (
          <Card key={cat}>
            <h2>{cat}</h2>
            {lines.map((l) => (
              <button key={l.item} className={`shop-row ${ticks.has(l.item) ? 'on' : ''}`} onClick={() => toggleShopTick(l.item)}>
                <span className="meal-check" aria-hidden>{ticks.has(l.item) ? '✓' : ''}</span>
                <span className="shop-item">{l.item}</span>
                <span className="shop-qty">{l.label}</span>
              </button>
            ))}
          </Card>
        );
      })}
      <Card>
        <h2>Check the pantry</h2>
        <ul className="tips">{PANTRY.map((p) => <li key={p}>{p}</li>)}</ul>
      </Card>
    </>
  );
}
