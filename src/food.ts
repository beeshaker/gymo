import type { FoodEntry, Macros, Profile, Targets } from './types';

/** A food that can be logged in one tap. Macros are per serving. */
export interface Food extends Macros {
  name: string;
  serving: string;
  treat?: boolean;
}

export const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const KEYS = ['kcal', 'protein', 'carbs', 'fat'] as const;

const r1 = (n: number) => Math.round(n * 10) / 10;

export function add(a: Macros, b: Macros, times = 1): Macros {
  return { kcal: a.kcal + b.kcal * times, protein: a.protein + b.protein * times, carbs: a.carbs + b.carbs * times, fat: a.fat + b.fat * times };
}

export const sub = (a: Macros, b: Macros) => add(a, b, -1);

/** Diary totals (qty × per-serving macros), rounded for display. */
export function sum(entries: Pick<FoodEntry, 'qty' | keyof Macros>[]): Macros {
  const t = entries.reduce((acc, e) => add(acc, e, e.qty), ZERO);
  return { kcal: Math.round(t.kcal), protein: r1(t.protein), carbs: r1(t.carbs), fat: r1(t.fat) };
}

/**
 * Common snacks and treats for the "room for more" suggestions. Approximate,
 * from typical UK/Indian pack labels — the wrapper always wins.
 */
export const SNACKS: Food[] = [
  { name: 'Cadbury Flake', serving: '1 bar (32 g)', kcal: 170, protein: 2.5, carbs: 18, fat: 10, treat: true },
  { name: 'Cadbury Dairy Milk', serving: '1 bar (45 g)', kcal: 240, protein: 3.5, carbs: 26, fat: 13.5, treat: true },
  { name: 'KitKat 2-finger', serving: '1 bar (21 g)', kcal: 107, protein: 1.5, carbs: 13, fat: 5.5, treat: true },
  { name: 'Dark chocolate 70%', serving: '2 squares (20 g)', kcal: 120, protein: 2, carbs: 9, fat: 8.5, treat: true },
  { name: 'Vanilla ice cream', serving: '1 scoop (65 g)', kcal: 135, protein: 2.5, carbs: 15, fat: 7, treat: true },
  { name: 'Digestive biscuit', serving: '1 biscuit (15 g)', kcal: 70, protein: 1, carbs: 9.5, fat: 3, treat: true },
  { name: 'Gulab jamun', serving: '1 piece (40 g)', kcal: 150, protein: 2, carbs: 22, fat: 6, treat: true },
  { name: 'Crisps', serving: '1 small bag (25 g)', kcal: 130, protein: 1.5, carbs: 13, fat: 8, treat: true },
  { name: 'Popcorn, lightly salted', serving: '1 bag (20 g)', kcal: 95, protein: 2, carbs: 11, fat: 4.5, treat: true },
  { name: 'Banana', serving: '1 medium', kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 },
  { name: 'Apple', serving: '1 medium', kcal: 95, protein: 0.5, carbs: 25, fat: 0.3 },
  { name: 'Orange', serving: '1 medium', kcal: 62, protein: 1.2, carbs: 15, fat: 0.2 },
  { name: 'Berries', serving: '100 g', kcal: 50, protein: 1, carbs: 12, fat: 0.3 },
  { name: 'Medjool date', serving: '1 date (24 g)', kcal: 65, protein: 0.5, carbs: 18, fat: 0 },
  { name: 'Whey shake (water)', serving: '1 scoop (30 g)', kcal: 120, protein: 24, carbs: 3, fat: 1.5 },
  { name: 'Greek yogurt, 0% fat', serving: '170 g pot', kcal: 95, protein: 17, carbs: 6, fat: 0 },
  { name: 'Cottage cheese', serving: '100 g', kcal: 100, protein: 11, carbs: 3.5, fat: 4.5 },
  { name: 'Boiled eggs', serving: '2 large', kcal: 155, protein: 12.5, carbs: 1, fat: 10.5 },
  { name: 'Paneer cubes', serving: '50 g', kcal: 145, protein: 9, carbs: 1.5, fat: 11 },
  { name: 'Protein bar', serving: '1 bar (60 g)', kcal: 220, protein: 20, carbs: 22, fat: 7 },
  { name: 'Milk (semi-skimmed / toned)', serving: '1 glass (250 ml)', kcal: 130, protein: 8.5, carbs: 12, fat: 5.5 },
  { name: 'Roasted chana', serving: '30 g', kcal: 110, protein: 6, carbs: 17, fat: 2 },
  { name: 'Almonds', serving: '20 g (~15)', kcal: 115, protein: 4, carbs: 4, fat: 10 },
  { name: 'Peanut butter toast', serving: '1 slice + 1 tbsp', kcal: 175, protein: 7.5, carbs: 16, fat: 9 },
  { name: 'Rice cakes', serving: '2 cakes (18 g)', kcal: 70, protein: 1.5, carbs: 15, fat: 0.5 },
];

const TREAT = /choc|flake|kit ?kat|dairy milk|ice ?cream|cake|cookie|biscuit|brownie|dessert|sweet|mithai|gulab|jalebi|lad+o+|barfi|halwa|kheer|kulfi|rasgulla|donut|doughnut|candy|crisps|chips|pastry|muffin|toffee|caramel|popcorn/i;
export const isTreat = (f: Food) => f.treat ?? TREAT.test(f.name);

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
export const foodKey = (f: Pick<Food, 'name' | 'serving'>) => `${norm(f.name)}|${norm(f.serving)}`;

