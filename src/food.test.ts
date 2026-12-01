import { describe, expect, it } from 'vitest';
import { calcTargets, cleanMacros, fits, searchFoods, SNACKS, sum, usualFoods } from './food';
import type { FoodEntry } from './types';

const DAY = 86_400_000;
const NOW = new Date('2026-12-01T20:30:00').getTime();
const entry = (name: string, at: number, extra: Partial<FoodEntry> = {}): FoodEntry => ({
  date: new Date(at).toLocaleDateString('en-CA'), at, name, serving: '1 serving', qty: 1, kcal: 100, protein: 5, carbs: 10, fat: 4, source: 'manual', ...extra,
});

describe('food diary', () => {
  it('sums servings × qty', () => {
    expect(sum([entry('Roti', NOW, { qty: 2, kcal: 120, protein: 3.5, carbs: 22, fat: 2 }), entry('Dal', NOW)])).toEqual({ kcal: 340, protein: 12, carbs: 54, fat: 8 });
  });

  it('every catalog snack roughly adds up', () => {
    for (const s of SNACKS) expect(Math.abs(4 * s.protein + 4 * s.carbs + 9 * s.fat - s.kcal), s.name).toBeLessThan(0.15 * s.kcal + 10);
  });

  it('usual foods: frequent, recent and this-time-of-day first; latest numbers win', () => {
    const list = usualFoods(
      [
        entry('Oats', NOW - 1 * DAY - 12 * 3600_000), // mornings
        entry('Oats', NOW - 2 * DAY - 12 * 3600_000),
        entry('Flake', NOW - 1 * DAY, { kcal: 160 }), // evenings
        entry('Flake', NOW - 3 * DAY, { kcal: 170 }),
        entry('Biryani', NOW - 60 * DAY),
      ],
      NOW,
    );
    expect(list.map((f) => f.name)).toEqual(['Flake', 'Oats', 'Biryani']);
    expect(list[0]).toMatchObject({ count: 2, kcal: 160 });
  });

  it('search matches every word, history before catalog, no duplicates', () => {
    const usual = usualFoods([entry('Cadbury Flake', NOW - DAY, { serving: '1 bar (32 g)' })], NOW);
    const hits = searchFoods('flake', usual);
    expect(hits).toHaveLength(1);
    expect('count' in hits[0]).toBe(true);
    expect(searchFoods('dairy milk', []).map((f) => f.name)).toEqual(['Cadbury Dairy Milk']);
    expect(searchFoods('  ', usual)).toEqual([]);
  });

  it('cleans bad numbers from forms and the AI', () => {
    expect(cleanMacros({ kcal: 99.6, protein: -3, carbs: NaN, fat: 4.44 })).toEqual({ kcal: 100, protein: 0, carbs: 0, fat: 4.4 });
  });
});

describe('room for more', () => {
  const targets = { kcal: 2000, protein: 140, carbs: 200, fat: 65 };

  it('a Flake fits with 300 kcal and some fat left', () => {
    const f = fits(targets, { kcal: 1700, protein: 140, carbs: 150, fat: 50 }, []);
    expect(f.left).toEqual({ kcal: 300, protein: 0, carbs: 50, fat: 15 });
    expect(f.treats.map((t) => t.food.name)).toContain('Cadbury Flake');
    expect(f.protein).toEqual([]); // protein's done
    const flake = f.treats.find((t) => t.food.name === 'Cadbury Flake')!;
    expect(flake.kcalAfter).toBe(130);
  });

  it('nothing over the calories, carbs or fat left', () => {
    const f = fits(targets, { kcal: 1880, protein: 100, carbs: 190, fat: 64 }, []);
    for (const x of [...f.protein, ...f.treats, ...f.other]) {
      expect(x.food.kcal).toBeLessThanOrEqual(120);
      expect(x.food.fat).toBeLessThanOrEqual(1 + 3);
      expect(x.food.carbs).toBeLessThanOrEqual(10 + 5);
    }
    expect(f.treats.map((t) => t.food.name)).not.toContain('Cadbury Flake');
    expect(f.protein[0].food.name).toBe('Whey shake (water)');
  });

  it('your own treat comes before catalog ones', () => {
    const usual = usualFoods([entry('Ben & Jerry’s cookie dough', NOW - DAY, { kcal: 250, protein: 4, carbs: 28, fat: 13 })], NOW);
    const f = fits(targets, { kcal: 1500, protein: 140, carbs: 100, fat: 30 }, usual);
    expect(f.treats[0].food.name).toBe('Ben & Jerry’s cookie dough');
  });
});

describe('target calculator', () => {
  it('Mifflin-St Jeor with activity and goal, macros add up', () => {
    const t = calcTargets({ sex: 'male', age: 32, heightCm: 169, weightKg: 71, activity: 1.375, goal: 'maintain' });
    // BMR 1611 × 1.375 = 2215
    expect(t.kcal).toBe(2220);
    expect(t.protein).toBe(128);
    expect(Math.abs(4 * t.protein + 4 * t.carbs + 9 * t.fat - t.kcal)).toBeLessThan(10);
    const cut = calcTargets({ sex: 'female', age: 28, heightCm: 160, weightKg: 60, activity: 1.55, goal: 'lose' });
    // BMR 600 + 1000 − 140 − 161 = 1299 × 1.55 × 0.8 = 1611
    expect(cut.kcal).toBe(1610);
    expect(cut.protein).toBe(120);
  });
});
