import Dexie, { type EntityTable } from 'dexie';
import { CARDIO, CARDIO_DAYS, PULL_UP, PULL_UP_FIELDS, SEED, SUN_BAYESIAN, SUN_KICKBACK, SUN_LEGS, SUN_REPLACED, THU_HAMMER, THU_PUSHDOWN, WED_BACK, WED_DROPPED, WED_LEGS } from './seed';
import type { Checkin, Day, DietDay, DietPhase, Exercise, ExerciseLog, FoodEntry, Meta, Profile, Session, SessionItem, Slot, Targets } from './types';
import { DAYS, LEGACY_DAYS } from './types';
import { DEFAULT_WEEK, type WeekPlan } from './shopping';
import { PHASES, phaseTargets } from './diet';
import type { Defaults, Template } from './library';

class GymoDB extends Dexie {
  exercises!: EntityTable<Exercise, 'id'>;
  sessions!: EntityTable<Session, 'id'>;
  logs!: EntityTable<ExerciseLog, 'id'>;
  checkins!: EntityTable<Checkin, 'week'>;
  meta!: EntityTable<Meta, 'key'>;
  diet!: EntityTable<DietDay, 'date'>;
  foods!: EntityTable<FoodEntry, 'id'>;

  constructor() {
    super('gymo');
    this.version(1).stores({
      exercises: '++id, day, order',
      sessions: '++id, date, day, finished',
      logs: '++id, sessionId, exerciseId, date',
      checkins: 'week',
      meta: 'key',
    });
    // v2: arm-priority plan. Keep ids (and history) for exercises that match by
    // day + name; hide replaced ones that have logs, delete the rest.
    this.version(2)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        const logged = new Set((await tx.table<ExerciseLog>('logs').toArray()).map((l) => l.exerciseId));
        const key = (e: Exercise) => `${e.day}|${e.name}`;
        const seeds = new Map(SEED.map((s) => [key(s), s]));
        for (const ex of await table.toArray()) {
          const s = seeds.get(key(ex));
          if (s) {
            const { sets, minReps, maxReps, restSec, note, order, superset } = s;
            await table.update(ex.id!, { sets, minReps, maxReps, restSec, note, order, superset, active: true });
            seeds.delete(key(ex));
          } else if (logged.has(ex.id!)) {
            await table.update(ex.id!, { active: false, superset: false });
          } else {
            await table.delete(ex.id!);
          }
        }
        await table.bulkAdd([...seeds.values()]);
      });
    // v3: pull-ups lead Wednesday in place of the heavy pulldown. Targeted so
    // exercises the user has added or edited since v2 are left alone.
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        const wed = await table.where('day').equals('Wed').toArray();
        const pulldown = wed.find((e) => e.active && e.name === 'Seated lat pulldown');
        const existing = wed.find((e) => /pull.?ups?$/i.test(e.name.trim()));
        const order = pulldown?.order ?? -1;
        if (pulldown) await table.update(pulldown.id!, { active: false, superset: false });
        if (existing) await table.update(existing.id!, { ...PULL_UP_FIELDS, order, active: true });
        else await table.add({ day: 'Wed', name: PULL_UP.name, ...PULL_UP_FIELDS, order, active: true, superset: false });
      });
    // v4: Saturday is chest and back only — drop its arm superset.
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        const arms = new Set(['Seated hammer curl', 'Seated triceps pushdown']);
        for (const ex of await table.where('day').equals('Sat').toArray()) {
          if (arms.has(ex.name)) await table.update(ex.id!, { active: false, superset: false });
        }
      });
    // v5: Thursday gets a second arm superset (hammer curl + pushdown, 2 sets
    // each) after the lying extension. Reuses same-named Thursday rows if any.
    // Sunday's concentration curl + pushdown are hidden (history kept) and
    // Bayesian curl + kickback take their slots.
    this.version(5)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        const thu = (await table.where('day').equals('Thu').toArray()).sort((a, b) => a.order - b.order);
        const anchor = thu.find((e) => e.active && e.name === 'Lying dumbbell triceps extension');
        const at = anchor ? anchor.order + 1 : Math.max(-1, ...thu.map((e) => e.order)) + 1;
        for (const ex of thu) if (ex.order >= at) await table.update(ex.id!, { order: ex.order + 2 });
        for (const [i, fields] of [THU_HAMMER, THU_PUSHDOWN].entries()) {
          const existing = thu.find((e) => e.name === fields.name);
          if (existing) await table.update(existing.id!, { ...fields, order: at + i, active: true });
          else await table.add({ day: 'Thu', ...fields, order: at + i, active: true });
        }

        const sun = await table.where('day').equals('Sun').toArray();
        const old = SUN_REPLACED.map((n) => sun.find((e) => e.active && e.name === n));
        const next = Math.max(-1, ...sun.map((e) => e.order)) + 1;
        for (const [i, fields] of [SUN_BAYESIAN, SUN_KICKBACK].entries()) {
          const prev = old[i];
          if (prev) await table.update(prev.id!, { active: false, superset: false });
          const order = prev?.order ?? next + i;
          const existing = sun.find((e) => e.name === fields.name);
          if (existing) await table.update(existing.id!, { ...fields, order, active: true });
          else await table.add({ day: 'Sun', ...fields, order, active: true });
        }
      });
    // v6: daily diet checklist.
    this.version(6).stores({ diet: 'date' });
    // v7: toe-safe leg block appended to Wed and Sun. Reuses same-named rows
    // on that day (keeping their history) instead of adding duplicates.
    this.version(7)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        for (const [day, block] of [['Wed', WED_LEGS], ['Sun', SUN_LEGS]] as const) {
          const list = (await table.where('day').equals(day).toArray()).sort((a, b) => a.order - b.order);
          const same = (name: string) => list.find((e) => e.name.trim().toLowerCase() === name.toLowerCase());
          // The day's last exercise mustn't start pairing with the new block.
          const last = list.filter((e) => e.active && !block.some((b) => same(b.name) === e)).at(-1);
          if (last?.superset) await table.update(last.id!, { superset: false });
          let order = Math.max(-1, ...list.map((e) => e.order)) + 1;
          for (const fields of block) {
            const existing = same(fields.name);
            if (existing) await table.update(existing.id!, { ...fields, order: order++, active: true });
            else await table.add({ day, ...fields, order: order++, active: true });
          }
        }
      });
    // v8: Wednesday becomes deadlift → row → pull-up → biceps → traps, ahead
    // of the leg block; the reverse fly is hidden there. Cardio is appended to
    // Tue and Sat. Same-named rows on the day are reused (history kept), and
    // anything else the user added on Wednesday stays, after the back block.
    this.version(8)
      .stores({})
      .upgrade(async (tx) => {
        const table = tx.table<Exercise, number>('exercises');
        const norm = (n: string) => n.trim().toLowerCase();
        const sorted = async (day: Day) => (await table.where('day').equals(day).toArray()).sort((a, b) => a.order - b.order || a.id! - b.id!);

        const wed = await sorted('Wed');
        const pick = (name: string) => wed.find((e) => norm(e.name) === norm(name) && e.active) ?? wed.find((e) => norm(e.name) === norm(name));
        const back = WED_BACK.map((f) => ({ f, ex: pick(f.name) }));
        const legs = WED_LEGS.map((f) => pick(f.name)).filter((e): e is Exercise => !!e);
        const placed = new Set([...back.map((b) => b.ex), ...legs].filter(Boolean));
        const dropped = new Set(WED_DROPPED.map(norm));
        let order = 0;
        for (const { f, ex } of back) {
          if (ex) await table.update(ex.id!, { ...f, order: order++, active: true });
          else await table.add({ day: 'Wed', ...f, order: order++, active: true });
        }
        const rest = wed.filter((e) => !placed.has(e));
        const kept = rest.filter((e) => e.active && !dropped.has(norm(e.name)));
        for (const e of rest) {
          if (dropped.has(norm(e.name))) await table.update(e.id!, { active: false, superset: false, order: order++ });
          else await table.update(e.id!, { order: order++, ...(e === kept.at(-1) ? { superset: false } : {}) });
        }
        for (const e of legs) await table.update(e.id!, { order: order++ });

        for (const day of CARDIO_DAYS) {
          const list = await sorted(day);
          const existing = list.find((e) => norm(e.name) === norm(CARDIO.name));
          const last = list.filter((e) => e.active && e !== existing).at(-1);
          if (last?.superset) await table.update(last.id!, { superset: false });
          const end = Math.max(-1, ...list.map((e) => e.order)) + 1;
          if (existing) await table.update(existing.id!, { ...CARDIO, order: end, active: true });
          else await table.add({ day, ...CARDIO, order: end, active: true });
        }
      });
    // v9: food diary. Custom routines and targets arrived with it, and new
    // installs now start with an empty plan; installs that already exist keep
    // everything they had (days, meal plan, toe check) via these settings.
    this.version(9)
      .stores({ foods: '++id, date' })
      .upgrade(async (tx) => {
        const meta = tx.table<Meta, string>('meta');
        for (const [key, value] of Object.entries(LEGACY_META)) {
          if (!(await meta.get(key))) await meta.put({ key, value });
        }
      });
  }
}

