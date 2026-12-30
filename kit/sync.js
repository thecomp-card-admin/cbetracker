// Comp Kit sync (v1.0): keeps an app's local copy in step with the signed-in account.
// The local copy stays the working copy (works offline); this file only moves records.
//
// The app describes its data as records: toRecords(data) -> [{ store, id, data, u? }] and
// apply(data, store, id, value|null) to write one back (null = deleted).
// The store (kit/store.js, or an adapter like CBE's cloud.js) keeps data and history together and hands both to
// tx(fn): fn changes them, then all of it is saved or none of it. If it can't be saved, nothing here moves on.
//
// Rules:
// - A delete is sent only for a record the store says you deleted (history entry x). A record that is only missing is
//   asked for again. That covers an old tab, a damaged copy, full storage, an old backup and an older app version.
// - Newest `u` wins, deletes included. Equal `u`: the higher device id, and a device with nothing of its own waiting
//   takes the account's answer, so every device ends up the same.
//   `u` is an edit stamp (ms) unless the app gives one per record (Arcade cards: last-review time, so the newest review
//   wins; the hi-score: the score itself, so the higher one wins).
// - First sign-in on a device: the account comes down first and wins where both have a record, unless the local one
//   carries its own newer `u` or was edited while signed in. Then what only this device has goes up.
// - A device that last synced with a different account does not sync until you choose. Not in the background either.
// - What sync takes off this device is kept 30 days (kit/merge.js, Removed lately) and can be put back.
//
// Runs: 1 s after a change, on launch, when the app comes back to the foreground or online,
// every 60 s while open, and right away (keepalive) when it goes to the background.
// Failures back off 5 s -> 5 min. Demo mode (?demo=1) never syncs.
import { CORE, binAdd, binDrop, binList, clean, clone, freshHist, index, keyOf, markDelete, markEdit, ownU, reconcile, saveProblem, sig, split, took } from './merge.js';
export { canonical, clean, hash } from './merge.js';

const PAGE = 1000, BATCH = 200, OVERLAP_MS = 120000, QUIET_MS = 180000;

function oops(kind, msg) { const e = new Error(msg); e.kind = kind; return e; }

