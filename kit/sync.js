// Comp Kit sync (v0.4): keeps an app's localStorage copy in step with the signed-in account.
// localStorage stays the working copy (works offline); this file only moves records.
//
// The app describes its data as records: toRecords(data) -> [{ store, id, data, u? }] and
// apply(data, store, id, value|null) to write one back (null = deleted). Each record is
// compared with what was last synced (a hash per record), so any change, from any code path,
// is picked up without the app calling sync.
//
// Rules (same as Habits): newest `u` wins, ties go to the higher device id; deletes are markers.
// `u` is an edit stamp (ms) unless the app gives one per record (Arcade cards: last-review time,
// so the newest review wins; the hi-score: the score itself, so the higher one wins).
// First sign-in on a device: pull the account first (the account wins records both have, unless
// the record carries its own `u` and the local one is newer), then upload what only this device has.
// A device that last synced with a different account does not sync until you choose.
//
// Runs: 1 s after a change, on launch, when the app comes back to the foreground or online,
// every 60 s while open, and right away (keepalive) when it goes to the background.
// Failures back off 5 s -> 5 min. Demo mode (?demo=1) never syncs.

const PAGE = 1000, BATCH = 200, OVERLAP_MS = 120000;

export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
    .map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
}
export function hash(v) {   // cyrb53
  const str = canonical(v);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
// Postgres refuses lone surrogates, \u0000 and non-finite numbers inside JSON.
export function clean(v) {
  if (typeof v === 'string') return v.replace(/\u0000/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, function (m, p) { return (p || '') + '\ufffd'; });
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(function (k) { if (v[k] !== undefined) o[k] = clean(v[k]); }); return o; }
  return v;
}

function ls() { try { return window.localStorage; } catch (e) { return null; } }

