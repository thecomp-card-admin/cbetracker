// The v2.7 progression rules in the real app, and the rules mark against the real v2.6.0 code. Made-up data only.
//   KIT=/path/to/guess-the-comp CHROME=/usr/bin/google-chrome node tools/e2e/rules.cjs /tmp/old [folder for screenshots]
//   (/tmp/old = git archive backup/v2.6.0 --prefix=old/ | tar x -C /tmp)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.KIT + '/node_modules/playwright');
const ROOT = path.resolve(__dirname, '../..'), OLD = path.resolve(process.argv[2] || ''), SHOTS = process.argv[3];
if (!process.argv[2] || !fs.existsSync(path.join(OLD, 'app.js'))) { console.error('Give the folder of v2.6.0.'); process.exit(2); }
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const HANDLE = '\nwindow.__t={get db(){return db},get A(){return A},ui,L,render,recompute};';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let dir = ROOT, bad = 0;
const ok = (name, c, d) => { if (!c) bad += 1; console.log(`${c ? 'PASS' : 'FAIL'} ${name}${c ? '' : ` ${JSON.stringify(d)}`}`); };

function data(marked) {
  const lift = (id, equipment, sets, w, r, over) => ({ id, name: id, equipment, sets, reps: r, repMin: 10, repMax: equipment === 'plate' ? 10 : 12, increment: equipment === 'plate' ? 2.5 : 5, perSide: false, base: 0, showBase: false, bodyweight: false, ramp: [], drop: [], note: '', hold: null, archived: false, seed: { sets: Array.from({ length: sets }, () => ({ w, r })), bw: 180, date: iso(-30) }, ...over });
  const lifts = { pull: lift('pull', 'plate', 2, 100, 10, { name: 'Made-up pulldown', ramp: [{ w: 45, r: 10 }, { w: 70, r: 10 }] }), row: lift('row', 'machine', 2, 100, 10, { name: 'Made-up row' }) };
  const t = [{ w: 102.5, r: 10 }, { w: 102.5, r: 10 }], m = marked ? { rules: 27 } : {};
  const sessions = [-8, -4].map((n, i) => ({ id: `s-${i}`, date: iso(n), startedAt: 1, finishedAt: Date.parse(`${iso(n)}T18:00:00Z`), dayId: 'd', dayName: 'Day', bw: 180, tags: i ? ['sleep'] : [], note: '', cleanGate: true, ...m, effort: { clean: true, nearFailure: true, attempted: true },
    lifts: [{ liftId: 'pull', name: 'Made-up pulldown', status: 'done', held: false, target: t, prescribed: 2, work: t.map((s) => ({ ...s, r: 8, done: true })), ramp: [], drop: [], ...m }] }));
  return { settings: { bodyweight: 180, restSec: 0 }, routine: { days: [{ id: 'd', name: 'Day', liftIds: ['pull', 'row'] }], lifts }, events: [], meta: { setupDone: true, setupAt: iso(-30), focus: {}, seasons: [], seasonsSeen: [], lastReviewAt: iso(0), lastExportAt: iso(0) }, sessions };
}

