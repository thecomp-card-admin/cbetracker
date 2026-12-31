// tests-save.js — merging two tabs' changes and checking a backup file. Node 18+: node tests-save.js
import { merge3, mergeDraft, patch, equal, rebase } from './merge3.js';
import { checkBackup, wouldGo } from './backup.js';
import { routineFromTemplate, TEMPLATES } from './routine.js';
import { analyze } from './logic.js';
import { career } from './career.js';
let n = 0, bad = 0;
const test = (name, f) => { try { f(); n += 1; console.log(`✓ ${name}`); } catch (e) { bad += 1; console.log(`✗ ${name}\n   ${e.message}`); } };
const ok = (c, m = 'expected true') => { if (!c) throw new Error(m); };
const eq = (a, b, m = '') => ok(equal(a, b), `${m} got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const deep = (o) => JSON.parse(JSON.stringify(o));
const rng = (s) => () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };

test('one side changed: that side; both in different places: both; both in the same place: yours', () => {
  const b = { a: 1, x: { p: 1, q: 1 } };
  eq(merge3(b, { a: 2, x: { p: 1, q: 1 } }, b), { a: 2, x: { p: 1, q: 1 } }); eq(merge3(b, b, { a: 1, x: { p: 3, q: 1 } }), { a: 1, x: { p: 3, q: 1 } });
  eq(merge3(b, { a: 2, x: { p: 1, q: 5 } }, { a: 1, x: { p: 3, q: 1 } }), { a: 2, x: { p: 3, q: 5 } }); eq(merge3(b, { ...b, a: 2 }, { ...b, a: 9 }).a, 2);
});
test('events from both tabs are kept, also ones without an id', () => {
  const b = [{ id: 'e1', liftId: 'x', ts: 1, type: 'dismiss' }], old = { type: 'rebase', liftId: 'x', ts: 9, sets: [] };
  eq(merge3(b, [...b, { id: 'e2', liftId: 'x', ts: 2, type: 'dismiss' }], [...b, old]).length, 3);
});
test('days: a reorder in one tab and a lift added in the other are both kept; a removed lift stays removed', () => {
  const b = [{ id: 'a', name: 'A', liftIds: ['1', '2', '3'] }, { id: 'b', name: 'B', liftIds: [] }];
  const mine = [deep(b[1]), deep(b[0])], theirs = deep(b); theirs[0].liftIds = ['1', '3', '4'];
  const r = merge3(b, mine, theirs); eq(r.map((d) => d.id), ['b', 'a']); eq(r[1].liftIds, ['1', '3', '4']);
});
test('removed here, edited there: it stays', () => { eq(merge3({ a: { v: 1 } }, {}, { a: { v: 2 } }), { a: { v: 2 } }); eq(merge3({ a: { v: 1 } }, {}, { a: { v: 1 } }), {}); });
test('3,000 random pairs of changes in different places: none is lost, in either order', () => {
  const R = rng(5), base = { settings: { a: 0, b: 0, c: 0 }, lifts: Object.fromEntries('abcdef'.split('').map((k) => [k, { id: k, inc: 5, hold: null }])), list: [{ id: '1', v: 0 }, { id: '2', v: 0 }, { id: '3', v: 0 }] };
  const spots = [(d, v) => { d.settings.a = v; }, (d, v) => { d.settings.b = v; }, (d, v) => { d.lifts.a.inc = v; }, (d, v) => { d.lifts.a.hold = { v }; }, (d, v) => { d.lifts.f.inc = v; }, (d, v) => { d.list[1].v = v; }, (d, v) => { d.list.push({ id: `n${v}`, v }); }];
  for (let k = 0; k < 3000; k++) { const i = Math.floor(R() * 7); let j = Math.floor(R() * 7); if (i === j) j = (j + 1) % 7; const m = deep(base), t = deep(base), want = deep(base); spots[i](m, 1000 + k); spots[j](t, 9000 + k); spots[i](want, 1000 + k); spots[j](want, 9000 + k); eq(merge3(base, m, t), want, `spots ${i} ${j}`); eq(merge3(base, t, m), want, `spots ${j} ${i}`); }
});
test('patch keeps the same objects, rebase only moves where both agree', () => {
  const a = { l: { x: { v: 1 } }, d: [{ id: '1', v: 1 }, { id: '2', v: 2 }] }, x = a.l.x, two = a.d[1]; patch(a, { l: { x: { v: 5 } }, d: [{ id: '2', v: 7 }] }); ok(a.l.x === x && x.v === 5 && a.d[0] === two && two.v === 7);
  eq(rebase({ a: 1, b: 1 }, { a: 2, b: 3 }, { a: 2, b: 4 }), { a: 2, b: 1 });
});
const D = (id, done, r = 10) => ({ id, dayId: 'a', date: '2026-12-01', lifts: { x: { work: [{ w: 100, r, done: !!done[0] }, { w: 100, r: 10, done: !!done[1] }], ramp: [], drop: [] } } });
test('unfinished workout: ticks from both tabs, and a tab with nothing ticked never wins', () => {
  const b = D('1', []); eq(mergeDraft(b, D('1', [1]), D('1', [0, 1])).lifts.x.work.map((s) => s.done), [true, true]);
  eq(mergeDraft(null, D('2', []), D('1', [1])).id, '1'); eq(mergeDraft(b, b, D('1', [1])).lifts.x.work[0].done, true); eq(mergeDraft(b, b, null), null); eq(mergeDraft(b, null, b), null); eq(mergeDraft(b, D('2', [1]), b).id, '2');
});

test('a set added on one side keeps a weight corrected on the other; cleared here but ticked there stays', () => {
  const W = (...r) => ({ work: r.map((x) => ({ w: x, r: 10, done: true })) }), b = W(100, 100);
  eq(merge3(b, W(100, 100, 90), W(120, 100)), W(120, 100, 90)); eq(merge3(b, W(120, 100), W(100, 100, 90)), W(120, 100, 90)); eq(merge3(b, W(100), W(120, 100)), W(120)); eq(merge3(b, W(100), W(100, 130)), W(100, 130)); eq(merge3(W(100, 100, 90), W(100, 100), W(100, 100, 90)), W(100, 100));
  eq(merge3(W(1, 2, 3), W(1), W(1, 2, 9)), W(1, 2, 9), 'a changed set after an unchanged one'); eq(merge3(W(1, 2, 3), W(1, 2, 9), W(1)), W(1, 2, 9));
  eq(mergeDraft(D('1', []), null, D('1', [1])).lifts.x.work[0].done, true);
});

// A backup as each version since 1.2 wrote it: older ones have no cleanGate, no stack on a lift and no bar weight.
const made = (tpl, v12) => {
  const routine = routineFromTemplate(tpl); Object.values(routine.lifts).forEach((l) => { l.seed = { sets: Array.from({ length: l.sets }, () => ({ w: 50, r: l.reps })), bw: null, date: '2026-10-01' }; if (v12) delete l.stack; });
  const sessions = Array.from({ length: 6 }, (_, i) => { const d = routine.days[i % routine.days.length], s = { id: `s${i}`, date: `2026-11-0${i + 1}`, startedAt: 1, finishedAt: 100 + i, dayId: d.id, dayName: d.name, bw: null, tags: i ? ['sick'] : [], note: '', cleanGate: true, effort: { clean: true, nearFailure: false, attempted: true }, lifts: d.liftIds.map((id, k) => (k ? { liftId: id, name: id, status: 'done', held: false, target: [{ w: 50, r: 10 }], prescribed: 1, work: [{ w: 50, r: 10, done: true }, { w: null, r: null, done: false }], ramp: [{ w: null, r: 10, done: false }], drop: [] } : { liftId: id, name: id, status: 'skipped', held: false, target: [{ w: 50, r: 10 }], prescribed: 1, work: [], ramp: [], drop: [] })) }; if (v12) delete s.cleanGate; return s; });
  return { app: 'cbe-tracker', schema: 1, exportedAt: '2026-12-01T00:00:00Z', settings: { bodyweight: null }, routine, events: [{ id: 'e', type: 'dismiss', liftId: routine.days[0].liftIds[0] || 'x', ts: 1, date: '2026-11-02' }], meta: { setupDone: true, focus: { 0: [] }, seasons: [{ start: '2026-11-01', weeks: 8 }], seasonsSeen: [], persist: 'persistent', setupDraft: null }, draft: null, sessions };
};
test('every split, as 1.2 and as 2.5 exported it, is accepted and can be read', () => { TEMPLATES.forEach((t) => [true, false].forEach((v) => { const f = made(t.id, v), c = checkBackup(f); ok(c.ok, `${t.id}: ${c.error}`); career(analyze(f, '2026-12-30'), '2026-12-30'); })); });
test('take any one part out of a real backup: refused, or still readable to the end', () => {
  const f = made('ppl'); let refused = 0, kept = 0;
  const walk = (o, at) => Object.keys(o).forEach((k) => {
    const g = deep(f), p = at.reduce((x, y) => x[y], g); if (Array.isArray(p)) { if (o[k] && typeof o[k] === 'object') walk(o[k], [...at, k]); return; } delete p[k]; const c = checkBackup(g);
    if (!c.ok) { refused++; ok(typeof c.error === 'string' && c.error.length > 10); } else { kept++; try { const A = analyze(g, '2026-12-30'); career(A, '2026-12-30'); g.sessions.forEach((s) => { s.tags.length; s.effort.clean; s.lifts.forEach((e) => { e.work.length; e.target.map((t) => t.w); }); }); } catch (e) { throw new Error(`${[...at, k].join('.')} missing was accepted, then: ${e.message}`); } }
    if (o[k] && typeof o[k] === 'object') walk(o[k], [...at, k]);
  });
  walk(f, []); ok(refused > 150 && kept > 50, `${refused} refused, ${kept} kept`);
});
test('a workout that 2.5 exported twice after a double tap counts once; two different ones are refused', () => {
  const f = made('ppl'); f.sessions.push({ ...deep(f.sessions[5]), finishedAt: 9999 }); ok(checkBackup(f).ok); eq(f.sessions.length, 6);
  f.sessions.push({ ...deep(f.sessions[5]), note: 'x' }); const c = checkBackup(f); ok(!c.ok && /twice/.test(c.error)); eq(f.sessions.length, 7);
});
test('ids that would end up in the page as code are refused', () => { const f = made('ppl'); f.sessions[0].id = '"><img src=x>'; ok(!checkBackup(f).ok); const g = made('ppl'); g.routine.days[0].id = 'a b'; ok(!checkBackup(g).ok); });
test('counts what would go and what would change', () => {
  const now = made('ppl'), f = deep(now); f.sessions = f.sessions.slice(0, 4); f.sessions[0].note = 'other'; f.events = []; const k = Object.keys(f.routine.lifts)[0]; delete f.routine.lifts[k];
  eq(wouldGo(now, f), { sessions: { less: 2, other: 1 }, lifts: { less: 1, other: 0 }, events: { less: 1, other: 0 } }); eq(wouldGo({ meta: {}, sessions: [], routine: now.routine }, f).lifts.less, 0);
});
console.log(`\n${n}/${n + bad} passed`); if (bad) process.exit(1);
