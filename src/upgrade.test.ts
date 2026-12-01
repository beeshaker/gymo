import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import type { Day, Exercise } from './types';

const ex = (day: Day, name: string, order: number): Exercise => ({
  day, name, order, sets: 3, minReps: 8, maxReps: 12, restSec: 90, unit: 'kg', increment: 2.5, note: '', active: true, superset: false,
});

describe('v9 upgrade (existing installs)', () => {
  it('keeps the plan and turns on the original days, meal plan and toe check', async () => {
    const old = new Dexie('gymo');
    old.version(8).stores({ exercises: '++id, day, order', sessions: '++id, date, day, finished', logs: '++id, sessionId, exerciseId, date', checkins: 'week', meta: 'key', diet: 'date' });
    await old.open();
    await old.table('exercises').bulkAdd([ex('Tue', 'Bench', 0), ex('Wed', 'Deadlift', 0)]);
    await old.table('meta').bulkAdd([{ key: 'dietPhase', value: 'cut' }, { key: 'injury', value: 'Knee' }]);
    old.close();

    const { db, getTrainingDays, getMealPlan, getInjury, getTargets, getFoodPrefs } = await import('./db');
    await db.open();
    expect(await db.exercises.count()).toBe(2);
    expect(await getTrainingDays()).toEqual(['Tue', 'Wed', 'Thu', 'Sat', 'Sun']);
    expect(await getMealPlan()).toBe(true);
    expect(await getInjury()).toBe('Knee'); // already set: left alone
    expect(await getFoodPrefs()).toMatch(/vegetarian/i);
    // No custom targets yet: the meal-plan phase supplies them.
    expect(await getTargets()).toMatchObject({ kcal: 1850, protein: 145 });
    expect(await db.foods.count()).toBe(0);
    db.close();
  });
});
