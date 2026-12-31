// store.js — IndexedDB persistence: the working copy on this device. The account copy, if you sign in, is cloud.js.
// Every write that other tabs can also make reads what is saved first and puts the two together in the same transaction
// (merge3.js). The browser runs those one at a time, so two tabs that save in the same instant both keep their change.
import { clash, draftDone, equal, merge3, mergeDraft } from './merge3.js';

const DB_NAME = 'cbe-tracker';
const DB_VERSION = 1;
const KV_KEYS = ['settings', 'routine', 'events', 'meta', 'draft'];
let dbp = null;

function open() {
  if (!dbp) {
    const p = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { if (dbp === p) dbp = null; };              // the phone closed it: the next save opens it again
        db.onversionchange = () => { db.close(); if (dbp === p) dbp = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Database blocked by another tab'));
    });
    dbp = p;
    p.catch(() => { if (dbp === p) dbp = null; });
  }
  return dbp;
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted')); });
const gone = (v) => v === null || v === undefined;

/** One transaction. All of f's writes land, or none do. A connection the phone closed is opened again, once. */
async function run(stores, mode, f) {
  const begin = async () => (await open()).transaction(stores, mode);
  let t;
  try { t = await begin(); } catch (err) { if (!err || err.name !== 'InvalidStateError') throw err; dbp = null; t = await begin(); }
  const done = txDone(t); done.catch(() => {});
  let out;
  try { out = await f(t); } catch (err) { try { t.abort(); } catch { /* already over */ } throw err; }
  await done;
  return out;
}
const read = (stores, f) => run(stores, 'readonly', f);
const write = (stores, f) => run(stores, 'readwrite', f);

export async function kvGet(key) { return read('kv', (t) => reqP(t.objectStore('kv').get(key))); }

export async function kvSet(key, value) {
  return write('kv', (t) => { if (gone(value)) t.objectStore('kv').delete(key); else t.objectStore('kv').put(value, key); });
}

/** Read a value, change it, save it, with nothing in between. Returns what was saved. */
export async function kvUpdate(key, fn) {
  return write('kv', async (t) => { const k = t.objectStore('kv'), v = fn(await reqP(k.get(key))); k.put(v, key); return v; });
}

function together(key, base, mine, disk) {
  if (key === 'draft') return mergeDraft(base, mine, disk);
  return gone(disk) ? mine : merge3(base, mine, disk);               // nothing saved (cleared storage): this tab's copy goes back in
}
const ASIDE = 'draftsAside';
/** Make a workout that was put aside the current one, unless one with sets done is going on. In one transaction, so it is
 *  always stored somewhere. Returns it, or null. */
export async function takeAside() {
  return write('kv', async (t) => {
    const k = t.objectStore('kv'), list = (await reqP(k.get(ASIDE))) || []; if (!list.length || draftDone(await reqP(k.get('draft')))) return null;
    k.put(list[0], 'draft'); k.put(list.slice(1), ASIDE); return list[0];
  });
}
/** Save this tab's settings, routine, events, flags or unfinished workout together with what another tab saved. Returns what is saved now. */
export async function saveShared(key, base, mine) {
  return write('kv', async (t) => {
    const k = t.objectStore('kv'), disk = await reqP(k.get(key)), out = together(key, base, mine, disk);
    // Two different workouts, both with sets ticked: the other tab's is put aside, not dropped.
    if (key === 'draft' && draftDone(disk) && draftDone(out) && disk.id !== out.id && !equal(disk, base)) k.put([disk, ...((await reqP(k.get(ASIDE))) || []).filter((d) => d.id !== disk.id)], ASIDE);
    if (gone(out)) k.delete(key); else k.put(out, key);
    return gone(out) ? null : out;
  });
}

/** A finished workout: saved once, and its draft goes in the same transaction. { had } = it is already there: nothing is
 *  written, unless you chose to replace it. { late } = another tab ticked something since `draft` was read: nothing is
 *  written, take that in first. */
