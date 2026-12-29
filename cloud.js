// cloud.js — keeps the full lift history in your Comp account (the shared kit: kit/account.js, kit/sync.js).
// This phone's IndexedDB stays the working copy, so the gym works offline. Loaded dynamically: if this file is missing or
// broken, the app runs exactly as before. Off until you sign in; then nothing but your own account can read the rows (RLS).
//
// Records: session/<id>, event/<id>, lift/<id>, set/days (day order), set/settings, set/meta.
// Never sent: the desk hub URL and key, an unfinished session draft, and this device's own flags.
//
// Deletes only ever come from something you deleted here. If a record we synced before is missing on launch (cleared
// storage, or the phone died mid-save), that is a lost copy, not a delete: heal() forgets it and the account sends it back.
import { createAccount } from './kit/account.js';
import { createSync } from './kit/sync.js';
import { mountAccount, openAccountSheet } from './kit/account-ui.js';
import { SUPABASE } from './config.js';

export const APP = 'cbe', VERSION = '2.4.1';
const MKEY = `${APP}:sync`;
const LOCAL_META = ['persist', 'setupDraft', 'seasons', 'lastExportAt']; // this device only, or worked out again from the sessions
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
  else if (id === 'meta') { const keep = {}; LOCAL_META.forEach((k) => { if (d.meta && d.meta[k] !== undefined) keep[k] = d.meta[k]; }); d.meta = { ...without(v, LOCAL_META), ...keep }; }
}

/** Synced records that are missing here without having been deleted here: forget them, so the next pull brings them back. */
export function heal(meta, data) {
  if (!meta || !meta.recs) return 0;
  const have = new Set(toRecords(data).map((r) => `${r.store}/${r.id}`));
  let n = 0;
  Object.keys(meta.recs).forEach((k) => { if (!meta.recs[k].x && !have.has(k)) { delete meta.recs[k]; n += 1; } });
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

/** h: { get() → {settings, routine, sessions, events, meta}, put(data), refresh() → true when it could redraw, exportBackup() } */
export function init(h) {
  H = h;
  acct = createAccount(SUPABASE);
  let raw = null; try { raw = JSON.parse(localStorage.getItem(MKEY) || 'null'); } catch { raw = null; }
  if (heal(raw, H.get())) { try { localStorage.setItem(MKEY, JSON.stringify(raw)); } catch { /* private mode */ } }
  let persistent = true; try { localStorage.setItem('__cbe__', '1'); localStorage.removeItem('__cbe__'); } catch { persistent = false; }
  const store = {
    demo: false, persistent,
    get: () => H.get(),
    set: (d) => { H.put(d); dirtyView = true; return true; },
    subscribe: (f) => { subs.push(f); return () => { subs = subs.filter((x) => x !== f); }; },
  };
  sync = createSync({ app: APP, appVer: VERSION, acct, store, toRecords, apply: applyRecord, empty: () => ({ settings: H.get().settings, routine: null, sessions: [], events: [], meta: {} }) });
  sync.on((s) => { if (s.state === 'syncing') return; if (autoClose && s.state === 'ok' && dirtyView) { autoClose = false; document.querySelectorAll('.acct-sheet').forEach((x) => x.remove()); } paint(); });
  sync.start();
}
/** Something was saved here. Waits a moment so a burst of taps is one look. */
export function changed(now) {
  if (!sync) return;
  clearTimeout(timer);
  const go = () => subs.forEach((f) => f());
  if (now) go(); else timer = setTimeout(go, 400);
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
export async function unlink() { if (!sync) return; sync.forget(); if (acct.state().signedIn) await acct.signOut(); sync.forget(); }
