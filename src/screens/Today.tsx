import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Card, DecisionTag } from '../components';
import { dayExercises, dayOf, db, getDayNames, getStartDate, getTrainingDays, history, startSession, todayISO, weekOf } from '../db';
import { decide } from '../progression';
import { requestNotifications, unlockAudio } from '../timer';
import type { Day, Session } from '../types';

export default function Today({ session, onRun, onRoutine }: { session?: Session; onRun: () => void; onRoutine: () => void }) {
  const today = dayOf(todayISO());
  const days = useLiveQuery(getTrainingDays);
  const names = useLiveQuery(getDayNames, [], {} as Partial<Record<Day, string>>);
  const [picked, setPicked] = useState<Day | null>(null);
  const [deload, setDeload] = useState(false);
  const day = picked && days?.includes(picked) ? picked : days?.includes(today) ? today : days?.[0];

  const week = useLiveQuery(async () => weekOf(todayISO(), await getStartDate()), [], 1);
  const plan = useLiveQuery(async () => {
    if (!day) return [];
    const exs = await dayExercises(day);
    return Promise.all(
      exs.map(async (ex) => {
        const h = await history(ex.id!);
        return { ex, last: h.at(-1), decision: decide(ex, h) };
      }),
    );
  }, [day]);

  const begin = async () => {
    if (!day) return;
    unlockAudio();
    void requestNotifications();
    await startSession(day, deload);
    onRun();
  };

  const discard = async () => {
    if (!session || !confirm('Discard the unfinished session and its sets?')) return;
    await db.transaction('rw', db.sessions, db.logs, async () => {
      await db.logs.where('sessionId').equals(session.id!).delete();
      await db.sessions.delete(session.id!);
    });
  };

  if (!days) return null;

  return (
    <>
      <header className="head row">
        <div>
          <div className="kicker">Week {week} · {days.includes(today) ? today : 'rest day today'}</div>
          <h1>Workout</h1>
        </div>
        <button className="btn ghost" onClick={onRoutine}>Edit routine</button>
      </header>

      {session && (
        <Card className="resume">
          <div>
            <strong>{session.day} session in progress</strong>
            <div className="muted">Started {new Date(session.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
          </div>
          <div className="row">
            <button className="btn ghost" onClick={discard}>Discard</button>
            <button className="btn primary" onClick={onRun}>Resume</button>
          </div>
        </Card>
      )}

      {!days.length || !day ? (
        <Card className="empty">
          <h2>Build your routine</h2>
          <p className="muted">Pick your training days and exercises, or start from a ready-made plan (full body, upper/lower, push/pull/legs). Every lift gets a target each session from your last one.</p>
          <button className="btn primary big" onClick={onRoutine}>Set up my routine</button>
        </Card>
      ) : (
        <>
          <div className="days">
            {days.map((d) => (
              <button key={d} className={`day ${d === day ? 'on' : ''} ${d === today ? 'today' : ''}`} onClick={() => setPicked(d)}>
                {d}
              </button>
            ))}
          </div>
          {names[day] && <h2 className="day-name">{names[day]}</h2>}

          <ul className="plan">
            {plan?.map(({ ex, last, decision }, j) => (
              <li key={ex.id}>
                {plan[j - 1]?.ex.superset && <div className="ss-mark">✱ superset with above</div>}
                <div className="plan-top">
                  <span className="plan-name">{ex.name}</span>
                  <DecisionTag d={decision} />
                </div>
                <div className="muted">
                  {deload ? Math.ceil(ex.sets / 2) : ex.sets} × {ex.minReps}–{ex.maxReps}{ex.unit === 'level' && ' min'} · rest {Math.floor(ex.restSec / 60)}:{String(ex.restSec % 60).padStart(2, '0')}
                  {last && <> · last {last.load} {last.unit} × {last.reps.join('/')}</>}
                </div>
                {decision.load !== null && (
                  <div className="target">
                    Target {decision.load} {ex.unit} × {decision.reps.join('/')}
                  </div>
                )}
              </li>
            ))}
            {plan?.length === 0 && (
              <li className="muted">
                No exercises on {day} yet. <button className="link" onClick={onRoutine}>Add some</button>
              </li>
            )}
          </ul>

          <label className="toggle">
            <input type="checkbox" checked={deload} onChange={(e) => setDeload(e.target.checked)} />
            <span>
              Lighter week <span className="muted">— half the sets, same loads, not counted for progression</span>
            </span>
          </label>

          <button className="btn primary big" disabled={!!session || !plan?.length} onClick={begin}>
            Start {names[day] || day} workout
          </button>
          <p className="hint">Warm up 5 min, then 2–3 lighter practice sets before the first lift. Only log work sets.</p>
        </>
      )}
    </>
  );
}
