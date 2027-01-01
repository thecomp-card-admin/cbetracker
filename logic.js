// logic.js — CBE progression + measurement logic.
// Pure functions only: no DOM, no storage, no clock. Dates are 'YYYY-MM-DD' strings
// passed in by the caller. Runs unchanged in the browser and in Node (ES module).

export const EPS = 1e-9;

// ---------------------------------------------------------------- constants

export const EQUIPMENT = ['barbell', 'plate', 'machine', 'cable', 'dumbbell', 'bodyweight'];
export const EQUIPMENT_LABEL = {
  barbell: 'Barbell', plate: 'Plate-loaded', machine: 'Machine', cable: 'Cable',
  dumbbell: 'Dumbbell', bodyweight: 'Bodyweight',
};

export const TAGS = ['sick', 'injured', 'sleep', 'stress', 'energy', 'time'];
export const TAG_LABEL = {
  sick: 'Sick', injured: 'Injured/tweaked', sleep: 'Poor sleep',
  stress: 'High stress', energy: 'Low energy', time: 'Short on time',
};

// User-editable defaults (settings screen) plus fixed rule constants.
export const DEFAULT_SETTINGS = {
  seasonWeeks: 8,        // season length
  numberWindow: 6,       // lift scores averaged into "the number"
  behindAfter: 2,        // sessions in a row below the number
  effortSlipPoints: 20,  // effort points below norm that count as slipping
  effortGate: 2 / 3,     // season effort average needed for an overall CBE
  // fixed rule constants
  behindWarmup: 3,       // Behind counts from a lift's 4th real session
  slipWarmup: 6,         // effort slipping starts after 6 sessions
  slipRecent: 3,         // sessions in the "recent" effort window
  slipNormMax: 12,       // max sessions in the effort norm
  moveUpReps: 6,         // a set that just moved up a weight targets 6+
  missesForBackOff: 2,   // missed targets in a row before a lift backs off by itself (sessions saved from v2.7)
  backOffMin: 5,         // a back-off is 5 to 10% lighter, at least one real step
  backOffMax: 10,
  lightestHits: 3,       // at the lightest weight a lowered target has to be hit this often before it asks for more
  bigStepPct: 10,        // a jump over 10% waits for the reps
  bigStepReps: 5,        // ... or for this many reps past the top of the range
  missesForStepBack: 3,  // sessions saved before v2.7: missed targets in a row before a step-back suggestion
  stepBackPct: 10,       // ~10% lighter
  cbePct: 1,             // +1% = Career Best Effort
  reviewDays: 14,        // team review cadence
  backupDays: 14,        // backup reminder age
  cleanGate: true,       // a session marked not clean (reps/ROM) can't raise a best (sessions saved from v2.2)
};

/** Written on every session saved from v2.7, and on each lift in it. Older sessions have none and keep the rules they were lifted under. */
export const RULES = 27;
export const isMarked = (x) => !!x && Number(x.rules) >= RULES;

export function family(equipment) {
  return equipment === 'plate' || equipment === 'machine' || equipment === 'barbell' ? 'together' : 'single';
}

export function equipmentDefaults(equipment) {
  switch (equipment) {
    case 'barbell': return { repMin: 8, repMax: 10, increment: 5 }; // total weight on the bar
    case 'plate': return { repMin: 10, repMax: 10, increment: 2.5 };
    case 'machine': return { repMin: 10, repMax: 12, increment: 5 };
    case 'dumbbell': return { repMin: 10, repMax: 12, increment: 5 };
    case 'cable': return { repMin: 10, repMax: 15, increment: 5 };
    case 'bodyweight': return { repMin: 10, repMax: 15, increment: 5 };
    default: return { repMin: 10, repMax: 12, increment: 5 };
  }
}

// ---------------------------------------------------------------- small helpers

export const rw = (x) => Math.round(x * 100) / 100; // weight rounding (no float drift)
export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const epley = (load, reps) => load * (1 + reps / 30);
export const isDone = (s) => !!s && s.done !== false && Number(s.r) > 0 && s.w !== null && s.w !== undefined && s.w !== '';
const clone = (sets) => sets.map((s) => ({ w: Number(s.w), r: Number(s.r) }));

/** Sort sets heaviest first (then most reps). */
export function heavyFirst(sets) {
  return clone(sets).sort((a, b) => (b.w - a.w) || (b.r - a.r));
}

/** Load used for scoring: logged weight + base (machine base or bodyweight). */
export function offsetFor(lift, bw) {
  if (lift.bodyweight) return Number(bw) || 0;
  return Number(lift.base) || 0;
}

/**
 * Bodyweight to score a day's bodyweight lifts with: the one saved with that session, else the last one known before
 * that day, else the first one known after it. A blank bodyweight is not a bodyweight of 0.
 */
export function bodyweights(state) {
  const pts = [];
  Object.values(state.routine.lifts).forEach((l) => { if (l.seed && Number(l.seed.bw) > 0) pts.push({ date: l.seed.date || '', bw: Number(l.seed.bw) }); });
  (state.sessions || []).forEach((s) => { if (Number(s.bw) > 0) pts.push({ date: s.date, bw: Number(s.bw) }); });
  pts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const now = Number(state.settings && state.settings.bodyweight) || null;
  return (date, own) => {
    if (Number(own) > 0) return Number(own);
    let last = null;
    for (const p of pts) { if (p.date > date) break; last = p.bw; }
    return last ?? (pts.length ? pts[0].bw : now);
  };
}

// ---------------------------------------------------------------- dates