export function createSync(opts) {
  const acct = opts.acct, store = opts.store, app = opts.app;
  const appVer = String(opts.appVer || '').slice(0, 28), sent = (appVer + ' ' + CORE).trim();
  const listeners = new Set(), known = new Set();   // known: rows already seen, by seq
  let timer = null, running = null, again = false, backoff = 0, applied = 0, lastNew = Date.now(), retried = false, loops = 0, turn = 0;
  let status = { state: 'off', lastSyncAt: 0, waiting: 0, setAside: 0, error: '', oldDeletes: 0 };
  // An app shell can hold an older store.js for one load right after an update: wait for the matching one.
  const off = !acct || !acct.configured || store.demo || !store.persistent || !store.tx;

  function emit() { const s = sync.status(); listeners.forEach(function (fn) { try { fn(s); } catch (e) {} }); }
  function set(p) { Object.assign(status, p); emit(); }
  function toRecs(d) { return opts.toRecords(d) || []; }
  function count(hist) {
    let w = 0, p = 0;
    if (hist && (hist.linked || hist.hold)) Object.keys(hist.recs).forEach(function (k) { const m = hist.recs[k]; if (m.p) p++; else if (m.d) w++; });
    status.waiting = w; status.setAside = p;
  }
  // Save data and history as one. A save that fails stops the run: the account's rows come down again next time.
  async function tx(fn) {
    let h = null;
    const ok = await store.tx(function (data, hist) { h = hist; return fn(data, hist); });
    if (ok === false) throw oops('storage', 'this device could not save it (storage is full)');
    count(h);
  }

  // The account's rows into the local copy. first = this device has not been linked yet.
  function takeRows(rows, first) {
    return tx(function (data, hist) {
      const local = index(toRecs(data)), bin = [], touched = []; let n = 0, moved = false, oldDel = 0;
      rows.forEach(function (row) {
        const k = keyOf(row), m = hist.recs[k], u = Number(row.u), l = local.get(k), h = row.deleted ? '' : sig(row.data);
        const mineH = l ? sig(l.data) : '';
        if (first && !(m && m.a)) {
          const own = ownU(l); if (own != null && own > u) return;          // this device's copy is newer (e.g. a later review)
        } else if (m) {
          if (u < m.u) return;
          if (u === m.u) {
            if (m.d) {
              if (m.h === h) { delete m.d; delete m.p; delete m.a; delete m.b; moved = true; return; }   // our own save, already there
              if (String(row.device) === String(acct.device)) { m.u += 1; moved = true; return; }  // two tabs, same instant: ours goes up again
              if (String(row.device) < String(acct.device)) return;
            } else if (m.h === h && !m.s) return;
          }
        }
        if (l && mineH !== h && (row.deleted || (m && m.d) || (m && m.s) || first)) bin.push({ k: k, data: clone(l.data), why: row.deleted ? 'deleted' : 'replaced', ver: String(row.app_ver || ''), by: String(row.device || '') });
        if (l && row.deleted && String(row.app_ver || '').slice(-CORE.length - 1) !== ' ' + CORE) oldDel++;
        if (!(l && mineH === h)) {
          try { opts.apply(data, row.store, row.id, row.deleted ? null : row.data); }
          catch (e) { console.warn('[sync] could not apply', k, e); return; }
          n++;
        }
        took(hist, k, u, h, row.deleted); touched.push(k); moved = true;
      });
      if (touched.length) {
        // Apply hooks may normalise (sort, cap a list): note what is there now so it isn't sent back.
        const now = index(toRecs(data));
        touched.forEach(function (k) {
          const m = hist.recs[k]; if (m.x) return;
          const r = now.get(k); if (!r) { m.n = 1; hist.ver = appVer; } else m.h = sig(r.data);
        });
      }
      // An old version's deletes are only taken when they can be put back.
      if (!binAdd(app, bin) && oldDel) throw oops('storage', 'this device has no room to keep what an older version deleted');
      applied += n; status.oldDeletes += oldDel;
      return n ? 'data' : moved ? 'hist' : '';
    });
  }

  function sameUser(hist) { const st = acct.state(); return st.signedIn && hist.uid === st.userId; }

  async function send(rows, uid) {
    if (!rows.length) return;
    let res;
    try { res = await acct.rest('POST', 'rpc/push_slate', { p_app: app, p_rows: rows }, { uid: uid }); }
    catch (e) {
      if (e.kind === 'refused' && rows.length > 1) {          // a bad record: split until it is found
        const mid = Math.ceil(rows.length / 2);
        await send(rows.slice(0, mid), uid); await send(rows.slice(mid), uid);
        return;
      }
      if (e.kind === 'refused') { await tx(function (d, hist) { const m = hist.recs[keyOf(rows[0])]; if (!m || m.u !== rows[0].u) return ''; m.p = 1; return 'hist'; }); return; }
      throw e;
    }
    if (!res || typeof res !== 'object') throw oops('server', 'the server\'s answer could not be read');
    const refused = res.refused || [], no = new Set(refused.map(keyOf));
    await tx(function (d, hist) {
      let n = 0;
      rows.forEach(function (row) {
        const m = hist.recs[keyOf(row)];
        if (m && m.d && m.u === row.u && !no.has(keyOf(row))) { delete m.d; delete m.p; delete m.a; delete m.b; n++; }   // an edit made meanwhile has a newer u and stays waiting
      });
      return n ? 'hist' : '';
    });
    if (refused.length) await takeRows(refused, false);
  }
  function waitingRows(s) {
    const local = index(toRecs(s.data)), out = [];
    Object.keys(s.hist.recs).forEach(function (k) {
      const m = s.hist.recs[k], r = local.get(k), p = split(k);
      if (!m.d || m.p || (!m.x && !r)) return;               // missing without a delete: nothing to send
      out.push({ store: p.store, id: p.id, u: m.u, device: acct.device, app_ver: sent, deleted: !!m.x, data: m.x ? null : clean(r.data) });
    });
    return out;
  }
  async function push() {
    const s = await store.peek(), rows = waitingRows(s), uid = s.hist.uid;
    for (let i = 0; i < rows.length; i += BATCH) await send(rows.slice(i, i + BATCH), uid);
  }
  // Going to the background: send what waits and don't wait for the answer. It stays waiting until an answer is seen.
  async function pushNow() {
    const s = await store.peek();
    if (!s.hist.linked || s.hist.hold || !sameUser(s.hist)) return;
    const rows = waitingRows(s);
    for (let i = 0; i < rows.length; i += BATCH) acct.rest('POST', 'rpc/push_slate', { p_app: app, p_rows: rows.slice(i, i + BATCH) }, { keepalive: true, uid: s.hist.uid }).catch(function () {});
  }

  async function pull(first) {
    const h = (await store.peek()).hist, uid = h.uid, cursor = h.cursor;
    if (store.turns && store.turns() !== turn) { turn = store.turns(); known.clear(); }   // another tab's copy replaced ours: what we saw may not be in it
    const base = 'slate_records?user_id=eq.' + encodeURIComponent(uid) + '&app=eq.' + encodeURIComponent(app) + '&order=seq.asc&limit=' + PAGE + '&synced_at=' +
      encodeURIComponent(!cursor ? 'gte.1970-01-01T00:00:00Z' : h.q ? 'gt.' + cursor : 'gte.' + new Date(Date.parse(cursor) - OVERLAP_MS).toISOString());
    const read = async function (q) { const r = await acct.rest('GET', q, null, { uid: uid }); if (!Array.isArray(r)) throw oops('server', 'the download could not be read'); return r; };
    let after = null, maxAt = cursor || null, got = 0;
    if (cursor && !h.q && known.size) {                      // the last two minutes are looked at twice: first only by number
      const nums = await read(base + '&select=seq'), fresh = nums.find(function (r) { return !known.has(r.seq); });
      if (!fresh && nums.length < PAGE) { if (Date.now() - lastNew > QUIET_MS) await tx(function (d, hist) { if (hist.cursor !== cursor) return ''; hist.q = 1; return 'hist'; }); return; }
      after = fresh ? fresh.seq - 1 : nums[nums.length - 1].seq;
    }
    for (let guard = 0; guard < 1000; guard++) {
      const rows = await read(base + '&select=store,id,data,deleted,u,device,app_ver,seq,synced_at' + (after != null ? '&seq=gt.' + after : ''));
      if (!rows.length) break;
      await takeRows(rows, first);
      got += rows.length;
      rows.forEach(function (r) { known.add(r.seq); if (!maxAt || r.synced_at > maxAt) maxAt = r.synced_at; });
      after = rows[rows.length - 1].seq;
      if (rows.length < PAGE) break;
    }
    if (got) lastNew = Date.now();
    if (maxAt !== cursor) await tx(function (d, hist) { if (hist.uid !== uid) return ''; hist.cursor = maxAt; delete hist.q; return 'hist'; });
  }

  async function runOnce(reason) {
    const st = acct.state();
    if (store.guardOld) store.guardOld();
    if (store.blocked && store.blocked()) { set({ state: 'blocked', error: '' }); return; }
    let h = (await store.peek()).hist; count(h);
    if (!st.signedIn) { set({ state: 'signed-out', error: '' }); return; }
    if (h.hold) {
      if (reason !== 'manual') { set({ state: 'held', error: '' }); return; }
      await tx(function (d, hist) { delete hist.hold; return 'hist'; });
    }
    if (h.uid && h.uid !== st.userId) { set({ state: 'other-account', error: '' }); return; }
    if (!h.uid) await tx(function (d, hist) { hist.uid = st.userId; return 'hist'; });
    applied = 0;
    set({ state: 'syncing', error: '' });
    h = (await store.peek()).hist;
    const first = !h.linked;
    if (first) {
      await pull(true);
      await tx(function (data, hist) {
        hist.linked = true; hist.ver = appVer;
        index(toRecs(data)).forEach(function (r, k) { const m = hist.recs[k]; if (!m) markEdit(hist, k, r); });
        // Deletes made here before this device knew the account say nothing about what is in the account.
        Object.keys(hist.recs).forEach(function (k) { const m = hist.recs[k]; if (m.x && m.d && !m.a) delete hist.recs[k]; });
        return 'hist';
      });
    } else {
      const again1 = !retried || reason === 'manual'; retried = true;
      await tx(function (data, hist) {
        let n = reconcile(data, hist, toRecs, appVer) ? 1 : 0;
        if (again1) Object.keys(hist.recs).forEach(function (k) { if (hist.recs[k].p) { delete hist.recs[k].p; n++; } });   // refused before: ask once more per launch
        return n ? 'hist' : '';
      });
    }
    if (!sameUser((await store.peek()).hist)) { again = true; return; }     // signed in as someone else meanwhile
    await push();
    if (!first) await pull(false);
    backoff = 0;
    count((await store.peek()).hist);
    set({ state: 'ok', lastSyncAt: Date.now(), error: '', changed: applied });   // changed: records that came in with this run
    if (status.waiting && ++loops < 4) again = true; else loops = 0;
  }

  function run(reason) {
    if (off) return Promise.resolve();
    if (running) { again = true; if (reason === 'manual') return running.then(function () { return run('manual'); }); return running; }
    const go = function () { return runOnce(reason); };
    running = (navigator.locks && navigator.locks.request ? navigator.locks.request(app + '-sync', go) : go())
      .catch(function (e) {
        if (e && e.kind === 'signed-out') { set({ state: 'signed-out', error: '' }); return; }
        if (e && e.kind === 'other-account') { again = true; return; }
        backoff = Math.min(300000, Math.max(backoff ? backoff * 2 : 5000, Math.min(300000, (e && e.wait) || 0)));
        set({ state: e && e.kind === 'offline' ? 'offline' : 'error', error: e && e.message || String(e) });
        clearTimeout(timer); timer = setTimeout(function () { timer = null; run('retry'); }, backoff);
      })
      .finally(function () {
        running = null;
        if (again) { again = false; schedule(300); }
      });
    return running;
  }
  function schedule(ms) {
    if (off) return;
    clearTimeout(timer);
    timer = setTimeout(function () { timer = null; run('change'); }, ms == null ? 1000 : ms);
  }

  const sync = {
    enabled: !off, version: appVer,
    signedIn: function () { return !off && acct.state().signedIn; },
    status: function () { return Object.assign({}, status, saveProblem() ? { saveProblem: saveProblem() } : {}); },
    on: function (fn) { listeners.add(fn); fn(sync.status()); return function () { listeners.delete(fn); }; },
    run: run,
    // The device last synced with another account: replace this device's data with this account's.
    adoptAccount: async function () {
      known.clear();
      const ok = await store.swap(clone(opts.empty ? opts.empty() : {}), freshHist());
      if (ok === false) { set({ state: 'error', error: saveProblem() || 'this device could not save it' }); return; }
      return run('adopt');
    },
    // True when this device has records the account may not have yet (offer a backup first).
    firstLink: function () { const h = store.peek && store.peek().hist; return !(h && h.linked && h.uid === acct.state().userId); },
    // Cut the link: nothing here says anything about the account any more.
    forget: function () { known.clear(); return store.tx && store.tx(function (d, hist) { const f = freshHist(); Object.keys(hist).forEach(function (k) { delete hist[k]; }); Object.assign(hist, f); return 'hist'; }); },
    // How many records the account holds, for the warning before clearAccount().
    accountSize: async function () { await run('manual'); if (status.state !== 'ok') throw oops('server', 'Sync first: ' + (status.error || status.state)); const s = await store.peek(); return Object.keys(s.hist.recs).filter(function (k) { return !s.hist.recs[k].x; }).length; },
    // Delete everything this app has in the account, on every device. Only ever from its own button.
    clearAccount: async function () {
      await tx(function (data, hist) {
        const local = index(toRecs(data)), blank = opts.empty ? opts.empty() : {}, left = index(toRecs(clone(blank)));
        binAdd(app, Array.from(local.keys()).filter(function (k) { return !left.has(k); }).map(function (k) { return { k: k, data: clone(local.get(k).data), why: 'cleared' }; }));
        Object.keys(data).forEach(function (k) { delete data[k]; }); Object.assign(data, clone(blank));
        Object.keys(hist.recs).forEach(function (k) { if (!hist.recs[k].x && !left.has(k)) markDelete(hist, k, undefined, true); });
        left.forEach(function (r, k) { markEdit(hist, k, r, undefined, true); });
        return 'data';
      });
      return run('manual');
    },
    // Removed lately: what other devices or an import took off this one.
    removed: function () { return binList(app); },
    restore: async function () {
      const list = binList(app), done = []; let n = 0;
      await tx(function (data, hist) {
        const now = index(toRecs(data));
        list.forEach(function (x) {
          if (now.has(x.k)) return;
          const p = split(x.k); try { opts.apply(data, p.store, p.id, clone(x.data)); } catch (e) { return; }
          const r = index(toRecs(data)).get(x.k); if (!r) return;
          markEdit(hist, x.k, r, undefined, true); now.set(x.k, r); done.push(x.k); n++;
        });
        return n ? 'data' : '';
      });
      if (done.length) binDrop(app, done); status.oldDeletes = 0;   // what wasn't missing stays listed: it is the only copy of a replaced value emit(); run('manual');
      return n;
    },
    start: function () {
      if (off) { set({ state: 'off' }); return sync; }
      store.subscribe(function (d, why) {
        if (why === 'sync') return;
        const s = store.peek(), go = function (x) {
          const h = x.hist; count(h); emit();
          if (h.linked && !h.hold && status.waiting) schedule(1000);
          else if (!h.linked && !h.hold && acct.state().signedIn && status.state !== 'syncing') schedule(1000);
        };
        if (s && s.then) s.then(go, function () {}); else go(s);
      });
      acct.on(function (ev) {
        if (ev.type === 'signed-in' || ev.type === 'session') run('auth');
        if (ev.type === 'signed-out' || ev.type === 'lost') set({ state: 'signed-out' });
      });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') run('foreground');
        else if (acct.state().signedIn) pushNow().catch(function () {});
      });
      window.addEventListener('online', function () { run('online'); });
      setInterval(function () { if (document.visibilityState === 'visible') run('poll'); }, 60000);
      run('launch');
      return sync;
    }
  };
  if (off) status.state = 'off';
  else if (store.bind) store.bind({ toRecords: toRecs, apply: opts.apply, signedIn: function () { return acct.state().signedIn; } });
  if (store.tx && !off) store.sync = sync;
  return sync;
}
