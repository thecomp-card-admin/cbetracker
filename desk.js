// desk.js — optional link to a desk hub. Off unless a Hub URL and app key are set in Settings.
// Sends two small payloads, built field by field (never the whole database):
//   api/in/cbe        the "next up" summary, debounced, only when it changed
//   api/in/cbe_event  one per saved session (the hub dedupes on sessionId)
// Every path is wrapped in try/catch and fails silently: the app never waits on, or breaks because of, the hub.
// The Hub URL holds a secret path and the key is a credential: neither is ever logged, shown, or exported.
import * as L from './logic.js';

export const DEBOUNCE_MS = 1500;
export const MAX_BYTES = 3000;      // hub limit is 4,000; stay well under it
export const MAX_LIFTS = 12;
export const MAX_STR = 40;
export const RESEND_MS = 6 * 3600 * 1000; // an unchanged summary is re-sent at most every 6 h (hub restarts)
const OUTBOX_MAX = 30;
const OUTBOX_DAYS = 30;
const TIMEOUT_MS = 8000;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KV_KEY = 'hub'; // device-only state: last send + unsent events. Not in backups.

// ---------------------------------------------------------------- injectable deps (tests swap these)
const deps = {
  fetch: (...a) => globalThis.fetch(...a),
  kvGet: null,           // async (key) => value
  kvSet: null,           // async (key, value) => void
  kvUpdate: null,        // async (key, fn) => value: read, change and save with nothing in between (two tabs)
  now: () => Date.now(),
};
let st = { lastKey: null, lastKeyAt: 0, lastTry: null, outbox: [] }; // lastTry: { at, ok, code } — no URL, no key
let loaded = null;
let timer = null;
let latest = null; // { db, A } as of the most recent publishHub call
let busy = false;

export function init(opts = {}) {
  try {
    Object.keys(deps).forEach((k) => { if (opts[k]) deps[k] = opts[k]; });
    loaded = null;
  } catch { /* never break boot */ }
}

/** Test helper: forget in-memory state. */
export function _reset() {
  clearTimeout(timer); timer = null; latest = null; busy = false; loaded = null; flushing = null; flushAgain = false;
  st = { lastKey: null, lastKeyAt: 0, lastTry: null, outbox: [] };
}

async function load() {
  if (!loaded) {
    loaded = (async () => {
      try {
        const v = deps.kvGet ? await deps.kvGet(KV_KEY) : null;
        if (v && typeof v === 'object') {
          st = { lastKey: v.lastKey || null, lastKeyAt: Number(v.lastKeyAt) || 0, lastTry: v.lastTry || null, outbox: Array.isArray(v.outbox) ? v.outbox : [] };
        }
      } catch { /* start clean */ }
    })();
  }
  return loaded;
}
async function save() {
  try {
    if (deps.kvUpdate) { await deps.kvUpdate(KV_KEY, (v) => ({ ...(v || {}), lastKey: st.lastKey, lastKeyAt: st.lastKeyAt, lastTry: st.lastTry, outbox: (v && v.outbox) || [] })); return; }
  } catch { return; }
  try { if (deps.kvSet) await deps.kvSet(KV_KEY, { lastKey: st.lastKey, lastKeyAt: st.lastKeyAt, lastTry: st.lastTry, outbox: st.outbox }); } catch { /* ignore */ }
}

/** Change the list of unsent events. On what is saved now, so an event another tab or a slow send added stays. */
async function outbox(fn) {
  try {
    if (deps.kvUpdate) { const v = await deps.kvUpdate(KV_KEY, (x) => ({ lastKey: st.lastKey, lastKeyAt: st.lastKeyAt, lastTry: st.lastTry, ...(x || {}), outbox: fn((x && Array.isArray(x.outbox) && x.outbox) || []) })); st.outbox = v.outbox; return; }
  } catch { /* not saved: at least keep it while the app is open */ }
  st.outbox = fn(st.outbox); await save();
}

// ---------------------------------------------------------------- config
/** The hub link is on only with an https URL and a key. Returns {base, key} or null. */
export function hubConfig(settings) {
  try {
    const url = String((settings && settings.hubUrl) || '').trim();
    const key = String((settings && settings.hubKey) || '').trim();
    if (!url || !key) return null;
    if (!/^https:\/\/[^\s/]+\/\S*$/i.test(url.endsWith('/') ? url : `${url}/`)) return null;
    return { base: url.endsWith('/') ? url : `${url}/`, key };
  } catch { return null; }
}

/** Normalize what the user typed: trims, requires https, ends with '/'. Returns '' when invalid. */
export function cleanHubUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https:\/\/[^\s/]+(\/\S*)?$/i.test(s)) return '';
  return s.endsWith('/') ? s : `${s}/`;
}

/** A copy of settings safe to export or show: hub URL and key removed. */
export function redactSettings(settings) {
  const out = { ...(settings || {}) };
  delete out.hubUrl;
  delete out.hubKey;
  return out;
}

