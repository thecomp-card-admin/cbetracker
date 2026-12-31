// backup.js — reads a whole backup file before anything on this device is replaced, and counts what would go.
// Pure functions: no DOM, no storage. A file is refused when a part the app always writes is missing or damaged.
import { EQUIPMENT } from './logic.js';
import { equal } from './merge3.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const okId = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(x);   // ids end up in HTML attributes
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const numOrNone = (x) => x === null || x === undefined || isNum(x);
const okDate = (d) => { if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false; const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === d; };
const okSets = (a, min = 0) => Array.isArray(a) && a.length >= min && a.every((s) => isObj(s) && isNum(s.w) && isNum(s.r) && s.r > 0);
const okLogged = (a) => Array.isArray(a) && a.every((s) => isObj(s) && numOrNone(s.w) && numOrNone(s.r) && typeof s.done === 'boolean' && (!s.done || (isNum(s.w) && s.r > 0)));
const okPlan = (a) => Array.isArray(a) && a.every((s) => isObj(s) && numOrNone(s.w) && numOrNone(s.r));

function checkLift(l, k) {
  if (!isObj(l) || l.id !== k || !okId(k)) return 'its id is damaged';
  if (typeof l.name !== 'string' || !l.name) return 'its name is missing';
  if (!EQUIPMENT.includes(l.equipment)) return 'its equipment is missing';
  if (![l.sets, l.repMin, l.repMax, l.increment].every((x) => isNum(x) && x > 0)) return 'its sets, rep range or increment is missing';
  if (!okPlan(l.ramp) || !okPlan(l.drop)) return 'its ramp or drop sets are missing';
  if (l.seed && !(isObj(l.seed) && okSets(l.seed.sets) && numOrNone(l.seed.bw))) return 'its starting sets are damaged';
  if (l.hold && !(isObj(l.hold) && okSets(l.hold.sets, 1))) return 'its hold is damaged';
  return '';
}
function checkSession(s) {
  if (!isObj(s) || !okId(s.id)) return 'the id is missing';
  if (!okDate(s.date)) return 'the date is missing';
  if (!okId(s.dayId)) return 'the training day is missing';
  if (!isNum(s.finishedAt)) return 'the finish time is missing';
  if (!Array.isArray(s.lifts)) return 'the lifts are missing';
  if (!Array.isArray(s.tags) || !s.tags.every((t) => typeof t === 'string')) return 'the context tags are missing';
  if (!isObj(s.effort)) return 'the effort answers are missing';
  if (!numOrNone(s.bw) || !(s.note === undefined || typeof s.note === 'string') || !(s.dayName === undefined || typeof s.dayName === 'string')) return 'the bodyweight, note or day name is damaged';
  for (const e of s.lifts) {
    if (!isObj(e) || !okId(e.liftId)) return 'a lift has no id';
    if (e.status !== 'done' && e.status !== 'skipped') return `${e.liftId} doesn't say done or skipped`;
    if (!okLogged(e.work)) return `the sets of ${e.liftId} are missing or damaged`;
    if (!okPlan(e.target)) return `the target of ${e.liftId} is missing`;
    if (!numOrNone(e.prescribed) || !okPlan(e.ramp || []) || !okPlan(e.drop || [])) return `the ramp or drop sets of ${e.liftId} are damaged`;
  }
  return new Set(s.lifts.map((e) => e.liftId)).size === s.lifts.length ? '' : 'it has the same lift twice';
}
function checkDraft(d) {
  if (!isObj(d) || !okId(d.id) || !okId(d.dayId) || !okDate(d.date) || !isObj(d.lifts)) return false;
  return Object.keys(d.lifts).every((k) => okId(k) && isObj(d.lifts[k]) && Array.isArray(d.lifts[k].target) && ['work', 'ramp', 'drop'].every((p) => Array.isArray(d.lifts[k][p]) && d.lifts[k][p].every(isObj)));
}

