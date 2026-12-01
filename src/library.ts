import { SEED } from './seed';
import type { Day, Exercise, Unit } from './types';

export type Muscle = 'Chest' | 'Back' | 'Shoulders' | 'Arms' | 'Legs' | 'Core' | 'Cardio';
export const MUSCLES: Muscle[] = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Core', 'Cardio'];

export type Defaults = Pick<Exercise, 'name' | 'sets' | 'minReps' | 'maxReps' | 'restSec' | 'unit' | 'increment' | 'note'>;
export interface LibraryItem extends Defaults {
  muscle: Muscle;
}

// Starting prescriptions: heavy compounds lower reps and longer rest,
// isolation higher reps and short rest. All editable after adding.
const heavy = (name: string, increment: number, note = '') => ({ name, sets: 3, minReps: 5, maxReps: 8, restSec: 180, unit: 'kg' as Unit, increment, note });
const compound = (name: string, increment: number, note = '', unit: Unit = 'kg') => ({ name, sets: 3, minReps: 8, maxReps: 12, restSec: 120, unit, increment, note });
const iso = (name: string, increment: number, note = '') => ({ name, sets: 3, minReps: 10, maxReps: 15, restSec: 75, unit: 'kg' as Unit, increment, note });
const cardio = (name: string, note = '') => ({ name, sets: 1, minReps: 20, maxReps: 30, restSec: 60, unit: 'level' as Unit, increment: 1, note: `${note}Reps = minutes, load = level.`.trim() });
const bodyweight = 'Load = added weight (0 = bodyweight).';

const by = (muscle: Muscle, items: Defaults[]): LibraryItem[] => items.map((i) => ({ ...i, muscle }));

export const LIBRARY: LibraryItem[] = [
  ...by('Chest', [
    heavy('Barbell bench press', 2.5, 'Feet planted, shoulder blades pinned.'),
    compound('Incline dumbbell press', 2, 'Per hand.'),
    compound('Machine chest press', 2.5),
    compound('Push-up', 2.5, bodyweight),
    compound('Dips', 2.5, bodyweight),
    iso('Cable fly', 2.5),
    iso('Pec deck', 2.5),
  ]),
  ...by('Back', [
    heavy('Deadlift', 5, 'Bar over midfoot, flat back.'),
    { ...compound('Pull-up', 2.5, bodyweight), minReps: 6, maxReps: 10, restSec: 150 },
    compound('Lat pulldown', 5),
    compound('Seated cable row', 5),
    compound('Barbell row', 2.5),
    compound('One-arm dumbbell row', 2, 'Per hand.'),
    compound('Chest-supported row', 2.5),
    iso('Face pull', 2.5),
    iso('Dumbbell shrug', 2, '1 s pause at the top.'),
  ]),
  ...by('Shoulders', [
    { ...heavy('Overhead press', 2.5), minReps: 6, maxReps: 10, restSec: 150 },
    compound('Seated dumbbell shoulder press', 2, 'Per hand.'),
    compound('Machine shoulder press', 2.5),
    { ...iso('Lateral raise', 1, 'Per hand. Strict, no swing.'), maxReps: 20 },
    { ...iso('Cable lateral raise', 1, 'Per arm.'), maxReps: 20 },
    { ...iso('Rear delt fly', 2.5), maxReps: 20 },
  ]),
  ...by('Arms', [
    { ...iso('Barbell curl', 2.5), minReps: 8, maxReps: 12 },
    { ...iso('Dumbbell curl', 1, 'Per hand.'), minReps: 8, maxReps: 12 },
    iso('Hammer curl', 1, 'Per hand.'),
    { ...iso('Preacher curl', 2.5), minReps: 8, maxReps: 12 },
    { ...iso('Incline dumbbell curl', 1, 'Per hand.'), minReps: 8, maxReps: 12 },
    iso('Triceps pushdown', 2.5, 'Rope or bar.'),
    iso('Overhead triceps extension', 2.5, 'Cable or dumbbell.'),
    { ...iso('Skull crusher', 2.5), minReps: 8, maxReps: 12 },
    { ...compound('Close-grip bench press', 2.5), minReps: 6, maxReps: 10 },
  ]),
  ...by('Legs', [
    heavy('Back squat', 2.5),
    compound('Goblet squat', 2),
    { ...compound('Leg press', 5), restSec: 150 },
    compound('Romanian deadlift', 5, 'Hinge, soft knees, feel the hamstrings.'),
    compound('Bulgarian split squat', 2, 'Per leg. Dumbbells in each hand.'),
    compound('Walking lunge', 2, 'Steps per leg.'),
    compound('Hip thrust', 5),
    iso('Leg extension', 2.5),
    iso('Leg curl', 2.5),
    { ...iso('Standing calf raise', 5, '1 s pause at the bottom.'), maxReps: 20 },
    iso('Hip adduction machine', 2.5),
  ]),
  ...by('Core', [
    iso('Cable crunch', 2.5),
    iso('Hanging leg raise', 2.5, bodyweight),
    { ...iso('Plank', 2.5, 'Reps = seconds. Load = added weight.'), sets: 3, minReps: 30, maxReps: 60, restSec: 60 },
    iso('Ab wheel rollout', 2.5, bodyweight),
  ]),
  ...by('Cardio', [
    cardio('Cardio: bike'),
    cardio('Cardio: incline walk', 'Treadmill. '),
    cardio('Cardio: rower'),
    cardio('Cardio: cross-trainer'),
  ]),
];

