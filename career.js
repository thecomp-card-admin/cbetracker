// career.js — the lifter's career: rank, badges, career line, signature lift. Pure functions, no DOM.
// Everything here is earned from logged numbers. Nothing is awarded for opening the app.
import { addDays, daysBetween, seasonEnd, seasonResults, EPS } from './logic.js';

/** Ranks are earned by season CBEs: the CBE program's own yardstick. */
export const RANKS = [
  { id: 'rookie', name: 'Rookie', need: 'Log your first season.' },
  { id: 'starter', name: 'Starter', need: 'Finish a full season.' },
  { id: 'allstar', name: 'All-Star', need: 'Win a season CBE.' },
  { id: 'mvp', name: 'MVP', need: 'Win 3 season CBEs.' },
  { id: 'hof', name: 'Hall of Fame', need: 'Win 6 season CBEs.' },
];

/** Badge catalogue. `goal` is shown on locked badges so the next one is always clear. */
export const BADGES = [
  { id: 'day-one', name: 'Day one', goal: 'Log your first session.' },
  { id: 'first-best', name: 'First career best', goal: 'Lift a new heaviest set (6+ reps).' },
  { id: 'clean-sweep', name: 'Clean sweep', goal: 'Hit every target in a session (3+ lifts).' },
  { id: 'all-in', name: 'All in', goal: '5 sessions in a row with all 3 effort checks.' },
  { id: 'four-a-week', name: 'Four in a week', goal: '4 sessions in one Monday–Sunday week.' },
  { id: 'comeback', name: 'Comeback', goal: 'Clear a Behind flag.' },
  { id: 'climber', name: 'Climber', goal: '10 weight move-ups.' },
  { id: 'sessions-25', name: '25 sessions', goal: 'Log 25 sessions.' },
  { id: 'bests-10', name: '10 career bests', goal: '10 new heaviest sets.' },
  { id: 'eight-straight', name: 'Eight straight', goal: '8 weeks in a row with 3+ sessions.' },
  { id: 'full-season', name: 'Full season', goal: 'Finish a season with a verdict.' },
  { id: 'season-cbe', name: 'Career Best Effort', goal: 'Win a season CBE.' },
  { id: 'sessions-100', name: 'Century', goal: 'Log 100 sessions.' },
  { id: 'bests-50', name: '50 career bests', goal: '50 new heaviest sets.' },
];

/** Monday of the week a date falls in (YYYY-MM-DD). */
export function weekStart(d) {
  const [y, m, day] = d.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 = Sunday
  return addDays(d, -((dow + 6) % 7));
}

/** Weeks in a row (ending now) with at least `min` sessions. The week in progress never breaks a streak. */
export function weekStreak(dates, today, min = 3) {
  const per = {};
  dates.forEach((d) => { const w = weekStart(d); per[w] = (per[w] || 0) + 1; });
  let w = weekStart(today);
  let n = 0;
  if ((per[w] || 0) >= min) n += 1;
  w = addDays(w, -7);
  while ((per[w] || 0) >= min) { n += 1; w = addDays(w, -7); }
  return { weeks: n, thisWeek: per[weekStart(today)] || 0, best: bestWeekStreak(per, min) };
}
function bestWeekStreak(per, min) {
  const weeks = Object.keys(per).filter((w) => per[w] >= min).sort();
  let best = 0, run = 0, prev = null;
  weeks.forEach((w) => { run = prev && addDays(prev, 7) === w ? run + 1 : 1; best = Math.max(best, run); prev = w; });
  return best;
}

/** Every new heaviest working set for one lift, oldest first: [{date, w, r}]. */
export function bestsTimeline(P) {
  const out = [];
  (P ? P.timeline : []).forEach((t) => t.ch.forEach((c) => { if (c.type === 'heaviest') out.push({ date: t.date, w: c.w, r: c.r }); }));
  return out;
}

/**
 * Whole-career summary from logic.analyze() output.
 * A: analyze() result. today: YYYY-MM-DD.
 */
