import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Card, Sheet } from '../components';
import { addToDay, applyTemplate, db, getDayNames, getTrainingDays, moveToDay, renumber, setDayName, setTrainingDays } from '../db';
import { LIBRARY, MUSCLES, TEMPLATES, type Defaults, type Template } from '../library';
import { DAYS, type Day, type Exercise, type Unit } from '../types';

const byOrder = (a: Exercise, b: Exercise) => a.order - b.order || a.id! - b.id!;

/** Build and edit the weekly plan: which days, what they're called, what's in them. */
export default function Routine({ onBack }: { onBack: () => void }) {
  const days = useLiveQuery(getTrainingDays);
  const names = useLiveQuery(getDayNames, [], {} as Partial<Record<Day, string>>);
  const [picked, setPicked] = useState<Day | null>(null);
  const [sheet, setSheet] = useState<null | 'library' | 'templates'>(null);
  const day = picked && days?.includes(picked) ? picked : days?.[0] ?? null;
  const exercises = useLiveQuery(
    async () => (day ? (await db.exercises.where('day').equals(day).toArray()).sort(byOrder) : []),
    [day],
  );
  if (!days) return null;

  const toggleDay = async (d: Day) => {
    if (days.includes(d)) {
      const count = await db.exercises.where('day').equals(d).filter((e) => e.active).count();
      if (count && !confirm(`Stop training on ${d}? Its ${count} exercise${count > 1 ? 's stay' : ' stays'} saved and come${count > 1 ? '' : 's'} back if you add ${d} again.`)) return;
      await setTrainingDays(days.filter((x) => x !== d));
    } else {
      await setTrainingDays([...days, d]);
      setPicked(d);
    }
  };

  const move = async (ex: Exercise, dir: -1 | 1) => {
    const list = exercises!;
    let j = list.indexOf(ex) + dir;
    // Step over hidden exercises so every tap changes the visible plan.
    while (ex.active && list[j] && !list[j].active) j += dir;
    if (j < 0 || j >= list.length) return;
    const next = list.filter((e) => e !== ex);
    next.splice(j, 0, ex);
    await renumber(next);
  };

  const changeDay = async (ex: Exercise, to: Day) => {
    const clash = await db.exercises.where('day').equals(to).filter((e) => e.name === ex.name).count();
    if (clash && !confirm(`${to} already has ${ex.name}. Move this one there too? (Their logs stay separate.)`)) return;
    await moveToDay(ex.id!, to);
    setPicked(to);
  };

  const remove = async (ex: Exercise) => {
    const used = await db.logs.where('exerciseId').equals(ex.id!).count();
    if (used) {
      if (confirm(`${ex.name} has ${used} logged session${used > 1 ? 's' : ''}. Hide it instead of deleting? (Keeps the history.)`)) await db.exercises.update(ex.id!, { active: false, superset: false });
    } else if (confirm(`Delete ${ex.name}?`)) {
      await db.exercises.delete(ex.id!);
    }
  };

  const active = exercises?.filter((e) => e.active) ?? [];
  const hidden = exercises?.filter((e) => !e.active) ?? [];

  return (
    <div className="app">
      <header className="runner-head">
        <button className="btn ghost" onClick={onBack}>‹ Back</button>
        <div className="runner-title">Your routine</div>
        <button className="btn ghost" onClick={() => setSheet('templates')}>Templates</button>
      </header>
      <main className="screen">
        <Card>
          <h2>Training days</h2>
          <div className="days week">
            {DAYS.map((d) => (
              <button key={d} className={`day ${days.includes(d) ? 'on' : ''}`} aria-pressed={days.includes(d)} onClick={() => toggleDay(d)}>
                {d}
              </button>
            ))}
          </div>
          {!days.length && (
            <>
              <p className="muted">Tap the days you train, or start from a ready-made plan.</p>
              <button className="btn primary" onClick={() => setSheet('templates')}>Pick a template</button>
            </>
          )}
        </Card>

        {day && (
          <>
            {days.length > 1 && (
              <div className="days">
                {days.map((d) => (
                  <button key={d} className={`day ${d === day ? 'on' : ''}`} onClick={() => setPicked(d)}>{d}</button>
                ))}
              </div>
            )}
            <Card>
              <label>
                {day} is…
                <input
                  key={day}
                  placeholder="e.g. Push, Legs, Upper A"
                  defaultValue={names[day] ?? ''}
                  enterKeyHint="done"
                  onBlur={(e) => setDayName(day, e.target.value)}
                />
              </label>
              {active.map((ex) => (
                <ExerciseEditor key={ex.id} ex={ex} days={days} onMove={move} onDay={changeDay} onRemove={remove} />
              ))}
              {!active.length && <p className="muted">No exercises on {day} yet.</p>}
              <button className="btn primary" onClick={() => setSheet('library')}>+ Add exercises</button>
              {hidden.length > 0 && (
                <details className="hidden-list">
                  <summary className="muted">{hidden.length} hidden (kept for their history)</summary>
                  {hidden.map((ex) => (
                    <ExerciseEditor key={ex.id} ex={ex} days={days} onMove={move} onDay={changeDay} onRemove={remove} />
                  ))}
                </details>
              )}
            </Card>
            <p className="hint">Keep the same machine and unit for 6–8 weeks so the add-weight rule can do its job.</p>
          </>
        )}
      </main>

      {sheet === 'library' && day && <LibrarySheet day={day} onClose={() => setSheet(null)} />}
      {sheet === 'templates' && (
        <TemplateSheet
          onPick={async (t) => {
            const msg = t.exercises.length
              ? `Switch to “${t.name}”? Your current exercises are put away (anything with logged history is kept, hidden) and the template’s are added.`
              : 'Clear the plan? Exercises with logged history are kept, hidden.';
            if (!confirm(msg)) return;
            await applyTemplate(t);
            setPicked(null);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

function ExerciseEditor(props: {
  ex: Exercise;
  days: Day[];
  onMove: (e: Exercise, d: -1 | 1) => void;
  onDay: (e: Exercise, day: Day) => void;
  onRemove: (e: Exercise) => void;
}) {
  const { ex, days, onMove, onDay, onRemove } = props;
  const upd = (patch: Partial<Exercise>) => db.exercises.update(ex.id!, patch);
  const num = (k: 'sets' | 'minReps' | 'maxReps' | 'restSec' | 'increment', label: string) => (
    <label>
      {label}
      <input
        type="number"
        inputMode="decimal"
        defaultValue={ex[k]}
        onBlur={(e) => {
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (Number.isFinite(v) && v > 0) void upd({ [k]: v });
          else e.target.value = String(ex[k]);
        }}
      />
    </label>
  );
  return (
    <details className={`editor ${ex.active ? '' : 'inactive'}`}>
      <summary>
        <span>{ex.name}{!ex.active && ' (hidden)'}</span>
        <span className="muted">{ex.superset && '✱ '}{ex.sets}×{ex.minReps}–{ex.maxReps} {ex.unit === 'level' ? 'min' : ex.unit}</span>
      </summary>
      <label>
        Name
        <input defaultValue={ex.name} onBlur={(e) => e.target.value.trim() && upd({ name: e.target.value.trim() })} />
      </label>
      <label>
        <span>Day <span className="muted">— moves it (and its history) to the end of that day</span></span>
        <select value={ex.day} onChange={(e) => onDay(ex, e.target.value as Day)}>
          {(days.includes(ex.day) ? days : [ex.day, ...days]).map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
      </label>
      <div className="grid3">
        {num('sets', 'Sets')}
        {num('minReps', ex.unit === 'level' ? 'Min minutes' : 'Min reps')}
        {num('maxReps', ex.unit === 'level' ? 'Max minutes' : 'Max reps')}
        {num('restSec', 'Rest (s)')}
        {num('increment', 'Step')}
        <label>
          Unit
          <select value={ex.unit} onChange={(e) => upd({ unit: e.target.value as Unit })}>
            <option value="kg">kg</option>
            <option value="lb">lb</option>
            <option value="level">level (cardio)</option>
          </select>
        </label>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={ex.superset} onChange={(e) => upd({ superset: e.target.checked })} />
        <span>Superset with the next exercise</span>
      </label>
      <label>
        Machine / notes
        <input defaultValue={ex.note} onBlur={(e) => upd({ note: e.target.value })} />
      </label>
      <div className="row">
        <button className="btn ghost" onClick={() => onMove(ex, -1)} aria-label={`Move ${ex.name} up`}>↑</button>
        <button className="btn ghost" onClick={() => onMove(ex, 1)} aria-label={`Move ${ex.name} down`}>↓</button>
        <button className="btn ghost" onClick={() => upd({ active: !ex.active, superset: false })}>{ex.active ? 'Hide' : 'Show'}</button>
        <button className="btn ghost danger" onClick={() => onRemove(ex)}>Delete</button>
      </div>
    </details>
  );
}

/** Tap to add; stays open so a whole day can be built in one go. */
function LibrarySheet({ day, onClose }: { day: Day; onClose: () => void }) {
  const [q, setQ] = useState('');
  const onDay = useLiveQuery(async () => {
    const list = await db.exercises.where('day').equals(day).toArray();
    return new Set(list.filter((e) => e.active).map((e) => e.name.trim().toLowerCase()));
  }, [day]);
  // Your own exercises from other days (custom names the library doesn't have).
  const mine = useLiveQuery(async () => {
    const lib = new Set(LIBRARY.map((l) => l.name.toLowerCase()));
    const seen = new Set<string>();
    return (await db.exercises.toArray())
      .filter((e) => e.day !== day && !lib.has(e.name.toLowerCase()))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
      .filter((e) => {
        const k = e.name.trim().toLowerCase();
        return !seen.has(k) && !!seen.add(k);
      });
  }, [day]);
  const query = q.trim().toLowerCase();
  const match = (name: string) => !query || name.toLowerCase().includes(query);
  const exact = LIBRARY.some((l) => l.name.toLowerCase() === query) || mine?.some((e) => e.name.toLowerCase() === query);
  const added = (name: string) => onDay?.has(name.trim().toLowerCase());

  const add = (item: Defaults) => addToDay(day, item);
  const row = (item: Defaults, sub: string) => (
    <li key={item.name}>
      <button onClick={() => add(item)} disabled={added(item.name)} aria-label={`Add ${item.name} to ${day}`}>
        <span className="lib-name">
          <span>{item.name}</span>
          <span className="muted">{sub}</span>
        </span>
        <span className={`lib-add ${added(item.name) ? 'on' : ''}`}>{added(item.name) ? '✓' : '+'}</span>
      </button>
    </li>
  );
  const spec = (e: Defaults) => (e.unit === 'level' ? `${e.minReps}–${e.maxReps} min` : `${e.sets} × ${e.minReps}–${e.maxReps}`);

  return (
    <Sheet title={`Add to ${day}`} onClose={onClose}>
      <input className="select" type="search" placeholder="Search, or type your own exercise" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
      {query && !exact && (
        <button
          className="btn ghost"
          onClick={async () => {
            await add({ name: q.trim(), sets: 3, minReps: 8, maxReps: 12, restSec: 90, unit: 'kg', increment: 2.5, note: '' });
            setQ('');
          }}
        >
          + Create “{q.trim()}” (3 × 8–12)
        </button>
      )}
      {!!mine?.filter((e) => match(e.name)).length && (
        <>
          <h3 className="lib-group">Your exercises</h3>
          <ul className="pick-list lib">{mine.filter((e) => match(e.name)).map((e) => row(e, `${spec(e)} · from ${e.day}`))}</ul>
        </>
      )}
      {MUSCLES.map((m) => {
        const items = LIBRARY.filter((l) => l.muscle === m && match(l.name));
        if (!items.length) return null;
        return (
          <div key={m}>
            <h3 className="lib-group">{m}</h3>
            <ul className="pick-list lib">{items.map((l) => row(l, spec(l)))}</ul>
          </div>
        );
      })}
      <button className="btn primary" onClick={onClose}>Done</button>
    </Sheet>
  );
}

function TemplateSheet({ onPick, onClose }: { onPick: (t: Template) => void; onClose: () => void }) {
  return (
    <Sheet title="Start from a template" onClose={onClose}>
      <p className="muted">Replaces the plan. Logged history is never deleted — if a template has an exercise you’ve already logged on the same day, it carries on from there.</p>
      <ul className="pick-list">
        {TEMPLATES.map((t) => (
          <li key={t.id}>
            <button onClick={() => onPick(t)}>
              <span>{t.name}</span>
              <span className="muted">{t.blurb}</span>
              {t.exercises.length > 0 && (
                <span className="muted tpl-days">
                  {(Object.entries(t.days) as [Day, string][]).map(([d, n]) => `${d} ${n}`).join(' · ')}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
