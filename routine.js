// routine.js — default routine shipped with the app: lifts, sets, rep ranges, increments.
// No personal numbers: weights are entered on first launch (setup) and stay on the device.
import { equipmentDefaults } from './logic.js';

const SPEC = [
  { id: 'chest', name: 'Chest', lifts: [
    ['underhand-cable-fly', 'Underhand cable fly', 'cable', 3, 10, { perSide: true }],
    ['overhead-cable-fly', 'Overhead cable fly', 'cable', 2, 10, { perSide: true, ramp: [10] }],
    ['mid-cable-fly', 'Mid cable fly', 'cable', 2, 10, { perSide: true, ramp: [10] }],
    ['cable-tricep-ext', 'Cable tricep extension', 'cable', 1, 10, { ramp: [10, 10, 10] }],
    ['incline-db-curl', 'Incline DB curl', 'dumbbell', 3, 10, {}],
    ['single-arm-cable-tricep-ext', 'Single-arm cable tricep extension', 'cable', 4, 10, {}],
    ['seated-chest-fly', 'Seated chest fly', 'machine', 3, 10, {}],
  ] },
  { id: 'back', name: 'Back', lifts: [
    ['cable-lat-pullover', 'Cable lat pullover', 'cable', 3, 10, {}],
    ['overhead-lat-pulldown', 'Overhead lat pulldown', 'plate', 2, 10, { ramp: [10, 10] }],
    ['seated-row', 'Seated row', 'plate', 3, 10, { ramp: [10] }],
    ['seated-cable-row', 'Seated cable row', 'cable', 3, 10, {}],
    ['back-extension', 'Back extension', 'machine', 3, 10, {}],
  ] },
  { id: 'shoulders', name: 'Shoulders', lifts: [
    ['cable-lateral-raise', 'Cable lateral raise', 'cable', 2, 10, { ramp: [10, 10] }],
    ['one-arm-cable-reverse-delt', 'One-arm cable reverse delt pull', 'cable', 2, 10, { ramp: [10, 10] }],
    ['front-delt-pull', 'Front delt pull', 'cable', 4, 10, {}],
    ['db-lateral-raise', 'DB lateral raise', 'dumbbell', 2, 10, { ramp: [10], drop: 1 }],
    ['seated-rear-delt-fly', 'Seated rear delt fly', 'machine', 4, 10, {}],
    ['ab-crunch', 'Ab crunch', 'machine', 3, 15, { repMin: 15, repMax: 20 }],
  ] },
  { id: 'legs', name: 'Legs', lifts: [
    ['leg-press', 'Leg press', 'plate', 2, 10, { ramp: [10, 10] }],
    ['db-deadlift', 'DB deadlift', 'dumbbell', 4, 10, {}],
    ['db-lunge', 'DB lunge', 'dumbbell', 3, 10, {}],
    ['db-rdl', 'DB RDL', 'dumbbell', 4, 10, {}],
    ['hip-extension', 'Hip extension', 'machine', 4, 10, {}],
    ['leg-extension', 'Leg extension', 'machine', 3, 10, {}],
    ['leg-curl', 'Leg curl', 'machine', 3, 10, {}],
    ['calf-raise', 'Calf raise', 'plate', 3, 10, {
      repMin: 10, repMax: 15, base: 5, showBase: true,
      note: 'Log plates added (0 if none). Base = the machine\'s own resistance; a stand-in is fine.',
    }],
  ] },
];

export function makeLift(id, name, equipment, sets, reps, opts = {}) {
  const d = equipmentDefaults(equipment);
  return {
    id, name, equipment, sets, reps,
    repMin: opts.repMin ?? d.repMin,
    repMax: opts.repMax ?? d.repMax,
    increment: opts.increment ?? d.increment,
    perSide: !!opts.perSide,
    base: opts.base ?? 0,
    stack: opts.stack || '',
    showBase: !!opts.showBase,
    bodyweight: equipment === 'bodyweight',
    ramp: (opts.ramp || []).map((r) => ({ w: null, r })),
    drop: opts.drop ? [{ w: null, r: 10 }] : [],
    note: opts.note || '',
    seed: null,
    hold: null,
    archived: false,
  };
}

