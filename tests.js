// tests.js — progression + CBE tests. Zero dependencies.
// Node:    node tests.js
// Browser: open tests.html (also linked from Settings in the app)
import * as L from './logic.js';
import * as D from './desk.js';
import * as C from './career.js';
import * as R from './routine.js';

const results = [];
let current = '';
function test(name, fn) {
  current = name;
  try { fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, err: e && e.message ? e.message : String(e) }); }
}
function ok(cond, msg = 'expected true') { if (!cond) throw new Error(msg); }
function eq(a, b, msg = '') {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg} expected ${sb} got ${sa}`);
}
function near(a, b, eps = 0.01, msg = '') {
  if (a === null || a === undefined || Math.abs(a - b) > eps) throw new Error(`${msg} expected ≈${b} got ${a}`);
}

// ---------------------------------------------------------------- builders
const S = L.DEFAULT_SETTINGS;
const sets = (w, reps) => reps.map((r, i) => ({ w: Array.isArray(w) ? w[i] : w, r }));
const done = (w, reps) => sets(w, reps).map((s) => ({ ...s, done: true }));
function mkLift(id, equipment, n, seedW, seedReps, over = {}) {
  return {
    id, name: id, equipment, sets: n, base: 0, bodyweight: false,
    ...L.equipmentDefaults(equipment),
    seed: { sets: sets(seedW, seedReps), bw: null },
    ...over,
  };
}
const day = (i) => L.addDays('2026-10-05', i * 3);

/** Runs sessions the way the app does: target = replay of history so far. */
function simulate(lift, logs) {
  const items = [];
  const targets = [];
  logs.forEach((lg, i) => {
    const R = L.replayLift(lift, items, S);
    if (lg.event) { items.push({ kind: 'event', type: lg.event, ts: i * 10 + 1, date: day(i), sets: lg.event === 'stepback' ? R.suggestion.sets : lg.sets }); targets.push(null); return; }
    const target = lg.target || R.target.sets;
    targets.push(target);
    const w = lg.w !== undefined ? lg.w : target.map((t) => t.w);
    const work = lg.skip ? [] : done(w, lg.reps);
    items.push({
      kind: 'session', sessionId: `s${i}`, date: lg.date || day(i), ts: i * 10, bw: lg.bw ?? null, tags: lg.tags || [],
      entry: { liftId: lift.id, status: lg.skip ? 'skipped' : 'done', held: !!lg.held, target, prescribed: lift.sets,
        work, ramp: lg.ramp || [], drop: lg.drop || [] },
    });
  });
  return { R: L.replayLift(lift, items, S), targets, items };
}

// ================================================================= PROGRESSION

test('first session ever: listed sets count as the best (plate → +2.5 on all)', () => {
  const row = mkLift('row', 'plate', 3, 55, [10, 10, 10]);
  eq(L.computeTarget(row.seed.sets, row).sets, sets(57.5, [10, 10, 10]));
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10]);
  eq(L.computeTarget(fly.seed.sets, fly).sets, sets(100, [11, 10, 10]));
  const ohf = mkLift('ohf', 'cable', 2, 12.5, [10, 10]);
  eq(L.computeTarget(ohf.seed.sets, ohf).sets, sets(12.5, [11, 10]));
});

test('target hit: log becomes baseline and the next step is +1 rep', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10]);
  const { R, targets } = simulate(fly, [{ reps: [11, 10, 10] }, { reps: [11, 11, 10] }]);
  eq(targets[1], sets(100, [11, 11, 10]));
  eq(R.target.sets, sets(100, [11, 11, 11]));
  eq(R.timeline.map((t) => t.hit), [true, true]);
});

test('beating a target: the actual log becomes the baseline', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [10, 10, 10]);
  const { R } = simulate(curl, [{ reps: [12, 11, 10] }]);
  eq(R.baseline, sets(15, [12, 11, 10]));
  eq(R.target.sets, sets(15, [12, 11, 11]));
});

test('target missed below best: best holds, same target repeats', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const { R, targets } = simulate(row, [{ reps: [8, 7, 7] }]);
  eq(targets[0], sets(60, [10, 10, 10]));
  eq(R.timeline[0].hit, false);
  eq(R.baseline, sets(57.5, [10, 10, 10]), 'baseline');
  eq(R.target.sets, sets(60, [10, 10, 10]), 'target repeats');
  near(R.timeline[0].score, 74.67);
  eq(R.missStreak, 1);
});

test('target missed but above best: log becomes baseline (worked example, seated row)', () => {
  const row = mkLift('row', 'plate', 3, 55, [10, 10, 10]);
  const { R, targets } = simulate(row, [{ reps: [10, 10, 8] }, { reps: [10, 10, 9] }, { reps: [10, 10, 10] }]);
  eq(targets, [sets(57.5, [10, 10, 10]), sets(57.5, [10, 10, 9]), sets(57.5, [10, 10, 10])]);
  near(R.timeline[0].score, 75.39);
  eq(R.timeline.map((t) => t.hit), [false, true, true]);
  eq(R.target.sets, sets(60, [10, 10, 10]));
});

test('machine top of range: all sets to next stack weight, back to bottom of range', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [12, 12, 12]);
  const t = L.computeTarget(fly.seed.sets, fly);
  eq(t.sets, sets(105, [10, 10, 10]));
  eq(t.kind, 'moveup');
  near(L.liftScore(t.sets, 3), L.liftScore(fly.seed.sets, 3), 0.01, 'score holds level');
});

test('cable/DB top of range: a jump over 10% waits for the reps, then one set moves up and targets 6+', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [12, 12, 12]); // 15 → 20 is 33%
  eq(L.computeTarget(curl.seed.sets, curl), { sets: [{ w: 15, r: 13 }, { w: 15, r: 12 }, { w: 15, r: 12 }], kind: 'rep' });
  const t = L.computeTarget(sets(15, [17, 12, 12]), curl); // 5 reps past the top
  eq(t, { sets: [{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }], kind: 'moveup' });
  const ohf = mkLift('ohf', 'cable', 2, 12.5, [15, 15]);
  eq(L.computeTarget(ohf.seed.sets, ohf).sets, sets(12.5, [16, 15]));
  eq(L.computeTarget(sets(12.5, [20, 15]), ohf).sets, [{ w: 17.5, r: 6 }, { w: 12.5, r: 15 }]);
  eq(L.computeTarget(sets(50, [12]), mkLift('x', 'dumbbell', 1, 50, [12])).sets, [{ w: 55, r: 6 }], '10% does not wait');
});

test('one set moved up: it climbs; at the top the next set gets the reps, then moves', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [12, 12, 12]);
  eq(L.computeTarget([{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }], curl).sets, [{ w: 20, r: 7 }, { w: 15, r: 12 }, { w: 15, r: 12 }]);
  eq(L.computeTarget([{ w: 20, r: 12 }, { w: 15, r: 12 }, { w: 15, r: 12 }], curl).sets, [{ w: 20, r: 12 }, { w: 15, r: 13 }, { w: 15, r: 12 }]);
  eq(L.computeTarget([{ w: 20, r: 12 }, { w: 15, r: 17 }, { w: 15, r: 12 }], curl).sets, [{ w: 20, r: 12 }, { w: 20, r: 6 }, { w: 15, r: 12 }]);
  eq(L.computeTarget(sets(20, [15, 12, 12]), curl).sets, [{ w: 25, r: 6 }, { w: 20, r: 12 }, { w: 20, r: 12 }]);
});

test('full DB example: incline curl climbs 10s → 12s, one set on to 17, then moves to 20', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [10, 10, 10]);
  const reps = [[11, 10, 10], [11, 11, 10], [11, 11, 11], [12, 11, 11], [12, 12, 11], [12, 12, 12],
    [13, 12, 12], [14, 12, 12], [15, 12, 12], [16, 12, 12], [17, 12, 12]];
  const { R, targets } = simulate(curl, reps.map((r) => ({ reps: r })));
  eq(targets.map((t) => t.map((s) => s.r)), reps);
  eq(R.target.sets, [{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }]);
});

test('full cable example: overhead fly 10/10 → 15/15, one set on to 20, then it moves to 17.5', () => {
  const ohf = mkLift('ohf', 'cable', 2, 12.5, [10, 10]);
  const logs = [];
  for (let a = 10, b = 10; !(a === 15 && b === 15);) { if (a <= b) a += 1; else b += 1; logs.push({ reps: [a, b] }); }
  for (let a = 16; a <= 20; a++) logs.push({ reps: [a, 15] });
  const { R, targets } = simulate(ohf, logs);
  eq(targets.length, 15);
  eq(targets[14], sets(12.5, [20, 15]));
  eq(targets[0], sets(12.5, [11, 10]));
  eq(R.target.sets, [{ w: 17.5, r: 6 }, { w: 12.5, r: 15 }]);
  near(L.liftScore(R.target.sets, 2), 19.875, 0.001);
  const { R: R2 } = simulate(ohf, [...logs, { reps: [6, 15] }]);
  eq(R2.timeline[R2.timeline.length - 1].moveUp, true, 'move-up session flagged (skipped by Behind)');
  eq(R2.target.sets, [{ w: 17.5, r: 7 }, { w: 12.5, r: 15 }]);
});

test('first session at a new weight: baseline resets to that weight', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [12, 12, 12]);
  const { R } = simulate(fly, [{ reps: [10, 10, 10] }]);
  eq(R.baseline, sets(105, [10, 10, 10]));
  eq(R.target.sets, sets(105, [11, 10, 10]));
  eq(R.timeline[0].moveUp, true);
});

test('moved-up set logged under 6 reps: target never drops below 6', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [17, 12, 12]);
  const { R } = simulate(curl, [{ w: [20, 15, 15], reps: [4, 12, 12] }]);
  eq(R.timeline[0].hit, false);
  eq(R.target.sets, [{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }]);
});

test('calf raise (plate, 10–15): reps climb to 15, then all sets +2.5 and back to 10', () => {
  const calf = mkLift('calf', 'plate', 3, 0, [12, 11, 11], { repMin: 10, repMax: 15, base: 5 });
  eq(L.computeTarget(calf.seed.sets, calf).sets, sets(0, [12, 12, 11]));
  eq(L.computeTarget(sets(0, [15, 15, 15]), calf).sets, sets(2.5, [10, 10, 10]));
  near(L.liftScore(calf.seed.sets, 3, L.offsetFor(calf, null)), 5 * (1 + 34 / 90), 0.001, 'scored on the 5-lb base');
});

test('hit check: sets matched heaviest-first in any order; heavier set counts if Epley ≥', () => {
  const target = [{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }];
  ok(L.evaluateTarget(target, done([15, 15, 20], [12, 12, 6])).hit, 'heavy set done last');
  ok(L.evaluateTarget(sets(57.5, [10, 10, 10]), done(60, [9, 9, 9])).hit, '60×9 beats 57.5×10');
  ok(!L.evaluateTarget(sets(57.5, [10, 10, 10]), done(55, [12, 12, 12])).hit, 'lighter weight never counts');
  ok(L.evaluateTarget(sets(100, [12, 12, 12]), done([100, 100, 100, 105], [12, 12, 12, 5])).hit, 'extra heavy attempt is ignored');
  ok(!L.evaluateTarget(sets(100, [12, 12, 12]), done(100, [12, 12])).hit, 'missing set = miss');
});

test('3 misses in a row → step-back suggestion (~10% lighter) with those sessions\' tags', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const { R } = simulate(row, [
    { reps: [8, 7, 7], tags: ['sleep'] }, { reps: [8, 8, 8] }, { reps: [9, 8, 7], tags: ['stress'] },
  ]);
  ok(R.suggestion, 'suggestion exists');
  eq(R.suggestion.kind, 'lighter');
  eq(R.suggestion.sets, sets(52.5, [10, 10, 10]));
  eq(R.suggestion.misses.map((m) => m.tags), [['sleep'], [], ['stress']]);
  const two = simulate(row, [{ reps: [8, 7, 7] }, { reps: [8, 7, 7] }]).R;
  eq(two.suggestion, null, 'not after 2');
});

test('a log that ties your best at a heavier weight becomes the baseline (still a miss)', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const { R } = simulate(row, [{ reps: [9, 8, 8] }]);   // 60 × 9/8/8 = 76.67 = 57.5 × 10 × 3
  eq(R.timeline[0].hit, false);
  eq(R.baseline, sets(60, [9, 8, 8]));
  eq(R.target.sets, sets(60, [9, 9, 8]));
});

test('accepting a step back resets the baseline (next target 55 × 10/10/10) and the streak', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const { R } = simulate(row, [{ reps: [8, 7, 7] }, { reps: [8, 7, 7] }, { reps: [8, 7, 7] }, { event: 'stepback' }]);
  eq(R.suggestion, null);
  eq(R.missStreak, 0);
  eq(R.target.sets, sets(55, [10, 10, 10]));
  eq(R.target.kind, 'stepback', 'labelled as a step back until the next session');
});

test('dismissing a step back clears the streak; it needs 3 new misses', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const logs = [{ reps: [8, 7, 7] }, { reps: [8, 7, 7] }, { reps: [8, 7, 7] }, { event: 'dismiss' }, { reps: [8, 7, 7] }];
  const { R } = simulate(row, logs);
  eq(R.suggestion, null);
  eq(R.missStreak, 1);
  eq(R.target.sets, sets(60, [10, 10, 10]), 'baseline untouched by dismiss');
});

test('step back for cable/DB: heaviest set drops one weight, same reps', () => {
  const curl = mkLift('curl', 'dumbbell', 3, 15, [10, 10, 10]);
  eq(L.stepBack([{ w: 20, r: 8 }, { w: 15, r: 12 }, { w: 15, r: 12 }], curl).sets, [{ w: 15, r: 12 }, { w: 15, r: 12 }, { w: 15, r: 8 }]);
  eq(L.stepBack(sets(15, [12, 11, 11]), curl).sets, [{ w: 15, r: 12 }, { w: 15, r: 11 }, { w: 10, r: 11 }]);
  const calf = mkLift('calf', 'plate', 3, 0, [15, 15, 14], { repMin: 10, repMax: 15, base: 5 });
  eq(L.stepBack(calf.seed.sets, calf).kind, 'fewer-reps', 'nothing lighter than +0');
});

test('hold: target repeats with no progression and no miss counted', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10], { hold: { sets: sets(100, [11, 10, 10]) } });
  const { R, targets } = simulate(fly, [
    { reps: [10, 10, 10], held: true }, { reps: [10, 10, 9], held: true }, { reps: [9, 9, 9], held: true }, { reps: [12, 12, 12], held: true },
  ]);
  eq(targets.every((t) => JSON.stringify(t) === JSON.stringify(sets(100, [11, 10, 10]))), true, 'same target every time');
  eq(R.suggestion, null);
  eq(R.missStreak, 0);
  eq(R.target.sets, sets(100, [11, 10, 10]), 'still frozen while held');
  eq(R.baseline, sets(100, [12, 12, 12]), 'a beat still updates your best');
  const { R: un } = simulate({ ...fly, hold: null }, [{ reps: [12, 12, 12], held: true }]);
  eq(un.target.sets, sets(105, [10, 10, 10]), 'progression resumes from best when unheld');
});

test('skip: no score, no miss, streak and number untouched', () => {
  const row = mkLift('row', 'plate', 3, 57.5, [10, 10, 10]);
  const { R } = simulate(row, [{ reps: [8, 7, 7] }, { skip: true, reps: [] }, { reps: [8, 7, 7] }, { skip: true, reps: [] }]);
  eq(R.timeline.length, 2, 'only logged sessions score');
  eq(R.missStreak, 2);
  eq(R.scores.length, 3, 'seed + 2');
});

test('ramp and drop sets are ignored by targets, scores, and career highs', () => {
  const lat = mkLift('lat', 'dumbbell', 2, 30, [10, 10]);
  const plain = simulate(lat, [{ reps: [11, 10] }]).R;
  const noisy = simulate(lat, [{ reps: [11, 10], ramp: done(200, [10]), drop: done(300, [12]) }]).R;
  eq(noisy.timeline[0].score, plain.timeline[0].score);
  eq(noisy.target, plain.target);
  eq(noisy.timeline[0].ch, plain.timeline[0].ch);
  eq(noisy.ch.heaviest, 30);
});

test('career highs: heavier set (6+ reps) or more total reps at a used weight', () => {
  const st = L.chInit(sets(15, [10, 10, 10]));
  const a = L.chSession(st, done(15, [11, 10, 10]));
  eq(a.events.map((e) => e.type), ['reps']);
  eq(a.flags, [null, null, 'reps']);
  const b = L.chSession(st, done([20, 15, 15], [6, 12, 12]));
  eq(b.events[0], { type: 'heaviest', w: 20, r: 6, set: 0 });
  const c = L.chSession(st, done([20, 15, 15], [5, 10, 10]));
  eq(c.events.filter((e) => e.type === 'heaviest').length, 0, '5 reps is not a heavier-set CH');
  const d = L.chSession(L.chInit(sets(57.5, [10, 10, 10])), done(52.5, [10, 10, 10]));
  eq(d.events.length, 0, 'a new lighter weight is not a career high');
});

// ================================================================= LIFT SCORE

test('lift score: a prescribed set not done counts as 0', () => {
  const ws = [{ w: 100, r: 10, done: true }, { w: 100, r: 10, done: true }, { w: 100, r: 10, done: false }];
  near(L.liftScore(ws, 3), (2 * 100 * (1 + 10 / 30)) / 3);
  near(L.liftScore([], 3), 0);
});

test('lift score: extra sets beyond prescribed average in', () => {
  near(L.liftScore(done(100, [12, 12, 12, 8]), 3), (3 * 140 + 100 * (1 + 8 / 30)) / 4);
});

test('lift score: bodyweight load = bodyweight + added weight (snapshot per session)', () => {
  const dip = mkLift('dip', 'bodyweight', 2, 0, [12, 12], { bodyweight: true });
  dip.seed.bw = 190;
  near(L.liftScore(done([0, 5], [15, 14]), 2, L.offsetFor(dip, 195)), (L.epley(195, 15) + L.epley(200, 14)) / 2);
  const { R } = simulate(dip, [{ reps: [12, 12], w: [0, 0], bw: 200 }]);
  near(R.seedScore, L.epley(190, 12), 0.001, 'seed uses its own bodyweight');
  near(R.timeline[0].score, L.epley(200, 12), 0.001, 'session uses its bodyweight');
});

// ================================================================= NUMBER + RATING (worked example)

test('number: starts at the seed, 6-session window, seed ages out (chest fly)', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10]);
  const logs = [[11, 11, 10], [11, 11, 11], [12, 11, 11], [11, 11, 11], [12, 12, 11], [12, 12, 12]];
  const { R } = simulate(fly, logs.map((r) => ({ reps: r })));
  near(R.seedScore, 133.33);
  eq(R.timeline.map((t) => +t.score.toFixed(2)), [135.56, 136.67, 137.78, 136.67, 138.89, 140]);
  eq(R.timeline.map((t) => +t.number.toFixed(2)), [133.33, 134.44, 135.19, 135.83, 136, 136.48]);
  near(R.number, 137.59, 0.01, 'after 6 real sessions the seed is gone');
  eq(R.timeline[3].hit, false, 'session 4 missed 12/12/11');
  eq(R.timeline.map((t) => t.target.map((s) => s.r).join('/')), ['11/10/10', '11/11/11', '12/11/11', '12/12/11', '12/12/11', '12/12/12']);
  eq(R.target.sets, sets(105, [10, 10, 10]));
});

test('session rating = 1000 × mean(lift score ÷ number before)', () => {
  const r = L.sessionRating([
    { score: 135.5556, number: 133.3333 }, { score: 20.1667, number: 20 }, { score: 16.4583, number: 16.6667 },
  ]);
  near(r, 1004.2, 0.1);
  eq(L.sessionRating([]), null);
});

test('session rating through analyze (skipped lifts excluded)', () => {
  const st = mkState();
  st.sessions = [mkSession('a', day(0), [
    entry('fly', [11, 11, 10], 100, sets(100, [11, 10, 10])),
    entry('curl', [11, 10, 10], 15, sets(15, [11, 10, 10])),
    entry('mid', [10, 9], 12.5, sets(12.5, [11, 10])),
    { liftId: 'row', status: 'skipped', work: [], target: [], prescribed: 3 },
  ])];
  const A = L.analyze(st, day(1));
  near(A.sessionStats[0].rating, 1004.2, 0.1);
  eq(A.sessionStats[0].skipped, 1);
  eq([A.sessionStats[0].hits, A.sessionStats[0].targets], [2, 3]);
});

// ================================================================= FLAGS

test('Behind: 2 sessions in a row below the number, counted from the 4th session', () => {
  const e = (score, number, moveUp = false) => ({ score, number, moveUp });
  const s = L.behindSeries([e(90, 100), e(90, 100), e(90, 100), e(90, 100), e(90, 100)]);
  eq(s.map((x) => x.behind), [false, false, false, false, true]);
});

test('Behind clears at the next session at or above the number', () => {
  const e = (score, number) => ({ score, number, moveUp: false });
  const s = L.behindSeries([e(100, 100), e(100, 100), e(100, 100), e(90, 100), e(90, 100), e(95, 100), e(100, 100), e(90, 100)]);
  eq(s.map((x) => x.behind), [false, false, false, false, true, true, false, false]);
});

test('Behind ignores weight-move sessions (they can clear it, never trigger it)', () => {
  const e = (score, number, moveUp = false) => ({ score, number, moveUp });
  const s1 = L.behindSeries([e(100, 100), e(100, 100), e(100, 100), e(90, 100), e(85, 100, true), e(95, 100)]);
  eq(s1.map((x) => x.behind), [false, false, false, false, false, true], 'move-up below skipped, streak continues');
  const s2 = L.behindSeries([e(100, 100), e(100, 100), e(100, 100), e(90, 100), e(90, 100), e(101, 100, true)]);
  eq(s2.map((x) => x.behind), [false, false, false, false, true, false], 'move-up at/above clears');
  const s3 = L.behindSeries([e(100, 100), e(100, 100), e(100, 100), e(90, 100, true), e(90, 100, true), e(90, 100, true)]);
  ok(s3.every((x) => !x.behind), 'move-ups alone never trigger');
});

test('stuck at a new weight: only the first session there is exempt from Behind', () => {
  const row = mkLift('row', 'plate', 3, 70, [10, 10, 10]);
  const logs = Array.from({ length: 6 }, () => ({ reps: [8, 8, 8] }));   // 72.5 × 8/8/8 every time
  const { R } = simulate(row, logs);
  eq(R.timeline.map((t) => t.moveUp), [true, false, false, false, false, false]);
  const s = L.behindSeries([{ score: 95, number: 90, moveUp: false }, { score: 95, number: 90, moveUp: false }, { score: 95, number: 90, moveUp: false },
    { score: 89, number: 90, moveUp: true }, { score: 89, number: 90, moveUp: false }, { score: 89, number: 90, moveUp: false }]);
  eq(s.map((x) => x.behind), [false, false, false, false, false, true], 'later sessions at that weight count');
  ok(R.suggestion, '3+ misses → step-back suggestion');
});

test('Behind through replay: a bad stretch flags the lift, a good day clears it', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10]);
  const { R } = simulate(fly, [
    { reps: [11, 10, 10] }, { reps: [11, 11, 10] }, { reps: [11, 11, 11] },
    { reps: [9, 9, 9], target: sets(100, [12, 11, 11]) }, { reps: [9, 9, 9], target: sets(100, [12, 11, 11]) },
  ]);
  eq(R.timeline.map((t) => t.behind), [false, false, false, false, true]);
  eq(R.behind, true);
  const { R: R2 } = simulate(fly, [
    { reps: [11, 10, 10] }, { reps: [11, 11, 10] }, { reps: [11, 11, 11] },
    { reps: [9, 9, 9], target: sets(100, [12, 11, 11]) }, { reps: [9, 9, 9], target: sets(100, [12, 11, 11]) }, { reps: [12, 11, 11] },
  ]);
  eq(R2.behind, false);
});

test('effort slipping: last 3 average 20+ points under the norm, from session 7', () => {
  const full = [1, 1, 1, 1, 1, 1];
  eq(L.effortSlip([...full]).active, false, 'not active at 6 sessions');
  const s = L.effortSlip([...full, 2 / 3, 2 / 3, 2 / 3]);
  ok(s.active && s.slipping, 'norm 100 vs recent 67');
  near(s.drop, 33.33);
  ok(!L.effortSlip([...full, 1, 2 / 3, 1]).slipping, '11-point drop is fine');
  ok(L.effortSlip([...full, 1, 1, 1, 0.8, 0.8, 0.8].map((x) => x)).slipping, 'exactly 20 counts');
  const long = [...Array(20).fill(0), ...Array(12).fill(1), 0.67, 0.67, 0.67];
  near(L.effortSlip(long).norm, 100, 0.01, 'norm uses at most 12 sessions');
});

// ================================================================= CONTEXT TAGS

test('context tags change nothing: targets, misses, scores, numbers, flags, ratings, CBEs', () => {
  const st = mkSeasonState();
  const tagged = JSON.parse(JSON.stringify(st));
  tagged.sessions.forEach((s, i) => { s.tags = i % 2 ? ['sick', 'sleep'] : ['stress']; s.note = 'rough day'; });
  const today = L.addDays(st.sessions[st.sessions.length - 1].date, 60);
  const a = L.analyze(st, today), b = L.analyze(tagged, today);
  const strip = (A) => JSON.stringify({
    lifts: Object.values(A.perLift).map((x) => ({ t: x.target, b: x.baseline, n: x.number, beh: x.behind, s: x.suggestion && x.suggestion.sets, m: x.missStreak,
      tl: x.timeline.map((t) => [t.score, t.number, t.hit, t.behind, t.moveUp, t.ch]) })),
    sessions: A.sessionStats.map((s) => [s.rating, s.effort, s.hits, s.slipping]),
    seasons: A.seasons.map((_, i) => L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: i, sessions: A.sessionStats, settings: A.settings })),
  });
  eq(strip(b), strip(a));
  ok(L.contextSummary(b.sessionStats).length >= 1, 'tags still show up in the context summary');
});

// ================================================================= SEASONS

test('season boundaries: 8 weeks back to back from the first session', () => {
  const s = L.extendSeasons([], '2026-10-05', '2027-02-01', 8);
  eq(s.map((x) => x.start), ['2026-10-05', '2026-11-30', '2027-01-25']);
  eq(L.seasonEnd(s[0]), '2026-11-30');
  eq(L.seasonIndexFor(s, '2026-11-29'), 0);
  eq(L.seasonIndexFor(s, '2026-11-30'), 1);
  const changed = L.extendSeasons(s, '2026-10-05', '2027-04-01', 6);
  eq(changed.map((x) => [x.start, x.weeks]), [['2026-10-05', 8], ['2026-11-30', 8], ['2027-01-25', 8], ['2027-03-22', 6]], 'length change applies to new seasons');
});

test('per-lift CBE, season 1: average vs 1.01 × seed (worked example)', () => {
  const fly = mkLift('fly', 'machine', 3, 100, [10, 10, 10]);
  const logs = [[11, 11, 10], [11, 11, 11], [12, 11, 11], [11, 11, 11], [12, 12, 11], [12, 12, 12]];
  const { R } = simulate(fly, logs.map((r) => ({ reps: r })));
  const seasons = L.extendSeasons([], day(0), day(10), 8);
  const sess = logs.map((_, i) => ({ date: day(i), effort: 1 }));
  const r = L.seasonResults({ lifts: [R], seasons, index: 0, sessions: sess });
  const p = r.perLift[0];
  near(p.avg, 137.59); near(p.bar, 134.67); near(p.pct, 3.19); eq(p.cbe, true);
  const weak = simulate(fly, [{ reps: [10, 10, 10] }, { reps: [10, 10, 11] }]).R;
  const r2 = L.seasonResults({ lifts: [weak], seasons, index: 0, sessions: sess });
  eq(r2.perLift[0].cbe, false, '+0.8% misses the 1% bar');
});

test('later seasons: bar = 1.01 × best previous season (never drops; seed is season 0)', () => {
  const mk = (avgs) => ({ liftId: 'x', seedScore: 100, timeline: avgs.flatMap((a, si) => [
    { date: L.addDays('2026-01-01', si * 56 + 1), score: a }, { date: L.addDays('2026-01-01', si * 56 + 2), score: a }]) });
  const seasons = L.extendSeasons([], '2026-01-01', '2026-12-31', 8);
  const run = (avgs, idx) => L.seasonResults({ lifts: [mk(avgs)], seasons, index: idx, sessions: [] }).perLift[0];
  near(run([110, 105, 112], 1).bar, 111.1, 0.01, 'season 2 bar from season 1');
  eq(run([110, 105, 112], 1).cbe, false);
  near(run([110, 105, 112], 2).bar, 111.1, 0.01, 'season 3 bar uses best previous (110), not last (105)');
  eq(run([110, 105, 112], 2).cbe, true);
  near(run([97, 102], 1).bar, 101, 0.01, 'weak season 1 → seed still sets the bar');
});

test('lifts with fewer than 2 sessions in a season are left out (and do not set later bars)', () => {
  const lift = { liftId: 'x', seedScore: 100, timeline: [{ date: '2026-01-02', score: 150 }, { date: '2026-03-01', score: 101 }, { date: '2026-03-03', score: 101.5 }] };
  const seasons = L.extendSeasons([], '2026-01-01', '2026-04-01', 8);
  const s1 = L.seasonResults({ lifts: [lift], seasons, index: 0, sessions: [] });
  eq(s1.perLift[0].included, false);
  eq(s1.perLift[0].cbe, null);
  const s2 = L.seasonResults({ lifts: [lift], seasons, index: 1, sessions: [] });
  near(s2.perLift[0].bar, 101, 0.001, 'one-session season 1 ignored');
  eq(s2.perLift[0].cbe, true);
});

test('overall CBE: mean per-lift change ≥ +1% AND effort average ≥ 2/3', () => {
  const lift = (id, a, b) => ({ liftId: id, seedScore: 100, timeline: [{ date: '2026-01-02', score: a }, { date: '2026-01-05', score: b }] });
  const seasons = L.extendSeasons([], '2026-01-01', '2026-01-10', 8);
  const lifts = [lift('a', 103, 103), lift('b', 100, 100), lift('c', 99.5, 99.5)]; // +3, 0, −0.5 → +0.83%
  const eff = (vals) => vals.map((e, i) => ({ date: L.addDays('2026-01-02', i), effort: e }));
  const fail = L.seasonResults({ lifts, seasons, index: 0, sessions: eff([1, 1]) });
  near(fail.overallPct, 0.833, 0.001); eq(fail.overall, false);
  const lifts2 = [lift('a', 104, 104), lift('b', 100, 100), lift('c', 99.5, 99.5)]; // +1.17%
  eq(L.seasonResults({ lifts: lifts2, seasons, index: 0, sessions: eff([1, 2 / 3, 1 / 3]) }).overall, true, 'effort exactly 2/3 passes');
  const lowEff = L.seasonResults({ lifts: lifts2, seasons, index: 0, sessions: eff([2 / 3, 1 / 3, 2 / 3]) });
  eq([lowEff.pctOk, lowEff.effortOk, lowEff.overall], [true, false, false], 'effort gate blocks it');
  eq(L.seasonResults({ lifts: [], seasons, index: 0, sessions: [] }).overall, null, 'no data, no verdict');
});

test('season pace and focus lifts through analyze', () => {
  const st = mkSeasonState();
  st.meta.focus = { 0: ['fly'] };
  const last = st.sessions[st.sessions.length - 1].date;
  const A = L.analyze(st, last);
  const pace = L.seasonPace(A, last, L.focusFor(st.meta, A.currentSeason));
  ok(pace.daysLeft > 0);
  eq(pace.focus.map((f) => f.liftId), ['fly']);
  ok(pace.focus[0].avg > pace.focus[0].bar, 'fly on pace');
  eq(L.focusFor({ focus: { 0: ['a'], 2: ['b'] } }, 1), ['a'], 'carry over');
});

// ================================================================= PLATE MATH
test('plate math: per-side plates, heaviest first, exact for standard sets', () => {
  eq(L.platesFor(52.5).plates, [45, 5, 2.5]);
  eq(L.platesFor(90).plates, [45, 45]);
  eq(L.platesFor(70).plates, [45, 25]);
  eq(L.platesFor(140).plates, [45, 45, 45, 5]);
  eq(L.platesFor(0), { plates: [], rest: 0 });
  eq(L.platesFor(2.5).plates, [2.5]);
  eq(L.fmtPlates(L.platesFor(140).plates), '3 × 45 + 5');
  eq(L.fmtPlates([45, 5, 2.5]), '45 + 5 + 2.5');
});
test('plate math: a weight the plates can\'t make reports what is short', () => {
  const r = L.platesFor(51.25);
  eq(r.plates, [45, 5]);
  eq(r.rest, 1.25);
  eq(L.platesFor(51.25, [45, 5, 2.5, 1.25]), { plates: [45, 5, 1.25], rest: 0 });
  eq(L.platesFor(70, [45, 35]).plates, [35, 35]); // exact beats greedy (45 + nothing)
  eq(L.platesFor(60, [45, 35]), { plates: [45], rest: 15 }); // nothing exact: closest under
  eq(L.platesFor(30, [25, 10]).plates, [10, 10, 10]); // greedy would get stuck at 25
});

// ================================================================= MISC

test('review appears 14+ days after the last review (or first session)', () => {
  eq(L.reviewDue({}, '2026-10-01', '2026-10-14'), false);
  eq(L.reviewDue({}, '2026-10-01', '2026-10-15'), true);
  eq(L.reviewDue({ lastReviewAt: '2026-10-15' }, '2026-10-01', '2026-10-20'), false);
  eq(L.reviewDue({}, null, '2026-10-20'), false);
});

test('two-week review data: ahead/behind, effort trend, consistency, backup reminder', () => {
  const st = mkSeasonState();
  const last = st.sessions[st.sessions.length - 1].date;
  const A = L.analyze(st, last);
  const R = L.buildReview(A, st.meta, last, null, st.routine);
  ok(R.lifts.length === 3);
  ok(R.lifts.every((x) => typeof x.ahead === 'boolean'));
  ok(R.backupDue, 'never exported → reminder');
  eq(L.buildReview(A, st.meta, last, last, st.routine).backupDue, false);
  ok(R.consistency.twoWeeks.count >= 1);
});

test('month trends: this month vs last month', () => {
  const st = mkSeasonState();
  const A = L.analyze(st, '2026-12-31');
  const m = L.monthCompare(A, '2026-11', '2026-10');
  ok(m.countA > 0 && m.countB > 0);
  ok(m.overallPct > 0, 'progress shows as a positive change');
  eq(L.addMonths('2026-01', -1), '2025-12');
});

test('rotation advances from the day actually done', () => {
  const rot = ['chest', 'back', 'shoulders', 'legs'];
  eq(L.nextDayId(rot, null), 'chest');
  eq(L.nextDayId(rot, 'legs'), 'chest');
  eq(L.nextDayId(rot, 'back'), 'shoulders');
});

test('formatting: grouped sets', () => {
  eq(L.fmtSets([{ w: 20, r: 6 }, { w: 15, r: 12 }, { w: 15, r: 12 }]), '20 × 6 · 15 × 12/12');
  eq(L.fmtSets(sets(57.5, [10, 10, 9])), '57.5 × 10/10/9');
});

// ================================================================= INVARIANTS (seeded random histories)
// Each run replays a few hundred random lifts and logs through the real rules and checks properties that
// must hold for any history. Seeded, so a failure is reproducible: the message names the seed.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function randomLift(R, id) {
  const eq0 = L.EQUIPMENT[Math.floor(R() * 4)]; // no bodyweight: needs a bw
  const d = L.equipmentDefaults(eq0);
  const n = 1 + Math.floor(R() * 4);
  const repMin = d.repMin, repMax = Math.max(repMin, d.repMax);
  const w = L.rw(d.increment * (2 + Math.floor(R() * 30)));
  const reps = Array.from({ length: n }, () => repMin + Math.floor(R() * (repMax - repMin + 1)));
  return mkLift(id, eq0, n, w, reps, { repMin, repMax });
}
/** Random log against the current target: hit, beat, miss, partial, skip, or held. */
function randomHistory(R, lift, count) {
  const items = [];
  const steps = [];
  for (let i = 0; i < count; i++) {
    const P = L.replayLift(lift, items, S);
    const date = L.addDays('2026-01-05', i * 3);
    if (P.suggestion && R() < 0.5) {
      items.push({ kind: 'event', type: R() < 0.7 ? 'stepback' : 'dismiss', ts: i * 10 + 1, date, sets: P.suggestion.sets });
      steps.push({ event: true });
      continue;
    }
    const target = P.target.sets;
    const roll = R();
    let work, status = 'done', held = false;
    if (roll < 0.45) work = target.map((t) => ({ ...t, done: true }));
    else if (roll < 0.6) work = target.map((t) => ({ w: t.w, r: t.r + 1, done: true }));
    else if (roll < 0.85) work = target.map((t, k) => ({ w: t.w, r: Math.max(1, t.r - (k === 0 ? 1 + Math.floor(R() * 3) : 0)), done: true }));
    else if (roll < 0.92) { work = []; status = 'skipped'; }
    else { work = target.map((t) => ({ ...t, done: true })); held = true; }
    items.push({ kind: 'session', sessionId: `r${i}`, date, ts: i * 10, bw: null, tags: [],
      entry: { liftId: lift.id, status, held, target, prescribed: lift.sets, work, ramp: [], drop: [] } });
    steps.push({ before: P, target, work, status, held });
  }
  return { items, steps };
}
const RUNS = 250;
test(`invariants: ${RUNS} random histories — target shape, floor, and 'rep' steps always score higher`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const R = rng(seed);
    const lift = randomLift(R, `x${seed}`);
    const { items } = randomHistory(R, lift, 12 + Math.floor(R() * 12));
    const P = L.replayLift(lift, items, S);
    const t = P.target;
    ok(t.sets.length === lift.sets, `seed ${seed}: target has ${t.sets.length} sets, lift has ${lift.sets}`);
    ok(t.sets.every((x) => x.w >= -1e-9 && Number.isInteger(x.r) && x.r >= 1), `seed ${seed}: bad set in ${L.fmtSets(t.sets)}`);
    ok(t.sets.every((x, k) => k === 0 || t.sets[k - 1].w >= x.w - 1e-9), `seed ${seed}: target not heaviest-first`);
    if (t.kind === 'rep' || t.kind === 'moveup' || t.kind === 'catchup') {
      const floor = Math.min(S.moveUpReps, lift.repMin);
      ok(t.sets.every((x) => x.r >= floor), `seed ${seed}: reps under the floor in ${L.fmtSets(t.sets)}`);
    }
    if (t.kind === 'rep') {
      ok(L.liftScore(t.sets, lift.sets) > L.liftScore(P.baseline, lift.sets) + 1e-9, `seed ${seed}: rep target ${L.fmtSets(t.sets)} not above best ${L.fmtSets(P.baseline)}`);
    }
  }
});
test(`invariants: best holds — the baseline score only ever drops for a target you hit with more weight (${RUNS} histories)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const R = rng(1000 + seed);
    const lift = randomLift(R, `b${seed}`);
    const { items } = randomHistory(R, lift, 20);
    const P = L.replayLift(lift, items, S);
    for (const tl of P.timeline) {
      const sc = L.liftScore(tl.baselineAfter, lift.sets);
      const before = L.liftScore(tl.baselineBefore, lift.sets);
      ok(sc >= before - 1e-9 || (tl.hit && L.isMoveUp(tl.baselineBefore, tl.baselineAfter)), `seed ${seed}: baseline dropped on ${tl.date} (${L.fmtSets(tl.baselineBefore)} → ${L.fmtSets(tl.baselineAfter)})`);
    }
  }
});
test(`invariants: hitting the target exactly is a hit, clears the miss streak, and becomes the best (${RUNS} histories)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const R = rng(2000 + seed);
    const lift = randomLift(R, `h${seed}`);
    const { items } = randomHistory(R, lift, 8 + Math.floor(R() * 8));
    const P = L.replayLift(lift, items, S);
    if (P.target.kind === 'hold') continue;
    const tgt = P.target.sets;
    const work = tgt.map((x) => ({ ...x, done: true }));
    ok(L.evaluateTarget(tgt, work).hit, `seed ${seed}: exact target not a hit`);
    const items2 = items.concat([{ kind: 'session', sessionId: 'z', date: '2027-06-01', ts: 999999, bw: null, tags: [],
      entry: { liftId: lift.id, status: 'done', held: false, target: tgt, prescribed: lift.sets, work, ramp: [], drop: [] } }]);
    const P2 = L.replayLift(lift, items2, S);
    eq(P2.missStreak, 0, `seed ${seed}: miss streak after a hit`);
    eq(P2.baseline, L.heavyFirst(tgt), `seed ${seed}: a target you hit is the new best`);
  }
});
test('a target you hit is never asked again: every kind of lift, 60 sessions in a row', () => {
  for (const eq2 of L.EQUIPMENT) for (let w = 20; w <= 300; w += 20) for (let r = L.equipmentDefaults(eq2).repMin; r <= L.equipmentDefaults(eq2).repMax; r++) {
    const lift = mkLift(`${eq2}${w}x${r}`, eq2, 3, w, [r, r, r]); const items = []; let prev = '';
    for (let k = 0; k < 60; k++) {
      const t = L.replayLift(lift, items, S).target.sets, f = L.fmtSets(t);
      ok(f !== prev, `${eq2} ${w}x${r}: ${f} twice in a row at session ${k + 1}`); prev = f;
      items.push({ kind: 'session', sessionId: `h${k}`, date: L.addDays('2026-01-05', k * 3), ts: k, bw: null, tags: [], entry: { liftId: lift.id, status: 'done', held: false, target: t, prescribed: 3, work: t.map((x) => ({ ...x, done: true })), ramp: [], drop: [] } });
    }
  }
});
test('hitting an old target (an offline phone) never pulls a newer best down; held and not-clean sessions change nothing', () => {
  const lift = mkLift('o', 'cable', 3, 50, [10, 10, 10]);
  const best = [{ w: 55, r: 9 }, { w: 50, r: 10 }, { w: 50, r: 10 }], old = [{ w: 55, r: 6 }, { w: 50, r: 10 }, { w: 50, r: 10 }];
  eq(L.bestAfter(best, old.map((x) => ({ ...x, done: true })), 3, 0, old, lift, S), best);
  const db3 = mkLift('p', 'dumbbell', 3, 50, [12, 12, 12]), D = (w, r) => ({ w, r }), was = [D(50, 20), D(50, 20), D(50, 20)], stale = [D(55, 6), D(50, 12), D(50, 12)];
  eq(L.bestAfter(was, stale.map((x) => ({ ...x, done: true })), 3, 0, stale, db3, S), was, 'one heavier set, two far worse'); const raised = [D(60, 10), D(60, 10), D(60, 10)];
  eq(L.bestAfter(raised, stale.map((x) => ({ ...x, done: true })), 3, 0, stale, db3, S), raised, 'sets you raised yourself in Settings');
  const seed = lift.seed.sets, one = (extra, unclean) => L.replayLift(lift, [{ kind: 'session', sessionId: 'a', date: '2026-02-01', ts: 1, unclean, entry: { status: 'done', prescribed: 3, target: old, work: old.map((x) => ({ ...x, done: true })), ...extra } }], S).baseline;
  eq(one({}), old); eq(one({ held: true }), seed); eq(one({}, true), seed);
});
test('cable stack 11+5.5: a best with an impossible 12 in it never asks for 12 again, and the misses it caused are gone', () => {
  const lift = mkLift('f', 'cable', 2, 16.5, [10, 12]); lift.seed.sets = [{ w: 16.5, r: 10 }, { w: 12, r: 12 }];
  const asked = [{ w: 16.5, r: 11 }, { w: 12, r: 12 }], did = [{ w: 16.5, r: 11, done: true }, { w: 11, r: 12, done: true }];
  const items = ['2026-12-08', '2026-12-18', '2026-12-29'].map((date, k) => ({ kind: 'session', sessionId: `c${k}`, date, ts: k, entry: { status: 'done', prescribed: 2, target: asked, work: did } }));
  const none = L.replayLift(lift, items, S); eq(L.fmtSets(none.target.sets), '16.5 × 11 · 12 × 12'); ok(none.suggestion, 'without a stack: 3 misses, as on the phone');
  const set = { ...S, stacks: { cable: '11+5.5' } }, real = L.parseStack('11+5.5');
  let P = L.replayLift(lift, items, set); ok(!P.suggestion && P.missStreak === 0, 'the misses came from a weight that does not exist'); eq(L.fmtSets(P.baseline), '16.5 × 11 · 11 × 12');
  const more = items.slice(); let prev = '';
  for (let k = 0; k < 80; k++) {
    P = L.replayLift(lift, more, set); const f = L.fmtSets(P.target.sets); ok(f !== prev, `${f} twice in a row`); prev = f;
    ok(P.target.sets.every((x) => real.includes(x.w)), `asks for ${f}`); ok(L.stepBack(P.baseline, lift, set).sets.every((x) => real.includes(x.w)), 'step back to a weight that is not there');
    more.push({ kind: 'session', sessionId: `m${k}`, date: L.addDays('2027-01-02', k * 3), ts: k, entry: { status: 'done', prescribed: 2, target: P.target.sets, work: P.target.sets.map((x) => ({ ...x, done: true })) } });
  }
  eq(L.replayLift({ ...lift, hold: { sets: asked } }, items, set).target.sets.map((x) => x.w), [16.5, 11], 'a held target too');
});
test('evaluateTarget: the same answer as trying every pairing (400 random cases)', () => {
  const slow = (t, d) => { const fits = (a, b) => a.w >= b.w - 1e-9 && L.epley(a.w, a.r) >= L.epley(b.w, b.r) - 1e-9; const go = (i, used) => i === t.length || d.some((x, j) => !used.includes(j) && fits(x, t[i]) && go(i + 1, [...used, j])); return d.length >= t.length && go(0, []); };
  const R = rng(77), set = () => ({ w: 40 + 5 * Math.floor(R() * 5), r: 5 + Math.floor(R() * 7), done: true });
  for (let k = 0; k < 400; k++) { const t = Array.from({ length: 1 + Math.floor(R() * 4) }, set), d = Array.from({ length: t.length + Math.floor(R() * 2) }, set); eq(L.evaluateTarget(t, d).hit, slow(t, d), L.fmtSets(t) + ' by ' + L.fmtSets(d)); }
});
test('invariants: held sessions never add a miss; skipped sessions change nothing', () => {
  for (let seed = 1; seed <= 120; seed++) {
    const R = rng(3000 + seed);
    const lift = randomLift(R, `k${seed}`);
    const { items } = randomHistory(R, lift, 10);
    const P = L.replayLift(lift, items, S);
    const t = P.target.sets;
    const bad = t.map((x) => ({ w: x.w, r: Math.max(1, x.r - 3), done: true }));
    const add = (extra) => L.replayLift(lift, items.concat([{ kind: 'session', sessionId: 'n', date: '2027-06-01', ts: 999999, bw: null, tags: [], entry: { liftId: lift.id, prescribed: lift.sets, target: t, ramp: [], drop: [], ...extra } }]), S);
    eq(add({ status: 'done', held: true, work: bad }).missStreak, P.missStreak, `seed ${seed}: held miss counted`);
    const sk = add({ status: 'skipped', held: false, work: [] });
    eq([sk.missStreak, sk.number, sk.baseline, sk.target], [P.missStreak, P.number, P.baseline, P.target], `seed ${seed}: skip changed state`);
  }
});
test('invariants: analyze is order-independent and deterministic', () => {
  const st = mkSeasonState();
  const a1 = JSON.stringify(L.analyze(st, '2027-03-01'));
  const shuffled = { ...st, sessions: st.sessions.slice().reverse() };
  const a2 = JSON.stringify(L.analyze(shuffled, '2027-03-01'));
  eq(a1 === a2, true, 'shuffled input changed the analysis');
  eq(JSON.stringify(L.analyze(st, '2027-03-01')) === a1, true, 'second run differed');
});
test('invariants: season bar never drops from one season to the next', () => {
  const st = mkSeasonState();
  const A = L.analyze(st, '2027-06-01');
  for (let i = 1; i < A.seasons.length; i++) {
    const prev = L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: i - 1, sessions: A.sessionStats });
    const cur = L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: i, sessions: A.sessionStats });
    cur.perLift.forEach((p, k) => ok(p.bar >= prev.perLift[k].bar - 1e-9, `season ${i + 1} ${p.liftId}: bar ${p.bar} < ${prev.perLift[k].bar}`));
  }
});
test('compat: an old saved state with missing optional fields still analyzes', () => {
  const st = mkSeasonState();
  delete st.settings; delete st.meta; delete st.events;
  st.sessions.forEach((s) => { delete s.tags; delete s.note; delete s.bw; delete s.finishedAt; });
  const A = L.analyze({ ...st, settings: undefined, meta: undefined }, '2027-03-01');
  ok(A.sessionStats.length === st.sessions.length && Object.keys(A.perLift).length === 3);
});

// ---------------------------------------------------------------- state builders for analyze tests
function mkState() {
  const lifts = {
    fly: mkLift('fly', 'machine', 3, 100, [10, 10, 10]),
    curl: mkLift('curl', 'dumbbell', 3, 15, [10, 10, 10]),
    mid: mkLift('mid', 'cable', 2, 12.5, [10, 10]),
    row: mkLift('row', 'plate', 3, 55, [10, 10, 10]),
  };
  return { settings: {}, routine: { days: [], lifts }, sessions: [], events: [], meta: {} };
}
function entry(liftId, reps, w, target, extra = {}) {
  return { liftId, status: 'done', held: false, target, prescribed: target.length, work: done(w, reps), ramp: [], drop: [], ...extra };
}
function mkSession(id, date, lifts, extra = {}) {
  return { id, date, finishedAt: Date.parse(date + 'T12:00:00Z'), dayId: 'chest', tags: [], note: '', bw: null,
    effort: { clean: true, nearFailure: true, attempted: true }, lifts, ...extra };
}
/** ~4 months of plausible sessions for fly, curl, mid with targets taken from replay. */
function mkSeasonState() {
  const st = mkState();
  delete st.routine.lifts.row;
  const ids = ['fly', 'curl', 'mid'];
  for (let i = 0; i < 14; i++) {
    const date = L.addDays('2026-10-05', i * 9);
    const A = L.analyze(st, date);
    const lifts = ids.map((id) => {
      const tgt = A.perLift[id].target.sets;
      const miss = i % 5 === 3;
      const reps = tgt.map((t, k) => (miss && k === 0 ? t.r - 2 : t.r));
      return { liftId: id, status: 'done', held: false, target: tgt, prescribed: tgt.length,
        work: tgt.map((t, k) => ({ w: t.w, r: reps[k], done: true })), ramp: [], drop: [] };
    });
    st.sessions.push(mkSession(`m${i}`, date, lifts, {
      effort: { clean: true, nearFailure: i % 4 !== 0, attempted: true },
    }));
  }
  return st;
}


// ================================================================= DESK HUB (desk.js) — payloads only; transport is in tests-desk.js
function mkHubDb() {
  const st = mkSeasonState();
  st.routine.days = [{ id: 'chest', name: 'Chest', liftIds: ['fly', 'curl'] }, { id: 'back', name: 'Back', liftIds: ['mid'] }];
  st.sessions.forEach((s) => { s.dayName = 'Chest'; s.bw = 201.5; s.note = 'PRIVATE-NOTE'; s.tags = ['sleep', 'stress']; });
  st.settings = { bodyweight: 201.5, hubUrl: 'https://example.invalid:9443/SECRETPATH/', hubKey: 'SECRETKEY' };
  st.meta = { setupDone: true, focus: { 0: ['curl'] } };
  const today = L.addDays(st.sessions[st.sessions.length - 1].date, 1);
  return { db: st, A: L.analyze(st, today) };
}
const FORBIDDEN = ['201.5', 'PRIVATE-NOTE', 'sleep', 'stress', 'SECRETPATH', 'SECRETKEY', 'example.invalid', 'effort', 'nearFailure', 'bodyweight', 'hubUrl', 'hubKey', 'tags', 'note'];

test('desk: summary has the contract shape (next day, lifts best → target, last, split)', () => {
  const { db, A } = mkHubDb();
  const s = D.hubSummary(db, A, Date.parse('2026-12-17T11:30:00Z'));
  eq(Object.keys(s).sort(), ['at', 'kind', 'last', 'next', 'split', 'v']);
  eq([s.v, s.kind], [1, 'cbe']);
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(s.at), `at ${s.at}`);
  eq(s.next.day, 'Back'); // last session was Chest
  eq(s.split, ['Chest', 'Back']);
  eq(s.last.day, 'Chest');
  eq(s.next.lifts.length, 1);
  const l = s.next.lifts[0];
  eq(Object.keys(l).sort(), ['best', 'focus', 'n', 'step', 'target']);
  eq(l.best, L.fmtSets(A.perLift.mid.baseline));
  eq(l.target, L.fmtSets(A.perLift.mid.target.sets));
  ok(['rep', 'move', 'hold', 'back'].includes(l.step));
});
test('desk: focus flag and step mapping', () => {
  const { db, A } = mkHubDb();
  db.sessions[db.sessions.length - 1].dayId = 'back'; // next = Chest
  const s = D.hubSummary(db, A);
  eq(s.next.day, 'Chest');
  eq(s.next.lifts.map((x) => [x.n, x.focus]), [['fly', false], ['curl', true]]);
  A.perLift.fly.target.kind = 'moveup'; A.perLift.curl.target.kind = 'stepback';
  eq(D.hubSummary(db, A).next.lifts.map((x) => x.step), ['move', 'back']);
  A.perLift.fly.target.kind = 'hold'; A.perLift.curl.target.kind = 'catchup';
  eq(D.hubSummary(db, A).next.lifts.map((x) => x.step), ['hold', 'move']);
});
test('desk: caps (12 lifts, 40-char strings) and byte limit', () => {
  const { db, A } = mkHubDb();
  const long = 'X'.repeat(80);
  const ids = [];
  for (let i = 0; i < 20; i++) { const id = `l${i}`; ids.push(id); db.routine.lifts[id] = { ...db.routine.lifts.fly, id, name: long + i }; A.perLift[id] = A.perLift.fly; }
  db.routine.days[1].liftIds = ids; db.routine.days[1].name = long;
  const s = D.hubSummary(db, A);
  eq(s.next.lifts.length, 12);
  ok(s.next.lifts.every((x) => x.n.length <= 40 && x.best.length <= 40 && x.target.length <= 40));
  ok(s.next.day.length <= 40 && s.split.every((x) => x.length <= 40));
  const body = D.fitBody(s);
  ok(body && new TextEncoder().encode(body).length <= D.MAX_BYTES, 'under 3,000 bytes');
});
test('desk: fitBody drops lifts rather than sending over 3,000 bytes', () => {
  const big = { v: 1, kind: 'cbe', at: 'x', next: { day: 'D', lifts: Array.from({ length: 40 }, () => ({ n: 'é'.repeat(40), best: 'é'.repeat(40), target: 'é'.repeat(40), focus: true, step: 'rep' })) }, split: [] };
  const body = D.fitBody(big);
  ok(new TextEncoder().encode(body).length <= D.MAX_BYTES);
  ok(JSON.parse(body).next.lifts.length < 40);
});
test('desk: summary and event never contain excluded fields (allowlist)', () => {
  const { db, A } = mkHubDb();
  const s = JSON.stringify(D.hubSummary(db, A));
  const last = db.sessions[db.sessions.length - 1];
  const e = JSON.stringify(D.buildEvent(last, A));
  for (const bad of FORBIDDEN) { ok(!s.includes(bad), `summary leaks ${bad}`); ok(!e.includes(bad), `event leaks ${bad}`); }
});
test('desk: session event shape and counts', () => {
  const { db, A } = mkHubDb();
  const last = db.sessions[db.sessions.length - 1];
  const e = D.buildEvent(last, A);
  eq(Object.keys(e), ['v', 'kind', 'sessionId', 'date', 'day', 'hits', 'targets', 'newCbes', 'rating']);
  eq(e.rating, Math.round(A.sessionStats.find((x) => x.id === last.id).rating));
  const sm = D.hubSummary(db, A);
  eq(Object.keys(sm.last), ['date', 'day', 'rating', 'hits', 'targets']);
  const st = A.sessionStats.find((x) => x.id === last.id);
  eq([e.kind, e.sessionId, e.date, e.day, e.hits, e.targets], ['cbe_event', last.id, last.date, 'Chest', st.hits, st.targets]);
  eq(e.newCbes, new Set(st.ch.filter((c) => c.type === 'heaviest').map((c) => c.liftId)).size);
  const fake = { ...A, sessionStats: [{ id: last.id, hits: 3, targets: 3, ch: [{ type: 'reps', liftId: 'fly' }, { type: 'heaviest', liftId: 'curl' }, { type: 'heaviest', liftId: 'curl' }, { type: 'heaviest', liftId: 'mid' }] }] };
  eq(D.buildEvent(last, fake).newCbes, 2, 'distinct lifts with a new heaviest set; rep records ignored');
  eq(D.buildEvent({ ...last, id: 'bad id!' }, A), null);
  eq(D.buildEvent({ ...last, id: 'x'.repeat(65) }, A), null);
});
test('desk: config is off unless https URL and key are both set; redaction strips both', () => {
  eq(D.hubConfig({}), null);
  eq(D.hubConfig({ hubUrl: 'https://h.example/t/' }), null);
  eq(D.hubConfig({ hubKey: 'k' }), null);
  eq(D.hubConfig({ hubUrl: 'http://h.example/t/', hubKey: 'k' }), null);
  eq(D.hubConfig({ hubUrl: 'https://h.example/t', hubKey: 'k' }), { base: 'https://h.example/t/', key: 'k' });
  eq(D.cleanHubUrl('  https://h.example:9443/abc  '), 'https://h.example:9443/abc/');
  eq(D.cleanHubUrl('ftp://x'), '');
  eq(D.redactSettings({ a: 1, hubUrl: 'u', hubKey: 'k' }), { a: 1 });
});


// ---------------------------------------------------------------- career (rank, badges, career line)
function careerHistory({ n = 30, every = 2, start = '2026-01-05', miss = () => false, effort = () => true } = {}) {
  const routine = { days: [{ id: 'a', name: 'A', liftIds: ['press', 'curl', 'fly'] }], lifts: {
    press: mkLift('press', 'plate', 2, 100, [10, 10]),
    curl: mkLift('curl', 'dumbbell', 3, 25, [10, 10, 10]),
    fly: mkLift('fly', 'machine', 3, 80, [10, 10, 10]),
  } };
  const sessions = [];
  for (let k = 0; k < n; k++) {
    const date = L.addDays(start, k * every);
    const A = L.analyze({ settings: {}, routine, sessions, events: [], meta: {} }, date);
    const lifts = routine.days[0].liftIds.map((id) => {
      const target = A.perLift[id].target.sets;
      const work = target.map((t, i) => ({ w: t.w, r: miss(k, id) && i === target.length - 1 ? t.r - 2 : t.r, done: true }));
      return { liftId: id, status: 'done', held: false, target, prescribed: routine.lifts[id].sets, work, ramp: [], drop: [] };
    });
    const e = effort(k);
    sessions.push({ id: `s${k}`, date, finishedAt: k, dayId: 'a', dayName: 'A', bw: null, tags: [], note: '', effort: { clean: e, nearFailure: e, attempted: true }, lifts });
  }
  return { routine, sessions };
}
const careerAt = (h, today) => C.career(L.analyze({ settings: {}, routine: h.routine, sessions: h.sessions, events: [], meta: {} }, today), today);
test('career: weekStart is the Monday; weekStreak never breaks on the week in progress', () => {
  eq(C.weekStart('2026-12-17'), '2026-12-14');
  eq(C.weekStart('2026-12-14'), '2026-12-14');
  eq(C.weekStart('2026-12-20'), '2026-12-14');
  const d = ['2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-02', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-10'];
  eq(C.weekStreak(d, '2026-12-15', 3).weeks, 3, 'this week has 0 so far: streak holds at 3');
  eq(C.weekStreak([...d, '2026-12-14', '2026-12-15', '2026-12-16'], '2026-12-16', 3).weeks, 4);
  eq(C.weekStreak(['2026-11-23', '2026-11-25', '2026-11-27'], '2026-12-16', 3).weeks, 0, 'a missed full week breaks it');
  eq(C.weekStreak(d, '2026-12-15', 3).best, 3);
});
test('career: empty history earns nothing; Rookie', () => {
  const c = careerAt({ routine: careerHistory({ n: 0 }).routine, sessions: [] }, '2026-12-17');
  eq(c.earnedCount, 0);
  eq([c.rank.id, c.rankSince, c.sessions, c.signature], ['rookie', null, 0, null]);
});
test('career: badges carry the date they were earned', () => {
  const h = careerHistory({ n: 30 });
  const c = careerAt(h, '2026-12-17');
  const b = Object.fromEntries(c.badges.map((x) => [x.id, x.earned]));
  eq(b['day-one'], '2026-01-05');
  eq(b['sessions-25'], h.sessions[24].date);
  eq(b['clean-sweep'], '2026-01-05', 'every target hit on day one');
  eq(b['all-in'], h.sessions[4].date, '5th session in a row with 3/3 effort');
  eq(b['sessions-100'], null);
  eq(c.sessions, 30);
  ok(c.hitPct === 100);
});
test('career: a missed effort check resets the All in run; misses block Clean sweep', () => {
  const h = careerHistory({ n: 8, effort: (k) => k !== 3, miss: () => true });
  const b = Object.fromEntries(careerAt(h, '2026-12-17').badges.map((x) => [x.id, x.earned]));
  eq(b['all-in'], null, 'runs are 3 and 4 long');
  eq(b['clean-sweep'], null);
});
test('career: finished season with +1% and effort earns a season CBE and All-Star', () => {
  const h = careerHistory({ n: 30 });
  const c = careerAt(h, L.addDays('2026-01-05', 60));
  ok(c.line.length === 2 && c.line[0].done && !c.line[1].done, 'season 1 finished, season 2 running');
  eq(c.line[0].cbe, true);
  eq([c.seasonCBEs, c.rank.id, c.rank.next.id], [1, 'allstar', 'mvp']);
  eq(c.rankSince, c.line[0].end);
  const b = Object.fromEntries(c.badges.map((x) => [x.id, x.earned]));
  eq(b['season-cbe'], c.line[0].end);
  eq(b['full-season'], c.line[0].end);
});
test('career: season in progress gives no verdict and no rank-up', () => {
  const h = careerHistory({ n: 10 });
  const c = careerAt(h, h.sessions[9].date);
  eq([c.line.length, c.line[0].done, c.line[0].cbe, c.rank.id], [1, false, null, 'rookie']);
  eq(c.line[0].sessions, 10);
});
test('career: bests timeline matches the career-best count; newlyEarned diffs badges', () => {
  const h = careerHistory({ n: 12 });
  const A = L.analyze({ settings: {}, routine: h.routine, sessions: h.sessions, events: [], meta: {} }, '2026-12-17');
  const c = C.career(A, '2026-12-17');
  const total = Object.values(A.perLift).reduce((a, P) => a + C.bestsTimeline(P).length, 0);
  eq(total, c.bests);
  const before = careerAt({ routine: h.routine, sessions: h.sessions.slice(0, 4) }, '2026-12-17');
  const after = careerAt({ routine: h.routine, sessions: h.sessions.slice(0, 5) }, '2026-12-17');
  eq(C.newlyEarned(before, after).map((b) => b.id), ['all-in']);
  eq(C.newlyEarned(null, before).map((b) => b.id).includes('day-one'), true);
});


test('barbell: total weight, sets move together, plates per side after the bar', () => {
  eq(L.family('barbell'), 'together');
  eq(L.equipmentDefaults('barbell'), { repMin: 8, repMax: 10, increment: 5 });
  const lf = mkLift('bench', 'barbell', 3, 135, [10, 10, 10]);
  eq(L.computeTarget(lf.seed.sets, lf).sets, sets(140, [8, 8, 8]), 'top of range: +5 lb, back to 8');
  eq(L.perSideLoad('barbell', 135), 45);
  eq(L.perSideLoad('barbell', 45), 0);
  eq(L.perSideLoad('barbell', 100, 35), 32.5);
  eq(L.perSideLoad('plate', 90), 90, 'plate-loaded is already per side');
  eq(L.perSideLoad('cable', 90), 0);
});
test('templates: every starter split builds a valid routine with unique slug ids', () => {
  for (const t of R.TEMPLATES) {
    const r = R.routineFromTemplate(t.id);
    const ids = r.days.flatMap((d) => d.liftIds);
    eq(new Set(ids).size, ids.length, `${t.id} ids unique`);
    ok(ids.every((id) => /^[a-z0-9-]+$/.test(id) && r.lifts[id] && L.EQUIPMENT.includes(r.lifts[id].equipment)), `${t.id} lifts valid`);
    eq(r.days.length, t.days, `${t.id} day count`);
  }
  eq(JSON.stringify(R.defaultRoutine()), JSON.stringify(R.routineFromTemplate('split4')), 'default routine unchanged');
  eq(R.liftIdFor('Bench Press!', { 'bench-press': {} }), 'bench-press-2');
  eq(R.liftIdFor('  ', {}), 'lift');
});

// ---------------------------------------------------------------- weight stacks + load-first move-ups (2026-12-18)

test('stack: "11+5.5" expands to the real cable pins; lists and runs mix; junk is ignored', () => {
  eq(L.parseStack('11+5.5').slice(0, 5), [11, 16.5, 22, 27.5, 33]);
  eq(L.parseStack('2.5, 5, 7.5, 10+5').slice(0, 6), [2.5, 5, 7.5, 10, 15, 20]);
  eq(L.parseStack(''), null);
  eq(L.parseStack('abc'), null);
  eq(L.parseStack('11'), null); // one weight is not a stack
});

test('stack: cable at the top of the range moves to the next pin (16.5), never 16 or 12', () => {
  const fly = mkLift('fly', 'cable', 2, 11, [20, 15], { stack: '11+5.5' });
  eq(L.computeTarget(fly.seed.sets, fly).sets, [{ w: 16.5, r: 6 }, { w: 11, r: 15 }]);
  eq(L.computeTarget(fly.seed.sets, fly).kind, 'moveup');
});

test('stack: an off-stack best (12) is prescribed at a real weight (11)', () => {
  const fly = mkLift('fly', 'cable', 2, 12, [10, 10], { stack: '11+5.5' });
  const t = L.computeTarget(fly.seed.sets, fly).sets;
  ok(t.every((x) => [11, 16.5].includes(x.w)), JSON.stringify(t));
});

test('stack: gym default from Settings applies to cable lifts; a lift\'s own stack wins', () => {
  const S2 = { ...S, stacks: { cable: '11+5.5' } };
  const a = mkLift('a', 'cable', 1, 11, [20]);
  eq(L.computeTarget(a.seed.sets, a, S2).sets, [{ w: 16.5, r: 6 }]);
  const b = mkLift('b', 'cable', 1, 10, [20], { stack: '10+2.5' });
  eq(L.computeTarget(b.seed.sets, b, S2).sets, [{ w: 12.5, r: 6 }]);
  const c = mkLift('c', 'plate', 1, 50, [10]); // plate-loaded never uses a stack
  eq(L.computeTarget(c.seed.sets, c, S2).sets, [{ w: 52.5, r: 10 }]);
});

test('stack: step back drops one real pin (cable) or ~10% on real weights (machine)', () => {
  const fly = mkLift('fly', 'cable', 2, [16.5, 11], [8, 15], { stack: '11+5.5' });
  eq(L.stepBack(fly.seed.sets, fly).sets, [{ w: 11, r: 15 }, { w: 11, r: 8 }]);
  const m = mkLift('m', 'machine', 2, 100, [10, 10], { stack: '10+10' });
  eq(L.stepBack(m.seed.sets, m).sets, sets(90, [10, 10]));
  const low = mkLift('low', 'cable', 1, 11, [10], { stack: '11+5.5' });
  eq(L.stepBack(low.seed.sets, low).kind, 'fewer-reps'); // nothing lighter on the stack
});

test('stack: weight buttons step through real pins; top of stack returns null', () => {
  const fly = mkLift('fly', 'cable', 1, 11, [10], { stack: '11, 16.5, 22' });
  eq(L.stepWeight(11, fly, S, 1), 16.5);
  eq(L.stepWeight(12, fly, S, 1), 16.5);
  eq(L.stepWeight(16.5, fly, S, -1), 11);
  eq(L.stepWeight(22, fly, S, 1), null);
  eq(L.stepWeight(11, fly, S, -1), null);
  eq(L.stepWeight(50, mkLift('d', 'dumbbell', 1, 50, [10]), S, 1), 55); // no stack: increment
});

test('stack: at the top pin, reps keep climbing past the range (no impossible weight)', () => {
  const fly = mkLift('fly', 'cable', 1, 22, [15], { stack: '11, 16.5, 22' });
  eq(L.computeTarget(fly.seed.sets, fly).sets, [{ w: 22, r: 16 }]);
});

test('load-first: a small jump moves up once reps predict 7+ at the next weight (no rep chasing to 15)', () => {
  const row = mkLift('row', 'cable', 1, 50, [11]); // 50 × 11 → Epley 68.3 → ~7.3 reps at 55
  eq(L.computeTarget(row.seed.sets, row).sets, [{ w: 55, r: 6 }]);
  const row10 = mkLift('row10', 'cable', 1, 50, [10]); // ~6.4 reps at 55: not yet
  eq(L.computeTarget(row10.seed.sets, row10).sets, [{ w: 50, r: 11 }]);
});

test('load-first: a big jump (11 → 16.5) still needs the top of the range', () => {
  const fly = mkLift('fly', 'cable', 1, 11, [14], { stack: '11+5.5' });
  eq(L.computeTarget(fly.seed.sets, fly).sets, [{ w: 11, r: 15 }]);
});

test('load-first: needs every set at the bottom of the range; bodyweight lifts are left alone', () => {
  const row = mkLift('row', 'cable', 2, [55, 50], [6, 11]);
  eq(L.computeTarget(row.seed.sets, row).sets, [{ w: 55, r: 7 }, { w: 50, r: 11 }]);
  const dip = mkLift('dip', 'bodyweight', 1, 50, [11]);
  eq(L.computeTarget(dip.seed.sets, dip).sets, [{ w: 50, r: 12 }]);
});

test('load-first: machines and plate lifts with small jumps are unchanged (move at the top)', () => {
  const m = mkLift('m', 'machine', 3, 200, [11, 11, 11]);
  eq(L.computeTarget(m.seed.sets, m).kind, 'rep');
  const m2 = mkLift('m2', 'machine', 3, 200, [12, 12, 12]);
  eq(L.computeTarget(m2.seed.sets, m2).sets, sets(205, [10, 10, 10]));
});

// ---------------------------------------------------------------- clean-reps gate (VP 2026-12-19)

test('clean gate: a v2.2 session marked not clean scores but moves no best, counts no hit, records no career best, no miss', () => {
  const row = mkLift('row', 'cable', 1, 50, [10]);
  const mk = (id, date, r, clean, gate = true) => ({ kind: 'session', sessionId: id, date, ts: 0,
    entry: { liftId: 'row', status: 'done', target: [{ w: 50, r: 11 }], prescribed: 1, work: [{ w: 50, r, done: true }] },
    bw: null, tags: [], unclean: L.isUnclean({ cleanGate: gate, effort: { clean } }) });
  const R = L.replayLift(row, [mk('a', '2026-12-19', 12, false)]);
  eq(R.baseline, [{ w: 50, r: 10 }]);
  eq(R.timeline[0].hit, false);
  eq(R.timeline[0].ch, []);
  eq(R.missStreak, 0);
  ok(R.timeline[0].score > 0);
  eq(R.target.sets, [{ w: 50, r: 11 }]); // target repeats
  const C = L.replayLift(row, [mk('b', '2026-12-19', 12, true)]);
  eq(C.baseline, [{ w: 50, r: 12 }]);
  eq(C.timeline[0].hit, true);
});

test('clean gate: sessions saved before v2.2 (no cleanGate flag) never gate; the setting can turn it off', () => {
  eq(L.isUnclean({ effort: { clean: false } }), false);
  eq(L.isUnclean({ cleanGate: true, effort: { clean: true } }), false);
  eq(L.isUnclean({ cleanGate: true, effort: { clean: false } }), true);
  const row = mkLift('row', 'cable', 1, 50, [10]);
  const it = { kind: 'session', sessionId: 'x', date: '2026-12-19', ts: 0, unclean: true, bw: null, tags: [],
    entry: { liftId: 'row', status: 'done', target: [{ w: 50, r: 11 }], prescribed: 1, work: [{ w: 50, r: 11, done: true }] } };
  eq(L.replayLift(row, [it], { ...S, cleanGate: false }).baseline, [{ w: 50, r: 11 }]);
});

// ================================================================= PROGRESSION FROM v2.7: back-off, jumps, own weights, warm-ups

/** Sessions as v2.7 saves them. did(target, i) → the sets done; default: the target. */
function run27(lift, n, did, items = [], settings = S) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const before = L.replayLift(lift, items, settings), target = before.target.sets;
    const x = did ? did(target, i, before) : {};
    const work = x.work || target.map((s) => ({ ...s, done: true }));
    const k = items.length;
    items.push({ kind: 'session', sessionId: `n${k}`, date: L.addDays('2027-01-02', k * 3), ts: k * 10, tags: x.tags || [], marked: x.marked !== false, bw: x.bw ?? null, unclean: !!x.unclean,
      entry: { liftId: lift.id, status: 'done', held: false, target: x.target || target, prescribed: lift.sets, work, ramp: x.ramp || [], drop: [] } });
    const R = L.replayLift(lift, items, settings);
    out.push({ target, work, R, hit: R.timeline[R.timeline.length - 1].hit });
  }
  return { out, items, R: L.replayLift(lift, items, settings) };
}
const at = (pairs) => pairs.map(([w, r]) => ({ w, r }));
const didSets = (pairs) => at(pairs).map((s) => ({ ...s, done: true }));
const offOf = (lift, t, a, b = a) => L.backOff([{ target: at(t), work: didSets(a) }, { target: at(t), work: didSets(b) }], lift).sets;

test('back-off: worked examples', () => {
  const pl = mkLift('p', 'plate', 2, 180, [10, 10]), T = [[182.5, 10], [182.5, 10]];
  eq(offOf(pl, T, [[182.5, 8], [182.5, 8]]), at([[172.5, 10], [172.5, 10]]));
  eq(offOf(pl, T, [[182.5, 10], [182.5, 9]]), at([[182.5, 10], [172.5, 10]]), 'only the set that missed');
  eq(offOf(pl, T, [[182.5, 4], [182.5, 4]]), at([[165, 7], [165, 7]]), 'far off: 10%, reps rebuilt');
  eq(offOf(pl, [[200, 9], [180, 10]], [[200, 7], [180, 10]]), at([[185, 10], [180, 10]]));
  eq(offOf(mkLift('m', 'machine', 2, 100, [10, 10], { stack: '70, 77.5, 85, 92.5, 100' }), [[100, 10], [100, 10]], [[100, 6], [100, 6]]), at([[92.5, 8], [92.5, 8]]), 'a real weight inside 5 to 10%');
  eq(offOf(mkLift('c', 'cable', 2, 11, [15, 15], { stack: '11+5.5' }), [[16.5, 6], [11, 20]], [[16.5, 4], [11, 20]]), at([[11, 20], [11, 20]]), 'no weight in the band: one pin down');
});

test('back-off: a target set you did is never lowered, also when you left another one out', () => {
  const p = mkLift('p', 'plate', 2, 90, [10, 10]), T = [[100, 10], [90, 10]];
  eq(offOf(p, T, [[90, 10]]), at(T), 'only the lighter set done, twice: the other one was never tried (Y10)');
  eq(offOf(p, T, [[100, 10]]), at(T), 'only the heavier one');
  eq(offOf(p, T, [[100, 8], [90, 10]]), at([[95, 10], [90, 10]]), 'the 100 × 8 was the try at 100');
  eq(offOf(p, [[100, 10], [80, 10]], [[100, 8], [80, 8]]), at([[95, 10], [75, 10]]), 'a failed 100 does not pass for the 80: both missed, each judged on its own set');
  eq(offOf(p, [[100, 10], [100, 9]], [[100, 9]]), at([[100, 10], [100, 9]]), 'same weight: the 9 you did covers the 9');
  eq(offOf(p, T, [[90, 10], [90, 5]]), at([[90, 10], [90, 6]]), 'did the 90 once, then 5: the second one asks for 6');
});

test('back-off: when the target changed in between, the set that missed twice is the one at the same weight', () => {
  const p = mkLift('p', 'plate', 2, 90, [10, 10]), a = { target: at([[110, 10], [100, 10]]), work: didSets([[110, 10]]) }, b = { target: at([[100, 10], [90, 10]]), work: didSets([[100, 7], [90, 7]]) };
  eq(L.backOff([a, b], p).sets, at([[92.5, 10], [90, 10]]));
  eq(L.backOff([a, b], p).drops.map((x) => x.from.w), [100], 'the 90 missed once: it stays');
});

test('back-off: never below a weight you just did for all the reps (Y7)', () => {
  const p = mkLift('p', 'plate', 2, 100, [10, 10]), T = [[102.5, 10], [102.5, 10]], all = [[100, 10], [100, 10]];
  eq(offOf(p, T, all), at(all), 'did 100 × 10 on both, twice: 100, not 95');
  eq(offOf(p, T, all, [[100, 8], [100, 8]]), at(all), 'one of the two sessions is enough');
  eq(offOf(p, T, [[100, 10], [100, 7]])[0], { w: 100, r: 10 });
  ok(offOf(p, T, [[100, 10], [100, 7]])[1].w < 100, 'each set on its own: the one that failed at 100 goes lower');
  ok(offOf(p, T, [[100, 9], [100, 9]])[0].w < 100, 'one rep short is not all the reps');
  const q = { ...p, repMin: 8, repMax: 12 };
  eq(offOf(q, [[102.5, 8], [102.5, 8]], [[100, 11], [100, 9]]), at([[100, 11], [100, 9]]), 'the reps you did there, not the bottom of the range');
  eq(offOf(q, [[102.5, 8], [102.5, 8]], [[100, 15], [100, 15]]), at([[100, 12], [100, 12]]), 'no more than the top');
  const c = mkLift('c', 'machine', 1, 100, [10], { stack: '80, 90, 100' });
  eq(offOf(c, [[100, 10]], [[93, 12]])[0].w, 90, 'a typed weight the stack lacks: a real one');
});

test('back-off: where the next weight down is over 10% lighter, reps go first, then the weight (Y8)', () => {
  const c = mkLift('c', 'cable', 2, 20, [10, 10], { repMin: 10, repMax: 15, stack: '10, 15, 20, 25' }), T = [[20, 15], [20, 15]];
  eq(offOf(c, T, [[20, 9], [20, 8]]), at([[20, 9], [20, 8]]), 'same weight, the reps you did');
  eq(offOf(c, T, [[20, 8], [20, 8]], [[20, 10], [20, 7]]), at([[20, 10], [20, 8]]), 'the best of the two sessions, per set');
  eq(offOf(c, T, [[20, 5], [20, 5]]).map((s) => s.w), [15, 15], 'under 6: the weight goes down right away');
  eq(offOf(c, [[20, 6], [20, 6]], [[20, 6], [20, 5]]), at([[20, 6], [15, 16]]), 'no reps left to take off: the weight, at the reps you can do there');
  eq(offOf(c, T, []), at(T), 'nothing logged: nothing was too heavy (Y10)');
  eq(offOf(c, T, [[15, 9], [15, 9]]).map((s) => s.w), [15, 15], 'tried, but not at 20: no reps to go by, the weight goes down');
  eq(offOf(c, [[20, 15]], [[20, 6], [15, 25]]), at([[20, 6]]), 'logged reps, not what a lighter set predicts');
  eq(offOf({ ...c, stack: '18, 20' }, T, [[20, 9], [20, 9]]).map((s) => s.w), [18, 18], 'exactly 10% is not over 10%');
  eq(L.backOff([0, 1].map(() => ({ target: at([[20, 9], [20, 8]]), work: didSets([[20, 7], [20, 8]]) })), c, S, at([[20, 15]])).sets.map((s) => s.w), [20, 15], 'reps already came off at this weight: now the weight');
});

test('back-off: reps first, two more misses take the weight down, Keep walks back; a hit climbs again', () => {
  const c = mkLift('c', 'cable', 1, 20, [14], { repMin: 10, repMax: 15, stack: '10, 15, 20, 25' });
  const can = (r) => (t) => ({ work: t.map((s) => ({ w: s.w, r, done: true })) });
  const a = run27(c, 2, can(9)), b = run27(c, 2, can(7), a.items.slice());
  eq([a.out[0].target, a.R.target.sets], [at([[20, 15]]), at([[20, 9]])]);
  eq(a.R.backoff.drops, [{ from: { w: 20, r: 15 }, to: { w: 20, r: 9 } }]);
  eq(b.R.target.sets[0].w, 15);
  const kept = L.replayLift(c, [...b.items, { kind: 'event', type: 'dismiss', liftId: 'c', ts: 999, date: '2027-01-20' }]);
  eq(kept.target.sets, at([[20, 9]]));
  const again = run27(c, 2, can(7), [...b.items, { kind: 'event', type: 'dismiss', liftId: 'c', ts: 35, date: '2027-01-12' }]);
  eq(again.R.target.sets[0].w, 15, 'after Keep the reps were still cut once: the weight goes');
  const up = run27(c, 1, null, a.items.slice());
  eq([up.out[0].hit, up.R.target.sets, up.R.backoff], [true, at([[20, 10]]), null]);
});

test('back-off: reps come off once per weight, so a stalled lift does get lighter; past the old reps it starts fresh', () => {
  const c = mkLift('c', 'cable', 1, 20, [10], { repMin: 10, repMax: 15, stack: '10, 15, 20, 25' });
  const best = (n) => (t) => ({ work: t.map((s) => ({ w: s.w, r: s.w < 20 ? s.r : Math.min(s.r, n), done: true })) });
  const a = run27(c, 6, best(10));
  eq(a.out.map((x) => L.fmtSets(x.target)), ['20 × 11', '20 × 11', '20 × 10', '20 × 11', '20 × 11', '15 × 20'], 'two more misses at the old reps: lighter');
  const b = run27(c, 2, best(11), run27(c, 3, best(10)).items.slice()), d = run27(c, 1, best(11), b.items.slice());
  eq([b.out[0].hit, b.out[1].hit, d.R.target.sets], [true, false, at([[20, 11]])], 'reached the 11, missed 12 twice: reps first again');
  const two = { ...c, sets: 2, seed: { sets: at([[20, 12], [20, 10]]), bw: null } }, A = at([[20, 12], [20, 10]]);
  const set2 = (r1, r2, t) => (_, i) => ({ target: t, work: didSets([[20, r1], [20, r2]]) }), e = run27(two, 2, set2(12, 8, A));
  eq(e.R.target.sets, at([[20, 12], [20, 8]]));
  eq(run27(two, 2, set2(11, 8, e.R.target.sets), e.items.slice()).R.target.sets.map((s) => s.w), [20, 15], 'reps came off at 20 for one set: the next one there is weight, for any set');
  const k = run27(c, 2, best(10), [...run27(c, 2, best(10)).items, { kind: 'event', type: 'dismiss', liftId: 'c', ts: 15, date: '2027-01-06' }]);
  eq(k.R.target.sets, at([[20, 10]]), 'Keep undid the first cut, so it does not count');
  let up = run27(c, 3, best(10)).items.slice(); // reps came off at 20 once; now past it, to 25
  for (let i = 0; i < 12 && L.replayLift(c, up).target.sets[0].w < 25; i++) up = run27(c, 1, null, up).items;
  const bad = (r) => (t) => ({ work: t.map((x) => ({ w: x.w, r, done: true })) }), down = run27(c, 2, bad(1), up.slice());
  eq(down.R.target.sets, at([[20, 8]]), 'much weaker at 25: back to 20');
  eq(run27(c, 2, bad(6), down.items.slice()).R.target.sets, at([[20, 6]]), 'a new visit to 20: reps first again');
});

/** Longest run of misses from session `from` on. */
const longestRun = (out, from = 0) => out.reduce((a, x, i) => { const run = x.hit ? 0 : a.run + 1; return { run, top: i >= from ? Math.max(a.top, run) : a.top }; }, { run: 0, top: 0 }).top;
const misses = (out) => out.filter((x) => !x.hit).length;
const upTo = (most) => (t) => ({ bw: 180, work: t.map((s, i) => ({ w: s.w, r: Math.min(s.r, most[i]), done: true })) });

test('back-off at the lightest weight: straight to the reps you did, three hits there, then one rep more, never back to 6 (Y9)', () => {
  const pu = { ...mkLift('pu', 'bodyweight', 3, 0, [8, 7, 6], { bodyweight: true, repMin: 6, repMax: 10 }) };
  pu.seed.bw = 180;
  const { out } = run27(pu, 30, upTo([8, 5, 3]));
  eq(out.slice(0, 9).map((x) => x.target.map((s) => s.r).join('/')), ['8/7/7', '8/7/7', '8/5/3', '8/5/3', '8/5/3', '8/5/4', '8/5/4', '8/5/3', '8/5/3']);
  ok(misses(out) <= 12, `missed ${misses(out)} of 30`);
  eq([out[2].hit, longestRun(out), longestRun(out, 3)], [true, 2, 2]);
  const up = run27(pu, 10, null, run27(pu, 2, upTo([8, 5, 3])).items.slice()).out.map((x) => x.target.map((s) => s.r).join('/'));
  eq(up, ['8/5/3', '8/5/3', '8/5/3', '8/5/4', '8/5/5', '8/6/5', '8/6/6', '8/7/6', '8/7/7', '8/8/7'], 'getting stronger: one rep at a time all the way back');
  const db = mkLift('d', 'dumbbell', 2, 5, [8, 8], { repMin: 8, repMax: 12, stack: '5+5' }), D = run27(db, 21, upTo([7, 5])).out;
  eq([D[2].target, D[5].target, longestRun(D)], [at([[5, 7], [5, 5]]), at([[5, 7], [5, 6]]), 2]);
  const C = run27(mkLift('c', 'cable', 1, 11, [10], { stack: '11+5.5' }), 18, upTo([4])).out;
  eq([C[2].target, C[5].target, longestRun(C)], [at([[11, 4]]), at([[11, 5]]), 2]);
  const a = run27(pu, 2, upTo([8, 5, 3])), reps = (R) => R.target.sets.map((s) => s.r).join('/'), done = (...r) => () => ({ bw: 180, work: didSets(r.map((x) => [0, x])) });
  const one = run27(pu, 1, done(8, 5, 3), a.items.slice());
  eq([a.R.backoff.left, one.R.backoff.left, one.R.timeline.at(-1).hit, one.R.timeline.at(-1).lowered], [3, 2, true, true]);
  eq(reps(run27(pu, 1, done(8, 5, 4), a.items.slice()).R), '8/5/5', 'more than asked ends the wait');
  const other = run27(pu, 1, () => ({ bw: 180, target: at([[0, 8], [0, 7], [0, 7]]), work: didSets([[0, 8], [0, 7], [0, 7]]) }), a.items.slice()).R;
  eq([reps(other), other.backoff], ['8/8/7', null], 'the old target, hit on another phone: no wait');
  const pin = run27(mkLift('w', 'cable', 1, 16.5, [5], { stack: '11+5.5' }), 2, (t) => ({ work: didSets([[16.5, 2]]) })).R;
  eq([pin.target.sets[0].w, pin.backoff.left], [11, 1], 'a weight that came down to the lightest one: one hit, as always');
  const gap = run27(pu, 1, done(8, 5, 2), one.items.slice()), two = run27(pu, 1, done(8, 5, 3), gap.items.slice());
  eq([two.R.backoff.left, reps(run27(pu, 1, done(8, 5, 3), two.items.slice()).R)], [1, '8/5/4'], 'a single miss in between does not start it over');
  const low = run27(pu, 2, done(8, 5, 2), one.items.slice());
  eq([reps(low.R), low.R.backoff.left], ['8/5/2', 3], 'two misses in a row do');
  const undo = L.replayLift(pu, [...low.items, { kind: 'event', type: 'dismiss', liftId: 'pu', ts: 999, date: '2027-02-06' }]);
  eq([reps(undo), undo.backoff.left], ['8/5/3', 2], 'Keep goes back to the first lowered target and its count');
  const K = L.replayLift(pu, [...a.items, { kind: 'event', type: 'dismiss', liftId: 'pu', ts: 999, date: '2027-01-06' }]);
  eq([K.target.sets.map((s) => s.r), K.backoff], [[8, 7, 7], null], 'Keep brings the old reps back');
  eq(run27(mkLift('q', 'cable', 1, 11, [3], { stack: '11+5.5' }), 1).out[0].target, at([[11, 6]]), 'never backed off: still starts at 6');
});

test('back-off: a set that was not tried is not lowered, and with nothing else to lower there is no back-off (Y10)', () => {
  const m = mkLift('m', 'machine', 3, 100, [10, 10, 10]), two = (t) => ({ work: t.map((s, i) => ({ ...s, done: i < 2 })) });
  const M = run27(m, 24, two);
  eq([M.R.target.sets, M.R.backoff, M.out.filter((x) => x.R.backoff).length], [at([[100, 11], [100, 10], [100, 10]]), null, 0]);
  ok(M.out.every((x) => x.target[2].w === 100), 'the third set stays at 100');
  eq(M.out.filter((x) => x.R.timeline.some((t) => t.lowered)).length, 0, 'none of them counts as a lowered session');
  const b = mkLift('b', 'barbell', 3, 130, [8, 8, 8], { repMin: 8, repMax: 8 }), B = run27(b, 14, (t, i) => (i < 2 ? two(t) : {}));
  eq(B.out[2].target, at([[135, 8], [135, 8], [135, 8]]));
  ok(B.out.every((x) => x.target.every((s) => s.w === x.target[0].w)), 'two rushed sessions, then all three climb together');
  const T = [[100, 10], [100, 10], [100, 10]];
  eq(offOf(m, T, [[100, 10], [100, 7]]), at([[100, 10], [100, 10], [95, 8]]), 'the one you tried and missed goes down, the one you left out stays');
  eq(offOf(m, T, [[100, 10], [100, 10]], [[100, 10], [100, 10], [100, 8]])[2].w, 95, 'left out once, tried once and short: lowered');
  eq(L.backOff([{ target: at(T), work: didSets([[100, 10], [100, 10], [100, 8]]) }, { target: at(T), work: didSets([[100, 10], [100, 10]]) }], m).sets[2].w, 95, 'the other way round too');
  const p = mkLift('p', 'plate', 2, 90, [10, 10]), A = at([[100, 10], [90, 10]]);
  eq(L.backOff([{ target: A, work: didSets([[100, 8], [90, 10]]) }, { target: A, work: didSets([[100, 10]]) }], p).drops, [], 'one short, then another one left out: nothing was too heavy twice, and the last miss was not a try');
  // the second set left out three times, the first one short the last two: those two in a row still count
  const r = run27(p, 3, (t, i) => ({ work: t.map((s, k) => ({ w: s.w, r: s.r - (i ? 2 : 0), done: k < 1 })) }));
  eq([r.out[1].R.backoff, r.R.target.kind, r.R.target.sets[0]], [null, 'stepback', { w: 92.5, r: 10 }]);
  // the same two sets at one weight: one short once, the other never tried
  eq(offOf(m, T, [[100, 10], [100, 8]], [[100, 10], [100, 10]]), at(T), 'short once and then done; the third never tried');
});

test('back-off: never below a weight that set, or one done after it, was lifted at for the reps asked (Y11)', () => {
  const p = mkLift('p', 'plate', 3, 300, [10, 10, 10]), T = [[302.5, 10], [287.5, 10], [287.5, 10]];
  eq(offOf(p, T, [[302.5, 9], [287.5, 10], [287.5, 10]]), at([[287.5, 10], [287.5, 10], [287.5, 10]]));
  const q = mkLift('q', 'plate', 4, 200, [6, 6, 6, 6], { repMin: 6, repMax: 8 });
  eq(offOf(q, [[205, 6], [205, 6], [205, 6], [202.5, 6]], [[205, 5], [205, 5], [205, 5], [202.5, 6]]), at([[202.5, 6], [202.5, 6], [202.5, 6], [202.5, 6]]));
  eq(offOf(p, T, [[302.5, 9], [287.5, 9], [287.5, 9]])[0].w, 285, 'the later sets fell short too: nothing to hold it up');
  eq(offOf(p, T, [[302.5, 9], [287.5, 10], [287.5, 10]], [[302.5, 9], [287.5, 9], [287.5, 9]])[0], { w: 287.5, r: 10 }, 'one of the two sessions is enough');
  ok(offOf(p, T, [[287.5, 10], [287.5, 10], [302.5, 9]])[2].w < 287.5, 'done before it, when you were fresh: that proves nothing');
  const two = mkLift('r', 'plate', 2, 100, [10, 10]), same = [[102.5, 10], [102.5, 10]];
  ok(offOf(two, same, [[102.5, 10], [102.5, 8]])[1].w < 102.5, 'a later set may still go lower than an earlier one');
  eq(run27(two, 2, (t) => ({ work: [{ w: t[0].w, r: t[0].r - 1, done: true }, { ...t[1], done: true }] })).R.target.kind, 'stepback', 'at the same weight two misses still back off (Y1)');
});

test('back-off: holding on to a weight you did works once per weight, then the normal 5 to 10% (Y12)', () => {
  const p = mkLift('p', 'plate', 2, 100, [10, 10]), own = (t) => ({ work: t.map((s) => ({ w: Math.min(s.w, 100), r: 10, done: true })) });
  const { out } = run27(p, 60, own);
  eq(out.slice(0, 9).map((x) => x.target[0].w), [102.5, 102.5, 100, 102.5, 102.5, 95, 97.5, 100, 102.5]);
  ok(misses(out) <= 30, `missed ${misses(out)} of 60`);
  eq(longestRun(out), 2);
  const first = run27(p, 3, own).items, done = run27(p, 1, null, first.slice()); // gets the 102.5 this time: starts fresh
  eq(done.R.target.sets, at([[105, 10], [105, 10]]));
  const again = () => ({ target: at([[102.5, 10], [102.5, 10]]), work: didSets([[100, 10], [100, 10]]) });
  eq([run27(p, 2, again, done.items.slice()).R.target.sets, run27(p, 2, again, first.slice()).R.target.sets], [at([[100, 10], [100, 10]]), at([[95, 10], [95, 10]])], 'once the 102.5 was hit, the next time there counts as the first again');
  const back = [{ kind: 'event', type: 'rebase', liftId: 'p', ts: 35, date: '2027-01-12', sets: at([[100, 10], [100, 10]]) }];
  eq(run27(p, 2, own, [...first, ...back]).R.target.sets, at([[100, 10], [100, 10]]), 'new starting weights: starts fresh too');
  // one set of the two at 102.5: hitting the other one there does not reset it
  const ask = (w1, w2, d2) => () => ({ target: at([[w1, 10], [w2, 10]]), work: didSets([[w1, 10], [d2, 10]]) });
  const x = run27(p, 2, ask(102.5, 102.5, 100)), y = run27(p, 1, null, x.items.slice()), z = run27(p, 2, ask(105, 102.5, 100), y.items.slice());
  eq([x.R.target.sets, y.out[0].hit], [at([[102.5, 10], [100, 10]]), true]);
  eq(z.R.target.sets, at([[105, 10], [95, 10]]), 'the second time at 102.5 that set goes the normal way');
  const a = run27(p, 2, own), kept = [...a.items, { kind: 'event', type: 'dismiss', liftId: 'p', ts: 15, date: '2027-01-06' }];
  eq(run27(p, 2, own, kept).R.target.sets, at([[100, 10], [100, 10]]), 'Keep undid the first one, so it does not count');
});

test('a jump over 10% needs 6 predicted reps also when the range starts lower; no early move-up around it', () => {
  const b = mkLift('b', 'machine', 1, 100, [10], { repMin: 4, repMax: 10, stack: '100, 115' });
  eq(L.computeTarget(at([[100, 10]]), b).sets, at([[100, 11]]), '100 × 10 predicts 4.8 at 115');
  eq(L.computeTarget(at([[100, 12]]), b).sets, at([[115, 4]]));
});

test('back-off: nothing lighter means the reps you did; bodyweight counts your bodyweight', () => {
  eq(offOf(mkLift('c', 'cable', 1, 11, [15], { stack: '11+5.5' }), [[11, 15]], [[11, 9]]), at([[11, 9]]));
  eq(offOf(mkLift('c', 'cable', 1, 11, [15], { stack: '11+5.5' }), [[11, 15]], [[5, 15]]), at([[11, 13]]), 'tried at a weight that is not on the stack: 10% fewer');
  const pu = mkLift('pu', 'bodyweight', 1, 25, [10], { bodyweight: true });
  eq(L.backOff([1, 2].map(() => ({ target: at([[25, 10]]), work: didSets([[25, 8]]), offset: 200 })), pu).sets, at([[10, 10]]), '225 → 210 in all');
});

test('back-off: two misses in a row do it by itself, the lowered target repeats until it is hit, then it climbs', () => {
  const p = mkLift('p', 'plate', 2, 180, [10, 10]);
  const miss = (t) => ({ work: t.map((s) => ({ w: s.w, r: s.r - 2, done: true })) });
  const { out, items } = run27(p, 2, miss);
  eq(out[0].R.target.sets, at([[182.5, 10], [182.5, 10]]), 'one miss: the same target again');
  eq(out[0].R.backoff, null);
  eq(out[1].R.target, { sets: at([[172.5, 10], [172.5, 10]]), kind: 'stepback' });
  eq(out[1].R.backoff.drops[0], { from: { w: 182.5, r: 10 }, to: { w: 172.5, r: 10 } });
  eq(out[1].R.suggestion, null);
  const again = run27(p, 1, miss, items.slice());
  eq(again.R.target.sets, at([[172.5, 10], [172.5, 10]]), 'missed once: repeats');
  ok(run27(p, 2, miss, items.slice()).R.target.sets.every((s) => s.w < 172.5), 'missed twice: lowered again');
  const hit = run27(p, 1, null, items.slice());
  eq(hit.R.target.sets, at([[175, 10], [175, 10]]));
  eq(hit.R.backoff, null);
});

test('back-off: a different set short each time still counts as two; a hit, a skip or "not clean" in between', () => {
  const p = mkLift('p', 'plate', 2, 177.5, [10, 10]);
  const short = (k) => (t) => ({ work: t.map((s, i) => ({ w: s.w, r: s.r - (i === k ? 2 : 0), done: true })) });
  // heaviest first and more reps first: the short set always counts as the lighter-scoring one
  eq(run27(p, 2, (t, i) => short(i)(t)).R.target.kind, 'stepback');
  const mix = mkLift('x', 'plate', 2, 180, [10, 10]), T = at([[190, 10], [180, 10]]);
  eq(L.backOff([{ target: T, work: didSets([[190, 8], [180, 10]]) }, { target: T, work: didSets([[190, 10], [180, 8]]) }], mix).sets, at([[190, 10], [170, 10]]), 'no set missed twice: the one short last time');
  eq(run27(p, 3, (t, i) => (i === 1 ? {} : short(0)(t))).R.backoff, null, 'a hit restarts the count');
  const u = run27(p, 3, (t, i) => (i === 1 ? { unclean: true } : short(0)(t)));
  eq(u.R.target.kind, 'stepback', 'not clean: neither a hit nor a miss');
});

test('the lat pulldown case: one heavier first set never drags the other up, and the lift backs off after the second miss', () => {
  const lat = mkLift('lat', 'plate', 2, 180, [10, 10]);
  const can = [246, 243]; // what this made-up lifter can do, as an estimated max per set
  const { out } = run27(lat, 14, (t, i) => ({ work: i === 0 ? didSets([[200, 8], [180, 10]])
    : t.map((s, k) => ({ w: s.w, r: Math.min(s.r, Math.max(1, Math.floor(30 * ((can[k] * (1 + i * 0.002)) / s.w - 1) + 1e-9))), done: true })) }));
  eq(out[1].target, at([[200, 9], [180, 10]]));
  eq(out[2].target, at([[190, 10], [180, 10]]));
  ok(out.filter((x) => !x.hit).length <= 8, 'v2.6 missed 14 of 14');
});

test('"Keep the weight": the old target comes back, the count restarts, and it reads the same on every device', () => {
  const p = mkLift('p', 'plate', 2, 180, [10, 10]);
  const miss = (t) => ({ work: t.map((s) => ({ w: s.w, r: s.r - 2, done: true })) });
  const { items } = run27(p, 2, miss);
  const kept = [...items, { kind: 'event', type: 'dismiss', liftId: 'p', ts: 999, date: '2027-01-06' }];
  const K = L.replayLift(p, kept);
  eq(K.target.sets, at([[182.5, 10], [182.5, 10]]));
  eq([K.backoff, K.missStreak, K.baseline], [null, 0, at([[180, 10], [180, 10]])]);
  eq(JSON.stringify(L.replayLift(p, JSON.parse(JSON.stringify(kept)))), JSON.stringify(K));
  const one = { ...items[0], sessionId: 'z', ts: 1999, date: '2027-02-01', entry: { ...items[0].entry, target: K.target.sets } };
  eq(L.replayLift(p, [...kept, one]).target.sets, K.target.sets, 'one more miss: still kept');
  eq(L.replayLift(p, [...kept, one, { ...one, sessionId: 'y', ts: 2999, date: '2027-02-04' }]).target.kind, 'stepback');
  eq(L.replayLift(p, [...kept, { ...one, entry: { ...one.entry, work: didSets([[182.5, 10], [182.5, 10]]) } }]).target.sets, at([[185, 10], [185, 10]]));
});

test('"Keep the weight" on a second back-off goes back to the first one: still a lowered target, and "Keep" can undo that too', () => {
  const p = mkLift('p', 'plate', 2, 180, [10, 10]), miss = (t) => ({ work: t.map((s) => ({ w: s.w, r: s.r - 3, done: true })) });
  const two = run27(p, 2, miss), first = two.R, four = run27(p, 2, miss, two.items.slice());
  ok(four.R.target.sets[0].w < first.target.sets[0].w && four.R.backoff, 'lowered twice');
  const keep = (items, ts) => [...items, { kind: 'event', type: 'dismiss', liftId: 'p', ts, date: '2027-01-12' }];
  const k1 = keep(four.items, 998), K1 = L.replayLift(p, k1);
  eq([K1.target.sets, K1.backoff], [first.target.sets, first.backoff]);
  const one = { ...two.items[0], sessionId: 'z', ts: 1999, date: '2027-02-01', entry: { ...two.items[0].entry, target: K1.target.sets } };
  eq(L.replayLift(p, [...k1, one]).timeline.at(-1).lowered, true, 'a session on it is still a lowered one');
  const K2 = L.replayLift(p, keep(k1, 999));
  eq([K2.target.sets, K2.backoff], [at([[182.5, 10], [182.5, 10]]), null]);
});

test('a lowered session stays one after the number of sets changes', () => {
  const p = mkLift('p', 'plate', 2, 180, [10, 10]), miss = (t) => ({ work: t.map((s) => ({ w: s.w, r: s.r - 2, done: true })) });
  const { items } = run27(p, 2, miss), p3 = { ...p, sets: 3 }, x = run27(p3, 1, () => ({}), items.slice());
  eq(x.out[0].target.length, 3);
  eq(x.R.timeline.at(-1).lowered, true);
});

test('misses saved before v2.7 never back a lift off, also when old and new sessions are mixed', () => {
  const p = mkLift('p', 'plate', 2, 180, [10, 10]);
  const miss = (marked) => (t) => ({ marked, work: t.map((s) => ({ w: s.w, r: s.r - 2, done: true })) });
  const old = run27(p, 4, miss(false));
  eq(old.R.target.sets, at([[182.5, 10], [182.5, 10]]));
  eq(old.R.suggestion.kind, 'lighter', 'the old choice is still offered');
  const one = run27(p, 1, miss(true), old.items.slice());
  eq([one.R.backoff, one.R.suggestion], [null, null]);
  eq(one.R.target.sets, at([[182.5, 10], [182.5, 10]]));
  eq(run27(p, 1, miss(false), one.items.slice()).R.backoff, null);
  eq(run27(p, 2, miss(true), old.items.slice()).R.target.kind, 'stepback');
});

test('jumps: reps needed before a step over 10%', () => {
  const need = (eqp, w, nw) => { const l = mkLift('x', eqp, 1, w, [1]); let r = 1; while (!L.bigStepOk({ w, r }, nw, l, S, 6)) r += 1; return r; };
  eq([[11, 16.5], [16.5, 22], [22, 27.5]].map(([a, b]) => need('cable', a, b)), [20, 18, 15]);
  eq([[10, 15], [15, 20], [20, 25], [25, 30]].map(([a, b]) => need('dumbbell', a, b)), [17, 17, 15, 14]);
  eq(need('machine', 100, 110), 1);
  eq(L.bigStepOk({ w: 0, r: 1 }, 2.5, mkLift('calf', 'plate', 1, 0, [10], { base: 5 }), S, 6), true, 'a base weight is a guess: as before');
});

test('own weights: machines and plates move together, each set from its own weight', () => {
  const pl = mkLift('p', 'plate', 2, 180, [10, 10]), m = mkLift('m', 'machine', 2, 60, [10, 10]);
  eq(L.computeTarget(at([[200, 10], [180, 10]]), pl).sets, at([[202.5, 10], [182.5, 10]]));
  eq(L.computeTarget(at([[200, 8], [180, 10]]), pl).sets, at([[200, 9], [180, 10]]));
  eq(L.computeTarget(at([[60, 12], [40, 12]]), m).sets, at([[65, 10], [45, 6]]), 'a big jump lands on 6');
  eq(L.computeTarget(at([[60, 12], [20, 12]]), m).sets, at([[60, 12], [20, 13]]), 'the rep goes to the set that holds the jump up');
});

test('after a miss no set is asked for more than both the missed target and what was lifted (6,000 made-up sessions)', () => {
  let seed = 11, bad = 0, flagged = 0, lowered = 0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let h = 0; h < 200; h++) {
    const eqp = ['plate', 'machine', 'barbell', 'cable', 'dumbbell'][h % 5], n = 1 + (h % 4), w0 = 40 + 5 * Math.floor(rnd() * 25);
    const d = L.equipmentDefaults(eqp), lf = mkLift('x', eqp, n, w0, Array.from({ length: n }, () => d.repMin), eqp === 'cable' ? { stack: '11+5.5' } : {});
    const items = [], max = w0 * (1 + (d.repMin + 1) / 30), pins = L.stackFor(lf, S);
    let P = L.replayLift(lf, items);
    for (let i = 0; i < 30; i++) {
      const t = P.target.sets, now = max * (1 + i * 0.002) * (0.97 + rnd() * 0.05), reps = (w) => Math.max(1, Math.floor(30 * (now / w - 1) + 1e-9));
      if (pins && !t.every((s) => pins.includes(s.w))) bad += 1;
      const work = t.map((s) => ({ w: s.w, r: Math.min(s.r, reps(s.w)), done: true }));
      if (rnd() < 0.08) { const w = t[0].w + 2 * lf.increment; work[0] = { w, r: reps(w), done: true }; }
      items.push({ kind: 'session', marked: true, sessionId: `s${i}`, date: L.addDays('2027-01-02', i * 4), ts: i, tags: [], entry: { status: 'done', prescribed: n, target: t, work, ramp: [], drop: [] } });
      const was = P; P = L.replayLift(lf, items);
      const x = P.timeline[i];
      if (was.backoff) { lowered += 1; if (x.behind) flagged += 1; }
      if (!x.hit) { const did = L.heavyFirst(work); if (P.target.sets.some((s, j) => s.w > t[j].w + 1e-9 && s.w > did[j].w + 1e-9)) bad += 1; }
    }
  }
  eq(bad, 0);
  ok(lowered > 300, `back-off sessions: ${lowered}`);
  eq(flagged, 0, 'a session on a lowered target never flags Behind');
});

test('no lift stalls: when every target is hit, the weights keep going up', () => {
  for (const eqp of ['machine', 'plate', 'barbell', 'cable', 'dumbbell']) for (const [a, b] of [[10, 10], [15, 10], [60, 10], [60, 40], [100, 100], [150, 60]]) {
    const r = L.equipmentDefaults(eqp).repMin, lf = mkLift('x', eqp, 2, [a, b], [r, r]);
    let same = 0, was = '';
    run27(lf, 60).out.forEach(({ target }) => { const w = target.map((s) => s.w).join(); same = w === was ? same + 1 : 0; was = w; ok(same < 30, `${eqp} ${a}/${b} stuck at ${w}`); });
  }
});

test('warm-ups: one at full working weight and reps counts as a working set, a lighter one never does', () => {
  const p = mkLift('p', 'plate', 2, 100, [10, 10]);
  const ramp = (w, r, d = true) => [{ w: 45, r: 10, done: true }, { w, r, done: d }];
  const T = at([[102.5, 10], [102.5, 10]]);
  eq(L.countedRamp(ramp(102.5, 10), T).length, 1);
  eq([ramp(100, 12), ramp(102.5, 9), ramp(102.5, 10, false), ramp(null, 10)].map((x) => L.countedRamp(x, T).length), [0, 0, 0, 0]);
  eq(L.countedRamp(ramp(50, 10), []).length, 0);
  eq(L.countedRamp([{ w: 100, r: 6, done: true }], at([[100, 6], [80, 12]])).length, 1, 'matches the heavier target set');
  eq(L.countedRamp([{ w: 90, r: 10, done: true }], at([[100, 6], [80, 12]])).length, 0);
  // the warm-up plus one good set completes a 2-set target; the unfinished set is not hidden
  const half = { ramp: ramp(102.5, 10), work: [...didSets([[102.5, 10]]), { w: 102.5, r: 10, done: false }] };
  const R = run27(p, 1, () => half).R;
  eq([R.timeline[0].hit, R.target.sets], [true, at([[105, 10], [105, 10]])]);
  eq(run27(p, 1, () => ({ ...half, ramp: ramp(90, 10) })).R.timeline[0].hit, false);
  eq(run27(p, 1, () => ({ ...half, marked: false })).R.timeline[0].hit, false, 'saved before v2.7: as it was');
  near(run27(p, 1, () => half).R.timeline[0].score, L.epley(102.5, 10));
});

test('Behind: a back-off turns it off, and that is no comeback', () => {
  const b = L.behindSeries([...Array(3).fill({ score: 100, number: 100 }), { score: 90, number: 100 }, { score: 90, number: 100 }, { score: 88, number: 97, lowered: true }, { score: 90, number: 96 }]);
  eq(b.map((x) => x.behind), [false, false, false, false, true, false, false]);
});

test('the rules mark: read from the session or the lift; an edited old session keeps the old rules', () => {
  eq([L.isMarked({ rules: 27 }), L.isMarked({}), L.isMarked(null), L.isMarked({ rules: 26 })], [true, false, false, false]);
  const p = mkLift('p', 'plate', 2, 180, [10, 10]);
  const ses = (i, on) => ({ id: `s${i}`, date: L.addDays('2027-01-02', i * 3), finishedAt: i + 1, tags: [], effort: { clean: true }, ...(on === 's' ? { rules: 27 } : {}),
    lifts: [{ liftId: 'p', status: 'done', target: at([[182.5, 10], [182.5, 10]]), prescribed: 2, work: didSets([[182.5, 8], [182.5, 8]]), ramp: [], drop: [], ...(on === 'l' ? { rules: 27 } : {}) }] });
  const next = (on) => L.analyze({ routine: { days: [], lifts: { p } }, sessions: [ses(0, on), ses(1, on)], events: [] }, '2027-02-01').perLift.p.target.kind;
  eq([next('s'), next('l'), next('')], ['stepback', 'stepback', 'moveup']);
});

test('an old session is judged by what its best asked for then, also with a weight the stack no longer has', () => {
  const m = mkLift('m', 'machine', 2, [112, 109], [12, 10], { stack: '90+10' });
  const asked = at([[110, 12], [110, 10]]); // v2.6: the lighter set (100 on this stack) caught up with the heavier one
  eq(L.computeTarget(m.seed.sets, m, S, { old: true }).sets, asked);
  const it = (marked) => [{ kind: 'session', marked, sessionId: 'a', date: '2026-12-20', ts: 1, tags: [], entry: { status: 'done', prescribed: 2, target: asked, work: asked.map((x) => ({ ...x, done: true })), ramp: [], drop: [] } }];
  eq(L.replayLift(m, it(false)).baseline.map(({ w, r }) => ({ w, r })), asked);
});

// ---------------------------------------------------------------- run + report
export function report() {
  return { total: results.length, passed: results.filter((r) => r.ok).length, results };
}

const isNode = typeof process !== 'undefined' && process.versions && process.versions.node && typeof window === 'undefined';
if (isNode) {
  const r = report();
  for (const t of r.results) console.log(`${t.ok ? '✓' : '✗'} ${t.name}${t.ok ? '' : `\n    ${t.err}`}`);
  console.log(`\n${r.passed}/${r.total} passed`);
  if (r.passed !== r.total) process.exitCode = 1;
}
