import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addFoods, addToDay, applyTemplate, dayExercises, db, foodsOn, getDayNames, getInjury, getMealPlan, getTargets, getTrainingDays, recentFoods, setTargets, setTrainingDays, todayISO,
} from './db';
import { exportJSON, importJSON } from './export';
import { libraryItem, TEMPLATES } from './library';
import type { Day, Exercise } from './types';

const ex = (day: Day, name: string, order: number, extra: Partial<Exercise> = {}): Exercise => ({
  day, name, order, sets: 3, minReps: 8, maxReps: 12, restSec: 90, unit: 'kg', increment: 2.5, note: '', active: true, superset: false, ...extra,
});
const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!;

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('fresh install', () => {
  it('starts empty: no plan, no meal plan, no injury check, no targets', async () => {
    expect(await db.exercises.count()).toBe(0);
    expect(await getTrainingDays()).toEqual([]);
    expect(await getMealPlan()).toBe(false);
    expect(await getInjury()).toBeNull();
    expect(await getTargets()).toBeNull();
  });
});

describe('templates', () => {
  it('each template only trains on the days it names, in order', () => {
    for (const t of TEMPLATES) {
      const days = new Set(t.exercises.map((e) => e.day));
      expect([...days].every((d) => d in t.days), t.id).toBe(true);
      for (const d of days) {
        const orders = t.exercises.filter((e) => e.day === d).map((e) => e.order);
        expect(orders, `${t.id} ${d}`).toEqual(orders.map((_, i) => i));
      }
    }
  });

  it('applying one sets days and names, keeps history, drops unused exercises', async () => {
    const logged = (await db.exercises.add(ex('Mon', 'Barbell bench press', 3, { sets: 5 }))) as number;
    const other = (await db.exercises.add(ex('Tue', 'Old favourite', 0))) as number;
    await db.exercises.add(ex('Tue', 'Never logged', 1));
    await db.logs.bulkAdd([
      { sessionId: 1, exerciseId: logged, date: '2026-11-01', load: 60, unit: 'kg', reps: [8, 8, 8], rir: 2, toe: null, notes: '', deload: false },
      { sessionId: 1, exerciseId: other, date: '2026-11-01', load: 20, unit: 'kg', reps: [10], rir: 2, toe: null, notes: '', deload: false },
    ]);

    await applyTemplate(tpl('ppl'));
    expect(await getTrainingDays()).toEqual(['Mon', 'Wed', 'Fri']);
    expect(await getDayNames()).toEqual({ Mon: 'Push', Wed: 'Pull', Fri: 'Legs' });
    const mon = await dayExercises('Mon');
    expect(mon[0]).toMatchObject({ id: logged, name: 'Barbell bench press', sets: 3, order: 0 }); // same row, template prescription
    expect(mon).toHaveLength(6);
    const all = await db.exercises.toArray();
    expect(all.find((e) => e.id === other)).toMatchObject({ active: false });
    expect(all.some((e) => e.name === 'Never logged')).toBe(false);
  });

  it('start from scratch keeps the chosen days but clears the plan', async () => {
    await applyTemplate(tpl('full-body'));
    await applyTemplate(tpl('blank'));
    expect(await getTrainingDays()).toEqual(['Mon', 'Wed', 'Fri']);
    expect(await db.exercises.count()).toBe(0);
    expect(await getDayNames()).toEqual({});
  });

  it('the Gymo template reproduces the original plan', async () => {
    await applyTemplate(tpl('gymo'));
    expect(await getTrainingDays()).toEqual(['Tue', 'Wed', 'Thu', 'Sat', 'Sun']);
    expect((await dayExercises('Wed'))[0].name).toBe('Deadlift');
  });
});

describe('building a day', () => {
  it('adds library exercises at the end and reuses a hidden one by name', async () => {
    await setTrainingDays(['Thu', 'Mon']);
    expect(await getTrainingDays()).toEqual(['Mon', 'Thu']);
    const hidden = (await db.exercises.add(ex('Mon', 'Lat pulldown', 0, { active: false }))) as number;
    await addToDay('Mon', libraryItem('Back squat')!);
    expect(await addToDay('Mon', libraryItem('lat pulldown')!)).toBe(hidden);
    expect((await dayExercises('Mon')).map((e) => e.name)).toEqual(['Back squat', 'Lat pulldown']);
  });

  it('copying another day’s exercise makes a new row', async () => {
    const src = (await db.exercises.add(ex('Tue', 'My cable thing', 0))) as number;
    const copy = await addToDay('Fri', (await db.exercises.get(src))!);
    expect(copy).not.toBe(src);
    expect(await db.exercises.get(copy)).toMatchObject({ day: 'Fri', name: 'My cable thing', active: true });
    expect(await db.exercises.get(src)).toMatchObject({ day: 'Tue' });
  });
});

describe('food diary storage', () => {
  it('logs, lists by day, and finds recent foods', async () => {
    const today = todayISO();
    await addFoods(today, [
      { name: 'Cadbury Flake', serving: '1 bar (32 g)', qty: 1, kcal: 170, protein: 2.5, carbs: 18, fat: 10, source: 'catalog' },
      { name: 'Roti', serving: '1 roti', qty: 2, kcal: 120, protein: 3.5, carbs: 22, fat: 2, source: 'ai' },
    ]);
    await addFoods('2020-01-01', [{ name: 'Ancient', serving: '1', qty: 1, kcal: 1, protein: 0, carbs: 0, fat: 0, source: 'manual' }]);
    const list = await foodsOn(today);
    expect(list.map((f) => f.name)).toEqual(['Cadbury Flake', 'Roti']);
    expect((await recentFoods(90)).map((f) => f.name).sort()).toEqual(['Cadbury Flake', 'Roti']);
  });

  it('custom targets win over the meal plan', async () => {
    await db.meta.put({ key: 'mealPlan', value: true });
    expect(await getTargets()).toMatchObject({ kcal: 2300 });
    await setTargets({ kcal: 2100, protein: 150, carbs: 220, fat: 65 });
    expect(await getTargets()).toEqual({ kcal: 2100, protein: 150, carbs: 220, fat: 65 });
  });
});

describe('backups', () => {
  it('round-trips the food diary; old backups keep the original app settings', async () => {
    await addFoods(todayISO(), [{ name: 'Banana', serving: '1 medium', qty: 1, kcal: 105, protein: 1.3, carbs: 27, fat: 0.4, source: 'catalog' }]);
    await setTrainingDays(['Mon']);
    const json = await exportJSON();
    expect(JSON.parse(json).version).toBe(2);
    await importJSON(json);
    expect(await db.foods.count()).toBe(1);
    expect(await getTrainingDays()).toEqual(['Mon']);
    expect(await getMealPlan()).toBe(false);

    const v1 = { app: 'gymo', version: 1, exportedAt: '', exercises: [ex('Tue', 'Bench', 0)], sessions: [], logs: [], checkins: [], meta: [{ key: 'dietPhase', value: 'arms' }], diet: [] };
    await importJSON(JSON.stringify(v1));
    expect(await db.foods.count()).toBe(0);
    expect(await getTrainingDays()).toEqual(['Tue', 'Wed', 'Thu', 'Sat', 'Sun']);
    expect(await getMealPlan()).toBe(true);
    expect(await getInjury()).toBe('Toe');
  });
});
