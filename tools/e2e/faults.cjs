// CBE's own faults, one check each (B numbers = the 29-30 Dec 2026 code check). Real Chrome, made-up data only.
//   KIT=/path/to/guess-the-comp CHROME=/usr/bin/google-chrome node tools/e2e/faults.cjs [folder of the version to test] [only,these]
// Run it where the internet can't be reached. Postgres on /tmp port 54329, as for core.cjs. ONLY=json prints one line of JSON at the end.
const http = require('http'), fs = require('fs'), path = require('path'), KIT = process.env.KIT;
const { chromium } = require(KIT + '/node_modules/playwright'), S = require(KIT + '/tests/supa-standin.js');
const ROOT = path.resolve(process.argv[2] || path.resolve(__dirname, '../..')), ONLY = (process.argv[3] || '').split(',').filter(Boolean);
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const HANDLE = '\nwindow.__t={get db(){return db},ui,get A(){return A},cloudPut,cloudRefresh,ensureDraft,saveSession,historyView,allLiftsPage,onNewVersion,recompute,render,saveKV,swState,store,L,C,ACT,todayStr,openLiftForm,rotation,lastSession,desk:()=>desk};';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), results = [];
const until = async (f, ms = 6000) => { const e = Date.now() + ms; let v; while (Date.now() < e) { try { v = await f(); if (v) return v; } catch { /* again */ } await sleep(100); } return v; };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** A made-up lifter: three full-body days, n sessions ending yesterday. */
async function data(n = 8) {
  const { routineFromTemplate } = await import(path.join(ROOT, 'routine.js')), routine = routineFromTemplate('full3'), sessions = [];
  Object.values(routine.lifts).forEach((l) => { l.seed = { sets: Array.from({ length: l.sets }, () => ({ w: 100, r: 10 })), bw: 190, date: day(-60) }; });
  for (let i = 0; i < n; i++) {
    const d = routine.days[i % 3], date = day(-1 - (n - 1 - i) * 2);
    sessions.push({ id: `s-${i}`, date, startedAt: 1, finishedAt: Date.parse(`${date}T18:00:00Z`), dayId: d.id, dayName: d.name, bw: 190, tags: [], note: '', cleanGate: true, effort: { clean: true, nearFailure: true, attempted: true },
      lifts: d.liftIds.map((id) => ({ liftId: id, name: id, status: 'done', held: false, target: [{ w: 100, r: 10 }], prescribed: routine.lifts[id].sets, work: Array.from({ length: routine.lifts[id].sets }, () => ({ w: 100, r: 10, done: true })), ramp: [], drop: [] })) });
  }
  const id = Object.keys(routine.lifts)[0];
  return { settings: { bodyweight: 190, restSec: 0 }, routine, events: [{ id: 'ev1', type: 'dismiss', liftId: id, ts: 5, date: day(-20) }], meta: { setupDone: true, setupAt: day(-60), focus: { 0: [id] }, seasons: [], seasonsSeen: [0, 1, 2, 3, 4, 5, 6], lastReviewAt: day(0) }, draft: null, sessions };
}
const asFile = (d) => ({ app: 'cbe-tracker', schema: 1, exportedAt: new Date().toISOString(), ...d });