// ---------------------------------------------------------------- payloads (allowlist, field by field)
const cap = (s, n = MAX_STR) => String(s ?? '').slice(0, n);
const pad2 = (n) => String(n).padStart(2, '0');

/** Local ISO time with offset, e.g. 2026-12-17T06:30:00-05:00. */
export function isoLocal(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
}

const STEP = { rep: 'rep', moveup: 'move', catchup: 'move', hold: 'hold', stepback: 'back' };

function lastSessionOf(db) {
  const ss = (db.sessions || []).slice().sort((a, b) => L.byTime({ date: a.date, ts: a.finishedAt }, { date: b.date, ts: b.finishedAt }));
  return ss.length ? ss[ss.length - 1] : null;
}

/**
 * The summary the hub shows as "Next up". Only: day names, lift names, best → target set strings,
 * focus flag, step type, last session date + day. Never bodyweight, notes, effort, tags, or settings.
 */
export function hubSummary(db, A, nowMs = deps.now()) {
  const days = (db.routine && db.routine.days) || [];
  const lifts = (db.routine && db.routine.lifts) || {};
  const last = lastSessionOf(db);
  const nextId = L.nextDayId(days.map((d) => d.id), last ? last.dayId : null);
  const day = days.find((d) => d.id === nextId) || null;
  const seasonIdx = A && A.currentSeason >= 0 ? A.currentSeason : 0;
  const focus = L.focusFor(db.meta, seasonIdx);
  const out = [];
  for (const id of day ? day.liftIds : []) {
    if (out.length >= MAX_LIFTS) break;
    const lf = lifts[id];
    const P = A && A.perLift ? A.perLift[id] : null;
    if (!lf || lf.archived || !P || !P.target || !P.target.sets || !P.target.sets.length) continue;
    out.push({
      n: cap(lf.name),
      best: cap(L.fmtSets(P.baseline)),
      target: cap(L.fmtSets(P.target.sets)),
      focus: focus.includes(id),
      step: STEP[P.target.kind] || 'rep',
    });
  }
  const summary = {
    v: 1,
    kind: 'cbe',
    at: isoLocal(nowMs),
    next: { day: cap(day ? day.name : ''), lifts: out },
    split: days.slice(0, MAX_LIFTS).map((d) => cap(d.name)),
  };
  if (last && /^\d{4}-\d{2}-\d{2}$/.test(last.date)) {
    // last also carries the result (rating, targets hit) so the hub can show a "done today" screen.
    const st2 = A && A.sessionStats ? A.sessionStats.find((x) => x.id === last.id) : null;
    summary.last = { date: last.date, day: cap(last.dayName || ''), ...ratingOf(st2) };
    if (st2) { summary.last.hits = st2.hits; summary.last.targets = st2.targets; }
  }
  return summary;
}

/**
 * One event per saved session: counts only.
 * newCbes = lifts that set a new heaviest working set (6+ reps) in it. Rep records are left out on purpose:
 * every hit target is also a "most reps at this weight" record, so counting them would celebrate every session.
 */
export function buildEvent(session, A) {
  if (!session || !SESSION_ID.test(String(session.id)) || !/^\d{4}-\d{2}-\d{2}$/.test(session.date)) return null;
  const st2 = A && A.sessionStats ? A.sessionStats.find((x) => x.id === session.id) : null;
  const newCbes = st2 ? new Set(st2.ch.filter((c) => c.type === 'heaviest').map((c) => c.liftId)).size : 0;
  return {
    v: 1,
    kind: 'cbe_event',
    sessionId: session.id,
    date: session.date,
    day: cap(session.dayName || ''),
    hits: st2 ? st2.hits : 0,
    targets: st2 ? st2.targets : 0,
    newCbes,
    ...ratingOf(st2),
  };
}

/** Session rating (1000 = a normal day) as a whole number, only when there is one. Optional field: older hubs drop it. */
function ratingOf(st2) {
  const r = st2 && Number.isFinite(st2.rating) ? Math.round(st2.rating) : null;
  return r !== null && r >= 0 && r <= 9999 ? { rating: r } : {};
}

const bytes = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length);

/** JSON body under MAX_BYTES: drops trailing lifts if it has to. Returns null if it still can't fit. */
export function fitBody(summary) {
  const s = JSON.parse(JSON.stringify(summary));
  let body = JSON.stringify(s);
  while (bytes(body) > MAX_BYTES && s.next && s.next.lifts.length) { s.next.lifts.pop(); body = JSON.stringify(s); }
  return bytes(body) <= MAX_BYTES ? body : null;
}

const keyOf = (summary) => { const { at, ...rest } = summary; return JSON.stringify(rest); };

// ---------------------------------------------------------------- transport
async function post(cfg, kind, body) {
  let ctl = null, t = null;
  try {
    ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctl) t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const res = await deps.fetch(`${cfg.base}api/in/${kind}`, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', 'X-Desk-Key': cfg.key },
      body,
      signal: ctl ? ctl.signal : undefined,
    });
    return { ok: !!res.ok, code: res.status || 0 };
  } catch {
    return { ok: false, code: 0 }; // offline, CORS, timeout: retry later
  } finally { if (t) clearTimeout(t); }
}
function note(r) { st.lastTry = { at: deps.now(), ok: r.ok, code: r.code }; }

