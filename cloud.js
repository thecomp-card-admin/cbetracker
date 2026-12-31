// cloud.js — keeps the full lift history in your Comp account (the shared kit: kit/account.js, kit/sync.js).
// This phone's IndexedDB stays the working copy, so the gym works offline. Loaded dynamically: if this file is missing or
// broken, the app runs exactly as before. Off until you sign in; then nothing but your own account can read the rows (RLS).
//
// Records: session/<id>, event/<id>, lift/<id>, set/days (day order), set/settings, set/meta.
// Never sent: the desk hub URL and key, an unfinished session draft, and this device's own flags.
//
// Deletes only ever come from something you deleted here. A record that is only missing (cleared storage, a phone that died
// mid-save, another tab's newer save, a backup without it) is a lost copy: it is taken from the other tab or asked for again.
//
// The sync history lives in IndexedDB next to the data (key `cloudSync`), so what a sync brings in and the note that it
// came in are one transaction: both land or neither does. Before 2.5.0 it was in localStorage, on its own.
import { createAccount } from './kit/account.js';
import { createSync } from './kit/sync.js';
import { mountAccount, openAccountSheet } from './kit/account-ui.js';
import { ask } from './kit/backup.js';
import { FULL, MOVED, binAdd, clone, freshHist, index, markDelete, markEdit, oldHist, saveFailed, saveWorked, sig, split } from './kit/merge.js';
import * as disk from './store.js';
import { SUPABASE } from './config.js';