export const libraryItem = (name: string) => LIBRARY.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());

export interface Template {
  id: string;
  name: string;
  blurb: string;
  days: Partial<Record<Day, string>>;
  exercises: Omit<Exercise, 'id' | 'active'>[];
}

/** Build a template's exercises from library names, in order per day. */
function build(plan: Partial<Record<Day, [string, string[]]>>): Pick<Template, 'days' | 'exercises'> {
  const days: Partial<Record<Day, string>> = {};
  const exercises: Template['exercises'] = [];
  for (const [day, [title, names]] of Object.entries(plan) as [Day, [string, string[]]][]) {
    days[day] = title;
    names.forEach((n, order) => {
      const item = libraryItem(n);
      if (!item) throw new Error(`Unknown library exercise: ${n}`);
      const { muscle: _m, ...defaults } = item;
      exercises.push({ ...defaults, day, order, superset: false });
    });
  }
  return { days, exercises };
}

export const TEMPLATES: Template[] = [
  {
    id: 'full-body',
    name: 'Full body, 3 days',
    blurb: 'Mon / Wed / Fri. Every muscle three times a week — best start for most people.',
    ...build({
      Mon: ['Full body A', ['Back squat', 'Barbell bench press', 'Barbell row', 'Lateral raise', 'Dumbbell curl']],
      Wed: ['Full body B', ['Romanian deadlift', 'Overhead press', 'Lat pulldown', 'Leg extension', 'Triceps pushdown']],
      Fri: ['Full body C', ['Leg press', 'Incline dumbbell press', 'Seated cable row', 'Face pull', 'Hammer curl']],
    }),
  },
  {
    id: 'upper-lower',
    name: 'Upper / lower, 4 days',
    blurb: 'Mon, Tue, Thu, Fri. More volume per muscle, each trained twice a week.',
    ...build({
      Mon: ['Upper A', ['Barbell bench press', 'Barbell row', 'Overhead press', 'Lat pulldown', 'Dumbbell curl', 'Triceps pushdown']],
      Tue: ['Lower A', ['Back squat', 'Romanian deadlift', 'Leg extension', 'Leg curl', 'Standing calf raise']],
      Thu: ['Upper B', ['Incline dumbbell press', 'Pull-up', 'Seated dumbbell shoulder press', 'Seated cable row', 'Lateral raise', 'Overhead triceps extension']],
      Fri: ['Lower B', ['Deadlift', 'Leg press', 'Bulgarian split squat', 'Hip thrust', 'Hanging leg raise']],
    }),
  },
  {
    id: 'ppl',
    name: 'Push / pull / legs, 3 days',
    blurb: 'Mon / Wed / Fri. Classic split; add the same days again later for 6 days.',
    ...build({
      Mon: ['Push', ['Barbell bench press', 'Incline dumbbell press', 'Overhead press', 'Lateral raise', 'Triceps pushdown', 'Overhead triceps extension']],
      Wed: ['Pull', ['Deadlift', 'Pull-up', 'Seated cable row', 'Face pull', 'Barbell curl', 'Hammer curl']],
      Fri: ['Legs', ['Back squat', 'Romanian deadlift', 'Leg press', 'Leg curl', 'Standing calf raise']],
    }),
  },
  {
    id: 'gymo',
    name: 'Gymo arm-priority (toe-safe)',
    blurb: 'Tue, Wed, Thu, Sat, Sun. The original plan: arms first, seated and supported lifts, no load through the toes.',
    days: { Tue: 'Chest & triceps', Wed: 'Back & legs', Thu: 'Shoulders & arms', Sat: 'Chest & back', Sun: 'Arms & legs' },
    exercises: SEED.map(({ id: _id, active: _a, ...e }) => e),
  },
  {
    id: 'blank',
    name: 'Start from scratch',
    blurb: 'Clears the plan. Pick your days and add exercises from the library.',
    days: {},
    exercises: [],
  },
];