// Starter splits for new lifters. Each lift appears once per template (its history follows the lift).
const B = (id, name, sets = 3, reps = 8, opts = {}) => [id, name, 'barbell', sets, reps, opts];
const UPPER_LOWER = [
  { id: 'upper-a', name: 'Upper A', lifts: [
    B('bench-press', 'Bench press'), B('barbell-row', 'Barbell row'),
    ['db-shoulder-press', 'DB shoulder press', 'dumbbell', 3, 10, {}],
    ['lat-pulldown', 'Lat pulldown', 'cable', 3, 10, {}],
    ['db-curl', 'DB curl', 'dumbbell', 2, 10, {}],
    ['tricep-pushdown', 'Tricep pushdown', 'cable', 2, 12, {}],
  ] },
  { id: 'lower-a', name: 'Lower A', lifts: [
    B('back-squat', 'Back squat'), B('romanian-deadlift', 'Romanian deadlift'),
    ['leg-press', 'Leg press', 'plate', 3, 10, {}],
    ['leg-curl', 'Leg curl', 'machine', 3, 10, {}],
    ['calf-raise', 'Standing calf raise', 'machine', 3, 12, { repMin: 12, repMax: 15 }],
  ] },
  { id: 'upper-b', name: 'Upper B', lifts: [
    ['incline-db-press', 'Incline DB press', 'dumbbell', 3, 10, {}],
    ['seated-cable-row', 'Seated cable row', 'cable', 3, 10, {}],
    ['pull-up', 'Pull-up', 'bodyweight', 3, 8, { repMin: 6, repMax: 10 }],
    ['db-lateral-raise', 'DB lateral raise', 'dumbbell', 3, 12, { repMin: 12, repMax: 15 }],
    ['hammer-curl', 'Hammer curl', 'dumbbell', 2, 10, {}],
    ['overhead-tricep-ext', 'Overhead tricep extension', 'cable', 2, 12, {}],
  ] },
  { id: 'lower-b', name: 'Lower B', lifts: [
    B('deadlift', 'Deadlift', 3, 5, { repMin: 5, repMax: 8 }),
    ['bulgarian-split-squat', 'Bulgarian split squat', 'dumbbell', 3, 10, {}],
    ['leg-extension', 'Leg extension', 'machine', 3, 12, {}],
    B('hip-thrust', 'Hip thrust', 3, 10, { repMin: 10, repMax: 12 }),
    ['hanging-leg-raise', 'Hanging leg raise', 'bodyweight', 3, 12, { repMin: 10, repMax: 15 }],
  ] },
];
const PPL = [
  { id: 'push', name: 'Push', lifts: [
    B('bench-press', 'Bench press'), B('overhead-press', 'Overhead press'),
    ['incline-db-press', 'Incline DB press', 'dumbbell', 3, 10, {}],
    ['db-lateral-raise', 'DB lateral raise', 'dumbbell', 3, 12, { repMin: 12, repMax: 15 }],
    ['tricep-pushdown', 'Tricep pushdown', 'cable', 3, 12, {}],
  ] },
  { id: 'pull', name: 'Pull', lifts: [
    ['pull-up', 'Pull-up', 'bodyweight', 3, 8, { repMin: 6, repMax: 10 }],
    B('barbell-row', 'Barbell row'),
    ['lat-pulldown', 'Lat pulldown', 'cable', 3, 10, {}],
    ['face-pull', 'Face pull', 'cable', 3, 15, { repMin: 12, repMax: 20 }],
    ['db-curl', 'DB curl', 'dumbbell', 3, 10, {}],
  ] },
  { id: 'legs', name: 'Legs', lifts: [
    B('back-squat', 'Back squat'), B('romanian-deadlift', 'Romanian deadlift'),
    ['leg-press', 'Leg press', 'plate', 3, 10, {}],
    ['leg-curl', 'Leg curl', 'machine', 3, 10, {}],
    ['calf-raise', 'Standing calf raise', 'machine', 3, 12, { repMin: 12, repMax: 15 }],
  ] },
];
const FULL3 = [
  { id: 'full-a', name: 'Full body A', lifts: [
    B('back-squat', 'Back squat'), B('bench-press', 'Bench press'), B('barbell-row', 'Barbell row'),
    ['db-curl', 'DB curl', 'dumbbell', 2, 10, {}],
  ] },
  { id: 'full-b', name: 'Full body B', lifts: [
    B('deadlift', 'Deadlift', 3, 5, { repMin: 5, repMax: 8 }), B('overhead-press', 'Overhead press'),
    ['lat-pulldown', 'Lat pulldown', 'cable', 3, 10, {}],
    ['leg-curl', 'Leg curl', 'machine', 3, 10, {}],
  ] },
  { id: 'full-c', name: 'Full body C', lifts: [
    ['leg-press', 'Leg press', 'plate', 3, 10, {}],
    ['incline-db-press', 'Incline DB press', 'dumbbell', 3, 10, {}],
    ['seated-cable-row', 'Seated cable row', 'cable', 3, 10, {}],
    ['db-lateral-raise', 'DB lateral raise', 'dumbbell', 3, 12, { repMin: 12, repMax: 15 }],
  ] },
];

export const TEMPLATES = [
  { id: 'split4', name: 'Body-part split', days: 4, blurb: 'Machines, cables and dumbbells, one body part a day. The split CBE was built on.', spec: SPEC },
  { id: 'upper-lower', name: 'Upper / Lower', days: 4, blurb: 'Two upper and two lower days. Barbell basics plus accessories.', spec: UPPER_LOWER },
  { id: 'ppl', name: 'Push / Pull / Legs', days: 3, blurb: 'The classic three-day rotation. Run it twice a week if you like.', spec: PPL },
  { id: 'full3', name: 'Full body', days: 3, blurb: 'Three short full-body days. Good for 2–3 sessions a week.', spec: FULL3 },
  { id: 'blank', name: 'Start from scratch', days: 1, blurb: 'One empty day. Add your own lifts and days.', spec: [{ id: 'day-1', name: 'Day 1', lifts: [] }] },
];

export function routineFromTemplate(templateId) {
  const t = TEMPLATES.find((x) => x.id === templateId) || TEMPLATES[0];
  const lifts = {};
  const days = t.spec.map((d) => {
    d.lifts.forEach(([id, name, eq, sets, reps, opts]) => { lifts[id] = makeLift(id, name, eq, sets, reps, opts); });
    return { id: d.id, name: d.name, liftIds: d.lifts.map((l) => l[0]) };
  });
  return { days, lifts };
}

export function defaultRoutine() { return routineFromTemplate('split4'); }

/** A lift id from its name that isn't taken yet (ids end up in HTML attributes: slug characters only). */
export function liftIdFor(name, taken) {
  const base = String(name || 'lift').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'lift';
  let id = base, n = 2;
  while (taken[id]) id = `${base}-${n++}`;
  return id;
}