function toUTC(d) { const [y, m, day] = d.split('-').map(Number); return Date.UTC(y, m - 1, day); }
function fromUTC(ms) { return new Date(ms).toISOString().slice(0, 10); }
export function addDays(d, n) { return fromUTC(toUTC(d) + n * 86400000); }
export function daysBetween(a, b) { return Math.round((toUTC(b) - toUTC(a)) / 86400000); }
export function monthKey(d) { return d.slice(0, 7); }
export function addMonths(key, n) {
  let [y, m] = key.split('-').map(Number);
  m += n;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- lift score

/**
 * Lift score = average Epley estimate over max(prescribed, sets done).
 * A prescribed set that wasn't done counts as 0. Working sets only.
 */
export function liftScore(workSets, prescribed, offset = 0) {
  const done = (workSets || []).filter(isDone);
  const denom = Math.max(prescribed || 0, done.length);
  if (!denom) return 0;
  const sum = done.reduce((a, s) => a + epley(Number(s.w) + offset, Number(s.r)), 0);
  return sum / denom;
}

/** Heaviest working weight and best Epley (est. 1RM) among done sets. */
export function heaviestSet(workSets) {
  const d = (workSets || []).filter(isDone);
  return d.length ? Math.max(...d.map((s) => Number(s.w))) : null;
}
export function bestE1rm(workSets, offset = 0) {
  const d = (workSets || []).filter(isDone);
  return d.length ? Math.max(...d.map((s) => epley(Number(s.w) + offset, Number(s.r)))) : null;
}

// ---------------------------------------------------------------- weight stacks

/**
 * Weights a lift can actually be set to (cable stacks, dumbbell racks, selectorized machines).
 * Spec: comma-separated weights and/or "start+step" runs, e.g. "11+5.5" → 11, 16.5, 22, 27.5 …
 * or "2.5, 5, 7.5, 10+5". A run gives 60 steps. Returns sorted unique weights, or null (no stack: use the increment).
 */
export function parseStack(spec) {
  if (spec === null || spec === undefined) return null;
  const out = [];
  for (const raw of String(spec).split(/[,;\n]+/)) {
    const tok = raw.replace(/\s+/g, '');
    if (!tok) continue;
    const run = tok.match(/^(\d*\.?\d+)\+(\d*\.?\d+)$/);
    if (run) {
      const a = Number(run[1]), d = Number(run[2]);
      if (!(d > 0)) return null;
      for (let i = 0; i < 60; i++) out.push(rw(a + i * d));
      continue;
    }
    if (!/^\d*\.?\d+$/.test(tok)) return null;
    out.push(rw(Number(tok)));
  }
  const u = [...new Set(out)].filter((x) => x >= 0).sort((a, b) => a - b);
  return u.length >= 2 ? u : null;
}

/** The stack for a lift: its own, else the gym default for its equipment (Settings). Plate/barbell/bodyweight: none. */
export function stackFor(lift, settings) {
  if (!lift || lift.equipment === 'plate' || lift.equipment === 'barbell' || lift.equipment === 'bodyweight') return null;
  const own = parseStack(lift.stack);
  if (own) return own;
  const g = settings && settings.stacks ? settings.stacks[lift.equipment] : null;
  return parseStack(g);
}

/** Nearest real weight at or below w (or the lightest one if w is below the stack). */
export function snapWeight(w, stack) {
  if (!stack) return w;
  let best = stack[0];
  for (const x of stack) if (x <= w + EPS) best = x;
  return best;
}

/** Sets with every weight the equipment doesn't have moved to the nearest real one below. No stack: as they are. */
export function realSets(sets, stack) {
  if (!stack) return sets;
  return (sets || []).map((s) => (stack.some((x) => Math.abs(x - s.w) < EPS) ? s : { ...s, w: snapWeight(s.w, stack) }));
}

/**
 * One weight step up (dir = 1) or down (dir = -1).
 * With a stack: the next real weight. Without: ± increment. Returns null if there is no such weight.
 */
export function stepWeight(w, lift, settings, dir = 1) {
  const stack = stackFor(lift, settings);
  w = Number(w) || 0;
  if (!stack) {
    const n = rw(w + dir * (Number(lift.increment) || 5));
    return n < -EPS ? null : n;
  }
  if (dir > 0) { const n = stack.find((x) => x > w + EPS); return n === undefined ? null : n; }
  const below = stack.filter((x) => x < w - EPS);
  return below.length ? below[below.length - 1] : null;
}

/**
 * Load-first move-up check (research 2026-12-18): once your sets predict at least `reps + 1` reps at the
 * next real weight (Epley), move the weight instead of chasing more reps. Needs every set at the bottom of the
 * rep range. Skipped for bodyweight lifts (the load depends on bodyweight, which targets don't know).
 */
export function readyToMove(sets, nextW, lift, reps) {
  if (nextW === null || lift.bodyweight || lift.equipment === 'bodyweight' || !sets.length) return false;
  const base = Number(lift.base) || 0;
  if (sets.some((s) => s.r < lift.repMin)) return false;
  const need = epley(nextW + base, reps + 1);
  return sets.every((s) => epley(s.w + base, s.r) >= need - EPS);
}

// ---------------------------------------------------------------- progression

function furthestBelow(sets, repMax) {
  let idx = 0, gap = -Infinity;
  sets.forEach((s, i) => { const g = repMax - s.r; if (g > gap + EPS) { gap = g; idx = i; } });
  return idx;
}

/** Make a baseline exactly `n` sets, heaviest first. */
export function normalizeSets(sets, n) {
  let s = heavyFirst(sets);
  if (s.length > n) s = s.slice(0, n);
  while (s.length < n && s.length) s.push({ ...s[s.length - 1] });
  return s;
}

/** More than 10% up. Bodyweight lifts and lifts with a base weight never count as one: what they really load is a guess. */
function isBigStep(w, nw, lift, settings) {
  if (lift.bodyweight || lift.equipment === 'bodyweight' || Number(lift.base) > 0) return false;
  return nw > w * (1 + settings.bigStepPct / 100) + EPS;
}

/**
 * May a set go to the next weight `nw`? A jump of 10% or less: yes. A bigger one (light dumbbells, low cable pins) waits
 * until the set's reps predict `reps` at the new weight, or until it is 5 reps past the top of its range.
 */
export function bigStepOk(set, nw, lift, settings, reps) {
  return !isBigStep(set.w, nw, lift, settings) || set.r >= lift.repMax + settings.bigStepReps || epley(set.w, set.r) >= epley(nw, reps) - EPS;
}

/**
 * Today's target = one step above the baseline (best at current weight). Every set keeps its own weight.
 * lift: { equipment, sets, repMin, repMax, increment }
 * stay: true = reps may go up, no weight does (afterMiss).
 * old: true for a session saved before v2.7: what its best asked for then (kind 'catchup' only exists there).
 * cuts: weights where a back-off took reps off (replayLift). At the lightest one of all the climb goes on from there, also under 6.
 * Returns { sets: [{w,r}] (heaviest first), kind: 'rep'|'moveup'|'catchup' }.
 */
export function computeTarget(baseline, lift, settings = DEFAULT_SETTINGS, { stay = false, old = false, cuts = [] } = {}) {
  const n = lift.sets;
  const { repMin, repMax } = lift;
  const stack = stackFor(lift, settings);
  const up = (w) => stepWeight(w, lift, settings, 1);
  const floor = Math.min(settings.moveUpReps, repMin);
  // Never prescribe a weight the equipment can't be set to.
  let sets = normalizeSets(baseline, n).map((s) => ({ w: stack ? snapWeight(s.w, stack) : s.w, r: s.r }));
  if (!sets.length) return { sets: [], kind: 'none' };
  let kind = 'rep';
  const atTop = sets.every((s) => s.r >= repMax);
  const rep = (i) => { sets = sets.map((s, j) => (j === i ? { w: s.w, r: s.r + 1 } : s)); };
  const may = (s, nw, reps) => old || bigStepOk(s, nw, lift, settings, reps);
  if (family(lift.equipment) === 'together') {
    // Plate-loaded, machines, barbells: all sets go up together, each from its own weight.
    const W = Math.max(...sets.map((s) => s.w)), mixed = sets.some((s) => s.w < W - EPS);
    const next = sets.map((s) => up(s.w));
    // A big jump lands on 6 reps (or the bottom of the range if that is lower), a normal one on the bottom of the range.
    const land = (s, nw) => (!isBigStep(s.w, nw, lift, settings) || readyToMove([s], nw, lift, repMin) ? repMin : floor);
    const waits = sets.findIndex((s, i) => next[i] !== null && !may(s, next[i], settings.moveUpReps));
    if (old && mixed) {
      sets = sets.map((s) => (s.w < W - EPS ? { w: W, r: repMin } : s));
      kind = 'catchup';
    } else if (!stay && next.every((w) => w !== null) && waits < 0 && (atTop || (!mixed && readyToMove(sets, next[0], lift, repMin)))) {
      sets = sets.map((s, i) => ({ w: next[i], r: old ? repMin : land(s, next[i]) }));
      kind = 'moveup';
    } else rep(atTop && waits >= 0 ? waits : furthestBelow(sets, repMax)); // at the top, the next rep goes to the set that holds the jump up
  } else {
    // Cables, dumbbells, bodyweight: one set (the lightest) moves up a weight at a time.
    const minW = Math.min(...sets.map((s) => s.w));
    const i = sets.findIndex((s) => s.w <= minW + EPS);
    const Wn = up(minW);
    const waits = Wn !== null && !may(sets[i], Wn, settings.moveUpReps);
    const move = !stay && Wn !== null && !waits && (atTop
      || (sets.every((s) => s.r >= repMin) && readyToMove([sets[i]], Wn, lift, settings.moveUpReps)));
    if (move) {
      sets = sets.map((s, j) => (j === i ? { w: Wn, r: settings.moveUpReps } : s));
      kind = 'moveup';
    } else rep(atTop && waits ? i : furthestBelow(sets, repMax));
  }
  const lowest = (w) => cuts.some((c) => Math.abs(c.w - w) < EPS) && stepWeight(w, lift, settings, -1) === null;
  sets = sets.map((s) => ({ w: s.w, r: lowest(s.w) ? s.r : Math.max(s.r, floor) }));
  return { sets: heavyFirst(sets), kind };
}

/**
 * The target after one miss: the same one again. If what you lifted instead became your new best, one step above that,
 * but no set goes to a weight above both the one you missed and the one you lifted.
 */
function afterMiss(miss, baseline, lift, settings, cuts) {
  const next = computeTarget(baseline, lift, settings, { cuts }), t = heavyFirst(miss.target), d = heavyFirst((miss.work || []).filter(isDone));
  const top = (i) => Math.max(t[i] ? t[i].w : -1, d[i] ? d[i].w : -1);
  return next.sets.some((s, i) => s.w > top(i) + EPS) ? computeTarget(baseline, lift, settings, { stay: true, cuts }) : next;
}

/**
 * Warm-up sets that are really working sets: done at the weight of a target set or more, for its reps or more.
 * They stay warm-ups in the record; from v2.7 the math reads them as extra working sets.
 */
export function countedRamp(ramp, target) {
  return (ramp || []).filter((s) => isDone(s) && s.w !== null && s.w !== ''
    && (target || []).some((t) => Number(s.w) >= t.w - EPS && Number(s.r) >= t.r));
}

/**
 * Two missed sessions in a row: the sets that missed both times go 5 to 10% lighter, at least one real step
 * (if no set missed twice, the ones that missed last time do). How far depends on what you did in those two sessions.
 * misses: the two sessions, oldest first: [{ target, work, offset }]. A target set you did is never lowered, whatever else you left out,
 * and neither is one you didn't try. So there can be nothing to lower: drops is empty then.
 * Three exceptions. A set never goes below a weight that it, or a set done after it, was lifted at for all the reps asked of it in one of
 * those sessions, once: kept = [{ w }], the weights where that already held a set up.
 * Where the next weight down is more than 10% lighter, the reps go down first, once: cut = [{ w, r }], the weights where they already did and the reps asked then.
 * And where nothing lighter exists, only the reps go down.
 * Returns { sets, drops: [{ from: {w,r}, to: {w,r} }], held: [{ w, r }] }. held: the targets that went less far down than the normal 5 to 10% because of a weight you did.
 */
export function backOff(misses, lift, settings = DEFAULT_SETTINGS, cut = [], kept = []) {
  const inOrder = (work) => (work || []).filter(isDone).map((s, n) => ({ w: Number(s.w), r: Number(s.r), n })); // n: when it was done
  const M = misses.map((m) => { const done = inOrder(m.work); return { ...pairTries(heavyFirst(m.target), done.slice().sort((a, b) => b.w - a.w || b.r - a.r), m.offset || 0), done, o: m.offset || 0 }; });
  const last = M[M.length - 1], o = last.o;
  const short = (m, i) => !!m.t[i] && !m.hit[i];
  // The target can change between the two: a set that missed goes with one that missed at the same weight before (itself, if it can), else with the one in the same place.
  for (const m of M.slice(0, -1)) {
    const left = m.t.map((_, i) => i).filter((i) => short(m, i)), to = last.t.map(() => -1);
    for (const [same, place] of [[true, true], [true, false], [false, true]]) last.t.forEach((t, i) => {
      const k = to[i] < 0 && short(last, i) ? left.findIndex((j) => (!same || Math.abs(m.t[j].w - t.w) < EPS) && (!place || j === i)) : -1;
      if (k >= 0) [to[i]] = left.splice(k, 1);
    });
    m.twice = to.map((j) => j >= 0);
    m.d = to.map((j, i) => m.d[j >= 0 ? j : i]);
  }
  const twice = last.t.map((_, i) => M.every((m) => (m === last ? short(m, i) : m.twice[i])));
  // A set with nothing logged wasn't too heavy: it only goes down if it was tried in one of the two.
  const missed = twice.some(Boolean) ? twice.map((x, i) => x && M.some((m) => !!m.d[i])) : last.t.map((_, i) => short(last, i) && !!last.d[i]);
  const drops = [], held = [];
  const sets = last.t.map((t, i) => {
    if (!missed[i]) return { w: t.w, r: t.r };
    const load = t.w + o, lo = load * (1 - settings.backOffMax / 100), hi = load * (1 - settings.backOffMin / 100);
    const est = Math.max(0, ...M.map((m) => (m.d[i] ? epley(m.d[i].w + m.o, m.d[i].r) : 0))); // 0: nothing logged for this set
    const want = est > 0 ? Math.min(hi, Math.max(lo, est / (1 + lift.repMin / 30))) : hi;
    const one = stepWeight(t.w, lift, settings, -1), low = Math.min(settings.moveUpReps, lift.repMin);
    const repsAt = (w) => (est > 0 && w + o > 0 ? Math.floor(30 * (est / (w + o) - 1) + 1e-6) : lift.repMin);
    // The most reps logged at this weight, 0 if it wasn't tried: never an estimate.
    const fewer = Math.min(t.r - 1, Math.max(0, ...M.map((m) => (m.d[i] && Math.abs(m.d[i].w - t.w) < EPS ? m.d[i].r : 0))));
    // The heaviest lighter weight done for all the reps asked here: by this set itself, and by it or any set after it (that one counts once per weight).
    const best = (sets) => heavyFirst(sets.filter((d) => d && d.w < t.w - EPS && d.r >= t.r))[0];
    const own = best(M.map((m) => m.d[i])), did = kept.some((k) => Math.abs(k.w - t.w) < EPS) ? null : best(M.flatMap((m) => (m.d[i] ? m.done.filter((s) => s.n >= m.d[i].n) : [])));
    let to;
    if (one !== null && one + o < lo - EPS && fewer >= low && !cut.some((c) => Math.abs(c.w - t.w) < EPS)) to = { w: t.w, r: fewer };
    else if (one === null) to = { w: t.w, r: fewer > 0 ? fewer : Math.max(1, Math.floor(t.r * (1 - settings.backOffMax / 100))) }; // nothing lighter: the reps you did
    else {
      let w = null;
      for (let x = one; x !== null && x + o >= lo - EPS; x = stepWeight(x, lift, settings, -1)) {
        if (x + o <= hi + EPS && (w === null || Math.abs(x + o - want) < Math.abs(w + o - want) - EPS)) w = x;
      }
      let same = own; // the set whose reps are asked if it comes out at that weight
      const big = w === null; // no real weight 5 to 10% down: one step, however big
      if (big) w = one;
      if (did && w < did.w - EPS) {
        held.push({ w: t.w, r: t.r }); same = did;
        w = one;
        for (let x = one; x !== null && x >= did.w - EPS; x = stepWeight(x, lift, settings, -1)) w = x; // the lightest real weight that isn't below it
      }
      to = same && Math.abs(w - same.w) < EPS ? { w, r: Math.min(same.r, Math.max(lift.repMax, t.r)) }
        : { w, r: Math.max(low, Math.min(repsAt(w), big && w + o < lo ? lift.repMax + settings.bigStepReps : lift.repMin)) };
    }
    drops.push({ from: { w: t.w, r: t.r }, to });
    return to;
  });
  return { sets: heavyFirst(sets), drops, held };
}

/** Pair each target set with its own done set (heavier counts if its Epley is at least as high). owner[j] = the target set that done set j stands for, or -1. */
function matchSets(t, d, offset, sameWeight = false) {
  const ok = (ls, ts) => ls.w >= ts.w - EPS && (!sameWeight || ls.w <= ts.w + EPS) && epley(ls.w + offset, ls.r) >= epley(ts.w + offset, ts.r) - EPS;
  const owner = new Array(d.length).fill(-1);
  // When the set is taken, see if its owner can move to another one.
  const place = (i, seen) => {
    for (let j = 0; j < d.length; j++) {
      if (seen[j] || !ok(d[j], t[i])) continue;
      seen[j] = true;
      if (owner[j] < 0 || place(owner[j], seen)) { owner[j] = i; return true; }
    }
    return false;
  };
  t.forEach((_, i) => place(i, []));
  return owner;
}

/**
 * Which set was the try at which target set, for a session that missed. Own weight first (done, then tried), so a failed
 * heavy set never passes for a lighter one; then a heavier set that is enough; what is left goes heaviest to heaviest.
 * Returns { t, d, hit }: d[i] = the set for t[i] or null, hit[i] = it was enough.
 */
function pairTries(t, done, offset) {
  const d = t.map(() => null), hit = t.map(() => false), free = done.slice().reverse(); // lightest first
  const take = (i, s, ok) => { d[i] = s; hit[i] = ok; free.splice(free.indexOf(s), 1); };
  const match = (near) => {
    const open = t.map((_, i) => i).filter((i) => !d[i]), sets = free.slice();
    matchSets(open.map((i) => t[i]), sets, offset, near).forEach((k, j) => { if (k >= 0) take(open[k], sets[j], true); });
  };
  const rest = (near) => t.forEach((x, i) => {
    const s = d[i] ? null : free.slice().reverse().find((y) => !near || Math.abs(y.w - x.w) < EPS);
    if (s) take(i, s, false);
  });
  match(true); rest(true); match(false); rest(false);
  return { t, d, hit };
}

/** True if every target set is matched by a distinct done set. */
export function evaluateTarget(targetSets, workSets, offset = 0) {
  const t = heavyFirst(targetSets || []);
  const d = heavyFirst((workSets || []).filter(isDone));
  if (d.length < t.length) return { hit: false };
  const owner = matchSets(t, d, offset), sets = d.filter((_, j) => owner[j] >= 0);
  return sets.length === t.length ? { hit: true, sets } : { hit: false };
}

/**
 * Best holds: the log becomes the new baseline only if it matches or beats the
 * baseline's lift score (including a heavier weight you chose). Otherwise keep it.
 */
export function updateBaseline(baseline, workSets, prescribed, offset = 0) {
  const done = (workSets || []).filter(isDone);
  if (done.length < prescribed) return { baseline, updated: false };
  const best = clone(done)
    .sort((a, b) => epley(b.w + offset, b.r) - epley(a.w + offset, a.r))
    .slice(0, prescribed);
  const cand = heavyFirst(best);
  if (liftScore(cand, prescribed, offset) >= liftScore(baseline, prescribed, offset) - EPS) {
    return { baseline: cand, updated: true };
  }
  return { baseline, updated: false };
}

/**
 * A target you hit is your new best, also when it scores a little lower than the old one: 205 × 8 scores under 200 × 10,
 * and without this the same target came back forever. Only for the target your best asks for, or a real step up from it
 * (each set heavier, or the same weight for at least as many reps): an old target, say from a phone that was offline,
 * never pulls a newer best down.
 */
export function bestAfter(baseline, work, prescribed, offset, target, lift, settings = DEFAULT_SETTINGS, old = false) {
  const u = updateBaseline(baseline, work, prescribed, offset);
  if (u.updated || !(target || []).length) return u.baseline;
  const e = evaluateTarget(target, work, offset);
  const b = heavyFirst(baseline), stepUp = e.hit && e.sets.length === b.length && e.sets.every((s, i) => s.w > b[i].w + EPS || (Math.abs(s.w - b[i].w) < EPS && s.r >= b[i].r));
  if (!e.hit || !(stepUp || fmtSets(heavyFirst(target)) === fmtSets(computeTarget(baseline, lift, settings, { old }).sets))) return baseline;
  return e.sets;
}

/**
 * A set "just moved up to a new weight" if any done working set is heavier than the set in the
 * same rank last time (previous logged session of this lift, or the seed). Only that first
 * session at the new weight is exempt from Behind; staying stuck there counts.
 */
export function isMoveUp(previous, workSets) {
  const b = heavyFirst((previous || []).filter(isDone));
  const d = heavyFirst((workSets || []).filter(isDone));
  for (let i = 0; i < Math.min(b.length, d.length); i++) if (d[i].w > b[i].w + EPS) return true;
  return false;
}

/**
 * Step back after 3 misses, offered for sessions saved before v2.7 (from then on a lift backs off by itself: backOff).
 *  - plate/machine: every set ~10% lighter (whole increments, at least one), same reps.
 *  - cable/DB/bodyweight: the heaviest set drops one weight, same reps.
 *  - nothing lighter possible: ~10% fewer reps on every set.
 */
export function stepBack(baseline, lift, settings = DEFAULT_SETTINGS) {
  const stack = stackFor(lift, settings);
  const sets = heavyFirst(baseline).map((s) => ({ w: stack ? snapWeight(s.w, stack) : s.w, r: s.r }));
  const inc = Number(lift.increment);
  const fewerReps = () => ({
    sets: sets.map((s) => ({ w: s.w, r: Math.max(1, Math.floor(s.r * (1 - settings.stepBackPct / 100))) })),
    kind: 'fewer-reps',
  });
  if (family(lift.equipment) === 'together') {
    const W = Math.max(...sets.map((s) => s.w));
    if (W <= 0) return fewerReps();
    if (stack) {
      // ~10% lighter on real weights, at least one step down.
      const one = stepWeight(W, lift, settings, -1);
      if (one === null) return fewerReps();
      const goal = W * (1 - settings.stepBackPct / 100);
      const nw = Math.min(one, snapWeight(goal, stack));
      return { sets: heavyFirst(sets.map((s) => ({ w: Math.min(s.w, nw), r: s.r }))), kind: 'lighter' };
    }
    const k = Math.max(1, Math.round((settings.stepBackPct / 100) * W / inc));
    const out = sets.map((s) => ({ w: rw(s.w - k * inc), r: s.r }));
    if (out.some((s) => s.w < -EPS)) return fewerReps();
    return { sets: heavyFirst(out), kind: 'lighter' };
  }
  const maxW = Math.max(...sets.map((s) => s.w));
  let idx = -1;
  sets.forEach((s, i) => { if (Math.abs(s.w - maxW) < EPS) idx = i; }); // last of the heaviest group
  const nw = stepWeight(sets[idx].w, lift, settings, -1);
  if (nw === null) return fewerReps();
  const out = sets.map((s, i) => (i === idx ? { w: nw, r: s.r } : s));
  return { sets: heavyFirst(out), kind: 'set-down' };
}

// ---------------------------------------------------------------- career highs

/** Career-high state: heaviest working set with 6+ reps, and best total reps at each weight. */
export function chInit(seedSets) {
  const st = { heaviest: -Infinity, repsAt: {} };
  return chSession(st, seedSets || []).next;
}

const wKey = (w) => String(rw(Number(w)));

/**
 * Walk a session's done working sets in logged order. Returns per-set flags and events.
 * - heaviest: a heavier working set than ever, with 6+ reps
 * - reps: more total working reps at a weight than ever (only at weights used before)
 */
export function chSession(state, workSets, settings = DEFAULT_SETTINGS) {
  let heaviest = state.heaviest;
  const totals = {};
  const flags = [];
  const events = [];
  const repsFlagged = {};
  (workSets || []).forEach((s, i) => {
    if (!isDone(s)) { flags.push(null); return; }
    const w = Number(s.w), r = Number(s.r);
    let flag = null;
    if (r >= settings.moveUpReps && w > heaviest + EPS) {
      heaviest = w;
      flag = 'heaviest';
      events.push({ type: 'heaviest', w, r, set: i });
    }
    const k = wKey(w);
    totals[k] = (totals[k] || 0) + r;
    const prior = state.repsAt[k] || 0;
    if (prior > 0 && totals[k] > prior && !repsFlagged[k]) {
      repsFlagged[k] = true;
      flag = flag || 'reps';
      events.push({ type: 'reps', w, total: totals[k], prior, set: i });
    }
    flags.push(flag);
  });
  // final totals may exceed the flagged total; report the session's final count
  events.forEach((e) => { if (e.type === 'reps') e.total = totals[wKey(e.w)]; });
  const repsAt = { ...state.repsAt };
  Object.entries(totals).forEach(([k, v]) => { if (v > (repsAt[k] || 0)) repsAt[k] = v; });
  return { flags, events, next: { heaviest, repsAt } };
}

// ---------------------------------------------------------------- number, rating, effort, flags

export function numberOf(scores, window) {
  return mean(scores.slice(-window));
}

/** 1000 × mean(lift score ÷ number before this session). */
export function sessionRating(pairs) {
  const v = (pairs || []).filter((p) => p.number > 0 && p.score !== null && p.score !== undefined);
  if (!v.length) return null;
  return 1000 * mean(v.map((p) => p.score / p.number));
}

/** Effort = yeses ÷ 3 (0..1). */
export function effortValue(e) {
  if (!e) return null;
  return [e.clean, e.nearFailure, e.attempted].filter(Boolean).length / 3;
}

/**
 * Behind: score below the number on `behindAfter` sessions of the lift in a row.
 * Clears at the next session at or above the number. Move-up sessions never count
 * toward it (they can still clear it). Starts after `behindWarmup` real sessions.
 * A session on a target CBE lowered itself never counts either, and turns Behind off: the back-off already answers it.
 * entries: [{score, number, moveUp, lowered}] chronological.
 */
export function behindSeries(entries, settings = DEFAULT_SETTINGS) {
  let streak = 0, behind = false;
  return entries.map((e, idx) => {
    if (idx < settings.behindWarmup) return { behind: false, counted: false, streak: 0 };
    if (e.lowered) { streak = 0; behind = false; return { behind, counted: false, streak }; }
    const below = e.score < e.number - EPS;
    if (e.moveUp) {
      if (!below) { streak = 0; behind = false; }
      return { behind, counted: false, streak };
    }
    if (below) { streak += 1; if (streak >= settings.behindAfter) behind = true; }
    else { streak = 0; behind = false; }
    return { behind, counted: true, streak };
  });
}

/**
 * Effort slipping: last 3 sessions average >= 20 points below the norm
 * (mean of up to 12 sessions before those 3). Starts after 6 sessions.
 */
export function effortSlip(efforts, settings = DEFAULT_SETTINGS) {
  const vals = efforts.filter((x) => x !== null && x !== undefined);
  const n = vals.length;
  if (n <= settings.slipWarmup) return { active: false, slipping: false, recent: null, norm: null, drop: null };
  const recent = vals.slice(-settings.slipRecent);
  const before = vals.slice(0, n - settings.slipRecent).slice(-settings.slipNormMax);
  const r = mean(recent) * 100, nm = mean(before) * 100;
  const drop = nm - r;
  return { active: true, slipping: drop >= settings.effortSlipPoints - EPS, recent: r, norm: nm, drop };
}

// ---------------------------------------------------------------- replay one lift

/**
 * Replays a lift's history to derive everything about it.
 * lift: { id, equipment, sets, repMin, repMax, increment, base, bodyweight, hold, seed: {sets, bw} }
 * items: chronological mix of
 *   { kind: 'session', sessionId, date, ts, entry, bw, tags, marked } (marked: saved by v2.7+, so its rules apply)
 *   { kind: 'event', type: 'stepback'|'dismiss'|'rebase', ts, sets? }
 */
/** Sessions saved with the clean-reps gate on (v2.2+) whose "clean reps, full ROM" answer is No. Older sessions never gate. */
export function isUnclean(s) { return !!(s && s.cleanGate && s.effort && s.effort.clean === false); }

export function replayLift(lift, items, settings = DEFAULT_SETTINGS) {
  const seedSets = heavyFirst(lift.seed.sets);
  const seedOffset = offsetFor(lift, lift.seed.bw);
  const seedScore = liftScore(seedSets, seedSets.length, seedOffset);
  const scores = [seedScore];
  let baseline = seedSets;
  let prevWork = seedSets;
  let ch = chInit(seedSets);
  const stack = stackFor(lift, settings); // an old target your equipment can't be set to counts at the real weight below it
  let streak = [];          // misses in sessions saved before v2.7: they can only lead to a suggestion
  let missRun = [];         // misses in a row since: two and the lift backs off
  let fixed = null;         // a target that repeats until it is hit: a back-off, or the old one after "Keep the weight"
  let cuts = [];            // weights where a back-off took reps off, [{ w, r: asked then }]: the next one there takes weight
  let kept = [];            // weights where a weight you did held a back-off up, [{ w, r: asked then, n: sets asked that much }]: the next one there is the normal 5 to 10%
  const beaten = (t, d) => heavyFirst(d).some((s, i) => s.w > t[i].w + EPS || s.r > t[i].r); // d: the sets that hit t
  const atLeast = (sets, k) => sets.filter((s) => s.w > k.w + EPS || (Math.abs(s.w - k.w) < EPS && s.r >= k.r)).length;
  let steppedBack = false;
  const timeline = [];
  for (const it of items) {
    if (it.kind === 'event') {
      if (it.type === 'stepback' || it.type === 'rebase') { baseline = heavyFirst(it.sets); streak = []; steppedBack = it.type === 'stepback'; fixed = null; cuts = []; kept = []; }
      else if (it.type === 'dismiss') {
        streak = [];
        if (fixed && fixed.off) { baseline = fixed.off.before; cuts = fixed.off.cuts; kept = fixed.off.kept; fixed = { sets: fixed.off.missed, kind: fixed.off.prev ? 'stepback' : 'rep', off: fixed.off.prev }; } // keep the weight; if that one was lowered too, it still is
      }
      missRun = [];
      continue;
    }
    const e = it.entry;
    if (!e || e.status !== 'done') continue; // skipped lifts: no score, no miss
    steppedBack = false;
    const offset = offsetFor(lift, it.bw);
    const prescribed = e.prescribed || lift.sets;
    const asked = realSets(e.target || [], stack);
    const work = it.marked ? [...countedRamp(e.ramp, asked), ...(e.work || [])] : e.work;
    const score = liftScore(work, prescribed, offset);
    const number = numberOf(scores, settings.numberWindow);
    const baselineBefore = baseline;
    const moveUp = isMoveUp(prevWork, work);
    prevWork = (work || []).filter(isDone);
    // Clean-reps gate: a session marked not clean still scores, but no best moves, no target counts as hit,
    // no career best is recorded and no miss is counted. The target simply repeats.
    const gated = !!it.unclean && settings.cleanGate !== false;
    const tried = gated ? { hit: false } : evaluateTarget(asked, work, offset), hit = tried.hit;
    const lowered = !!it.marked && !!fixed && !!fixed.off && fmtSets(heavyFirst(asked)) === fmtSets(realSets(normalizeSets(fixed.sets, asked.length), stack)); // also after the number of sets or the stack changed
    const missed = !hit && !e.held && !gated;
    if (!gated && !(it.marked && fixed && missed)) baseline = e.held ? updateBaseline(baseline, work, prescribed, offset).baseline : bestAfter(baseline, work, prescribed, offset, asked, lift, settings, !it.marked);
    if (hit) {
      streak = []; missRun = [];
      fixed = lowered && fixed.off.left > 1 && !beaten(heavyFirst(asked), tried.sets) ? { ...fixed, off: { ...fixed.off, left: fixed.off.left - 1 } } : null;
      cuts = cuts.filter((c) => asked.some((s) => Math.abs(s.w - c.w) < EPS && s.r < c.r)); // back at the old reps, or off that weight: done with
      kept = kept.filter((k) => atLeast(asked, k) < Math.min(k.n, asked.length)); // back at what was asked then: done with. Being off that weight isn't enough: this back-off always leaves it
    }
    else if (missed && !it.marked) streak.push({ sessionId: it.sessionId, date: it.date, tags: it.tags || [] });
    else if (missed) {
      streak = [];
      missRun.push({ target: asked, work, offset, date: it.date, tags: it.tags || [] });
      if (missRun.length >= settings.missesForBackOff && asked.length) {
        const two = missRun.slice(-settings.missesForBackOff), b = backOff(two, lift, settings, cuts, kept);
        if (b.drops.length) { // else there was nothing to lower: the target repeats, and the last miss still counts, so a real one next time makes two
          fixed = { sets: b.sets, kind: 'stepback', off: { left: b.drops.some((x) => stepWeight(x.to.w, lift, settings, -1) === null && x.to.w === x.from.w) ? settings.lightestHits : 1, prev: lowered ? fixed.off : null, cuts, kept, before: baseline, missed: heavyFirst(asked), drops: b.drops, misses: two.map((m) => ({ date: m.date, tags: m.tags })) } };
          baseline = b.sets;
          cuts = [...cuts, ...b.drops.filter((x) => x.from.w === x.to.w).map((x) => x.from)];
          kept = [...kept, ...b.held.map((h) => ({ ...h, n: atLeast(asked, h) }))];
          missRun = [];
        }
      }
    }
    const chr = gated ? { next: ch, events: [], flags: {} } : chSession(ch, work, settings);
    ch = chr.next;
    scores.push(score);
    timeline.push({
      sessionId: it.sessionId, date: it.date, ts: it.ts, tags: it.tags || [],
      score, number, ratio: number > 0 ? score / number : null,
      moveUp, hit, held: !!e.held, unclean: gated, lowered, target: e.target || [], work,
      baselineBefore, baselineAfter: baseline, ch: chr.events, chFlags: chr.flags,
      missStreak: streak.length || missRun.length,
      heaviest: heaviestSet(work), e1rm: bestE1rm(work, offset),
    });
  }
  const bs = behindSeries(timeline, settings);
  timeline.forEach((t, i) => { t.behind = bs[i].behind; });
  const target = lift.hold && lift.hold.sets
    ? { sets: heavyFirst(realSets(lift.hold.sets, stack)), kind: 'hold' }
    : fixed ? { sets: realSets(normalizeSets(fixed.sets, lift.sets), stack), kind: fixed.kind }
      : missRun.length ? afterMiss(missRun[missRun.length - 1], baseline, lift, settings, cuts) : computeTarget(baseline, lift, settings, { cuts });
  if (steppedBack && target.kind !== 'hold') target.kind = 'stepback';
  const suggestion = streak.length >= settings.missesForStepBack
    ? { ...stepBack(baseline, lift, settings), misses: streak.slice(-settings.missesForStepBack) }
    : null;
  return {
    liftId: lift.id, seedScore, seedOffset, scores, baseline, target, suggestion, ch, timeline,
    backoff: fixed && fixed.off && target.kind === 'stepback' ? { drops: fixed.off.drops, misses: fixed.off.misses, left: fixed.off.left } : null,
    number: numberOf(scores, settings.numberWindow),
    behind: timeline.length ? timeline[timeline.length - 1].behind : false,
    missStreak: streak.length || missRun.length,
  };
}

/** Number as of a date: seed + scores of sessions on or before that date. */
export function numberAsOf(L, date, window) {
  const sc = [L.seedScore, ...L.timeline.filter((t) => t.date <= date).map((t) => t.score)];
  return numberOf(sc, window);
}

// ---------------------------------------------------------------- seasons

export function seasonEnd(season) { return addDays(season.start, season.weeks * 7); }

/** Seasons are back to back from the first logged session; a length change applies to new seasons. */
export function extendSeasons(existing, firstDate, today, weeks) {
  let out = (existing || []).map((s) => ({ ...s }));
  if (!firstDate) return out;
  if (!out.length || firstDate < out[0].start) out = [{ start: firstDate, weeks }];
  for (;;) {
    const last = out[out.length - 1];
    const end = seasonEnd(last);
    if (today < end) break;
    out.push({ start: end, weeks });
  }
  return out;
}

export function seasonIndexFor(seasons, date) {
  return seasons.findIndex((s) => date >= s.start && date < seasonEnd(s));
}

function seasonStats(L, season, upTo) {
  const end = upTo && upTo < seasonEnd(season) ? upTo : seasonEnd(season);
  const xs = L.timeline.filter((t) => t.date >= season.start && t.date < end).map((t) => t.score);
  return { count: xs.length, avg: mean(xs) };
}
const bars = new WeakMap(); // one lift's best season average before each season, worked out once per recalculation
function bestBefore(L, seasons, index) {
  let c = bars.get(L.timeline);
  if (!c || c.seasons !== seasons || c.n !== L.timeline.length || c.len !== seasons.length) {
    const by = seasons.map(() => []); let i = 0;
    L.timeline.forEach((t) => {
      const inI = (k) => seasons[k] && t.date >= seasons[k].start && t.date < seasonEnd(seasons[k]);
      while (i < seasons.length - 1 && !inI(i) && t.date >= seasons[i + 1].start) i += 1;
      const k = inI(i) ? i : seasonIndexFor(seasons, t.date);
      if (k >= 0) by[k].push(t.score);
    });
    let top = -Infinity; const best = [];
    by.forEach((xs) => { best.push(top); if (xs.length >= 2) top = Math.max(top, mean(xs)); });
    bars.set(L.timeline, c = { seasons, n: L.timeline.length, len: seasons.length, best });
  }
  return c.best[index];
}

/**
 * Season CBE check.
 * lifts: replayLift results. sessions: [{date, effort}] (effort 0..1).
 * Bar = 1.01 × best of (seed, every earlier season average with 2+ sessions) — never drops.
 * Overall CBE: mean per-lift % change >= +1% AND season effort average >= gate.
 * Lifts with fewer than `minSessions` sessions in the season are left out.
 * upTo (exclusive date) turns this into a season-to-date pace check.
 */
export function seasonResults({ lifts, seasons, index, sessions, settings = DEFAULT_SETTINGS, minSessions = 2, upTo = null }) {
  const season = seasons[index];
  const end = upTo && upTo < seasonEnd(season) ? upTo : seasonEnd(season);
  const per = [];
  for (const L of lifts) {
    const st = seasonStats(L, season, end);
    const base = Math.max(L.seedScore, bestBefore(L, seasons, index));
    const bar = base * (1 + settings.cbePct / 100);
    const included = st.count >= minSessions && base > 0; // no load to score (no bodyweight anywhere) = no verdict
    const pct = included && base > 0 ? (st.avg / base - 1) * 100 : null;
    per.push({
      liftId: L.liftId, count: st.count, avg: st.avg, baseline: base, bar, pct, included,
      cbe: included ? st.avg >= bar - EPS : null,
    });
  }
  const inc = per.filter((p) => p.included);
  const overallPct = inc.length ? mean(inc.map((p) => p.pct)) : null;
  const effs = sessions.filter((s) => s.date >= season.start && s.date < end && s.effort !== null && s.effort !== undefined).map((s) => s.effort);
  const effortAvg = mean(effs);
  const effortOk = effortAvg !== null && effortAvg >= settings.effortGate - EPS;
  const pctOk = overallPct !== null && overallPct >= settings.cbePct - EPS;
  return {
    index, start: season.start, end: seasonEnd(season), perLift: per, overallPct, effortAvg,
    effortOk, pctOk, overall: inc.length > 0 && effortAvg !== null ? pctOk && effortOk : null,
    sessionCount: sessions.filter((s) => s.date >= season.start && s.date < end).length,
  };
}

// ---------------------------------------------------------------- whole-history analysis

/** Chronological order: date first, then timestamp (events carry the date they happened). */
export function byTime(a, b) {
  const da = a.date || '', db = b.date || '';
  if (da !== db) return da < db ? -1 : 1;
  return (a.ts || 0) - (b.ts || 0);
}

/**
 * state: { settings, routine: {days, lifts}, sessions, events, meta }
 * today: 'YYYY-MM-DD'
 */
export function analyze(state, today) {
  const S = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
  const sessions = (state.sessions || []).slice().sort((a, b) => byTime({ date: a.date, ts: a.finishedAt }, { date: b.date, ts: b.finishedAt }));
  const events = state.events || [];
  const bwFor = bodyweights(state);
  const lifts = Object.values(state.routine.lifts).filter((l) => l.seed && l.seed.sets && l.seed.sets.length);
  const perLift = {};
  for (const lift of lifts) {
    const items = [];
    for (const s of sessions) {
      const e = s.lifts.find((x) => x.liftId === lift.id);
      if (e) items.push({ kind: 'session', sessionId: s.id, date: s.date, ts: s.finishedAt || 0, entry: e, bw: lift.bodyweight ? bwFor(s.date, s.bw) : s.bw, tags: s.tags || [], unclean: isUnclean(s), marked: isMarked(s) || isMarked(e) });
    }
    for (const ev of events) if (ev.liftId === lift.id) items.push({ kind: 'event', ...ev });
    items.sort(byTime);
    const bare = lift.bodyweight && !(Number(lift.seed.bw) > 0);
    perLift[lift.id] = replayLift(bare ? { ...lift, seed: { ...lift.seed, bw: bwFor(lift.seed.date || '', null) } } : lift, items, S);
  }
  // per-session stats
  const tlIndex = {};
  Object.values(perLift).forEach((L) => L.timeline.forEach((t) => { tlIndex[`${L.liftId}|${t.sessionId}`] = t; }));
  const efforts = [], need = Math.max(S.slipRecent + S.slipNormMax, S.slipWarmup + 1);
  const sessionStats = sessions.map((s) => {
    const pairs = [];
    let targets = 0, hits = 0, held = 0, skipped = 0, logged = 0;
    const ch = [], behind = [], lifts2 = [];
    for (const e of s.lifts) {
      const t = tlIndex[`${e.liftId}|${s.id}`];
      if (!t) { if (e.status === 'skipped') skipped += 1; continue; }
      logged += 1;
      pairs.push({ score: t.score, number: t.number });
      if (e.held) held += 1; else { targets += 1; if (t.hit) hits += 1; }
      t.ch.forEach((c) => ch.push({ ...c, liftId: e.liftId }));
      if (t.behind) behind.push(e.liftId);
      lifts2.push({ liftId: e.liftId, score: t.score, number: t.number, ratio: t.ratio, hit: t.hit, held: t.held, moveUp: t.moveUp });
    }
    const effort = effortValue(s.effort);
    if (effort !== null) efforts.push(effort);
    const slip = effortSlip(efforts.slice(-need), S); // it never looks further back than this
    return {
      id: s.id, date: s.date, dayId: s.dayId, dayName: s.dayName, tags: s.tags || [], note: s.note || '',
      rating: sessionRating(pairs), effort, targets, hits, held, skipped, logged, ch, behind, unclean: isUnclean(s) && S.cleanGate !== false,
      slipping: slip.slipping, slip, lifts: lifts2,
    };
  });
  const firstDate = sessions.length ? sessions[0].date : null;
  const seasons = extendSeasons((state.meta && state.meta.seasons) || [], firstDate, today, S.seasonWeeks);
  const currentSeason = seasons.length ? seasonIndexFor(seasons, today) : -1;
  return {
    settings: S, perLift, sessionStats, seasons, currentSeason, firstDate, bwFor,
    slip: effortSlip(sessionStats.map((x) => x.effort), S),
  };
}

/** Focus lifts for a season: explicit pick, else carried over from the latest earlier pick. */
export function focusFor(meta, index) {
  const f = (meta && meta.focus) || {};
  for (let i = index; i >= 0; i--) if (f[i]) return f[i];
  return [];
}

/** Season-to-date pace as of `date` (report card): same math, 1+ session counts, focus lifts pulled out. */
export function seasonPace(A, date, focus = []) {
  const index = seasonIndexFor(A.seasons, date);
  if (index < 0) return null;
  const lifts = Object.values(A.perLift);
  const r = seasonResults({
    lifts, seasons: A.seasons, index, sessions: A.sessionStats,
    settings: A.settings, minSessions: 1, upTo: addDays(date, 1),
  });
  return {
    ...r,
    daysLeft: daysBetween(date, seasonEnd(A.seasons[index])),
    focus: focus.map((id) => r.perLift.find((p) => p.liftId === id)).filter(Boolean),
  };
}

// ---------------------------------------------------------------- reviews, context, trends

export function reviewDue(meta, firstDate, today, days = 14) {
  const anchor = (meta && meta.lastReviewAt) || firstDate;
  if (!anchor) return false;
  return daysBetween(anchor, today) >= days;
}

/** For each tag with 3+ sessions: average rating and effort when tagged vs untagged. */
export function contextSummary(sessionStats, minCount = 3) {
  const avg = (xs, k) => mean(xs.map((x) => x[k]).filter((v) => v !== null && v !== undefined));
  return TAGS.map((tag) => {
    const t = sessionStats.filter((s) => s.tags.includes(tag));
    if (t.length < minCount) return null;
    const u = sessionStats.filter((s) => !s.tags.includes(tag));
    return {
      tag, n: t.length,
      ratingTagged: avg(t, 'rating'), ratingUntagged: avg(u, 'rating'),
      effortTagged: avg(t, 'effort'), effortUntagged: avg(u, 'effort'),
    };
  }).filter(Boolean);
}

/** % of sessions rated 1000+ and sessions per week over [from, to). */
export function consistency(sessionStats, from, to) {
  const xs = sessionStats.filter((s) => s.date >= from && s.date < to);
  const rated = xs.filter((s) => s.rating !== null);
  const weeks = Math.max(1, daysBetween(from, to)) / 7;
  return {
    count: xs.length,
    pct1000: rated.length ? (rated.filter((s) => s.rating >= 1000 - EPS).length / rated.length) * 100 : null,
    perWeek: xs.length / weeks,
  };
}

/** Two-week team review. */
export function buildReview(A, meta, today, lastExportAt, routine) {
  const S = A.settings;
  const from = addDays(today, 1 - S.reviewDays); // 14 days, today included
  const prevFrom = addDays(from, -S.reviewDays);
  const lifts = Object.values(A.perLift)
    .filter((L) => L.timeline.length)
    .map((L) => {
      const last = L.timeline[L.timeline.length - 1];
      const then = numberAsOf(L, addDays(from, -1), S.numberWindow);
      return {
        liftId: L.liftId, latest: last.score, numberBefore: last.number, number: L.number,
        ahead: last.score >= last.number - EPS, vsNumberPct: (last.score / last.number - 1) * 100,
        change2w: then ? (L.number / then - 1) * 100 : null, behind: L.behind,
      };
    });
  const eff = (a, b) => mean(A.sessionStats.filter((s) => s.date >= a && s.date < b && s.effort !== null).map((s) => s.effort));
  const end = addDays(today, 1);
  const backupAge = lastExportAt ? daysBetween(lastExportAt, today) : null;
  return {
    from, to: today, lifts,
    effort: { recent: eff(from, end), previous: eff(prevFrom, from), slip: A.slip,
      series: A.sessionStats.slice(-12).map((s) => ({ date: s.date, effort: s.effort })) },
    consistency: { twoWeeks: consistency(A.sessionStats, from, end),
      season: A.currentSeason >= 0 ? consistency(A.sessionStats, A.seasons[A.currentSeason].start, end) : null },
    context: contextSummary(A.sessionStats),
    suggestions: Object.values(A.perLift).filter((L) => L.suggestion).map((L) => ({ liftId: L.liftId, ...L.suggestion })),
    backoffs: Object.values(A.perLift).filter((L) => L.backoff).map((L) => ({ liftId: L.liftId, ...L.backoff })),
    backupDue: backupAge === null || backupAge >= S.backupDays, backupAge,
  };
}

/** Month vs month: per-lift average lift score, mean of per-lift % changes, effort, session count. */
export function monthCompare(A, monthA, monthB) {
  const per = Object.values(A.perLift).map((L) => {
    const a = mean(L.timeline.filter((t) => monthKey(t.date) === monthA).map((t) => t.score));
    const b = mean(L.timeline.filter((t) => monthKey(t.date) === monthB).map((t) => t.score));
    return { liftId: L.liftId, a, b, pct: a !== null && b !== null && b > 0 ? (a / b - 1) * 100 : null };
  });
  const both = per.filter((p) => p.pct !== null);
  const sm = (m) => A.sessionStats.filter((s) => monthKey(s.date) === m);
  const effortAvg = (m) => mean(sm(m).map((s) => s.effort).filter((v) => v !== null));
  return {
    monthA, monthB, perLift: per,
    overallPct: both.length ? mean(both.map((p) => p.pct)) : null,
    effortA: effortAvg(monthA), effortB: effortAvg(monthB),
    countA: sm(monthA).length, countB: sm(monthB).length,
    hasB: sm(monthB).length > 0,
  };
}

// ---------------------------------------------------------------- rotation

export function nextDayId(rotation, lastDayId) {
  if (!rotation.length) return null;
  const i = rotation.indexOf(lastDayId);
  return i < 0 ? rotation[0] : rotation[(i + 1) % rotation.length];
}

// ---------------------------------------------------------------- plate math

export const PLATE_SIZES = [55, 45, 35, 25, 15, 10, 5, 2.5, 1.25];
export const DEFAULT_PLATES = [45, 35, 25, 10, 5, 2.5];

/**
 * Plates for one side of a plate-loaded lift (weight is logged per side, no bar).
 * Fewest plates that make the weight exactly (heaviest first). If no mix is exact, the closest load
 * under it, with `rest` = what's missing. Returns { plates: [45, 5, 2.5], rest }.
 */
export function platesFor(weight, available = DEFAULT_PLATES) {
  const U = 4; // quarter-pound units, so 1.25 is a whole number
  const target = Math.round((Number(weight) || 0) * U);
  const sizes = [...new Set((available || []).map((x) => Math.round(Number(x) * U)).filter((x) => x > 0))].sort((a, b) => b - a);
  if (target <= 0 || !sizes.length || target > 4000 * U) return { plates: [], rest: target > 0 ? rw(target / U) : 0 };
  // best[v] = fewest plates summing to v; pick[v] = the plate used last
  const best = new Array(target + 1).fill(Infinity), pick = new Array(target + 1).fill(0);
  best[0] = 0;
  for (let v = 1; v <= target; v++) {
    for (const p of sizes) if (p <= v && best[v - p] + 1 < best[v]) { best[v] = best[v - p] + 1; pick[v] = p; }
  }
  let v = target;
  while (v > 0 && best[v] === Infinity) v--;
  const out = [];
  for (let x = v; x > 0; x -= pick[x]) out.push(pick[x] / U);
  out.sort((a, b) => b - a);
  return { plates: out, rest: rw((target - v) / U) };
}

/** Per-side load for a target: plate-loaded lifts are logged per side; barbells as the total with the bar. */
export function perSideLoad(equipment, w, bar = 45) {
  const n = Number(w) || 0;
  if (equipment === 'barbell') return n > bar ? rw((n - bar) / 2) : 0;
  return equipment === 'plate' ? n : 0;
}

/** "45 + 5 + 2.5" (or "2 × 45 + 10"), "" for nothing. */
export function fmtPlates(plates) {
  const groups = [];
  for (const p of plates) {
    const g = groups[groups.length - 1];
    if (g && g.p === p) g.n += 1; else groups.push({ p, n: 1 });
  }
  return groups.map((g) => (g.n > 1 ? `${g.n} × ${fmtW(g.p)}` : fmtW(g.p))).join(' + ');
}

// ---------------------------------------------------------------- formatting helpers (pure)

export function fmtW(w) {
  if (w === null || w === undefined || w === '') return '–';
  const n = Number(w);
  return Number.isInteger(n) ? String(n) : String(rw(n));
}

/** "57.5 × 10/10/9" or "20 × 6 · 15 × 12/12" */
export function fmtSets(sets) {
  const hs = sets || [];
  if (!hs.length) return '–';
  const groups = [];
  for (const s of hs) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.w - s.w) < EPS) g.r.push(s.r);
    else groups.push({ w: s.w, r: [s.r] });
  }
  return groups.map((g) => `${fmtW(g.w)} × ${g.r.join('/')}`).join(' · ');
}