/** A food from the diary, with how often and how recently it was eaten. */
export interface Usual extends Food {
  count: number;
  lastAt: number;
  /** Servings last time. */
  qty: number;
  score: number;
}

const DAY = 86_400_000;
const minuteOfDay = (t: number) => {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
};

/**
 * Foods eaten before, most likely next first: each time it was logged counts,
 * fading with a two-week half-life, and counts double if it was around this
 * time of day (±90 min) — so breakfast things lead in the morning.
 */
export function usualFoods(entries: FoodEntry[], now = Date.now()): Usual[] {
  const at = minuteOfDay(now);
  const map = new Map<string, Usual>();
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const age = Math.max(0, now - e.at) / DAY;
    const gap = Math.abs(minuteOfDay(e.at) - at);
    const near = Math.min(gap, 1440 - gap) <= 90;
    const w = Math.pow(0.5, age / 14) * (near ? 2 : 1);
    const k = foodKey(e);
    const prev = map.get(k);
    // Latest macros win, so a corrected entry replaces the old numbers.
    map.set(k, {
      name: e.name,
      serving: e.serving,
      kcal: e.kcal,
      protein: e.protein,
      carbs: e.carbs,
      fat: e.fat,
      qty: e.qty,
      count: (prev?.count ?? 0) + 1,
      lastAt: e.at,
      score: (prev?.score ?? 0) + w,
    });
  }
  return [...map.values()].sort((a, b) => b.score - a.score || b.lastAt - a.lastAt);
}

/** History and catalog foods whose name has every word of the query. */
export function searchFoods(query: string, usual: Usual[], limit = 6): (Food | Usual)[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hit = (f: Food) => words.every((w) => f.name.toLowerCase().includes(w));
  const seen = new Set(usual.map((u) => norm(u.name)));
  return [...usual.filter(hit), ...SNACKS.filter((s) => hit(s) && !seen.has(norm(s.name)))].slice(0, limit);
}

export interface Fit {
  food: Food | Usual;
  /** Calories still free after eating it. */
  kcalAfter: number;
}

export interface Fits {
  left: Macros;
  protein: Fit[];
  treats: Fit[];
  other: Fit[];
}

/**
 * What still fits today. A food fits when it stays inside the calories left
 * and doesn't push carbs or fat more than a few grams past what's left
 * (protein is a floor, so more is fine). History foods come first, then the
 * catalog. Protein picks show only while protein is still short.
 */
export function fits(targets: Targets, eaten: Macros, usual: Usual[], perList = 3): Fits {
  const left = sub(targets, eaten);
  const seen = new Set<string>();
  const pool: (Food | Usual)[] = [];
  for (const f of [...usual, ...SNACKS]) {
    const k = norm(f.name);
    if (!seen.has(k)) {
      seen.add(k);
      pool.push(f);
    }
  }
  const ok = (f: Food) => f.kcal <= left.kcal && f.carbs <= Math.max(0, left.carbs) + 5 && f.fat <= Math.max(0, left.fat) + 3;
  const fit = (f: Food | Usual): Fit => ({ food: f, kcalAfter: Math.round(left.kcal - f.kcal) });
  const habit = (f: Food | Usual) => ('score' in f ? f.score : 0);
  const candidates = pool.filter(ok);

  const protein =
    left.protein >= 10
      ? candidates
          .filter((f) => f.protein >= 8)
          .sort((a, b) => b.protein / b.kcal - a.protein / a.kcal || habit(b) - habit(a))
          .slice(0, perList)
      : [];
  const used = new Set(protein);
  // Treats: the ones you actually eat first, then the biggest that still fits.
  const treats = candidates
    .filter((f) => !used.has(f) && isTreat(f))
    .sort((a, b) => habit(b) - habit(a) || b.kcal - a.kcal)
    .slice(0, perList);
  treats.forEach((f) => used.add(f));
  const other = candidates
    .filter((f) => !used.has(f) && 'score' in f)
    .sort((a, b) => habit(b) - habit(a))
    .slice(0, perList);
  return { left, protein: protein.map(fit), treats: treats.map(fit), other: other.map(fit) };
}

export const ACTIVITY = [
  { value: 1.2, label: 'Desk job, little walking' },
  { value: 1.375, label: 'Lightly active (train 2–3×/week)' },
  { value: 1.55, label: 'Active (train 4–5×/week)' },
  { value: 1.725, label: 'Very active (hard training or physical job)' },
];

/**
 * Mifflin-St Jeor BMR × activity, then −20% to lose / +10% to gain. Protein
 * 1.8 g/kg (2.0 when losing), fat ~27% of calories, carbs the rest.
 */
export function calcTargets(p: Profile): Targets {
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'male' ? 5 : -161);
  const factor = { lose: 0.8, maintain: 1, gain: 1.1 }[p.goal];
  const kcal = Math.round((bmr * p.activity * factor) / 10) * 10;
  const protein = Math.round(p.weightKg * (p.goal === 'lose' ? 2 : 1.8));
  const fat = Math.round((kcal * 0.27) / 9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal, protein, carbs, fat };
}

/** Keep numbers sane when they come from a form or the AI. */
export function cleanMacros(m: Partial<Macros>): Macros {
  const out = { ...ZERO };
  for (const k of KEYS) {
    const v = Number(m[k]);
    out[k] = Number.isFinite(v) && v > 0 ? r1(v) : 0;
  }
  out.kcal = Math.round(out.kcal);
  return out;
}

/** "12" / "12.5" for grams in tight spaces. */
export const g = (n: number) => String(r1(n));