(async () => {
  const srv = http.createServer((q, r) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    if (p.endsWith('/config.js')) { r.writeHead(200, { 'Content-Type': 'text/javascript' }); return r.end("export const SUPABASE = { url: '', key: '' };"); }
    const f = path.join(dir, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); r.end(p === '/app.js' ? fs.readFileSync(f, 'utf8') + HANDLE : fs.readFileSync(f));
  });
  await new Promise((f) => srv.listen(0, '127.0.0.1', f)); const url = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] }), errs = [];
  const open = async (d, scheme = 'dark') => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: scheme }), p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(url); await p.waitForFunction(() => window.__t && __t.A); await sleep(200);
    await p.evaluate(async (d) => { await (await import('./store.js')).replaceAll(d); }, d); await p.reload(); await p.waitForSelector('.finish-bar'); await sleep(200); return p;
  };
  const disk = (p) => p.evaluate(async () => (await import('./store.js')).loadAll());
  const target = (p, id = 'pull') => p.evaluate((id) => __t.L.fmtSets(__t.A.perLift[id].target.sets), id);
  const past = (p) => p.evaluate(() => JSON.stringify(__t.A.sessionStats.map((s) => [s.id, s.rating, s.hits, s.targets])));
  const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `${n}.png`) }); } };

  // ---- the back-off on the card
  for (const scheme of ['dark', 'light']) {
    const p = await open(data(true), scheme), card = await p.innerText('#card-pull');
    ok(`${scheme}: the card says it backed off, from and to, and why`, /Backed off: 102\.5 → 95 lb/.test(card) && /two sessions in a row/.test(card) && /95/.test(await p.innerText('#card-pull .tgt')), card);
    await p.fill('#card-pull .set.ramp[data-i="1"] input[data-f=w]', '95'); await p.click('#card-pull .set.ramp[data-i="1"] [data-act=toggle-done]'); await sleep(200);
    const shown = (i) => p.isVisible(`#card-pull .set.ramp[data-i="${i}"] .counts-note`);
    ok(`${scheme}: a warm-up at working weight says it counts, the light one doesn't`, await shown(1) && !await shown(0), [await shown(1), await shown(0)]);
    ok(`${scheme}: nothing sticks out of the screen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(p, `backoff-${scheme}`);
  }
  // ---- one step down is over 10%: the reps go first
  for (const scheme of ['dark', 'light']) {
    const d = data(true), t = [{ w: 20, r: 12 }, { w: 20, r: 12 }]; Object.assign(d.routine.lifts.pull, { equipment: 'cable', name: 'Made-up raise', stack: '10, 15, 20, 25', repMax: 15, seed: { sets: [{ w: 20, r: 12 }, { w: 20, r: 11 }], bw: 180, date: iso(-30) } });
    d.sessions.forEach((s) => { s.lifts[0].target = t; s.lifts[0].work = t.map((x) => ({ ...x, r: 8, done: true })); });
    const p = await open(d, scheme), card = await p.innerText('#card-pull');
    ok(`${scheme}: reps go down first and the card says so`, /Backed off: 20 × 12 → × 8\./.test(card) && /Keep 20 × 12/.test(card) && await target(p) === '20 × 8/8', [card, await target(p)]);
    await shot(p, `reps-first-${scheme}`);
    if (scheme === 'light') { await p.click('#card-pull [data-act=sb-dismiss]'); await sleep(400); ok('Keep brings the 12 reps back', await target(p) === '20 × 12/12', await target(p)); }
  }
  // ---- a set left out is not lowered, and at the lightest weight the reps you did are asked
  {
    const d = data(true); Object.assign(d.routine.lifts.pull, { sets: 3, seed: { sets: [1, 2, 3].map(() => ({ w: 100, r: 10 })), bw: 180, date: iso(-30) } });
    d.sessions.forEach((s) => { const e = s.lifts[0]; e.prescribed = 3; e.target = [1, 2, 3].map(() => ({ w: 102.5, r: 10 })); e.work = e.target.map((x, i) => ({ ...x, done: i < 2 })); });
    const p = await open(d), card = await p.innerText('#card-pull');
    ok('a third set left out twice: same target, no back-off on the card', await target(p) === '102.5 × 10/10/10' && !/Backed off|Keep/.test(card), [await target(p), card]);
    const u = data(true), t = [8, 7, 7].map((r) => ({ w: 0, r })); Object.assign(u.routine.lifts.pull, { equipment: 'bodyweight', bodyweight: true, name: 'Made-up pull-up', sets: 3, repMin: 6, repMax: 10, increment: 5, ramp: [], seed: { sets: [8, 7, 6].map((r) => ({ w: 0, r })), bw: 180, date: iso(-30) } });
    u.sessions.forEach((s) => { const e = s.lifts[0]; e.prescribed = 3; e.target = t; e.work = [8, 5, 3].map((r) => ({ w: 0, r, done: true })); });
    const q = await open(u), txt = await q.innerText('#card-pull'), low = await q.evaluate(() => __t.A.perLift.pull.target.sets.map((s) => s.r).join('/'));
    ok('bodyweight only: the target goes to the reps done, and the card says so', low === '8/5/3' && /Backed off/.test(txt) && /hit it 3 more times, or beat it/.test(txt), [low, txt]); await shot(q, 'lightest');
  }
  // ---- keep the weight
  {
    const p = await open(data(true)); await p.click('#card-pull [data-act=sb-dismiss]'); await sleep(400); const d = await disk(p), txt = await p.innerText('#card-pull');
    ok('Keep: the old target is back, on the card and in the saved workout', await target(p) === '102.5 × 10/10' && !/Backed off/.test(txt) && d.draft.lifts.pull.target[0].w === 102.5 && d.events[0].type === 'dismiss', [await target(p), d.events]);
    const q = await open({ ...data(true), events: d.events }); ok('Keep: another device with the same records asks the same', await target(q) === '102.5 × 10/10', await target(q));
    const r = await open(data(true)); await r.click('.tab[data-tab=review]'); await sleep(200); const rev = await r.innerText('#app, main, body'); ok('Review lists the back-off', /Backed off: 102\.5 → 95 lb/.test(rev)); await shot(r, 'review');
    await r.evaluate(() => document.querySelector('[data-act=sb-dismiss]').scrollIntoView()); await r.click('[data-act=sb-dismiss]'); await sleep(300); ok('Keep works from the Review too', await target(r) === '102.5 × 10/10');
  }
  // ---- a workout saved by this version: warm-up + one good set completes a 2-set target; the unfinished set is not hidden
  {
    const p = await open(data(true));
    await p.fill('#card-pull .set.ramp[data-i="1"] input[data-f=w]', '95'); await p.click('#card-pull .set.ramp[data-i="1"] [data-act=toggle-done]'); await p.click('#card-pull .set.work[data-i="0"] [data-act=toggle-done]'); await sleep(300);
    await p.click('[data-act=finish]'); await p.waitForSelector('#sheet [data-act=save-session]'); const fin = await p.innerText('#sheet');
    ok('Finish does not call the lift short of a set', !/Missing sets/.test(fin), fin.slice(0, 200));
    await p.click('#sheet [data-k=clean]'); await p.click('#sheet [data-act=save-session]'); await sleep(600);
    const s = (await disk(p)).sessions.find((x) => !/^s-/.test(x.id)), e = s && s.lifts.find((x) => x.liftId === 'pull');
    ok('the session and its lifts carry the mark', !!s && s.rules === 27 && s.lifts.every((x) => x.rules === 27), s);
    ok('the record still says warm-up, and the second set is still not done', !!e && e.ramp[1].done && e.ramp[1].w === 95 && e.work.filter((x) => x.done).length === 1, e);
    ok('the target counts as hit and the lift climbs', await target(p) === '97.5 × 10/10', await target(p));
  }
  // ---- old sessions keep the old rules, also after an edit here
  const edit = async (p, id, note) => { await p.click('.tab[data-tab=history]'); await p.click('[data-act=hist-mode][data-m=sessions]'); await p.click(`[data-act=open-report][data-id="${id}"]`); await p.click('#sheet [data-act=edit-session]'); await p.fill('[data-es-note]', note); await p.click('[data-act=es-save]'); await sleep(500); };
  {
    const p = await open(data(false)); ok('two misses saved by v2.6 back nothing off', await target(p) === '102.5 × 10/10' && !/Backed off/.test(await p.innerText('#card-pull')), await target(p));
    const was = await past(p); await edit(p, 's-0', 'edited in 2.7'); const s = (await disk(p)).sessions.find((x) => x.id === 's-0');
    ok('editing an old session here adds no mark and changes no score', s.note === 'edited in 2.7' && !('rules' in s) && s.lifts.every((x) => !('rules' in x)) && await past(p) === was, s);
  }
  // ---- v2.6.0 opens, edits and keeps what this version saved; then back again
  {
    const p = await open(data(true)), was = [await past(p), await target(p)];
    dir = OLD; const o = await open(data(true)), before = JSON.stringify((await disk(o)).sessions); await o.click('.tab[data-tab=history]'); await sleep(200);
    ok('v2.6.0 opens it and leaves every stored field alone', JSON.stringify((await disk(o)).sessions) === before);
    await edit(o, 's-1', 'edited in 2.6'); const d = await disk(o), s = d.sessions.find((x) => x.id === 's-1');
    ok('v2.6.0 keeps the mark when it edits and saves', s.note === 'edited in 2.6' && s.rules === 27 && s.lifts.every((x) => x.rules === 27), s);
    dir = ROOT; const back = await open({ ...data(true), sessions: d.sessions }); ok('back on this version: same scores, same target', await past(back) === was[0] && await target(back) === was[1], [await past(back), was]);
  }
  ok('no page errors', !errs.length, errs);
  await b.close(); srv.close(); console.log(bad ? `${bad} FAILED` : 'all pass'); process.exit(bad ? 1 : 0);
})();