(async () => {
  const sb = await S.start(); await sb.addUser('test@example.com');
  const srv = http.createServer((q, r) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (p.endsWith('/config.js')) { r.writeHead(200, { 'Content-Type': 'text/javascript' }); return r.end(`export const SUPABASE = { url: '${sb.url}', key: '${sb.key}' };`); }
    if (p.endsWith('/')) p += 'index.html'; const f = path.join(ROOT, p);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); r.end(p === '/app.js' ? fs.readFileSync(f, 'utf8') + HANDLE : fs.readFileSync(f));
  });
  await new Promise((f) => srv.listen(0, '127.0.0.1', f)); const url = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] }); let errs = [];
  const phone = async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await c.addInitScript(() => { window.__fail = null; const o = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { if (window.__fail && window.__fail(this.name, k, v)) throw new DOMException('Storage full', 'QuotaExceededError'); return o.apply(this, arguments); }; });
    c.on('page', (p) => p.on('pageerror', (e) => errs.push(e.message))); return c;
  };
  const open = async (c) => { const p = await c.newPage(); await p.goto(url); await p.waitForFunction(() => window.__t && __t.A); await sleep(250); return p; };
  const seeded = async (d) => { const c = await phone(), p = await open(c); await p.evaluate(async (d) => { await (await import('./store.js')).replaceAll(d); }, d || await data()); await p.reload(); await p.waitForSelector('.finish-bar'); await sleep(500); return [c, p]; };
  const disk = (p) => p.evaluate(async () => (await import('./store.js')).loadAll());
  const editS = async (p, id) => { await p.click('.tab[data-tab=history]'); await p.click('[data-act=hist-mode][data-m=sessions]'); await p.click(`[data-act=open-report][data-id="${id}"]`); await p.click('#sheet [data-act=edit-session]'); await p.waitForSelector('[data-es-note]'); };
  const tick = (p, only) => p.evaluate(async (only) => { const z = (ms) => new Promise((r) => setTimeout(r, ms)); for (let g = 0; g < 80; g++) { const x = [...document.querySelectorAll('.set.work [data-act="toggle-done"][aria-pressed="false"]')].find((e) => !only || e.closest('.card').id === `card-${only}`); if (!x) break; x.click(); await z(5); } await z(500); }, only);
  const firstLift = (p) => p.evaluate(() => Object.keys(__t.ensureDraft().lifts)[0]);
  const doneOf = (d, id) => (d && d.lifts[id] ? d.lifts[id].work.filter((s) => s.done).length : 0);
  const press = (p, act, id) => p.evaluate(([act, id]) => { const x = document.createElement('button'); x.dataset.act = act; if (id) x.dataset.id = id; document.body.appendChild(x); x.click(); x.remove(); }, [act, id]);
  const remote = (p, f, arg) => p.evaluate(async ([f, arg]) => { const t = __t, d = JSON.parse(JSON.stringify({ settings: t.db.settings, routine: t.db.routine, sessions: t.db.sessions, events: t.db.events, meta: t.db.meta })); new Function('d', 'arg', f)(d, arg); await t.cloudPut(d); t.cloudRefresh(); await new Promise((r) => setTimeout(r, 200)); }, [f, arg]);
  const signIn = async (p, r) => { await p.waitForSelector(`${r} [data-k=email]`); await p.fill(`${r} [data-k=email]`, 'test@example.com'); await p.click(`${r} form button[type=submit]`); await p.waitForSelector(`${r} [data-k=code]`); await p.fill(`${r} [data-k=code]`, sb.code('test@example.com')); await p.click(`${r} form[data-f=code] button[type=submit]`); };
  const wipe = () => sb.db.query("delete from slate_records where app='cbe'");
  const toastText = (p) => p.evaluate(() => (document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').innerText));
  const check = async (id, name, f) => {
    if (ONLY.length && !ONLY.includes(id)) return; errs = []; let ok = false, d;
    try { [ok, d] = await f(); if (ok && errs.length) { ok = false; d = errs[0]; } } catch (e) { d = `stopped: ${String(e.message).split('\n')[0].slice(0, 160)}`; }
    results.push({ id, name, ok: !!ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id.padEnd(5)} ${name}${ok ? '' : ` (${JSON.stringify(d)})`}`);
    await Promise.all(b.contexts().map((c) => c.close()));
  };

  // ---- 1. Import
  await check('B4', 'a backup with a part missing or damaged is refused and nothing changes', async () => {
    const [, p] = await seeded(), was = JSON.stringify(await disk(p)), bad = [], cut = async (n, f) => {
      const x = asFile(await data(5)); f(x); await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(x)) }); await sleep(250);
      if (await p.$('#confirm:not([hidden]) [data-act=confirm-yes]')) { await p.click('#confirm [data-act=confirm-yes]'); await sleep(400); bad.push(n); await p.evaluate(async (d) => { await (await import('./store.js')).replaceAll(d); }, JSON.parse(was)); await p.reload(); await p.waitForSelector('.finish-bar'); await sleep(300); }
    };
    await cut('no settings', (x) => { delete x.settings; }); await cut('no events', (x) => { delete x.events; }); await cut('no meta', (x) => { delete x.meta; }); await cut('no lifts in routine', (x) => { delete x.routine.lifts; });
    await cut('session without lifts', (x) => { delete x.sessions[1].lifts; }); await cut('session without sets', (x) => { delete x.sessions[1].lifts[0].work; }); await cut('session without effort', (x) => { delete x.sessions[1].effort; }); await cut('session without tags', (x) => { delete x.sessions[1].tags; });
    await cut('a set with no reps', (x) => { x.sessions[1].lifts[0].work[0].r = null; }); await cut('date 2026-13-45', (x) => { x.sessions[1].date = '2026-13-45'; }); await cut('lift without rep range', (x) => { delete Object.values(x.routine.lifts)[0].repMax; }); await cut('step back without sets', (x) => { x.events[0].type = 'stepback'; });
    errs = []; const now = JSON.stringify(await disk(p)); return [!bad.length && now === was, bad.length ? `taken anyway: ${bad.join(', ')}` : 'data changed'];
  });
  await check('B4b', 'a restore says how many sessions, lifts and plan changes would go, signed out too', async () => {
    const [, p] = await seeded(), f = asFile(await data(8)); f.sessions = f.sessions.slice(0, 5); f.events = []; const k = Object.keys(f.routine.lifts).pop(); delete f.routine.lifts[k]; f.routine.days.forEach((d) => { d.liftIds = d.liftIds.filter((x) => x !== k); });
    await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) }); await p.waitForSelector('#confirm:not([hidden]) h2'); const q = await p.innerText('#confirm'); await p.click('#confirm [data-act=confirm-no]');
    return [/3 sessions, 1 lift and 1 plan change/.test(q) && (await disk(p)).sessions.length === 8, q.slice(0, 220)];
  });
  await check('B4c', 'a complete backup still restores whole, twice, with an unfinished workout in it', async () => {
    const [, p] = await seeded(await data(2)), f = asFile(await data(8)); f.draft = { id: 'dr1', dayId: 'full-a', date: day(0), startedAt: 1, lifts: { [f.routine.days[0].liftIds[0]]: { target: [{ w: 100, r: 10 }], kind: 'rep', held: false, skipped: false, prescribed: 3, ramp: [], work: [{ w: 100, r: 10, done: true }, { w: '', r: 10, done: false }, { w: 100, r: 10, done: false }], drop: [] } } };
    for (let i = 0; i < 2; i++) { await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) }); await p.waitForSelector('#confirm:not([hidden]) h2'); await p.click('#confirm [data-act=confirm-yes]'); await sleep(600); }
    const d = await disk(p); return [d.sessions.length === 8 && doneOf(d.draft, f.routine.days[0].liftIds[0]) === 1, [d.sessions.length, d.draft && d.draft.id]];
  });

  await check('B4d', 'a restore counts the done sets of today\'s workout that the file lacks', async () => {
    const [, p] = await seeded(), id = await firstLift(p); await p.click('.set.work [data-act=toggle-done]'); await sleep(400); const f = asFile(await disk(p)); await tick(p, id); const n = doneOf((await disk(p)).draft, id) - 1;
    await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) }); await p.waitForSelector('#confirm:not([hidden]) h2'); const q = await p.innerText('#confirm'); return [n > 0 && q.includes(`loses ${n} done set`), q.slice(0, 260)];
  });

  // ---- 2. Edit session
  await check('B6', 'typed values survive a tap on a tag, Yes/No or done', async () => {
    const [, p] = await seeded(); await editS(p, 's-6'); await p.fill('[data-es="0"][data-i="0"][data-k=w]', '115'); await p.fill('[data-es-note]', 'typed'); await p.click('[data-act=es-tag][data-t=sleep]'); await p.click('[data-act=es-check][data-k=clean]'); await p.click('[data-act=es-save]'); await sleep(400);
    const s = (await disk(p)).sessions.find((x) => x.id === 's-6'); return [s.lifts[0].work[0].w === 115 && s.note === 'typed' && s.tags.includes('sleep') && !s.effort.clean, [s.lifts[0].work[0].w, s.note, s.tags]];
  });
  await check('B6b', 'Cancel drops everything', async () => {
    const [, p] = await seeded(); await editS(p, 's-6'); await p.click('[data-act=es-tag][data-t=sick]'); await p.click('[data-act=es-done][data-li="0"][data-i="0"]'); await p.click('#sheet [data-act=close-sheet]'); await sleep(150); await editS(p, 's-6');
    const on = await p.getAttribute('[data-act=es-tag][data-t=sick]', 'class'), set = await p.getAttribute('[data-act=es-done][data-li="0"][data-i="0"]', 'aria-pressed'); return [!/ on/.test(on) && set === 'true', [on, set]];
  });
  await check('B5', 'saving a note keeps a weight corrected on another device meanwhile', async () => {
    const [, p] = await seeded(); await editS(p, 's-6'); await p.fill('[data-es-note]', 'mine'); await remote(p, "d.sessions.find(s=>s.id==='s-6').lifts[0].work[0].w=120"); await p.click('[data-act=es-save]'); await sleep(400);
    const s = (await disk(p)).sessions.find((x) => x.id === 's-6'), m = await p.evaluate(() => __t.db.sessions.find((x) => x.id === 's-6').lifts[0].work[0].w); return [s.lifts[0].work[0].w === 120 && s.note === 'mine' && m === 120, [s.lifts[0].work[0].w, s.note, m]];
  });
  await check('B11', 'an update never reloads the page during an edit, and is offered after it', async () => {
    const [, p] = await seeded(); await p.reload(); await p.waitForSelector('.finish-bar'); await editS(p, 's-6'); await p.fill('[data-es-note]', 'typing'); await p.evaluate(() => { window.__same = 1; __t.swState.hadController = true; __t.onNewVersion(); }); await sleep(700);
    const kept = await p.evaluate(() => window.__same === 1 && document.querySelector('[data-es-note]') && document.querySelector('[data-es-note]').value); if (kept !== 'typing') return [false, 'reloaded'];
    await p.click('[data-act=es-save]'); await sleep(900); const s = (await disk(p)).sessions.find((x) => x.id === 's-6'); const after = await p.evaluate(() => (window.__same ? document.querySelector('#toast').innerText : 'reloaded')); return [s.note === 'typing' && /new version|reloaded/i.test(after), [s.note, after]];
  });

  // ---- 3. Sets already done
  await check('B3', 'a double tap on Save session saves and counts one workout', async () => {
    const [, p] = await seeded(); await tick(p); await p.click('[data-act=finish]'); await p.waitForSelector('[data-act=save-session]'); await p.evaluate(() => { const e = document.querySelector('[data-act=save-session]'); e.click(); e.click(); }); await sleep(600);
    const n = await p.evaluate(() => [__t.db.sessions.length, __t.A.sessionStats.length]), d = await disk(p); return [n[0] === 9 && n[1] === 9 && d.sessions.length === 9 && !(d.draft && doneOf(d.draft, Object.keys(d.draft.lifts)[0])), [n, d.sessions.length]];
  });
  await check('B3b', 'the same workout saved in two tabs: one session, and the second tab can\'t silently replace it', async () => {
    const [c, p] = await seeded(); await tick(p); const q = await open(c), L0 = await firstLift(q); await sleep(200);
    await q.evaluate((L0) => { __t.db.draft.lifts[L0].work[0].r = 3; }, L0); for (const x of [p, q]) { await x.evaluate(() => document.querySelector('[data-act=finish]').click()); await x.waitForSelector('[data-act=save-session]'); }
    await p.click('[data-act=save-session]'); await sleep(400); const first = (await disk(p)).sessions.find((s) => !/^s-/.test(s.id)); await q.bringToFront(); await q.evaluate(() => document.querySelector('[data-act=save-session]').click()); await sleep(600);
    const all = (await disk(p)).sessions, now = all.filter((s) => !/^s-/.test(s.id)); return [now.length === 1 && JSON.stringify(now[0].lifts) === JSON.stringify(first.lifts), [now.length, now[0] && now[0].lifts[0].work[0].r]];
  });
  await check('B7', 'deleting the training day during a workout keeps the sets done, and they save', async () => {
    const [, p] = await seeded(), id = await firstLift(p); await tick(p, id); await p.evaluate(() => { const t = __t; t.ui.tab = 'settings'; t.ui.set = { page: 'day', dayId: t.db.draft.dayId }; t.render(); }); await p.click('[data-act=delete-day]'); await p.click('#confirm [data-act=confirm-yes]'); await sleep(300); await p.click('.tab[data-tab=today]'); await sleep(200);
    const n = doneOf(await p.evaluate(() => __t.db.draft), id), seen = await p.evaluate((id) => !!document.getElementById(`card-${id}`), id); if (!n || !seen) return [false, `${n} done sets left, card shown ${seen}`];
    await p.click('[data-act=finish]'); await p.click('[data-act=save-session]'); await sleep(500); const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), e = s && s.lifts.find((x) => x.liftId === id); return [!!e && e.status === 'done' && e.work.filter((x) => x.done).length === n, e && e.status];
  });
  await check('B7b', 'archiving a lift, or taking it off the day, keeps its sets done and on screen', async () => {
    const [, p] = await seeded(), ids = await p.evaluate(() => Object.keys(__t.ensureDraft().lifts)); await tick(p, ids[0]); await tick(p, ids[1]); await p.evaluate((id) => { __t.openLiftForm(id); __t.render(); }, ids[0]); await p.click('[data-act=ef-archive]'); await p.click('#confirm [data-act=confirm-yes]'); await sleep(300);
    await p.evaluate(() => { const t = __t; t.ui.set = { page: 'day', dayId: t.db.draft.dayId }; t.render(); }); await p.click(`[data-act=lift-remove][data-id="${ids[1]}"]`); await sleep(300); await p.click('.tab[data-tab=today]'); await sleep(200);
    const r = await p.evaluate((ids) => ids.slice(0, 2).map((i) => [__t.db.draft.lifts[i] ? __t.db.draft.lifts[i].work.filter((s) => s.done).length : 0, !!document.getElementById(`card-${i}`)]), ids); return [r.every((x) => x[0] > 0 && x[1]), r];
  });
  await check('B7c', 'a lift deleted by another device during a workout: the app still opens, the sets are saved', async () => {
    const [, p] = await seeded(), id = await firstLift(p); await tick(p, id); await remote(p, 'delete d.routine.lifts[arg]; d.routine.days.forEach((x) => { x.liftIds = x.liftIds.filter((y) => y !== arg); });', id); await p.reload(); await p.waitForSelector('.finish-bar', { timeout: 4000 }); await p.click('[data-act=finish]'); await p.click('[data-act=save-session]'); await sleep(500);
    const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), e = s && s.lifts.find((x) => x.liftId === id); return [!!e && e.status === 'done' && e.work.filter((x) => x.done).length > 0, e];
  });
  await check('B9', 'clearing a ticked set\'s field never drops the set', async () => {
    const [, p] = await seeded(), id = await firstLift(p); await tick(p); await p.click(`#card-${id} [data-act=expand]`); const n = await p.locator(`#card-${id} .set.work`).count(); for (let i = 0; i < n; i++) { await p.fill(`#card-${id} .set.work[data-i="${i}"] input[data-f=r]`, ''); } await sleep(400);
    await p.evaluate(() => document.querySelector('[data-act=finish]').click()); await p.waitForSelector('[data-act=save-session]'); await p.click('[data-act=save-session]'); await sleep(500); const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), e = s && s.lifts.find((x) => x.liftId === id); return [!!e && e.status === 'done' && e.work.filter((x) => x.done && x.r > 0).length === n, e ? [e.status, e.work.length] : 'not saved'];
  });
  await check('D1', 'an idle second tab doesn\'t overwrite the sets ticked in the first', async () => {
    const [c, p] = await seeded(), q = await open(c), id = await firstLift(p); await sleep(300); await p.bringToFront(); await tick(p, id); const was = doneOf((await disk(p)).draft, id);
    await q.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(400); return [was > 0 && doneOf((await disk(p)).draft, id) === was, [was, doneOf((await disk(p)).draft, id)]];
  });

  await check('D2', 'finishing takes in a set ticked in another tab a moment before', async () => {
    const [c, p] = await seeded(), q = await open(c), ids = await p.evaluate(() => Object.keys(__t.ensureDraft().lifts)); await sleep(300); await tick(p, ids[0]); await p.evaluate(() => document.querySelector('[data-act=finish]').click()); await p.waitForSelector('[data-act=save-session]');
    await q.evaluate(async (id) => { __t.db.draft.lifts[id].work.forEach((s) => { s.done = true; }); await __t.saveKV('draft'); }, ids[1]); await p.click('[data-act=save-session]'); await sleep(600); const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), r = s && ids.slice(0, 2).map((i) => s.lifts.find((e) => e.liftId === i).status); return [!!r && r.every((x) => x === 'done'), r];
  });
  await check('D3', 'two different workouts in two tabs, both with sets done: neither is lost', async () => {
    const [c, p] = await seeded(), q = await open(c); await sleep(300); const other = await p.evaluate(() => __t.db.routine.days.find((d) => d.id !== __t.db.draft.dayId).id); await tick(p, await firstLift(p));
    await q.evaluate(async (other) => { const t = __t; t.db.draft = { ...JSON.parse(JSON.stringify(t.db.draft)), id: 'second', dayId: other, lifts: {} }; t.ensureDraft(); const id = Object.keys(t.db.draft.lifts)[0]; t.db.draft.lifts[id].work.forEach((s) => { s.done = true; }); await t.saveKV('draft'); }, other); await p.close(); await q.reload(); await q.waitForSelector('.finish-bar'); await sleep(300);
    const seen = []; for (let i = 0; i < 2; i++) { await q.evaluate(() => { document.querySelector('[data-act=finish]').click(); }); await q.waitForSelector('[data-act=save-session]', { timeout: 3000 }); await q.click('[data-act=save-session]'); await sleep(500); await q.click('#sheet [data-act=close-sheet]'); await sleep(500); seen.push((await disk(q)).sessions.length); } return [seen[1] === 10, seen];
  });
  await check('D4', 'skipping a lift after a set was done keeps that set in the record, unscored', async () => {
    const [, p] = await seeded(), id = await firstLift(p); await tick(p); await p.click(`#card-${id} [data-act=expand]`); await p.click(`#card-${id} [data-act=skip]`); await sleep(200); await p.click('[data-act=finish]'); await p.click('[data-act=save-session]'); await sleep(500); const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), e = s.lifts.find((x) => x.liftId === id), scored = await p.evaluate(([sid, id]) => __t.A.perLift[id].timeline.some((t) => t.sessionId === sid), [s.id, id]);
    return [e.status === 'skipped' && e.work.filter((x) => x.done).length > 0 && !scored, [e.status, e.work.length, scored]];
  });
  await check('T2', 'a save waiting in line and a sync right behind it keep what a second tab saved', async () => {
    const [c, p] = await seeded(), q = await open(c); await sleep(300); await q.evaluate(async () => { __t.db.settings.barWeight = 33; await __t.store.kvSet('settings', { ...__t.db.settings }); });
    await p.evaluate(async () => { const t = __t; t.db.settings.bodyweight = 177; const a = t.saveKV('settings'), d = JSON.parse(JSON.stringify({ settings: t.db.settings, routine: t.db.routine, sessions: t.db.sessions, events: t.db.events, meta: t.db.meta })); d.sessions[0].note = 'account'; const b = t.cloudPut(d); await a; await b; }); const d = await disk(p); return [d.settings.barWeight === 33 && d.settings.bodyweight === 177 && d.sessions.some((s) => s.note === 'account'), [d.settings.barWeight, d.settings.bodyweight]];
  });

  // ---- 4. "Saved" only when it was
  await check('B8', 'storage full: no message says saved, a bar says it isn\'t', async () => {
    const [, p] = await seeded(); await p.click('.tab[data-tab=settings]'); await p.evaluate(() => { window.__fail = (s, k) => k !== 'cloudSync'; }); await p.fill('#bw', '222'); await p.press('#bw', 'Tab'); await sleep(300); const a = await toastText(p);
    await p.click('[data-act=set-page][data-p=rules]'); await p.fill('#r-numberWindow', '9'); await p.click('[data-act=rules-save]'); await sleep(300); const b2 = await toastText(p), page = await p.innerText('body'), d = await disk(p);
    return [!/^(?!not ).*saved/i.test(a.replace(/^Not saved/i, 'not ')) && !/Rules saved/.test(b2) && /NOT SAVED/.test(page) && d.settings.bodyweight === 190, [a, b2]];
  });
  await check('B8b', 'saveKV says whether it worked, and the change is saved once there is room again', async () => {
    const [, p] = await seeded(); const r = await p.evaluate(async () => { const t = __t; window.__fail = (s, k) => k === 'settings'; t.db.settings.bodyweight = 222; const bad = await t.saveKV('settings'); window.__fail = null; const good = await t.saveKV('routine'); await new Promise((r) => setTimeout(r, 400)); return [bad, good, !!document.getElementById('not-saved')]; });
    const bw = (await disk(p)).settings.bodyweight; return [r[0] === false && r[1] === true && bw === 222 && !r[2], [...r, bw]];
  });

  // ---- 5. Two tabs in the same instant
  await check('T1', 'two tabs save in the same instant, 40 times: both changes are kept every time', async () => {
    const [c, p] = await seeded(), q = await open(c); let lost = 0; await sleep(300);
    for (let i = 0; i < 40; i++) {
      const go = (x, me) => x.evaluate(async ([i, me]) => { const t = __t, L = Object.values(t.db.routine.lifts); if (me === 'a') { t.db.settings.bodyweight = 150 + i; L[0].increment = 1 + i; t.db.meta.lastReviewAt = `2027-01-${String((i % 28) + 1).padStart(2, '0')}`; } else { t.db.settings.barWeight = 20 + i; L[1].increment = 1 + i; t.db.meta.seasonsSeen = [...t.db.meta.seasonsSeen, 100 + i]; } t.db.events.push({ id: `${me}-${i}`, type: 'dismiss', liftId: L[0].id, ts: 1000 + i, date: '2026-12-01' }); await Promise.all(['settings', 'routine', 'events', 'meta'].map((k) => t.saveKV(k))); }, [i, me]);
      await Promise.all([go(p, 'a'), go(q, 'b')]); const d = await disk(p), L = Object.values(d.routine.lifts);
      if (d.settings.bodyweight !== 150 + i || d.settings.barWeight !== 20 + i || L[0].increment !== 1 + i || L[1].increment !== 1 + i || d.events.length !== 1 + 2 * (i + 1) || !d.meta.seasonsSeen.includes(100 + i) || d.meta.lastReviewAt !== `2027-01-${String((i % 28) + 1).padStart(2, '0')}`) lost++;
    }
    return [!lost, `${lost} of 40 rounds lost something`];
  });

  // ---- 6. The repeating target
  for (const [eq, w, r] of [['cable', 50, 10], ['dumbbell', 60, 10], ['barbell', 200, 10]]) await check(`B14${eq[0]}`, `${eq} ${w}x${r}: a target you hit is never asked again`, async () => {
    const c = await phone(), p = await open(c); const x = await p.evaluate(async ([eq, w, r]) => { const L = await import('./logic.js'), R = await import('./routine.js'), l = R.makeLift('x', 'x', eq, 3, r); l.seed = { sets: [1, 2, 3].map(() => ({ w, r })), bw: 190, date: '2026-01-01' }; const items = []; let same = 0, prev = ''; for (let k = 0; k < 40; k++) { const t = L.replayLift(l, items).target.sets, s = L.fmtSets(t); if (s === prev) same++; prev = s; items.push({ kind: 'session', sessionId: `s${k}`, date: L.addDays('2026-01-02', k * 3), ts: k, bw: 190, entry: { status: 'done', prescribed: 3, target: t, work: t.map((y) => ({ ...y, done: true })) } }); } return [same, prev]; }, [eq, w, r]);
    return [x[0] === 0, `repeated ${x[0]} times, still at ${x[1]}`];
  });

  await check('K1', 'cable stack set to 11+5.5: no target of 12, and no "3 missed" over a weight that isn\'t there', async () => {
    const { routineFromTemplate } = await import(path.join(ROOT, 'routine.js')), d = await data(0), id = 'overhead-cable-fly'; d.routine = routineFromTemplate('split4'); Object.values(d.routine.lifts).forEach((l) => { l.seed = { sets: Array.from({ length: l.sets }, () => ({ w: 22, r: 10 })), bw: 190, date: day(-60) }; }); d.routine.lifts[id].seed.sets = [{ w: 16.5, r: 10 }, { w: 12, r: 12 }]; d.routine.lifts[id].ramp = [{ w: 16.5, r: 11 }];
    d.events = []; d.meta.focus = { 0: [] }; d.settings.restSec = 0; d.sessions = [-22, -12, -1].map((n, i) => ({ id: `c-${i}`, date: day(n), startedAt: 1, finishedAt: i + 1, dayId: 'legs', dayName: 'Legs', bw: 190, tags: [], note: '', cleanGate: true, effort: { clean: true, nearFailure: true, attempted: true }, lifts: [{ liftId: id, name: id, status: 'done', held: false, target: [{ w: 16.5, r: 11 }, { w: 12, r: 12 }], prescribed: 2, work: [{ w: 16.5, r: 11, done: true }, { w: 11, r: 12, done: true }], ramp: [], drop: [] }] }));
    const [, p] = await seeded(d), before = await p.innerText(`#card-${id}`); if (process.env.SHOTS) await p.locator(`#card-${id}`).screenshot({ path: `${process.env.SHOTS}/cable-before.png` });
    await p.click('.tab[data-tab=settings]'); await p.fill('#stk-cable', '11+5.5'); await p.press('#stk-cable', 'Tab'); await sleep(400); await p.click('.tab[data-tab=today]'); await sleep(300); const after = await p.innerText(`#card-${id}`), w = await p.evaluate((id) => __t.db.draft.lifts[id].work.map((s) => s.w), id); if (process.env.SHOTS) await p.locator(`#card-${id}`).screenshot({ path: `${process.env.SHOTS}/cable-after.png` });
    return [/3 missed/.test(before) && !/3 missed/.test(after) && w.every((x) => [11, 16.5, 22].includes(x)), [w, /3 missed/.test(after)]];
  });

  // ---- 7. The rest
  await check('B10', 'picking next season\'s focus leaves last season\'s list alone', async () => {
    const d = await data(4); d.sessions.forEach((s, i) => { s.date = day(-90 + i); }); d.meta.seasonsSeen = []; const [, p] = await seeded(d); const was = await p.evaluate(() => JSON.stringify(__t.db.meta.focus[0])); await p.evaluate(() => { __t.ui.sheet = null; __t.ACT['open-season-end']({ dataset: { i: '0' } }); }); await p.click('#sheet [data-act=next-focus].on'); const now = await p.evaluate(() => JSON.stringify(__t.db.meta.focus[0])); return [was === now, [was, now]];
  });
  await check('B12', 'an untouched workout moves on: to today, and to the day that is up', async () => {
    const [, p] = await seeded(), was = await p.evaluate(() => __t.ensureDraft().dayId); await remote(p, "const s=JSON.parse(JSON.stringify(d.sessions[0]));s.id='other';s.dayId=arg[0];s.date=arg[1];s.finishedAt=Date.now();d.sessions.push(s)", [was, day(0)]);
    const r = await p.evaluate(() => [__t.db.draft.dayId, __t.L.nextDayId(__t.rotation(), __t.lastSession().dayId)]); return [r[0] === r[1], r];
  });
  await check('B12b', 'the first set ticked after midnight belongs to today', async () => {
    const [, p] = await seeded(); await p.evaluate((y) => { __t.db.draft.date = y; }, day(-1)); await p.click('.set.work [data-act=toggle-done]'); const d = await p.evaluate(() => __t.db.draft.date); return [d === day(0), [d, day(0)]];
  });
  await check('B13', 'a second device shows the same seasons after the season length changed', async () => {
    const d = await data(6); d.sessions.forEach((s, i) => { s.date = day(-100 + i * 3); }); d.meta.seasons = [{ start: day(-100), weeks: 8 }]; d.settings.seasonWeeks = 4; const [, p] = await seeded(d); await p.evaluate(() => { document.querySelector('[data-act=close-sheet]')?.click(); }); await p.click('.tab[data-tab=settings]'); await signIn(p, '#account'); await until(async () => (await sb.rows("where app='cbe' and store='session'")).length === 6); await sleep(500);
    const q = await open(await phone()); await q.click('[data-act=account]'); await signIn(q, '.acct-sheet'); await until(() => q.evaluate(() => __t.A && __t.A.sessionStats.length === 6)); await sleep(500); const s = [await p.evaluate(() => JSON.stringify(__t.A.seasons)), await q.evaluate(() => JSON.stringify(__t.A.seasons))]; await wipe(); return [s[0] === s[1], s];
  });
  await check('B15', 'pull-ups with no bodyweight saved that day: no -100%, and no award for nothing', async () => {
    const c = await phone(), p = await open(c); const r = await p.evaluate(async () => { const L = await import('./logic.js'), R = await import('./routine.js'), mk = (seedBw, bws) => { const l = R.makeLift('pu', 'Pull-up', 'bodyweight', 3, 8); l.seed = { sets: [1, 2, 3].map(() => ({ w: 0, r: 8 })), bw: seedBw, date: '2026-10-01' }; const sessions = bws.map((bw, i) => ({ id: `s${i}`, date: L.addDays('2026-10-02', i * 3), finishedAt: i, dayId: 'd', bw, tags: [], effort: { clean: true, nearFailure: true, attempted: true }, lifts: [{ liftId: 'pu', status: 'done', prescribed: 3, target: [], work: [1, 2, 3].map(() => ({ w: 0, r: 8, done: true })) }] })); const A = L.analyze({ settings: {}, routine: { days: [], lifts: { pu: l } }, sessions, events: [], meta: {} }, '2026-12-30'), x = L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: 0, sessions: A.sessionStats }).perLift[0]; return [x.pct === null ? null : Math.round(x.pct), x.cbe]; }; return [mk(190, [190, null, null]), mk(null, [null, null, null])]; });
    return [r[0][0] === 0 && r[0][1] === false && r[1][1] !== true, r];
  });
  await check('B16', 'the two-week review covers 14 days', async () => {
    const c = await phone(), p = await open(c); const r = await p.evaluate(async () => { const L = await import('./logic.js'); const x = L.buildReview({ settings: L.DEFAULT_SETTINGS, perLift: {}, seasons: [], currentSeason: -1, slip: {}, sessionStats: Array.from({ length: 30 }, (_, i) => ({ date: L.addDays('2026-12-30', -29 + i), effort: 1, rating: 1000, tags: [] })) }, {}, '2026-12-30', null, null).consistency.twoWeeks; return [x.count, x.perWeek]; }); return [r[0] === 14 && r[1] === 7, r];
  });
  await check('B17', 'after cancelling Finish, a workout from another device shows up', async () => {
    const [, p] = await seeded(); await p.click('.set.work [data-act=toggle-done]'); await p.click('[data-act=finish]'); await p.click('#sheet [data-act=close-sheet]'); await sleep(200); await p.evaluate(() => document.activeElement && document.activeElement.blur()); await remote(p, "const s=JSON.parse(JSON.stringify(d.sessions[0]));s.id='other';d.sessions.push(s)"); const n = await p.evaluate(() => __t.A.sessionStats.length); return [n === 9, n];
  });
  await check('B18', 'signing in on a new device adds no starter lifts, and a lift without starting sets opens', async () => {
    const [, p] = await seeded(); await p.click('.tab[data-tab=settings]'); await signIn(p, '#account'); await until(async () => (await sb.rows("where app='cbe' and store='session'")).length === 8); const was = (await sb.rows("where app='cbe' and store='lift' and not deleted")).length;
    const q = await open(await phone()); await q.click('[data-act=account]'); await signIn(q, '.acct-sheet'); await until(() => q.evaluate(() => __t.A && __t.A.sessionStats.length === 8)); await sleep(1800); const now = (await sb.rows("where app='cbe' and store='lift' and not deleted")).length, here = await q.evaluate(() => Object.keys(__t.db.routine.lifts).length), dead = (await sb.rows("where app='cbe' and deleted")).length;
    const form = await q.evaluate(async () => { const t = __t, R = await import('./routine.js'); t.db.routine.lifts.bare = R.makeLift('bare', 'Bare', 'cable', 3, 10); try { t.openLiftForm('bare'); t.render(); return !!document.querySelector('#ef-name'); } catch (e) { return e.message; } }); await wipe(); return [was === now && here === was && !dead && form === true, { was, now, here, dead, form }];
  });
  await check('B19', 'the desk never gets a deleted workout, and hears when the days are reordered', async () => {
    const d = await data(8); d.settings.hubUrl = 'https://127.0.0.1:9/x/'; d.settings.hubKey = 'made-up'; const [, p] = await seeded(d); const r = await p.evaluate(async (today) => { const t = __t, D = await import('./desk.js'), z = (ms) => new Promise((r) => setTimeout(r, ms)); window.fetch = async () => { throw new TypeError('offline'); }; const s = t.db.sessions[7]; s.date = today; await D.sendSessionEvent(t.db, t.A, s); const b = document.createElement('button'); b.dataset.id = s.id; const q = t.ACT['delete-session'](b); await z(100); document.querySelector('#confirm [data-act=confirm-yes]').click(); await q; await z(200); const sent = []; window.fetch = async (u, o) => { sent.push(JSON.parse(o.body)); return new Response('{}', { status: 200 }); }; await D.flushOutbox(t.db); const ev = sent.filter((x) => x.kind === 'cbe_event').length; await z(1800); sent.length = 0; const m = document.createElement('button'); m.dataset.id = t.db.routine.days[2].id; m.dataset.d = '-1'; await t.ACT['day-move'](m); await z(1900); const last = sent.filter((x) => x.kind === 'cbe').pop(); return [ev, last ? last.split.join(',') : 'nothing sent', t.db.routine.days.map((x) => x.name).join(',')]; }, day(0)); return [r[0] === 0 && r[1] === r[2], r];
  });
  await check('B20', 'a lift taken off its last day stays in History and in All lifts', async () => {
    const [, p] = await seeded(); const r = await p.evaluate(() => { const t = __t, id = t.db.sessions[0].lifts[0].liftId; t.db.routine.days.forEach((d) => { d.liftIds = d.liftIds.filter((x) => x !== id); }); t.recompute(); t.ui.hist.mode = 'lifts'; return [t.historyView().includes(`data-id="${id}"`), t.allLiftsPage().includes(`data-id="${id}"`)]; }); return [r[0] && r[1], r];
  });
  await check('B21', '12 sets with the last one missed by a rep: no freeze', async () => {
    const c = await phone(), p = await open(c); const r = await p.evaluate(async () => { const L = await import('./logic.js'), t = Array.from({ length: 12 }, () => ({ w: 100, r: 10 })), a = performance.now(), h = L.evaluateTarget(t, t.map((s, i) => ({ ...s, r: i === 11 ? 9 : 10, done: true }))).hit; return [Math.round(performance.now() - a), h]; }); return [r[0] < 50 && !r[1], `${r[0]} ms for 12 sets`];
  });
  await check('B22', 'six years of workouts with one-week seasons recalculate in under half a second', async () => {
    const c = await phone(), p = await open(c); const ms = await p.evaluate(async (d) => { const L = await import('./logic.js'), C = await import('./career.js'), S = []; for (let i = 0; i < 1200; i++) { const s = JSON.parse(JSON.stringify(d.sessions[i % 6])); s.id = `x${i}`; s.date = L.addDays('2021-01-01', Math.floor(i * 1.8)); S.push(s); } const st = { ...d, sessions: S, settings: { ...d.settings, seasonWeeks: 1 }, meta: { ...d.meta, seasons: [] } }; const a = performance.now(); C.career(L.analyze(st, '2026-12-30'), '2026-12-30'); return Math.round(performance.now() - a); }, await data(6)); return [ms < 500, `${ms} ms`];
  });
  await check('C5', 'a workout that can\'t be sent while another is on its way to the desk is sent later', async () => {
    const d = await data(8); d.settings.hubUrl = 'https://127.0.0.1:9/x/'; d.settings.hubKey = 'made-up'; const [, p] = await seeded(d); const r = await p.evaluate(async (today) => { const t = __t, D = await import('./desk.js'), z = (ms) => new Promise((r) => setTimeout(r, ms)), sent = [], [a, b] = t.db.sessions.slice(-2); let off = true, slow = 0; window.fetch = async (u, o) => { const x = JSON.parse(o.body); if (off && x.sessionId === b.id) throw new TypeError('offline'); if (x.sessionId === a.id && !slow++) await z(600); if (x.sessionId) sent.push(x.sessionId); return new Response('{}', { status: 200 }); }; a.date = b.date = today; const one = D.sendSessionEvent(t.db, t.A, a); await z(120); const two = D.sendSessionEvent(t.db, t.A, b); await one; await two; await z(500); off = false; await D.flushOutbox(t.db); await z(400); return [...new Set(sent)].sort(); }, day(0)); const left = await p.evaluate(async () => ((await (await import('./store.js')).kvGet('hub')) || {}).outbox); return [r.length === 2 && (left || []).length === 0, [r, left]];
  });
  await check('C6', 'the phone closes the database: the next save opens it again', async () => {
    const c = await phone(); await c.addInitScript(() => { const o = IDBFactory.prototype.open; window.__dbs = []; IDBFactory.prototype.open = function (...a) { const r = o.apply(this, a); r.addEventListener('success', () => window.__dbs.push(r.result)); return r; }; }); const p = await open(c); await p.evaluate(async (d) => { await (await import('./store.js')).replaceAll(d); }, await data()); await p.reload(); await p.waitForSelector('.finish-bar'); await sleep(500);
    await p.evaluate(async () => { window.__dbs.forEach((d) => d.close()); __t.db.settings.bodyweight = 201; await __t.saveKV('settings'); }); await sleep(200); const q = await open(c), bw = (await disk(q)).settings.bodyweight; return [bw === 201, bw];
  });

  await b.close(); srv.close(); await sb.stop(); const bad = results.filter((r) => !r.ok).length; if (process.env.JSON_OUT) fs.writeFileSync(process.env.JSON_OUT, JSON.stringify(results)); console.log(`${results.length - bad} of ${results.length} pass`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