/** { ok: true } or { ok: false, error: 'what is wrong, in words' }. Nothing is changed. */
export function checkBackup(d) {
  const no = (error) => ({ ok: false, error });
  try {
    if (!isObj(d) || d.app !== 'cbe-tracker') return no('That isn\'t a CBE backup.');
    if (d.schema !== undefined && d.schema !== 1) return no('That backup is from a newer CBE. Update the app first.');
    const parts = [['settings', isObj], ['routine', isObj], ['sessions', Array.isArray], ['events', Array.isArray], ['meta', isObj]].filter(([k, f]) => !f(d[k])).map(([k]) => k);
    if (parts.length) return no(`That backup is not complete: ${parts.join(', ')} ${parts.length === 1 ? 'is' : 'are'} missing.`);
    if (!d.meta.setupDone) return no('That backup is from before setup was finished, so there is nothing to restore.');
    const { days, lifts } = d.routine;
    if (!Array.isArray(days) || !days.length || !isObj(lifts)) return no('That backup is not complete: the training days or lifts are missing.');
    for (const x of days) if (!isObj(x) || !okId(x.id) || typeof x.name !== 'string' || !Array.isArray(x.liftIds) || !x.liftIds.every(okId)) return no('A training day in that backup is damaged.');
    if (new Set(days.map((x) => x.id)).size !== days.length) return no('That backup has the same training day twice.');
    for (const k of Object.keys(lifts)) { const e = checkLift(lifts[k], k); if (e) return no(`A lift in that backup is damaged (${(lifts[k] && lifts[k].name) || k}): ${e}.`); }
    for (let i = 0; i < d.sessions.length; i++) { const s = d.sessions[i], e = checkSession(s); if (e) return no(`Session ${i + 1} of ${d.sessions.length} in that backup is damaged${s && okDate(s.date) ? ` (${s.date})` : ''}: ${e}.`); }
    // Before 2.6 a double tap on Save put the same workout in an export twice: it is one workout, so one is kept.
    const one = new Map();
    for (const s of d.sessions) { const t = one.get(s.id); if (t && !equal({ ...t, finishedAt: 0 }, { ...s, finishedAt: 0 })) return no(`That backup has the session of ${s.date} twice, with different sets. Close CBE where you made it, open it again and export a new one.`); if (!t) one.set(s.id, s); }
    if (one.size !== d.sessions.length) d.sessions = [...one.values()];
    for (const e of d.events) {
      if (!isObj(e) || !okId(e.liftId) || !['stepback', 'dismiss', 'rebase'].includes(e.type) || !isNum(e.ts) || !(e.date === undefined || okDate(e.date)) || !(e.id === undefined || okId(e.id))) return no('A plan change (step back, dismissal or new baseline) in that backup is damaged.');
      if (e.type !== 'dismiss' && !okSets(e.sets, 1)) return no('A plan change in that backup has no sets.');
    }
    const S = d.settings, bad = ['bodyweight', 'seasonWeeks', 'numberWindow', 'behindAfter', 'effortSlipPoints', 'effortGate', 'restSec', 'barWeight'].find((k) => !numOrNone(S[k]));
    if (bad || (S.seasonWeeks !== undefined && !(S.seasonWeeks >= 1)) || (S.plates !== undefined && !Array.isArray(S.plates)) || (S.stacks !== undefined && S.stacks !== null && !isObj(S.stacks))) return no('The settings in that backup are damaged.');
    const m = d.meta;
    if ((m.focus !== undefined && !(isObj(m.focus) && Object.values(m.focus).every((f) => Array.isArray(f) && f.every(okId))))
      || (m.seasons !== undefined && !(Array.isArray(m.seasons) && m.seasons.every((s) => isObj(s) && okDate(s.start) && s.weeks >= 1)))
      || (m.seasonsSeen !== undefined && !(Array.isArray(m.seasonsSeen) && m.seasonsSeen.every(isNum)))
      || (m.lastReviewAt && !okDate(m.lastReviewAt)) || (m.lastExportAt && !okDate(m.lastExportAt))) return no('The season and review notes in that backup are damaged.');
    if (d.draft && !checkDraft(d.draft)) return no('The unfinished workout in that backup is damaged.');
    return { ok: true };
  } catch { return no('That backup could not be read.'); }
}

const eventKey = (e) => e.id || `${e.type}-${e.liftId}-${e.ts}`;
const diff = (now, file, id) => {
  const f = new Map(file.map((x) => [id(x), x])); let less = 0, other = 0;
  now.forEach((x) => { const y = f.get(id(x)); if (!y) less += 1; else if (!equal(x, y)) other += 1; });
  return { less, other };
};
/** What is here now and would go or change if this (checked) file replaced it. Only lifts you set up count. */
export function wouldGo(now, file) {
  const lifts = (r) => Object.values((r && r.lifts) || {}).filter((l) => l && l.seed);
  const set = !!(now.meta && now.meta.setupDone);
  return {
    sessions: diff(set ? now.sessions || [] : [], file.sessions, (s) => s.id),
    lifts: diff(set ? lifts(now.routine) : [], Object.values(file.routine.lifts), (l) => l.id),
    events: diff(set ? now.events || [] : [], file.events, eventKey),
  };
}