/** Settings that reproduce the original single-user app. */
export const LEGACY_META: Record<string, unknown> = {
  trainingDays: LEGACY_DAYS,
  mealPlan: true,
  injury: 'Toe',
  foodPrefs: 'Vegetarian (eggs, dairy, whey and soya are fine), Indian home cooking',
};

export const db = new GymoDB();

export const todayISO = () => new Date().toLocaleDateString('en-CA');
export const dayOf = (iso: string): Day => DAYS[(new Date(iso + 'T12:00').getDay() + 6) % 7];

const byOrder = (a: Exercise, b: Exercise) => a.order - b.order || a.id! - b.id!;

export async function dayExercises(day: Day): Promise<Exercise[]> {
  const list = await db.exercises.where('day').equals(day).toArray();
  return list.filter((e) => e.active).sort(byOrder);
}

/**
 * Past logs for one exercise, oldest first. Same-named exercises on different
 * days (e.g. pulldown Wed 6–10 vs Sat 10–15) are tracked separately by id.
 */
export async function history(exerciseId: number, excludeSessionId?: number): Promise<ExerciseLog[]> {
  const logs = await db.logs.where('exerciseId').equals(exerciseId).toArray();
  const open = await openSessionIds();
  return logs
    .filter((l) => l.sessionId !== excludeSessionId && !open.has(l.sessionId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id! - b.id!);
}

/** Sessions still in progress — their partial logs are excluded from history. */
export async function openSessionIds(): Promise<Set<number>> {
  return new Set((await db.sessions.filter((s) => !s.finished).primaryKeys()) as number[]);
}

export async function getStartDate(): Promise<string | undefined> {
  return (await db.meta.get('startDate'))?.value as string | undefined;
}

/** Program week (1-based) counted from the Monday of the start date. */
export function weekOf(iso: string, start: string | undefined): number {
  if (!start) return 1;
  const s = new Date(start + 'T12:00');
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  const days = Math.round((new Date(iso + 'T12:00').getTime() - s.getTime()) / 86400000);
  return Math.max(1, Math.floor(days / 7) + 1);
}

export const planFor = (exs: Exercise[], deload: boolean): SessionItem[] =>
  exs.map((e) => ({ exerciseId: e.id!, sets: deload ? Math.ceil(e.sets / 2) : e.sets }));

export async function startSession(day: Day, deload: boolean): Promise<number> {
  const date = todayISO();
  if (!(await getStartDate())) await db.meta.put({ key: 'startDate', value: date });
  const plan = planFor(await dayExercises(day), deload);
  return db.sessions.add({ date, day, deload, finished: false, startedAt: Date.now(), plan }) as Promise<number>;
}

/** Add an exercise to the library (hidden from the plan unless `active`). */
export async function createExercise(day: Day, name: string, active: boolean): Promise<Exercise> {
  const order = Math.max(-1, ...(await db.exercises.where('day').equals(day).toArray()).map((e) => e.order)) + 1;
  const ex: Exercise = { day, order, name, sets: 3, minReps: 8, maxReps: 12, restSec: 90, unit: 'kg', increment: 2.5, note: '', active, superset: false };
  ex.id = (await db.exercises.add(ex)) as number;
  return ex;
}

/** Write `order` as 0..n-1 following `list` (also clears ties and fractions). */
export async function renumber(list: Exercise[]) {
  await db.transaction('rw', db.exercises, async () => {
    for (const [k, e] of list.entries()) if (e.order !== k) await db.exercises.update(e.id!, { order: k });
  });
}

/**
 * Save a session's exercise order to the day's plan. The day's active
 * exercises that are in the session are laid out in session order across the
 * slots they already hold; hidden ones and ones dropped today keep their slot.
 */
export async function savePlanOrder(day: Day, plan: SessionItem[]) {
  await db.transaction('rw', db.exercises, async () => {
    const list = (await db.exercises.where('day').equals(day).toArray()).sort(byOrder);
    const inPlan = new Set(plan.map((p) => p.exerciseId));
    const moving = (e: Exercise) => e.active && inPlan.has(e.id!);
    const byId = new Map(list.map((e) => [e.id!, e]));
    const seq = plan.map((p) => byId.get(p.exerciseId)).filter((e): e is Exercise => !!e && moving(e));
    await renumber(list.map((e) => (moving(e) ? seq.shift()! : e)));
  });
}

/** Move an exercise (with its history) to the end of another day's plan. */
export async function moveToDay(id: number, day: Day) {
  await db.transaction('rw', db.exercises, async () => {
    const ex = await db.exercises.get(id);
    if (!ex || ex.day === day) return;
    // Whatever was supersetted into it shouldn't pair with the next one instead.
    const from = (await db.exercises.where('day').equals(ex.day).toArray()).filter((e) => e.active).sort(byOrder);
    const prev = from[from.findIndex((e) => e.id === id) - 1];
    if (ex.active && prev?.superset) await db.exercises.update(prev.id!, { superset: false });
    const order = Math.max(-1, ...(await db.exercises.where('day').equals(day).toArray()).map((e) => e.order)) + 1;
    await db.exercises.update(id, { day, order, superset: false });
  });
}

export async function activeSession(): Promise<Session | undefined> {
  const open = await db.sessions.filter((s) => !s.finished).toArray();
  return open.sort((a, b) => b.startedAt - a.startedAt)[0];
}

export async function saveLog(log: ExerciseLog): Promise<number> {
  const existing = await db.logs
    .where('sessionId')
    .equals(log.sessionId)
    .filter((l) => l.exerciseId === log.exerciseId)
    .first();
  if (existing) {
    await db.logs.put({ ...log, id: existing.id });
    return existing.id!;
  }
  return db.logs.add(log) as Promise<number>;
}

export async function finishSession(id: number) {
  await db.transaction('rw', db.sessions, db.logs, async () => {
    // Drop exercises that were opened but never logged.
    await db.logs.where('sessionId').equals(id).filter((l) => l.reps.length === 0).delete();
    const count = await db.logs.where('sessionId').equals(id).count();
    if (count === 0) await db.sessions.delete(id);
    else await db.sessions.update(id, { finished: true });
  });
}

// Diet checklist

export async function dietDay(date: string): Promise<DietDay> {
  return (await db.diet.get(date)) ?? { date, meals: {}, water: 0 };
}

/** Tick a meal (one recipe per slot); null clears it. */
export async function setMeal(date: string, slot: Slot, id: string | null) {
  await db.transaction('rw', db.diet, async () => {
    const d = await dietDay(date);
    const meals = { ...d.meals };
    if (id) meals[slot] = id;
    else delete meals[slot];
    await db.diet.put({ ...d, meals });
  });
}

export async function setWater(date: string, water: number) {
  await db.transaction('rw', db.diet, async () => {
    await db.diet.put({ ...(await dietDay(date)), water: Math.max(0, Math.round(water)) });
  });
}

export async function getDietPhase(): Promise<DietPhase> {
  return ((await db.meta.get('dietPhase'))?.value as DietPhase | undefined) ?? 'arms';
}

const getMeta = async <T>(key: string, fallback: T): Promise<T> => ((await db.meta.get(key))?.value as T | undefined) ?? fallback;
const setMeta = (key: string, value: unknown) => db.meta.put({ key, value });

/** The built-in vegetarian meal plan (recipes, week plan, shopping list). */
export const getMealPlan = () => getMeta('mealPlan', false);
export const setMealPlan = (on: boolean) => setMeta('mealPlan', on);

/** Injury to ask about after each exercise (e.g. "Toe"); null = don't ask. */
export const getInjury = () => getMeta<string | null>('injury', null);
export const setInjury = (name: string) => setMeta('injury', name.trim() || null);

/** Free text the AI uses when estimating and suggesting food. */
export const getFoodPrefs = () => getMeta('foodPrefs', '');
export const setFoodPrefs = (text: string) => setMeta('foodPrefs', text.trim());

export const getProfile = () => getMeta<Profile | null>('profile', null);
export const setProfile = (p: Profile) => setMeta('profile', p);

/** Custom targets if set, else the meal-plan phase, else none yet. */
export async function getTargets(): Promise<Targets | null> {
  const custom = await getMeta<Targets | null>('targets', null);
  if (custom) return custom;
  return (await getMealPlan()) ? phaseTargets(PHASES[await getDietPhase()]) : null;
}
export const hasCustomTargets = async () => !!(await db.meta.get('targets'));
export const setTargets = (t: Targets | null) => (t ? setMeta('targets', t) : db.meta.delete('targets'));

// Routine: which days you train and what they're called

export async function getTrainingDays(): Promise<Day[]> {
  const saved = await getMeta<Day[] | null>('trainingDays', null);
  if (saved) return DAYS.filter((d) => saved.includes(d));
  const used = new Set((await db.exercises.toArray()).filter((e) => e.active).map((e) => e.day));
  return DAYS.filter((d) => used.has(d));
}
export const setTrainingDays = (days: Day[]) => setMeta('trainingDays', DAYS.filter((d) => days.includes(d)));

export const getDayNames = () => getMeta<Partial<Record<Day, string>>>('dayNames', {});
export async function setDayName(day: Day, name: string) {
  const names = { ...(await getDayNames()) };
  if (name.trim()) names[day] = name.trim();
  else delete names[day];
  await setMeta('dayNames', names);
}

/**
 * Add a library exercise to the end of a day. A same-named exercise already on
 * that day (e.g. hidden, with history) is switched back on instead.
 */
export async function addToDay(day: Day, item: Defaults): Promise<number> {
  return db.transaction('rw', db.exercises, async () => {
    const list = await db.exercises.where('day').equals(day).toArray();
    const order = Math.max(-1, ...list.filter((e) => e.active).map((e) => e.order)) + 1;
    const same = list.find((e) => e.name.trim().toLowerCase() === item.name.trim().toLowerCase());
    if (same) {
      if (!same.active) await db.exercises.update(same.id!, { active: true, superset: false, order });
      return same.id!;
    }
    // Copy only the prescription: `item` may be another day's exercise (with its own id).
    const { name, sets, minReps, maxReps, restSec, unit, increment, note } = item;
    return db.exercises.add({ name, sets, minReps, maxReps, restSec, unit, increment, note, day, order, active: true, superset: false }) as Promise<number>;
  });
}

/**
 * Replace the plan with a template. Current exercises with history are hidden,
 * the rest deleted. A template exercise matching one of those by day and name
 * reuses it, so its progression history carries on.
 */
export async function applyTemplate(t: Template) {
  await db.transaction('rw', [db.exercises, db.logs, db.meta], async () => {
    const logged = new Set((await db.logs.toArray()).map((l) => l.exerciseId));
    const key = (e: Pick<Exercise, 'day' | 'name'>) => `${e.day}|${e.name.trim().toLowerCase()}`;
    const reuse = new Map<string, Exercise>();
    for (const ex of await db.exercises.toArray()) {
      if (logged.has(ex.id!)) {
        const k = key(ex);
        if (!reuse.has(k) || ex.active) reuse.set(k, ex);
        await db.exercises.update(ex.id!, { active: false, superset: false });
      } else {
        await db.exercises.delete(ex.id!);
      }
    }
    for (const e of t.exercises) {
      const old = reuse.get(key(e));
      reuse.delete(key(e));
      if (old) await db.exercises.update(old.id!, { ...e, active: true });
      else await db.exercises.add({ ...e, active: true });
    }
    if (t.exercises.length) await setTrainingDays(Object.keys(t.days) as Day[]);
    await setMeta('dayNames', t.days);
  });
}

// Food diary

export async function foodsOn(date: string): Promise<FoodEntry[]> {
  return (await db.foods.where('date').equals(date).toArray()).sort((a, b) => a.at - b.at);
}

/** Diary entries from the last `days` days, for quick-add and suggestions. */
export function recentFoods(days = 90): Promise<FoodEntry[]> {
  const from = new Date();
  from.setDate(from.getDate() - days);
  return db.foods.where('date').aboveOrEqual(from.toLocaleDateString('en-CA')).toArray();
}

export async function addFoods(date: string, items: Omit<FoodEntry, 'id' | 'date' | 'at'>[]): Promise<number[]> {
  // Past days get a midday timestamp so "usual at this time" isn't skewed.
  const at = date === todayISO() ? Date.now() : new Date(date + 'T12:00').getTime();
  return db.foods.bulkAdd(
    items.map((f, i) => ({ ...f, date, at: at + i })),
    { allKeys: true },
  ) as Promise<number[]>;
}

// Weekly diet plan (drives the shopping list)

export async function getWeekPlan(): Promise<WeekPlan> {
  return ((await db.meta.get('weekPlan'))?.value as WeekPlan | undefined) ?? DEFAULT_WEEK;
}

export async function setWeekMeal(day: Day, slot: Slot, id: string | null) {
  await db.transaction('rw', db.meta, async () => {
    const week = await getWeekPlan();
    const meals = { ...week[day] };
    if (id) meals[slot] = id;
    else delete meals[slot];
    await db.meta.put({ key: 'weekPlan', value: { ...week, [day]: meals } });
  });
}

export const resetWeekPlan = () => db.meta.delete('weekPlan');

/** Shopping items ticked off as bought. */
export async function getShopTicks(): Promise<string[]> {
  return ((await db.meta.get('shopTicks'))?.value as string[] | undefined) ?? [];
}

export async function toggleShopTick(item: string) {
  await db.transaction('rw', db.meta, async () => {
    const ticks = new Set(await getShopTicks());
    if (ticks.has(item)) ticks.delete(item);
    else ticks.add(item);
    await db.meta.put({ key: 'shopTicks', value: [...ticks] });
  });
}

export const clearShopTicks = () => db.meta.delete('shopTicks');