export function career(A, today) {
  const S = A.settings;
  const st = A.sessionStats;
  const lifts = Object.values(A.perLift);
  const earned = {};
  const earn = (id, date) => { if (!earned[id] && date) earned[id] = date; };

  // ---- totals walked in date order so each badge gets the date it was earned
  let targets = 0, hits = 0, bests = 0, repBests = 0, effortRun = 0;
  const perWeek = {};
  st.forEach((s, i) => {
    targets += s.targets; hits += s.hits;
    const heavy = s.ch.filter((c) => c.type === 'heaviest').length;
    bests += heavy; repBests += s.ch.length - heavy;
    if (i === 0) earn('day-one', s.date);
    if (heavy && bests === heavy) earn('first-best', s.date);
    if (bests >= 10) earn('bests-10', s.date);
    if (bests >= 50) earn('bests-50', s.date);
    if (s.targets >= 3 && s.hits === s.targets) earn('clean-sweep', s.date);
    effortRun = s.effort !== null && s.effort >= 1 - EPS ? effortRun + 1 : 0;
    if (effortRun >= 5) earn('all-in', s.date);
    if (i + 1 >= 25) earn('sessions-25', s.date);
    if (i + 1 >= 100) earn('sessions-100', s.date);
    const w = weekStart(s.date);
    perWeek[w] = (perWeek[w] || 0) + 1;
    if (perWeek[w] >= 4) earn('four-a-week', s.date);
  });
  // eight straight weeks of 3+ (date = the session that completed week 8)
  {
    const weeks = Object.keys(perWeek).filter((w) => perWeek[w] >= 3).sort();
    let run = 0, prev = null;
    for (const w of weeks) {
      run = prev && addDays(prev, 7) === w ? run + 1 : 1; prev = w;
      if (run >= 8) {
        const inWeek = st.filter((s) => weekStart(s.date) === w).map((s) => s.date);
        earn('eight-straight', inWeek[2]);
        break;
      }
    }
  }
  // move-ups and comebacks, across lifts, in date order
  const moveDates = [];
  lifts.forEach((P) => {
    let wasBehind = false;
    P.timeline.forEach((t) => {
      if (t.moveUp) moveDates.push(t.date);
      if (wasBehind && !t.behind && !t.lowered) earn('comeback', t.date); // a back-off turns Behind off: that is no comeback
      wasBehind = t.behind;
    });
  });
  moveDates.sort();
  if (moveDates.length >= 10) earn('climber', moveDates[9]);

  // ---- career line: one row per season
  const line = A.seasons.map((season, i) => {
    const end = seasonEnd(season);
    const done = end <= today;
    const r = seasonResults({ lifts, seasons: A.seasons, index: i, sessions: st, settings: S, ...(done ? {} : { minSessions: 1, upTo: addDays(today, 1) }) });
    const xs = st.filter((s) => s.date >= season.start && s.date < end);
    const t = xs.reduce((a, s) => a + s.targets, 0), h = xs.reduce((a, s) => a + s.hits, 0);
    const b = xs.reduce((a, s) => a + s.ch.filter((c) => c.type === 'heaviest').length, 0);
    return {
      index: i, start: season.start, end, done, sessions: xs.length,
      hitPct: t ? (h / t) * 100 : null, bests: b, changePct: r.overallPct, effortAvg: r.effortAvg,
      cbe: done ? r.overall : null,
    };
  });
  const finished = line.filter((x) => x.done && x.cbe !== null);
  const cbes = line.filter((x) => x.cbe === true);
  if (finished.length) earn('full-season', finished[0].end);
  if (cbes.length) earn('season-cbe', cbes[0].end);

  // ---- rank
  const rankIdx = cbes.length >= 6 ? 4 : cbes.length >= 3 ? 3 : cbes.length >= 1 ? 2 : finished.length ? 1 : 0;
  const rank = { ...RANKS[rankIdx], level: rankIdx, next: RANKS[rankIdx + 1] || null };
  const rankSince = rankIdx === 0 ? (st[0] ? st[0].date : null)
    : rankIdx === 1 ? finished[0].end
    : cbes[[0, 0, 0, 2, 5][rankIdx]].end;

  // ---- signature lift: biggest number growth since the seed (3+ sessions)
  let signature = null;
  lifts.forEach((P) => {
    if (P.timeline.length < 3 || !(P.seedScore > 0)) return;
    const pct = (P.number / P.seedScore - 1) * 100;
    if (!signature || pct > signature.pct) signature = { liftId: P.liftId, pct };
  });

  const reps = lifts.reduce((a, P) => a + P.timeline.reduce((b, t) => b + (t.work || []).filter((x) => x && x.done !== false && x.r > 0).reduce((c, x) => c + Number(x.r), 0), 0), 0);
  const streak = weekStreak(st.map((s) => s.date), today, 3);
  const badges = BADGES.map((b) => ({ ...b, earned: earned[b.id] || null }));
  return {
    sessions: st.length, firstDate: A.firstDate, days: A.firstDate ? daysBetween(A.firstDate, today) + 1 : 0,
    targets, hits, hitPct: targets ? (hits / targets) * 100 : null,
    bests, repBests, moveUps: moveDates.length, reps,
    seasonCBEs: cbes.length, seasonsFinished: finished.length,
    line, rank, rankSince, signature, streak, badges,
    earnedCount: badges.filter((b) => b.earned).length,
  };
}

/** Badges earned in `after` that weren't in `before` (for the moment you earn them). */
export function newlyEarned(before, after) {
  const had = new Set(((before && before.badges) || []).filter((b) => b.earned).map((b) => b.id));
  return after.badges.filter((b) => b.earned && !had.has(b.id));
}
