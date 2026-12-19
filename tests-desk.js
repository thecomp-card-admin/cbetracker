// tests-desk.js — desk hub transport tests (debounce, headers, size, offline, off). Node 18+: node tests-desk.js
// Uses a fake fetch and fake timers-free waits; nothing leaves this machine.
import * as L from './logic.js';
import * as D from './desk.js';

const results = [];
async function test(name, fn) {
  D._reset();
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, err: e && e.message ? e.message : String(e) }); }
}
const ok = (c, m = 'expected true') => { if (!c) throw new Error(m); };
const eq = (a, b, m = '') => { const sa = JSON.stringify(a), sb = JSON.stringify(b); if (sa !== sb) throw new Error(`${m} expected ${sb} got ${sa}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mkLift(id, equipment, n, w) {
  return { id, name: id, equipment, sets: n, base: 0, bodyweight: false, ...L.equipmentDefaults(equipment),
    seed: { sets: Array.from({ length: n }, () => ({ w, r: 10 })), bw: null } };
}
function mkDb(hub = true) {
  const db = {
    settings: hub ? { hubUrl: 'https://hub.example.invalid/tok/', hubKey: 'k-123', bodyweight: 190 } : { bodyweight: 190 },
    routine: { days: [{ id: 'legs', name: 'Legs', liftIds: ['press', 'curl'] }, { id: 'chest', name: 'Chest', liftIds: ['fly'] }],
      lifts: { press: mkLift('press', 'plate', 2, 140), curl: mkLift('curl', 'machine', 3, 90), fly: mkLift('fly', 'cable', 3, 20) } },
    sessions: [], events: [], meta: { setupDone: true, focus: { 0: ['press'] } },
  };
  return db;
}
const analyze = (db) => L.analyze(db, '2026-12-17');

function mockFetch({ status = 200, fail = false } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts, bytes: new TextEncoder().encode(opts.body).length });
    if (fail) throw new TypeError('Failed to fetch');
    return { ok: status >= 200 && status < 300, status, json: async () => ({ ok: true, stored: true }) };
  };
  fn.calls = calls;
  return fn;
}
function memKV() { const m = new Map(); return { kvGet: async (k) => m.get(k), kvSet: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); }, m }; }

await test('one POST per burst of recomputes, after the 1.5 s debounce, with the right headers', async () => {
  const f = mockFetch(); D.init({ fetch: f, ...memKV() });
  const db = mkDb();
  for (let i = 0; i < 10; i++) D.publishHub(db, analyze(db));
  await sleep(1000); eq(f.calls.length, 0, 'nothing before debounce');
  await sleep(800); eq(f.calls.length, 1, 'one call');
  const c = f.calls[0];
  eq(c.url, 'https://hub.example.invalid/tok/api/in/cbe');
  eq(c.opts.method, 'POST');
  eq(c.opts.headers, { 'Content-Type': 'application/json', 'X-Desk-Key': 'k-123' });
  eq(c.opts.credentials, 'omit');
  ok(c.bytes < 3000, `under 3 KB (${c.bytes})`);
  const body = JSON.parse(c.opts.body);
  eq(body.kind, 'cbe'); eq(body.next.day, 'Legs');
  ok(!c.opts.body.includes('190') && !c.opts.body.includes('bodyweight'));
});

await test('unchanged summary is not re-sent; a change is', async () => {
  const f = mockFetch(); D.init({ fetch: f, ...memKV() });
  const db = mkDb();
  D.publishHub(db, analyze(db)); await sleep(1700);
  D.publishHub(db, analyze(db)); await sleep(1700);
  eq(f.calls.length, 1, 'same summary skipped');
  db.routine.lifts.press.name = 'Leg press';
  D.publishHub(db, analyze(db)); await sleep(1700);
  eq(f.calls.length, 2, 'changed summary sent');
});

await test('blank Hub URL or key sends zero requests', async () => {
  const f = mockFetch(); D.init({ fetch: f, ...memKV() });
  const db = mkDb(false);
  D.publishHub(db, analyze(db));
  await D.sendSessionEvent(db, analyze(db), { id: 's1', date: '2026-12-17', dayName: 'Legs' });
  db.settings.hubUrl = 'https://hub.example.invalid/tok/'; // URL without key: still off
  D.publishHub(db, analyze(db));
  await sleep(1700);
  eq(f.calls.length, 0);
});

await test('offline (fetch throws): no error escapes, event stays queued, retried on next launch', async () => {
  const kv = memKV();
  const off = mockFetch({ fail: true }); D.init({ fetch: off, ...kv });
  const db = mkDb();
  D.publishHub(db, analyze(db));
  await D.sendSessionEvent(db, analyze(db), { id: 'abc-123', date: L.addDays('2026-12-17', 0), dayName: 'Legs' });
  await sleep(1700);
  ok(off.calls.length >= 2, 'tried');
  const saved = kv.m.get('hub');
  eq(saved.outbox.map((e) => e.sessionId), ['abc-123'], 'queued');
  eq(saved.lastTry.code, 0);
  ok(!JSON.stringify(saved).includes('tok') && !JSON.stringify(saved).includes('k-123'), 'no URL/key in stored state');
  // "next launch": fresh module state, network back
  D._reset();
  const on = mockFetch(); D.init({ fetch: on, ...kv });
  await D.flushOutbox(db);
  eq(on.calls.map((c) => c.url.split('/').pop()), ['cbe_event']);
  eq(JSON.parse(on.calls[0].opts.body).sessionId, 'abc-123');
  eq(kv.m.get('hub').outbox.length, 0, 'cleared after success');
});

await test('session event: allowlisted body, deduped in the outbox', async () => {
  const f = mockFetch(); D.init({ fetch: f, ...memKV() });
  const db = mkDb();
  const s = { id: 'sess_1', date: '2026-12-17', dayId: 'legs', dayName: 'Legs', bw: 190, note: 'secret note', tags: ['sleep'],
    effort: { clean: true, nearFailure: false, attempted: true }, finishedAt: Date.now(),
    lifts: [{ liftId: 'press', status: 'done', held: false, prescribed: 2, target: [{ w: 140, r: 11 }, { w: 140, r: 10 }], work: [{ w: 140, r: 11, done: true }, { w: 140, r: 10, done: true }], ramp: [], drop: [] }] };
  db.sessions.push(s);
  const A = analyze(db);
  await D.sendSessionEvent(db, A, s);
  await D.sendSessionEvent(db, A, s); // resend is safe
  eq(f.calls.length, 2);
  const body = JSON.parse(f.calls[0].opts.body);
  eq(Object.keys(body), ['v', 'kind', 'sessionId', 'date', 'day', 'hits', 'targets', 'newCbes', 'rating']);
  eq([body.hits, body.targets], [1, 1]);
  for (const bad of ['190', 'secret note', 'sleep', 'effort', 'nearFailure']) ok(!f.calls[0].opts.body.includes(bad), `leaks ${bad}`);
});

await test('hub says 404 (wrong key/path): no throw, event kept for later, summary not hammered', async () => {
  const kv = memKV();
  const f = mockFetch({ status: 404 }); D.init({ fetch: f, ...kv });
  const db = mkDb();
  await D.sendSessionEvent(db, analyze(db), { id: 's9', date: '2026-12-17', dayName: 'Legs' });
  D.publishHub(db, analyze(db)); await sleep(1700);
  D.publishHub(db, analyze(db)); await sleep(1700);
  eq(kv.m.get('hub').outbox.length, 1);
  eq(f.calls.filter((c) => c.url.endsWith('/cbe')).length, 1, 'rejected summary not re-sent until it changes');
});

await test('publishHub never throws on junk input', async () => {
  D.init({ fetch: mockFetch(), ...memKV() });
  D.publishHub(null, null); D.publishHub({}, {}); D.publishHub({ settings: { hubUrl: 'https://x/', hubKey: 'k' } }, null);
  await D.sendSessionEvent(null, null, null); await D.flushOutbox(undefined);
  await sleep(1700);
});

const passed = results.filter((r) => r.ok).length;
for (const t of results) console.log(`${t.ok ? '✓' : '✗'} ${t.name}${t.ok ? '' : `\n    ${t.err}`}`);
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exitCode = 1;
