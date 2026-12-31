// tests-cloud.js — what goes to the account and what comes back. Node 18+: node tests-cloud.js
import * as K from './cloud.js';
import { defaultRoutine } from './routine.js';
let n = 0, bad = 0;
const test = (name, f) => { try { f(); n += 1; console.log(`✓ ${name}`); } catch (e) { bad += 1; console.log(`✗ ${name}\n   ${e.message}`); } };
const ok = (c, m = 'expected true') => { if (!c) throw new Error(m); };
const eq = (a, b, m = '') => ok(JSON.stringify(a) === JSON.stringify(b), `${m} got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const deep = (o) => JSON.parse(JSON.stringify(o));
const S = (id, date) => ({ id, date, dayId: 'chest', dayName: 'Chest', finishedAt: 1, tags: [], note: 'PRIVATE', lifts: [{ liftId: 'bench', status: 'done', work: [{ w: 100, r: 8, done: true }], ramp: [], drop: [] }] });
const db = () => ({ settings: { bodyweight: 190, hubUrl: 'https://h/SECRET/', hubKey: 'KEY' }, routine: defaultRoutine(), sessions: [S('a', '2026-12-01'), S('b', '2026-12-03')], events: [{ id: 'e1', type: 'dismiss', liftId: 'bench', ts: 5 }, { type: 'rebase', liftId: 'bench', ts: 9, sets: [] }], meta: { setupDone: true, focus: { 0: ['bench'] }, persist: 'persistent', setupDraft: { x: 1 }, seasons: [1], lastExportAt: '2026-12-01', seasonsSeen: [] } });
const key = (r) => `${r.store}/${r.id}`;

test('hub link and device flags never leave the phone', () => { const t = JSON.stringify(K.toRecords(db())); ['SECRET', 'hubUrl', 'hubKey', 'KEY', 'persist', 'setupDraft', 'lastExportAt'].forEach((x) => ok(!t.includes(x), x)); });
test('a phone that is not set up sends nothing', () => { const d = db(); d.meta.setupDone = false; eq(K.toRecords(d), []); eq(K.toRecords({ settings: {}, routine: defaultRoutine(), sessions: [], events: [], meta: {} }), []); });
test('every record has a unique id the server accepts', () => { const r = K.toRecords(db()); eq(new Set(r.map(key)).size, r.length); r.forEach((x) => ok(/^[a-z][a-z0-9_-]{0,23}$/.test(x.store) && x.id.length >= 1 && x.id.length <= 128, key(x))); });
test('out and back in to an empty phone gives the same data', () => {
  const a = db(), b = { settings: {}, routine: null, sessions: [], events: [], meta: {} }; deep(K.toRecords(a)).forEach((r) => K.applyRecord(b, r.store, r.id, r.data));
  eq(b.sessions, a.sessions); eq(b.events, a.events); eq(b.routine.days, a.routine.days); eq(Object.keys(b.routine.lifts).sort(), Object.keys(a.routine.lifts).sort()); eq(b.settings, { bodyweight: 190 }); ok(b.meta.setupDone); eq(b.meta.focus, a.meta.focus); eq(deep(K.toRecords(b)).map(key).sort(), K.toRecords(a).map(key).sort());
});
test('settings from the account keep this phone\'s hub link', () => { const d = db(); K.applyRecord(d, 'set', 'settings', { bodyweight: 185, hubUrl: 'https://evil/' }); eq(d.settings, { bodyweight: 185, hubUrl: 'https://h/SECRET/', hubKey: 'KEY' }); });
test('meta from the account keeps this phone\'s own flags', () => { const d = db(); K.applyRecord(d, 'set', 'meta', { setupDone: true, focus: {}, persist: 'x' }); eq(d.meta.persist, 'persistent'); eq(d.meta.lastExportAt, '2026-12-01'); });
test('a delete from another device removes one session only; days and settings cannot be deleted', () => { const d = db(); K.applyRecord(d, 'session', 'a', null); eq(d.sessions.map((s) => s.id), ['b']); K.applyRecord(d, 'set', 'days', null); K.applyRecord(d, 'set', 'settings', null); ok(d.routine.days.length && d.settings.bodyweight === 190); });
test('odd rows are refused', () => { const d = db(), no = (k, i, v) => { let t = false; try { K.applyRecord(d, k, i, v); } catch { t = true; } ok(t, `${k}/${i} was taken`); }; no('session', 'x"><img', S('x"><img', '2026-12-01')); no('session', 'c', { ...S('c', '2026-12-01'), dayId: '"onload=' }); no('session', 'c', { ...S('d', '2026-12-01') }); no('lift', 'z', { id: 'q', name: 'x' }); no('set', 'days', { days: [] }); no('other', 'q', {}); eq(d.sessions.length, 2); });
test('heal: records lost from the phone are asked for again, never sent as deletes', () => { const d = db(), m = { cursor: 'T', recs: {} }; K.toRecords(d).forEach((r) => { m.recs[key(r)] = { u: 1, h: 'h', d: 0 }; }); m.recs['session/old'] = { u: 2, h: '', d: 1, x: 1 }; eq(K.heal(deep(m), d), 0); d.sessions = []; eq(K.heal(m, d), 2); ok(!m.recs['session/a'] && m.recs['session/old'].x === 1 && m.cursor === null); });
test('heal: a wiped phone forgets everything it synced', () => { const m = { cursor: 'T', recs: { 'session/a': { u: 1, h: 'h' }, 'set/days': { u: 1, h: 'h' } } }; eq(K.heal(m, { settings: {}, routine: defaultRoutine(), sessions: [], events: [], meta: {} }), 2); eq(m.recs, {}); });
test('the account card never claims a history that is not there', () => { ok(/No lifts/.test(K.accountNote({ sessions: [] })) && /only copy/.test(K.accountNote(null))); ok(/^2 sessions here/.test(K.accountNote(db()))); ok(/^1 session here/.test(K.accountNote({ sessions: [S('a', '2026-12-01')] }))); });
test('a long session fits the 16 KB row', () => { const s = S('big', '2026-12-01'); s.note = 'n'.repeat(500); const sets = (k) => Array.from({ length: k }, () => ({ w: 122.5, r: 12, done: true })); s.lifts = Array.from({ length: 12 }, (_, i) => ({ liftId: `lift-number-${i}`, name: 'Incline Dumbbell Press', status: 'done', held: false, target: sets(4), prescribed: { kind: 'reps', text: 'x'.repeat(60) }, work: sets(4), ramp: sets(3), drop: sets(1) })); ok(JSON.stringify(s).length < 12000, JSON.stringify(s).length); });
test('season lengths travel with the account; meta from a version before 2.6 leaves them alone', () => {
  const d = db(); d.meta.seasons = [{ start: '2026-10-01', weeks: 8 }]; const m = K.toRecords(d).find((r) => r.id === 'meta').data; eq(m.seasons, d.meta.seasons);
  const e = db(); e.meta.seasons = [{ start: '2026-10-01', weeks: 4 }]; K.applyRecord(e, 'set', 'meta', m); eq(e.meta.seasons[0].weeks, 8);
  const old = deep(m); delete old.seasons; K.applyRecord(e, 'set', 'meta', old); eq(e.meta.seasons[0].weeks, 8);
});
console.log(`\n${n}/${n + bad} passed`); process.exit(bad ? 1 : 0);
