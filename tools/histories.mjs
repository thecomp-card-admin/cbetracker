// histories.mjs: does a new version still read old history the same way? Made-up lifters only.
//   git archive backup/v2.6.0 --prefix=old/ | tar x -C /tmp     (the version that made the history)
//   node tools/histories.mjs /tmp/old [backup.json]             (a backup of your own stays on your computer: nothing is written)
// The old version plans and "lifts" 60 histories of 90 sessions. Then both versions read them: every score, hit, best,
// number, record, rating, season result, rank and badge has to be the same, and the stored records may not change.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..'), oldDir = path.resolve(process.argv[2] || '');
const load = async (dir) => Object.fromEntries(await Promise.all(['logic', 'career', 'routine'].map(async (m) => [m, await import(pathToFileURL(path.join(dir, `${m}.js`)).href)])));
if (!process.argv[2] || !fs.existsSync(path.join(oldDir, 'logic.js'))) { console.error('Give the folder of the old version. See the top of this file.'); process.exit(2); }
const O = await load(oldDir), N = await load(root);

let seed = 1;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = (a) => a[Math.floor(rnd() * a.length)];

function history(h) {
  seed = 1000 + h * 77;
  const routine = O.routine.routineFromTemplate(pick(['full3', 'full3', 'ul4', 'ppl6'].filter((k) => { try { return !!O.routine.routineFromTemplate(k); } catch { return false; } })));
  const can = {};
  Object.values(routine.lifts).forEach((l) => {
    const w = l.bodyweight ? 0 : l.equipment === 'cable' ? 11 + 5.5 * Math.floor(rnd() * 12) : l.equipment === 'dumbbell' ? 10 + 5 * Math.floor(rnd() * 12) : 40 + 5 * Math.floor(rnd() * 30);
    if (rnd() < 0.3 && l.sets > 1) l.ramp = [{ w, r: l.repMin }];
    l.seed = { sets: Array.from({ length: l.sets }, () => ({ w, r: l.repMin })), bw: h % 7 ? 190 : null, date: '2026-01-01' };
    can[l.id] = (w + O.logic.offsetFor(l, 190)) * (1 + (l.repMin + 1) / 30);
  });
  const settings = { bodyweight: 190, ...(h % 2 ? { stacks: { cable: '11+5.5' } } : {}), ...(h % 5 === 0 ? { seasonWeeks: 4 } : {}) };
  const db = { settings, routine, events: [], meta: { setupDone: true, seasons: [], focus: {} }, sessions: [] };
  let date = '2026-01-02', ev = 0;
  for (let i = 0; i < 90; i++) {
    const A = O.logic.analyze(db, date), day = routine.days[i % routine.days.length], ts = Date.parse(`${date}T18:00:00Z`);
    const lifts = day.liftIds.map((id) => {
      const l = routine.lifts[id], P = A.perLift[id], t = P.target.sets, off = O.logic.offsetFor(l, 190);
      if (P.suggestion && rnd() < 0.5) db.events.push(rnd() < 0.7 ? { id: `e${ev++}`, type: 'stepback', liftId: id, ts: ts - 5, date, sets: P.suggestion.sets } : { id: `e${ev++}`, type: 'dismiss', liftId: id, ts: ts - 5, date });
      const now = can[id] * (1 + i * 0.001) * (0.95 + rnd() * 0.08), reps = (w) => Math.max(1, Math.floor(30 * (now / Math.max(1, w + off) - 1) + 1e-9));
      const work = t.map((s) => ({ w: s.w, r: Math.min(s.r + (rnd() < 0.1 ? 1 : 0), reps(s.w)), done: rnd() > 0.02 }));
      if (rnd() < 0.08 && work.length) { const w = work[0].w + l.increment * 2; work[0] = { w, r: reps(w), done: true }; }
      const skip = rnd() < 0.06 || !work.some((s) => s.done);
      return { liftId: id, name: l.name, status: skip ? 'skipped' : 'done', held: rnd() < 0.02, target: t, prescribed: l.sets, work: skip ? [] : work, ramp: (l.ramp || []).map(() => ({ w: t[0].w, r: t[0].r, done: true })), drop: [] };
    });
    db.sessions.push({ id: `h${h}-${i}`, date, startedAt: ts - 3.6e6, finishedAt: ts, dayId: day.id, dayName: day.name, bw: rnd() < 0.1 ? null : 190, tags: rnd() < 0.1 ? ['sleep'] : [], note: '', ...(i > 30 ? { cleanGate: true } : {}),
      effort: { clean: rnd() > 0.08, nearFailure: rnd() > 0.2, attempted: rnd() > 0.1 }, lifts });
    date = O.logic.addDays(date, 1 + Math.floor(rnd() * 3));
  }
  return db;
}

/** Everything a version says about the past. Left out: the next target, which is meant to change. */
function past(V, db, today) {
  const A = V.logic.analyze(db, today), lifts = Object.values(A.perLift);
  return {
    lifts: lifts.map((P) => ({ id: P.liftId, best: P.baseline, number: P.number, behind: P.behind, records: P.ch, suggestion: P.suggestion, timeline: P.timeline.map(({ lowered, ...t }) => t) })),
    sessions: A.sessionStats, seasons: A.seasons, slip: A.slip, career: V.career.career(A, today),
    results: A.seasons.map((_, index) => V.logic.seasonResults({ lifts, seasons: A.seasons, index, sessions: A.sessionStats, settings: A.settings })),
  };
}

const own = process.argv[3] ? [JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))] : [];
let bad = 0, sessions = 0, moved = 0, lifts = 0;
const all = own.length ? own : Array.from({ length: 60 }, (_, h) => history(h));
all.forEach((db, h) => {
  const was = JSON.stringify(db), today = O.logic.addDays(db.sessions.map((s) => s.date).sort().pop(), 1);
  const a = past(O, db, today), b = past(N, db, today);
  sessions += db.sessions.length;
  if (b.sessions.length !== db.sessions.length || JSON.stringify(db) !== was) { bad += 1; console.log(`FAIL history ${h}: sessions lost or records changed`); }
  for (const k of Object.keys(a)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) { bad += 1; console.log(`FAIL history ${h}: ${k} differs`); }
  const x = O.logic.analyze(db, today).perLift, y = N.logic.analyze(db, today).perLift;
  Object.keys(x).forEach((id) => { lifts += 1; if (JSON.stringify(x[id].target.sets) !== JSON.stringify(y[id].target.sets)) moved += 1; });
});
console.log(`${bad ? 'FAIL' : 'PASS'}: ${all.length} histories, ${sessions} sessions, ${bad} differences in the past. Next target changes for ${moved} of ${lifts} lifts.`);
process.exitCode = bad ? 1 : 0;