export const APP = 'cbe', VERSION = '2.6.0';
const MKEY = `${APP}:sync`, HKEY = 'cloudSync';
const LOCAL_META = ['persist', 'setupDraft', 'lastExportAt']; // this device only. Season lengths do travel: every device must count the same seasons
const OK_ID = /^[A-Za-z0-9_-]{1,80}$/;
const without = (o, keys) => { const c = { ...(o || {}) }; keys.forEach((k) => delete c[k]); return c; };
const HUB = ['hubUrl', 'hubKey'];
const eventId = (e) => (e.id && OK_ID.test(e.id) ? e.id : `${e.type}-${e.liftId}-${e.ts}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80));

export function toRecords(d) {
  if (!d || !d.meta || !d.meta.setupDone || !d.routine) return []; // nothing real on this device yet
  const out = [];
  (d.sessions || []).forEach((s) => out.push({ store: 'session', id: s.id, data: s }));
  (d.events || []).forEach((e) => out.push({ store: 'event', id: eventId(e), data: e }));
  Object.values(d.routine.lifts || {}).forEach((l) => out.push({ store: 'lift', id: l.id, data: l }));
  out.push({ store: 'set', id: 'days', data: without(d.routine, ['lifts']) });
  out.push({ store: 'set', id: 'settings', data: without(d.settings, HUB) });
  out.push({ store: 'set', id: 'meta', data: without(d.meta, LOCAL_META) });
  return out;
}

/** IDs end up in HTML attributes, so a row is taken only when it looks like something this app wrote. Throws = skipped. */
export function safe(kind, id, v) {
  const need = (c) => { if (!c) throw new Error(`odd ${kind} record`); };
  need(typeof id === 'string' && OK_ID.test(id));
  if (v === null) return;
  need(typeof v === 'object');
  if (kind === 'session') need(v.id === id && OK_ID.test(v.dayId || '') && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && Array.isArray(v.lifts) && v.lifts.every((e) => OK_ID.test(e.liftId || '') && Array.isArray(e.work)));
  else if (kind === 'event') need(OK_ID.test(v.liftId || ''));
  else if (kind === 'lift') need(v.id === id && typeof v.name === 'string');
  else if (kind === 'set' && id === 'days') need(Array.isArray(v.days) && v.days.length && v.days.every((x) => OK_ID.test(x.id || '') && Array.isArray(x.liftIds) && x.liftIds.every((i) => OK_ID.test(i))));
  else need(kind === 'set' && (id === 'settings' || id === 'meta'));
}

/** Write one account record into the data (null = deleted on another device). */
export function applyRecord(d, kind, id, v) {
  safe(kind, id, v);
  const swap = (list, same) => { const i = list.findIndex(same); if (v === null) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = v; else list.push(v); };
  d.sessions = d.sessions || []; d.events = d.events || []; d.routine = d.routine || { days: [], lifts: {} }; d.routine.lifts = d.routine.lifts || {};
  if (kind === 'session') swap(d.sessions, (s) => s.id === id);
  else if (kind === 'event') swap(d.events, (e) => eventId(e) === id);
  else if (kind === 'lift') { if (v === null) delete d.routine.lifts[id]; else d.routine.lifts[id] = v; }
  else if (v === null) return; // days, settings and meta are never deleted
  else if (id === 'days') d.routine = { ...v, lifts: d.routine.lifts };
  else if (id === 'settings') { const keep = {}; HUB.forEach((k) => { if (d.settings && d.settings[k]) keep[k] = d.settings[k]; }); d.settings = { ...without(v, HUB), ...keep }; }
  else if (id === 'meta') { const keep = {}; LOCAL_META.forEach((k) => { if (d.meta && d.meta[k] !== undefined) keep[k] = d.meta[k]; }); if (!v.seasons && d.meta && d.meta.seasons) keep.seasons = d.meta.seasons; /* sent by a version before 2.6 */ d.meta = { ...without(v, LOCAL_META), ...keep }; }
}

/** Synced records that are missing here without having been deleted here: forget them, so the next pull brings them back. */
export function heal(meta, data) {
  if (!meta || !meta.recs) return 0;
  const have = new Set(toRecords(data).map((r) => `${r.store}/${r.id}`));
  let n = 0;
  Object.keys(meta.recs).forEach((k) => { if (!meta.recs[k].x && !meta.recs[k].n && !have.has(k)) { delete meta.recs[k]; n += 1; } });
  if (n) meta.cursor = null;
  return n;
}

/** What the signed-in card says under the sync line. */
export function accountNote(d) {
  const n = d && d.sessions ? d.sessions.length : 0;
  return n
    ? `${n} session${n === 1 ? '' : 's'} here. Each sync copies your full history to your account. Only you can read it. The desk hub link and an unfinished session stay on this device.`
    : 'No lifts here or in your account yet. If you train with CBE on a phone, open it there and sign in under Settings, Account. Until then that phone has the only copy.';
}

let acct = null, sync = null, H = null, subs = [], timer = null, dirtyView = false, autoClose = false;
const words = {
  pitch: 'Sign in to keep every lift in your account, so losing this phone doesn\'t lose your history. It still works with no signal.',
  // Read again each time the card is drawn (the kit turns it into text), so it never claims a history that isn't there.
  homeScreen: { toString: () => accountNote(H.get()) },
};
const opts = () => ({ store: { download: H.exportBackup }, hasData: () => toRecords(H.get()).length > 0, words });

// ---- The working copy, as the kit sees it (what kit/store.js is for the other apps)
// seen = what this tab last knew, record by record. What differs from it in memory is something you did in this tab.
let hist = null, seen = new Map(), routineRef = null, chain = Promise.resolve(), ready = null, decided = null;
// Other tabs hear about every save, so each one works on what is really stored. Signed out too.
let line = null; try { line = new BroadcastChannel(`${APP}-saved`); } catch { line = null; }
const shout = () => { try { if (line) line.postMessage(1); } catch { /* closed */ } };
async function catchUp() { await ready; const was = dirtyView; await alone(async () => { const h = await readHist(); await fromDisk(h); if (!mark.next) hist = h; }); if (dirtyView && !was) paint(); }
const recsOf = (d) => index(toRecords(d));
const look = (d) => { const m = new Map(); recsOf(d).forEach((r, k) => m.set(k, sig(r.data))); return m; };
/** One at a time, across tabs too. */
function alone(f) {
  const go = () => (navigator.locks && navigator.locks.request ? navigator.locks.request(`${APP}-hist`, f) : f());
  const p = chain.then(go, go); chain = p.catch(() => {}); return p;
}
const inMemory = (d, disk) => { H.put(d, { memory: true, disk }); dirtyView = true; };

async function prepare() {
  let h = null; try { h = await disk.kvGet(HKEY); } catch { h = null; }
  if (!h || !h.recs) {
    h = freshHist();
    let raw = null; try { raw = JSON.parse(localStorage.getItem(MKEY) || 'null'); } catch { raw = null; }
    if (raw && raw.recs && raw.linked && toRecords(H.get()).length) binAdd(APP, oldHist(raw, h, H.get(), toRecords));
    await disk.kvSet(HKEY, h);
  }
  heal(h, H.get());
  hist = h; seen = look(H.get()); routineRef = H.get().routine;
}
/** The history as saved now. A restored backup empties the store it lives in: then this tab's own copy goes on. */
async function readHist() {
  const h = await disk.kvGet(HKEY);
  return h && h.recs ? h : hist ? clone(hist) : freshHist();
}
/** What another tab saved since: into memory, unless you changed the same record here. */
async function fromDisk(h) {
  const all = await disk.loadAll(), there = recsOf(all); if (!there.size) return;
  const d = clone(H.get()), here = recsOf(d); if (!here.size) return;
  let n = 0;
  there.forEach((r, k) => {
    const s = sig(r.data), l = here.get(k), m = h.recs[k], mine = l ? sig(l.data) : '';
    if (s === mine || (m && m.x)) return;
    if (l && (seen.get(k) !== mine || !m || m.h !== s)) return;     // yours is newer, or the saved one isn't the known one
    if (!l && seen.has(k)) return;                                  // you just deleted it here
    try { applyRecord(d, r.store, r.id, clone(r.data)); } catch { return; }
    seen.set(k, s); n += 1;
  });
  here.forEach((r, k) => { const m = h.recs[k]; if (m && m.x && !there.has(k) && seen.get(k) === sig(r.data)) { applyRecord(d, r.store, r.id, null); seen.delete(k); n += 1; } });
  if (n) { const whole = H.get().routine !== routineRef; inMemory(d, all); if (!whole) routineRef = H.get().routine; }
}
/** What you did in this tab since the last look, noted under each record's own name. Returns how many. */
function mark(h) {
  const d = H.get(), now = recsOf(d); if (!now.size) return 0;       // not set up, or being erased: says nothing about the account
  const inside = signedIn(), whole = d.routine !== routineRef;       // the routine object itself changed: a backup was restored
  if (whole && h.linked && !decided) return 0;                       // asked first, see changed()
  let n = 0; const next = new Map();
  now.forEach((r, k) => {
    const s = sig(r.data); next.set(k, s); if (seen.get(k) === s) return;
    if (whole && decided === 'keep' && h.recs[k] && !h.recs[k].x && h.recs[k].h !== s) { h.recs[k].s = 1; h.cursor = null; n += 1; return; }
    if (markEdit(h, k, r, undefined, inside, !h.recs[k] && /^(set|lift)\//.test(k))) n += 1;   // a fresh setup never beats the plan and settings in the account
  });
  seen.forEach((s, k) => { if (now.has(k)) return; if (whole && decided !== 'match') { delete h.recs[k]; h.cursor = null; } else markDelete(h, k, undefined, inside); n += 1; });
  h.recs = h.recs || {}; mark.next = next;
  return n;
}
const settle = () => { if (mark.next) { seen = mark.next; mark.next = null; routineRef = H.get().routine; decided = null; } };

const working = {
  demo: false, persistent: true,
  get: () => H.get(),
  subscribe: (f) => { subs.push(f); return () => { subs = subs.filter((x) => x !== f); }; },
  guardOld: () => { try { if (localStorage.getItem(MKEY) !== MOVED) localStorage.setItem(MKEY, MOVED); } catch { /* private mode */ } },
  peek: async () => { await ready; await chain; return { data: H.get(), hist: hist || freshHist() }; },
  /** fn(data, hist) → 'data', 'hist' or nothing. Saved as one, or not at all (then false). */
  tx: async (fn) => { await afterRestore(); return alone(async () => {
    const h = await readHist(); await fromDisk(h);
    const acts = mark(h), acted = mark.next; const d = clone(H.get()), was = recsOf(d); was.forEach((r, k) => was.set(k, JSON.stringify(r.data)));
    const what = fn(d, h);
    if (!what && !acts) { hist = h; settle(); return true; }
    if (what !== 'data') {
      try { await disk.kvSet(HKEY, h); } catch { mark.next = null; saveFailed(FULL); return false; }
      hist = h; mark.next = acted; settle(); saveWorked(); return true;
    }
    const after = look(d), saved = H.put(d, { hist: h }); dirtyView = true;
    if (await saved !== false) { hist = h; seen = after; mark.next = null; routineRef = H.get().routine; decided = null; saveWorked(); return true; }
    // It didn't fit. Take it back out of memory too, except what you changed meanwhile, so the next save can't pass it on.
    const cur = clone(H.get()), there = recsOf(cur);
    new Set([...was.keys(), ...after.keys()]).forEach((k) => {
      const l = there.get(k), a = after.get(k), b = was.get(k), p = split(k); if ((l ? sig(l.data) : undefined) !== a) return;
      if (b !== undefined) applyRecord(cur, p.store, p.id, JSON.parse(b)); else if (p.store !== 'set') applyRecord(cur, p.store, p.id, null);
    });
    inMemory(cur); mark.next = null; saveFailed(FULL); return false;
  }); },
  /** Another account takes this phone over. The old copy is kept aside when there is room. */
  swap: async (d, h) => {
    await ready; try { localStorage.setItem(`${APP}:before-switch`, JSON.stringify(H.get())); } catch { /* no room */ }
    return alone(async () => { const ok = await H.put(d, { hist: h }) !== false; dirtyView = true; if (ok) { hist = h; seen = look(H.get()); routineRef = H.get().routine; } return ok; });
  },
};

/** h: { get() → {settings, routine, sessions, events, meta}, put(data, { hist, memory }) → false when it wasn't saved,
 *  refresh() → true when it could redraw, exportBackup() } */
export function init(h) {
  H = h;
  acct = createAccount(SUPABASE);
  try { localStorage.setItem('__cbe__', '1'); localStorage.removeItem('__cbe__'); } catch (e) { working.persistent = !!e && e.name === 'QuotaExceededError'; }
  ready = prepare().catch(() => { hist = freshHist(); });
  sync = createSync({ app: APP, appVer: VERSION, acct, store: working, toRecords, apply: applyRecord, empty: () => ({ settings: H.get().settings, routine: null, sessions: [], events: [], meta: {} }) });
  sync.on((s) => { if (s.state === 'syncing') return; if (autoClose && s.state === 'ok' && dirtyView) { autoClose = false; document.querySelectorAll('.acct-sheet').forEach((x) => x.remove()); } paint(); });
  ready.then(() => sync.start());
  if (line) line.onmessage = () => catchUp().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp().catch(() => {}); });
}
/** A restored backup: say what it would do to the account before it does it. Sync waits for the answer. */
let asking = null;
function afterRestore() { return (asking = asking || askRestore().finally(() => { asking = null; })); }
async function askRestore() {
  await ready; const d = H.get(), now = recsOf(d);
  if (d.routine === routineRef || !hist || !hist.linked || !now.size || decided) return;
  let less = 0, other = 0; const s = (n) => `${n} record${n === 1 ? '' : 's'}`;
  seen.forEach((v, k) => { if (!now.has(k)) less += 1; else if (sig(now.get(k).data) !== v) other += 1; });
  if (!less && !other) { decided = 'keep'; return; }
  const pick = await ask('Change your account to match this backup?',
    `Compared with what you had, ${[less ? `${s(less)} ${less === 1 ? 'is' : 'are'} not in the backup` : '', other ? `${s(other)} ${other === 1 ? 'has' : 'have'} another value` : ''].filter(Boolean).join(' and ')}.`,
    [['keep', 'Keep my account: what is missing comes back here', 'btn'], ['match', less ? `Match the backup: delete ${s(less)} on every device` : `Match the backup: change ${s(other)}`, 'btn danger ghost']]);
  decided = pick || 'keep';
}
/** Something was saved here. Waits a moment so a burst of taps is one look. */
export function changed(now) {
  if (!sync) return;
  clearTimeout(timer);
  const go = async () => { await working.tx(() => ''); shout(); subs.forEach((f) => f(null, 'local')); };
  if (now) go().catch(() => {}); else timer = setTimeout(() => go().catch(() => {}), 400);
}
export function mount(el) { if (acct && el) mountAccount(el, acct, sync, opts()); }
/** Sign in over any page. From setup it closes itself once your history is in; closing it by hand redraws what arrived. */
export function openSheet() {
  if (!acct || document.querySelector('.acct-sheet')) return;
  openAccountSheet(acct, sync, opts()); autoClose = !opts().hasData();
  const sh = document.querySelector('.acct-sheet'), mo = new MutationObserver(() => { if (!sh.isConnected) { mo.disconnect(); autoClose = false; setTimeout(paint, 0); } });
  mo.observe(document.body, { childList: true });
}
function paint() { if (dirtyView && H.refresh()) dirtyView = false; }
export function signedIn() { return !!(acct && acct.state().signedIn); }
/** Before erasing this device: cut the link first, so an empty phone can never empty the account. */
export async function unlink() { if (!sync) return; await sync.forget(); if (acct.state().signedIn) await acct.signOut(); await sync.forget(); }