export async function saveNewSession(s, { replace = false, draft: seen } = {}) {
  return write(['kv', 'sessions'], async (t) => {
    const ss = t.objectStore('sessions'), k = t.objectStore('kv');
    const had = await reqP(ss.get(s.id)), draft = await reqP(k.get('draft'));
    if (seen && draft && draft.id === s.id && !equal(draft, seen)) return { late: true };
    if (had && !replace) return { had };
    ss.put(s);
    if (draft && draft.id === s.id) k.delete('draft');
    const aside = await reqP(k.get(ASIDE)); if (aside && aside.some((d) => equal(d, seen))) k.put(aside.filter((d) => !equal(d, seen)), ASIDE); // one with other sets stays, and comes back
    return {};
  });
}

/** An edited past workout: your changes go on top of what is saved now, so a correction from another device stays. */
export async function editSession(base, mine) {
  return write('sessions', async (t) => {
    const ss = t.objectStore('sessions'), cur = await reqP(ss.get(mine.id));
    const out = cur ? merge3(base, mine, cur) : mine;
    ss.put(out);
    return { saved: out, clash: !!cur && clash(base, mine, cur) };
  });
}

export async function putSession(s) { return write('sessions', (t) => { t.objectStore('sessions').put(s); }); }
export async function deleteSession(id) { return write('sessions', (t) => { t.objectStore('sessions').delete(id); }); }

export async function loadAll() {
  return read(['kv', 'sessions'], async (t) => {
    const kv = t.objectStore('kv');
    const [vals, sessions] = await Promise.all([Promise.all(KV_KEYS.map((k) => reqP(kv.get(k)))), reqP(t.objectStore('sessions').getAll())]);
    const out = { sessions: sessions || [] };
    KV_KEYS.forEach((k, i) => { out[k] = vals[i]; });
    return out;
  });
}

/** Replace everything (import / reset) in one transaction. keep = keys of this device that stay as they are. */
export async function replaceAll(data, { keep = [] } = {}) {
  return write(['kv', 'sessions'], async (t) => {
    const kv = t.objectStore('kv'), ss = t.objectStore('sessions');
    const kept = await Promise.all(keep.map((k) => reqP(kv.get(k))));
    kv.clear();
    ss.clear();
    keep.forEach((k, i) => { if (!gone(kept[i])) kv.put(kept[i], k); });
    KV_KEYS.forEach((k) => { if (!gone(data[k])) kv.put(data[k], k); });
    (data.sessions || []).forEach((s) => ss.put(s));
  });
}

/** What a sync brought in, in one transaction: all of it lands or none of it. Leaves the draft and hub state alone.
 *  sessions: [{ base, mine }] changed ones, gone: [the removed ones], kv: { key: { base, mine } }, hist: the sync's own history.
 *  What another tab saved a moment ago stays. Returns { sessions, kv } as saved. */
export async function mergeIn({ sessions = [], gone: removed = [], kv = {}, hist }) {
  return write(['kv', 'sessions'], async (t) => {
    const ss = t.objectStore('sessions'), k = t.objectStore('kv'), out = { sessions: [], kv: {} };
    const was = await Promise.all(sessions.map((x) => reqP(ss.get(x.mine.id))));
    const del = await Promise.all(removed.map((s) => reqP(ss.get(s.id))));
    const keys = Object.keys(kv), cur = await Promise.all(keys.map((key) => reqP(k.get(key))));
    sessions.forEach((x, i) => { const v = !was[i] ? x.mine : x.base ? merge3(x.base, x.mine, was[i]) : was[i]; /* saved by another tab a moment ago: that one stays, and goes up as its edit */ ss.put(v); out.sessions.push(v); });
    removed.forEach((s, i) => { if (del[i] && equal(del[i], s)) ss.delete(s.id); });
    keys.forEach((key, i) => { const v = together(key, kv[key].base, kv[key].mine, cur[i]); if (!gone(v)) { k.put(v, key); out.kv[key] = v; } });
    if (hist) k.put(hist, 'cloudSync');
    return out;
  });
}

export async function persistStatus() {
  try {
    if (!navigator.storage || !navigator.storage.persisted) return 'unsupported';
    return (await navigator.storage.persisted()) ? 'persistent' : 'best-effort';
  } catch { return 'unknown'; }
}

export async function requestPersist() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return 'unsupported';
    return (await navigator.storage.persist()) ? 'persistent' : 'best-effort';
  } catch { return 'unknown'; }
}