export function createSync(opts) {
  const acct = opts.acct, store = opts.store, app = opts.app;
  const appVer = String(opts.appVer || '').slice(0, 32);
  const MKEY = app + ':sync';
  const listeners = new Set();
  let meta = null, timer = null, poll = null, running = null, again = false, backoff = 0, applying = false, applied = 0;
  let status = { state: 'off', lastSyncAt: 0, waiting: 0, setAside: 0, error: '' };

  const off = !acct || !acct.configured || store.demo || !store.persistent;

  function emit() { const s = Object.assign({}, status); listeners.forEach(function (fn) { try { fn(s); } catch (e) {} }); }
  function set(p) { Object.assign(status, p); emit(); }
  function loadMeta() { try { meta = JSON.parse(ls().getItem(MKEY) || 'null'); } catch (e) { meta = null; } return meta; }
  function saveMeta() { try { ls().setItem(MKEY, JSON.stringify(meta)); } catch (e) {} counts(); }
  function counts() {
    let w = 0, p = 0;
    if (meta && meta.recs) Object.keys(meta.recs).forEach(function (k) { const m = meta.recs[k]; if (m.d && !m.p) w++; if (m.p) p++; });
    status.waiting = w; status.setAside = p;
  }
  function key(s, id) { return s + '/' + id; }
  function stamp(prev) { return Math.max(Date.now(), (Number(prev) || 0) + 1); }
  function uOf(rec) { return rec.u != null && isFinite(rec.u) ? Math.floor(rec.u) : null; }

  // Compare the working copy with the last-synced hashes; mark what changed.
  function scan() {
    if (!meta || !meta.linked || applying) return 0;
    const recs = opts.toRecords(store.get()) || [];
    const seen = {};
    let changed = 0;
    recs.forEach(function (r) {
      const k = key(r.store, r.id); seen[k] = 1;
      const data = clean(r.data);
      const h = hash(data), m = meta.recs[k];
      if (m && m.h === h && !m.x) return;
      const own = uOf(r);
      meta.recs[k] = { u: own != null ? Math.max(own, m && m.x ? m.u + 1 : 0) : stamp(m && m.u), h: h, d: 1 };
      changed++;
    });
    Object.keys(meta.recs).forEach(function (k) {
      const m = meta.recs[k];
      if (seen[k] || m.x) return;
      meta.recs[k] = { u: stamp(m.u), h: '', d: 1, x: 1 };
      changed++;
    });
    if (changed) saveMeta();
    return changed;
  }

  // Write remote rows into the working copy (one store.set for the whole batch).
  function applyRows(rows, first) {
    if (!rows.length) return 0;
    const data = JSON.parse(JSON.stringify(store.get()));
    const local = first ? indexLocal(data) : null;
    let n = 0;
    rows.forEach(function (row) {
      const k = key(row.store, row.id), m = meta.recs[k], u = Number(row.u);
      if (m) {
        if (u < m.u) return;
        if (u === m.u && (m.h === (row.deleted ? '' : hash(row.data)) || String(row.device) <= String(acct.device))) return;
      } else if (first && local[k]) {
        const own = uOf(local[k]);
        if (own != null && own > u) return;        // this device's copy is newer (e.g. a later review)
      }
      try { opts.apply(data, row.store, row.id, row.deleted ? null : row.data); }
      catch (e) { console.warn('[sync] could not apply', k, e); return; }
      meta.recs[k] = { u: u, h: row.deleted ? '' : hash(row.data), d: 0, x: row.deleted ? 1 : 0 };
      n++;
    });
    applied += n;
    if (n) {
      applying = true;
      try { store.set(data); } finally { applying = false; }
      // Apply hooks may normalise (sort, cap a list): re-hash what is there now so it isn't sent back.
      const now = {};
      (opts.toRecords(store.get()) || []).forEach(function (r) { now[key(r.store, r.id)] = hash(clean(r.data)); });
      rows.forEach(function (row) {
        const k = key(row.store, row.id), m = meta.recs[k];
        if (m && !m.d && !m.x && now[k] && now[k] !== m.h) m.h = now[k], m.d = 0;
      });
    }
    saveMeta();
    return n;
  }
  function indexLocal(data) {
    const o = {};
    (opts.toRecords(data) || []).forEach(function (r) { o[key(r.store, r.id)] = r; });
    return o;
  }

  async function pushRows(rows) {
    if (!rows.length) return;
    try {
      const res = await acct.rest('POST', 'rpc/push_slate', { p_app: app, p_rows: rows.map(function (r) { return r.row; }) });
      rows.forEach(function (r) {
        const m = meta.recs[r.k];
        if (m && m.u === r.row.u && m.d) { m.d = 0; delete m.p; }
      });
      const refused = (res && res.refused) || [];
      if (refused.length) {
        refused.forEach(function (row) { const m = meta.recs[key(row.store, row.id)]; if (m) m.d = 0; });
        applyRows(refused, false);
      }
      saveMeta();
    } catch (e) {
      if (e.kind === 'refused' && rows.length > 1) {          // a bad record: split until it is found
        const mid = Math.ceil(rows.length / 2);
        await pushRows(rows.slice(0, mid)); await pushRows(rows.slice(mid));
        return;
      }
      if (e.kind === 'refused' && rows.length === 1) { const m = meta.recs[rows[0].k]; if (m) m.p = 1; saveMeta(); return; }
      throw e;
    }
  }

  async function push(keepalive) {
    const dirty = Object.keys(meta.recs).filter(function (k) { const m = meta.recs[k]; return m.d && !m.p; });
    if (!dirty.length) return;
    const data = store.get();
    const local = indexLocal(data);
    const rows = dirty.map(function (k) {
      const m = meta.recs[k], i = k.indexOf('/'), r = local[k];
      return { k: k, row: {
        store: k.slice(0, i), id: k.slice(i + 1), u: m.u, device: acct.device, app_ver: appVer,
        deleted: !!m.x || !r, data: m.x || !r ? null : clean(r.data)
      } };
    });
    for (let i = 0; i < rows.length; i += BATCH) {
      if (keepalive) {
        try { await acct.rest('POST', 'rpc/push_slate', { p_app: app, p_rows: rows.slice(i, i + BATCH).map(function (r) { return r.row; }) }, { keepalive: true }); } catch (e) {}
        continue;
      }
      await pushRows(rows.slice(i, i + BATCH));
    }
  }

  async function pull(first) {
    const uid = acct.state().userId;
    const since = meta.cursor ? new Date(Date.parse(meta.cursor) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z';
    let lastSeq = null, maxAt = meta.cursor || null, got = 0;
    for (let guard = 0; guard < 100; guard++) {
      let q = 'slate_records?select=store,id,data,deleted,u,device,seq,synced_at&user_id=eq.' + encodeURIComponent(uid) +
        '&app=eq.' + encodeURIComponent(app) + '&synced_at=gte.' + encodeURIComponent(since) + '&order=seq.asc&limit=' + PAGE;
      if (lastSeq != null) q += '&seq=gt.' + lastSeq;
      const rows = await acct.rest('GET', q);
      if (!Array.isArray(rows) || !rows.length) break;
      applyRows(rows, first);
      got += rows.length;
      rows.forEach(function (r) { if (!maxAt || r.synced_at > maxAt) maxAt = r.synced_at; });
      lastSeq = rows[rows.length - 1].seq;
      if (rows.length < PAGE) break;
    }
    if (maxAt) meta.cursor = maxAt;
    saveMeta();
    return got;
  }

  async function runOnce(reason) {
    const st = acct.state();
    if (!st.signedIn) { set({ state: 'signed-out', error: '' }); return; }
    loadMeta();
    if (meta && meta.uid && meta.uid !== st.userId) { set({ state: 'other-account', error: '' }); return; }
    if (!meta || !meta.uid) meta = { uid: st.userId, linked: false, cursor: null, recs: {} };
    applied = 0;
    set({ state: 'syncing', error: '' });
    const first = !meta.linked;
    if (first) {
      await pull(true);
      meta.linked = true; saveMeta();
      scan();
    } else {
      scan();
    }
    await push(false);
    if (!first) await pull(false);
    meta.lastSyncAt = Date.now(); saveMeta();
    backoff = 0;
    set({ state: 'ok', lastSyncAt: meta.lastSyncAt, error: '', changed: applied });   // changed: records pulled in this run
  }

  function run(reason) {
    if (off) return Promise.resolve();
    if (running) { again = true; return running; }
    const go = function () { return runOnce(reason); };
    running = (navigator.locks && navigator.locks.request ? navigator.locks.request(app + '-sync', go) : go())
      .catch(function (e) {
        if (e && e.kind === 'signed-out') { set({ state: 'signed-out', error: '' }); return; }
        backoff = Math.min(300000, backoff ? backoff * 2 : 5000);
        set({ state: e && e.kind === 'offline' ? 'offline' : 'error', error: e && e.message || String(e) });
        clearTimeout(timer); timer = setTimeout(function () { run('retry'); }, backoff);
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
    timer = setTimeout(function () { run('change'); }, ms == null ? 1000 : ms);
  }

  const sync = {
    enabled: !off,
    status: function () { return Object.assign({}, status); },
    on: function (fn) { listeners.add(fn); fn(sync.status()); return function () { listeners.delete(fn); }; },
    run: run,
    // The device last synced with another account: replace this device's data with this account's.
    adoptAccount: function () {
      try { ls().removeItem(MKEY); } catch (e) {}
      meta = null;
      store.set(JSON.parse(JSON.stringify(opts.empty ? opts.empty() : store.get())));
      return run('adopt');
    },
    // True when this device has records the account may not have yet (offer a backup first).
    firstLink: function () { loadMeta(); return !(meta && meta.linked && meta.uid === acct.state().userId); },
    forget: function () { try { ls().removeItem(MKEY); } catch (e) {} meta = null; },
    start: function () {
      if (off) { set({ state: 'off' }); return sync; }
      loadMeta(); counts();
      store.subscribe(function () {
        if (applying) return;
        if (meta && meta.linked && scan()) { set({}); schedule(1000); }
      });
      acct.on(function (ev) {
        if (ev.type === 'signed-in' || ev.type === 'session') run('auth');
        if (ev.type === 'signed-out' || ev.type === 'lost') set({ state: 'signed-out' });
      });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') run('foreground');
        else if (meta && meta.linked && acct.state().signedIn) { scan(); push(true).catch(function () {}); }
      });
      window.addEventListener('online', function () { run('online'); });
      poll = setInterval(function () { if (document.visibilityState === 'visible') run('poll'); }, 60000);
      run('launch');
      return sync;
    }
  };
  if (off) status.state = 'off';
  return sync;
}