// ---------------------------------------------------------------- public API
/** Call after every recompute(). Debounced; sends only when the summary changed. Never throws. */
export function publishHub(db, A) {
  try {
    latest = { db, A };
    if (!hubConfig(db && db.settings)) return;
    clearTimeout(timer);
    timer = setTimeout(() => { runPublish().catch(() => {}); }, DEBOUNCE_MS);
  } catch { /* never break the app */ }
}

/** Run a pending publish now (tests, and on page hide). */
export async function flushNow() {
  try {
    if (timer) { clearTimeout(timer); timer = null; await runPublish(); }
  } catch { /* ignore */ }
}

async function runPublish() {
  timer = null;
  if (busy) { timer = setTimeout(() => { runPublish().catch(() => {}); }, DEBOUNCE_MS); return; }
  busy = true;
  try {
    const { db, A } = latest || {};
    const cfg = hubConfig(db && db.settings);
    if (!cfg || !db || !db.meta || !db.meta.setupDone || !A) return;
    await load();
    const summary = hubSummary(db, A);
    const k = keyOf(summary);
    const fresh = deps.now() - st.lastKeyAt < RESEND_MS;
    if (!(k === st.lastKey && fresh)) {
      const body = fitBody(summary);
      if (body) {
        const r = await post(cfg, 'cbe', body);
        note(r);
        // 4xx = the hub rejected this exact summary; don't hammer it until something changes.
        // A rejected summary also waits for a change (or 6 h), like an accepted one.
        if (r.ok || (r.code >= 400 && r.code < 500)) { st.lastKey = k; st.lastKeyAt = deps.now(); }
        await save();
      }
    }
    await flushOutboxWith(cfg);
  } finally { busy = false; }
}

/** Queue and send one session event. Call after putSession succeeds and recompute() ran. Never throws. */
export async function sendSessionEvent(db, A, session) {
  try {
    const cfg = hubConfig(db && db.settings);
    if (!cfg) return; // off: nothing queued, nothing sent
    const ev = buildEvent(session, A);
    if (!ev) return;
    await load();
    await outbox((l) => [...l.filter((e) => e && e.sessionId !== ev.sessionId), ev].slice(-OUTBOX_MAX));
    await flushOutboxWith(cfg);
  } catch { /* ignore */ }
}

/** A deleted session: what wasn't sent yet is never sent. Never throws. */
export async function dropEvent(sessionId) {
  try { await load(); await outbox((l) => l.filter((e) => e && e.sessionId !== sessionId)); } catch { /* ignore */ }
}

/** An edited session whose event still waits: it goes out with the new counts. Never throws. */
export async function refreshEvent(db, A, session) {
  try {
    await load();
    const ev = buildEvent(session, A);
    await outbox((l) => l.map((e) => (e && ev && e.sessionId === ev.sessionId ? ev : e)));
  } catch { /* ignore */ }
}

/** Retry unsent events (on launch). Never throws. */
export async function flushOutbox(db) {
  try {
    const cfg = hubConfig(db && db.settings);
    if (!cfg) return;
    await load();
    await flushOutboxWith(cfg);
  } catch { /* ignore */ }
}

let flushing = null, flushAgain = false;
function flushOutboxWith(cfg) {
  if (flushing) { flushAgain = true; return flushing; }
  flushing = (async () => { do { flushAgain = false; await flushOnce(cfg); } while (flushAgain); })().finally(() => { flushing = null; });
  return flushing;
}
async function flushOnce(cfg) {
  await outbox((l) => l);                                // what is waiting now, from every tab
  if (!st.outbox.length) return;
  const today = new Date(deps.now());
  const cutoff = L.addDays(`${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`, -OUTBOX_DAYS);
  for (const ev of st.outbox.slice()) {
    const text = JSON.stringify(ev), done = () => outbox((l) => l.filter((e) => JSON.stringify(e) !== text)); // only what was sent: one changed or added meanwhile stays
    if (!ev || ev.date < cutoff) { await done(); continue; }
    if (!st.outbox.some((e) => JSON.stringify(e) === text)) continue; // deleted or changed meanwhile
    const r = await post(cfg, 'cbe_event', text);
    note(r);
    if (r.ok || r.code === 400) { await done(); continue; } // sent (or a payload the hub will never take)
    if (r.code === 0 || r.code === 404) break; // offline / wrong URL or key: stop for now, keep the rest
  }
  await save();
}

/** For the Settings screen: on/off and the last result, never the URL or key. */
export async function status(settings) {
  try {
    await load();
    if (deps.kvUpdate && deps.kvGet) { const v = await deps.kvGet(KV_KEY); if (v && Array.isArray(v.outbox)) st.outbox = v.outbox; }
    return { on: !!hubConfig(settings), lastTry: st.lastTry, pending: st.outbox.length };
  } catch { return { on: false, lastTry: null, pending: 0 }; }
}
