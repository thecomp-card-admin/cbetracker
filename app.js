// app.js — UI for the CBE tracker. Plain JS, no framework. No network unless you sign in (cloud.js) or set the desk hub (desk.js).
// All data lives in IndexedDB on this device (see store.js). Rules live in logic.js.
import * as L from './logic.js';
import { defaultRoutine, makeLift, TEMPLATES, routineFromTemplate, liftIdFor } from './routine.js';
import * as C from './career.js';
import * as store from './store.js';
import { draftDone, equal, merge3, mergeDraft, patch, rebase } from './merge3.js';
import { checkBackup, wouldGo } from './backup.js';

// Optional desk-hub link (desk.js). Loaded dynamically so a missing or broken desk.js can never stop the app booting.
let desk = null;
function deskCall(fn, ...args) {
  try { if (desk && typeof desk[fn] === 'function') { const r = desk[fn](...args); if (r && r.catch) r.catch(() => {}); return r; } } catch { /* hub is optional */ }
  return undefined;
}
import('./desk.js').then((m) => {
  desk = m;
  deskCall('init', { kvGet: store.kvGet, kvSet: store.kvSet, kvUpdate: store.kvUpdate });
  if (db.meta && db.meta.setupDone && A) { deskCall('publishHub', db, A); deskCall('flushOutbox', db); }
}).catch(() => { desk = null; });

// Your account (cloud.js). Same deal: loaded after boot, and the app works the same without it.
let cloud = null;
function cloudCall(fn, ...args) { try { return cloud && typeof cloud[fn] === 'function' ? cloud[fn](...args) : undefined; } catch { return undefined; } }
const signedIn = () => !!cloudCall('signedIn');
/** Not set up here yet: the lifts in memory are the app's starter plan, not yours. The account's plan replaces them
 *  instead of being mixed with them. */
let planCame = false;
const starter = () => !planCame && !(db.meta && db.meta.setupDone);
async function startCloud() {
  try {
    const m = await import('./cloud.js');
    m.init({
      get: () => ({ settings: db.settings, routine: starter() ? { days: [], lifts: {} } : db.routine, sessions: db.sessions, events: db.events, meta: db.meta }),
      put: cloudPut, refresh: cloudRefresh, exportBackup: () => exportBackup(),
    });
    cloud = m;
    const el = document.getElementById('account'); if (el) cloudCall('mount', el);
  } catch { cloud = null; }
}
/** The account sent something newer: into memory now, onto the phone right after, with the sync's own history in the same
 *  transaction (hist). Returns false when the phone couldn't save it, so the sync knows. The draft and hub link are left alone. */
async function cloudPut(d, { hist, memory, disk } = {}) {
  const before = new Map(db.sessions.map((s) => [s.id, s])), now = new Set(d.sessions.map((s) => s.id)), was = !!(db.meta && db.meta.setupDone);
  const some = (r) => !!r && ((r.days && r.days.length > 0) || Object.keys(r.lifts || {}).length > 0);
  if (some(d.routine)) planCame = true;
  db.settings = d.settings || {}; db.routine = some(d.routine) ? d.routine : defaultRoutine(); db.events = d.events || []; db.sessions = d.sessions || [];
  db.meta = d.meta || {}; db.meta.focus = db.meta.focus || {}; db.meta.seasons = db.meta.seasons || []; db.meta.seasonsSeen = db.meta.seasonsSeen || [];
  sortSessions();
  if (!was && db.meta.setupDone) { ui.setup = null; db.meta.setupDraft = null; ui.tab = 'today'; }
  if (memory) { if (disk) SHARED.forEach((k) => { if (disk[k]) known[k] = rebase(known[k], db[k], disk[k]); }); return true; }
  // Only what this changed is written, on top of what is saved now: another tab's save from a moment ago stays.
  const put = db.sessions.filter((s) => !equal(before.get(s.id), s)).map((s) => ({ base: before.get(s.id), mine: deep(s) })), gone = [...before.values()].filter((s) => !now.has(s.id));
  return inLine(async () => {
    const sent = Object.fromEntries(SHARED.map((k) => [k, deep(db[k])])); // read together with `known`, after the saves before it
    try {
      const got = await store.mergeIn({ sessions: put, gone, kv: Object.fromEntries(SHARED.map((k) => [k, { base: known[k], mine: sent[k] }])), hist });
      SHARED.forEach((k) => { if (got.kv[k]) tookBack(k, sent[k], got.kv[k]); });
      got.sessions.forEach((s, i) => { if (!equal(s, put[i].mine)) { keepSession(s); redrawSoon(); } });
      saveOk(SHARED);
      return true;
    } catch (err) { saveBad('sync', err); return false; }
  });
}
/** A sheet, a form or a question is open: nothing may redraw or reload the page. */
const handsFull = () => !!(ui.sheet || ui.form || ui.fin || ui.edit || document.querySelector('.acct-sheet') || !$('#confirm').hidden);
/** Redraw after a sync, but never under your fingers: not mid-typing, not over an open sheet or form. */
function cloudRefresh() {
  const a = document.activeElement;
  if (handsFull() || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) return false;
  recompute(); if (ui.tab !== 'settings') render(); return true;
}

// ================================================================ utils
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const uid = () => (self.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
const ok = (x) => x !== null && x !== undefined && Number.isFinite(x);
const f1 = (x) => (ok(x) ? x.toFixed(1) : '–');
const f0 = (x) => (ok(x) ? String(Math.round(x)) : '–');
const pct = (x, d = 1) => (ok(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}%` : '–');
const eff = (e) => (ok(e) ? String(Math.round(e * 100)) : '–');
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
const deep = (o) => JSON.parse(JSON.stringify(o));
const fw = L.fmtW;
/** "+5 lb", or "stack 11–16.5–22…" when the lift moves on real weights. */
const incLabel = (lf) => { const st = L.stackFor(lf, A ? A.settings : db.settings); return st ? `stack ${st.slice(0, 3).map(fw).join('–')}…` : `+${fw(lf.increment)} lb`; };
const fs = L.fmtSets;
/** Sets for display: bodyweight lifts read "BW × 10/9" and "BW+10 × 6" instead of a bare added weight. */
const fsl = (lf, sets) => (lf && lf.bodyweight ? fs(sets).split(' · ').map((g) => g.replace(/^(-?[\d.]+) ×/, (m, w) => (Number(w) === 0 ? 'BW ×' : `BW+${w} ×`))).join(' · ') : fs(sets));
const wKey = (w) => String(L.rw(Number(w)));
const maxW = (sets) => (sets && sets.length ? Math.max(...sets.map((s) => Number(s.w))) : 0);
function dLabel(d, long = false) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
}
function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
const plural = (n, w) => `${n} ${n === 1 ? w : /(s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`}`;
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ================================================================ state
const db = { settings: null, routine: null, sessions: [], events: [], meta: null, draft: null };
let A = null; // analysis of everything saved (logic.analyze)
const ui = {
  tab: 'today',
  hist: { mode: 'lifts', liftId: null },
  trendsMonth: null,
  set: { page: null },
  form: null,
  setup: null,
  fin: null,
  sheet: null,
  nextFocus: null,
};

const lift = (id) => db.routine.lifts[id];
const dayById = (id) => db.routine.days.find((d) => d.id === id);
const rotation = () => db.routine.days.map((d) => d.id);
const bwNow = () => (ok(num(db.settings.bodyweight)) ? num(db.settings.bodyweight) : null);
/** Bodyweight to score today's bodyweight lifts with: yours now, else the last one known. */
const bwScore = () => A.bwFor(todayStr(), bwNow());
const seasonIdx = () => (A && A.currentSeason >= 0 ? A.currentSeason : 0);
const focusNow = () => L.focusFor(db.meta, seasonIdx());
const sortSessions = () => db.sessions.sort((a, b) => L.byTime({ date: a.date, ts: a.finishedAt }, { date: b.date, ts: b.finishedAt }));
const lastSession = () => (db.sessions.length ? db.sessions[db.sessions.length - 1] : null);
function lastEntry(liftId) {
  for (let i = db.sessions.length - 1; i >= 0; i--) {
    const e = db.sessions[i].lifts.find((x) => x.liftId === liftId && x.status === 'done');
    if (e) return e;
  }
  return null;
}
function activeLiftIds() {
  const seen = new Set();
  db.routine.days.forEach((d) => d.liftIds.forEach((id) => { if (lift(id) && !lift(id).archived) seen.add(id); }));
  return [...seen];
}
/** Lifts you still have that are on no training day. */
function looseLiftIds() { const on = new Set(activeLiftIds()); return Object.values(db.routine.lifts).filter((l) => !l.archived && !on.has(l.id)).map((l) => l.id); }
function orderedLiftIds(ids) {
  const focus = focusNow();
  const order = activeLiftIds();
  const rank = (id) => (focus.includes(id) ? focus.indexOf(id) : 100 + (order.indexOf(id) >= 0 ? order.indexOf(id) : 999));
  return ids.slice().sort((a, b) => rank(a) - rank(b));
}
const liftName = (id) => (lift(id) ? lift(id).name : id);
const starName = (id) => `${focusNow().includes(id) ? '<span class="star" aria-label="Focus lift">★</span>' : ''}${esc(liftName(id))}`;
/** The CBE mark: three steps up, the top one gold (your best), the purple bracket above it (the next step). */
const markSVG = (cls = 'mark') => `<svg class="${cls}" viewBox="0 0 312 288" aria-hidden="true"><rect x="0" y="192" width="96" height="96" rx="14" fill="currentColor" fill-opacity=".32"/><rect x="108" y="118" width="96" height="170" rx="14" fill="currentColor" fill-opacity=".62"/><rect x="216" y="44" width="96" height="244" rx="14" fill="var(--gold)"/><path d="M216 22V14a14 14 0 0 1 14-14h68a14 14 0 0 1 14 14v8" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round"/></svg>`;
function appBar() {
  const r = careerNow().rank;
  return `<header class="appbar"><div class="brand">${markSVG()}<span class="wordmark">CBE</span></div>
    <button class="rank-chip tier-${r.id}" data-act="tab" data-tab="career" aria-label="Your career: ${esc(r.name)}">${esc(r.name)}<span class="chev">›</span></button></header>`;
}
/** Clank, the weight plate. He turns up for one thing only: a new heaviest. Drawing only, nothing stored. */
const clankSVG = (cls = 'clank') => `<svg class="${cls}" viewBox="0 0 120 120" aria-hidden="true"><g class="cl-arms" stroke="#111" stroke-width="8" stroke-linecap="round"><path d="M10 62L2 44"/><path d="M110 62l8-18"/></g><circle cx="60" cy="60" r="50" fill="#1a1a1a" stroke="#3b3b3b" stroke-width="5"/><circle cx="60" cy="60" r="38" fill="none" stroke="#4d4d4d" stroke-width="2.5"/>
<path d="M24 38A42 42 0 0 1 50 19" fill="none" stroke="#777" stroke-width="5" stroke-linecap="round"/><circle cx="60" cy="30" r="7" fill="#d9a92f"/><circle cx="60" cy="30" r="3" fill="#1a1a1a"/><ellipse cx="44" cy="55" rx="7.5" ry="9.5" fill="#fff"/><ellipse cx="76" cy="55" rx="7.5" ry="9.5" fill="#fff"/><circle cx="46" cy="57" r="4" fill="#111"/><circle cx="78" cy="57" r="4" fill="#111"/><path d="M34 42l18 3M86 42l-18 3" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
<path d="M38 73h44c-1 15-10 22-22 22s-21-7-22-22z" fill="#fff"/><path d="M38 81h44M52 73v21M68 73v21" stroke="#1a1a1a" stroke-width="2.5"/></svg>`;
/** The gold band for a new heaviest: the number, then what it beat. `prev` is the heaviest before today. */
function heaviestHTML(lf, ev, prev, fresh) {
  const w = lf.bodyweight ? (ev.w > 0 ? `BW+${fw(ev.w)}` : 'BW') : fw(ev.w);
  const up = Number.isFinite(prev) && ev.w > prev ? ` ${fw(L.rw(ev.w - prev))} lb more than you had ever moved.` : '';
  return `<div class="clank-band${fresh ? ' in' : ''}" role="status">${clankSVG()}<div><b>Heaviest yet.</b><span>${esc(w)} for ${ev.r}.${up}</span></div></div>`;
}
const topHeaviest = (events) => events.filter((e) => e.type === 'heaviest').sort((a, b) => b.w - a.w)[0] || null;
const reduceMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

// ================================================================ persistence
const SHARED = ['settings', 'routine', 'events', 'meta'];
const known = { settings: null, routine: null, events: null, meta: null, draft: null }; // what this tab last knew was saved
let line = Promise.resolve();
/** This tab's saves, one after the other, so a slow one never lands on top of a newer one. */
function inLine(f) { const p = line.then(f, f); line = p.catch(() => {}); return p; }
/** What is saved now holds another tab's change too: take that part into memory, keep what you changed meanwhile. */
function tookBack(key, sent, got) {
  known[key] = got ? deep(got) : null;
  if (equal(sent, got)) return;
  const next = key === 'draft' ? mergeDraft(sent, db.draft, got) : merge3(sent, db[key], got);
  db[key] = db[key] && next ? patch(db[key], deep(next)) : next && deep(next);
  redrawSoon();
}
let redrawTimer = null, redrawLater = false; // later: when the open sheet or form is closed
function redrawSoon() { clearTimeout(redrawTimer); redrawTimer = setTimeout(() => { redrawLater = !!A && !cloudRefresh(); }, 0); }
/** Saves one part. true = it is on this device. false = it isn't, and a red bar says so until it is. */
async function saveKV(key) {
  const okay = await inLine(async () => {
    const sent = db[key] ? deep(db[key]) : null;
    try { tookBack(key, sent, await store.saveShared(key, known[key], sent)); saveOk([key]); return true; }
    catch (err) { saveBad(key, err); return false; }
  });
  if (key !== 'draft') cloudCall('changed');
  return okay;
}
// What didn't fit stays in memory and is tried again with the next save and when you come back to the app.
const unsaved = new Set();
let failedAt = 0;
const NOT_SAVED = 'NOT SAVED. This phone could not store your last change, so it is gone if you close the app. Free up some storage.';
function saveBad(key, err) { unsaved.add(key); failedAt = Date.now(); console.warn('[cbe] not saved:', key, err && err.message); notSavedBar(); }
function saveOk(keys) {
  if (!unsaved.size) return;
  keys.forEach((k) => unsaved.delete(k)); unsaved.delete('sync');
  notSavedBar();
  if (unsaved.size) setTimeout(retrySaves, 0);
}
function retrySaves() { [...unsaved].filter((k) => k in known).forEach((k) => saveKV(k)); }
function notSavedBar() {
  let b = document.getElementById('not-saved');
  if (!unsaved.size) { if (b) b.remove(); return; }
  if (b) return;
  b = document.createElement('div'); b.id = 'not-saved'; b.setAttribute('role', 'alert'); b.textContent = NOT_SAVED;
  b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#8c1010;color:#fff;font:600 15px/1.35 system-ui,sans-serif;padding:calc(10px + env(safe-area-inset-top)) 14px 10px;text-align:center';
  document.body.prepend(b);
}
/** Put a saved session into memory: in place of its older copy, or as a new one. */
function keepSession(s) { const i = db.sessions.findIndex((x) => x.id === s.id); if (i >= 0) db.sessions[i] = s; else db.sessions.push(s); sortSessions(); }
/** The unfinished workout as another tab left it. */
async function pullDraft() {
  const disk = (await store.kvGet('draft')) || null;
  if (equal(disk, known.draft)) return;
  const next = mergeDraft(known.draft, db.draft, disk);
  known.draft = disk && deep(disk);
  if (equal(next, db.draft)) return;
  db.draft = next && deep(next); redrawSoon();
}
let draftTimer = null;
function saveDraftSoon() { clearTimeout(draftTimer); draftTimer = setTimeout(() => saveKV('draft'), 300); }
function saveDraftNow() { clearTimeout(draftTimer); return saveKV('draft'); }
let setupTimer = null;
function saveSetupSoon() { clearTimeout(setupTimer); setupTimer = setTimeout(() => { db.meta.setupDraft = ui.setup; saveKV('meta'); }, 400); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (db.draft) saveDraftNow(); deskCall('flushNow'); return; }
  if (!A) return;
  retrySaves();
  pullDraft().catch(() => {});
  newDay();
});
/** The page was left open past midnight: an untouched workout moves on to today. */
function newDay() { if (paintedOn && paintedOn !== todayStr()) cloudRefresh(); }
setInterval(() => { if (document.visibilityState === 'visible') newDay(); }, 60000);
let paintedOn = '';

let CAREER = null;
/** Career summary (rank, badges, career line), computed once per recompute. */
function careerNow() { if (!CAREER) CAREER = C.career(A, todayStr()); return CAREER; }
function recompute() {
  CAREER = null;
  A = L.analyze({ settings: db.settings, routine: db.routine, sessions: db.sessions, events: db.events, meta: db.meta }, todayStr());
  if (JSON.stringify(A.seasons) !== JSON.stringify(db.meta.seasons || [])) { db.meta.seasons = A.seasons; saveKV('meta'); }
  deskCall('publishHub', db, A);
  cloudCall('changed');
}

// ================================================================ toast + sheet + confirm
let toastTimer = null;
function toast(msg, opts = {}) {
  // Right after a save that failed, "Saved" would be untrue. Messages about something else pass { plain: true }.
  if (!opts.plain && failedAt && Date.now() - failedAt < 1500) { msg = 'Not saved. This phone could not store that change.'; opts = { ms: 6000 }; }
  const el = $('#toast');
  el.className = `toast${opts.gold ? ' gold' : ''}`;
  el.innerHTML = `<span class="grow">${esc(msg)}</span>${opts.action ? `<button class="btn sm" id="toast-act">${esc(opts.action)}</button>` : ''}`;
  el.hidden = false;
  if (opts.action) $('#toast-act').onclick = () => { el.hidden = true; opts.fn(); };
  clearTimeout(toastTimer);
  if (!opts.sticky) toastTimer = setTimeout(() => { el.hidden = true; }, opts.ms || 2600);
}
let sheetReturn = null; // selector of the control to refocus when the sheet closes (the page may re-render)
let refocusSel = null;
const selOf = (a) => (a && a.dataset && a.dataset.act ? `[data-act="${a.dataset.act}"]${['k', 't', 'i', 'li', 'id', 'tab', 'p'].map((k) => (a.dataset[k] !== undefined ? `[data-${k}="${CSS.escape(a.dataset[k])}"]` : '')).join('')}` : null);
function refocus() {
  if (!refocusSel) return;
  try { const el = document.querySelector(refocusSel); if (el && !el.closest('[hidden]')) el.focus({ preventScroll: true }); } catch { /* ignore */ }
  refocusSel = null;
}
function focusFirst(root) {
  try {
    const h = root.querySelector('h1, h2');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); return; }
    const b = root.querySelector('button, [href], input, select, textarea');
    if (b) b.focus({ preventScroll: true });
  } catch { /* focus is best effort */ }
}
function openSheet(html, name = 'sheet') {
  const el = $('#sheet');
  if (!ui.sheet && document.activeElement && document.activeElement !== document.body) sheetReturn = selOf(document.activeElement);
  const wasOpen = !!ui.sheet;
  ui.sheet = name;
  // re-rendering an open sheet (finish checklist, edit) keeps keyboard focus on the same control
  const a = wasOpen && el.contains(document.activeElement) ? document.activeElement : null;
  const sel = selOf(a);
  el.innerHTML = `<div class="sheet-inner">${html}</div>`;
  if (sel) { const again = el.querySelector(sel); if (again) again.focus({ preventScroll: true }); }
  el.hidden = false;
  el.scrollTop = 0;
  document.body.style.overflow = 'hidden';
  const h = el.querySelector('h1, h2');
  if (h) { if (!h.id) h.id = 'sheet-title'; el.setAttribute('aria-labelledby', h.id); }
  bindCharts(el);
  if (!wasOpen) focusFirst(el);
}
function closeSheet() {
  const el = $('#sheet');
  el.hidden = true;
  el.innerHTML = '';
  ui.sheet = null; ui.edit = null; ui.fin = null; // Cancel means cancel: nothing half-done is kept for next time
  document.body.style.overflow = '';
  setTimeout(lateUpdate, 0);
  refocusSel = sheetReturn; sheetReturn = null;
  setTimeout(refocus, 0); // after any redraw that follows the close
}
let confirmResolve = null;
let confirmReturn = null;
function confirmSheet(title, body, yes = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    const el = $('#confirm');
    el.innerHTML = `<div class="sheet-inner"><h2>${esc(title)}</h2><p class="hint">${esc(body)}</p>
      <div class="btn-row"><button class="btn" data-act="confirm-no">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-act="confirm-yes">${esc(yes)}</button></div></div>`;
    confirmReturn = document.activeElement;
    el.hidden = false;
    const h = el.querySelector('h2'); h.id = 'confirm-title'; el.setAttribute('aria-labelledby', 'confirm-title');
    const no = el.querySelector('[data-act="confirm-no"]'); if (no) no.focus({ preventScroll: true });
  });
}
function settleConfirm(v) {
  $('#confirm').hidden = true;
  const back = confirmReturn; confirmReturn = null;
  try { if (back && document.contains(back)) back.focus({ preventScroll: true }); } catch { /* ignore */ }
  if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(v); }
}

// ================================================================ render root
function render() {
  const main = $('#main');
  if (!db.meta.setupDone) {
    main.className = 'wrap no-tabs';
    $('#nav').hidden = true;
    main.innerHTML = setupView();
    return;
  }
  main.className = 'wrap';
  paintedOn = todayStr();
  $('#nav').hidden = false;
  renderNav();
  let html = '';
  if (ui.tab === 'today') html = todayView();
  else if (ui.tab === 'history') html = historyView();
  else if (ui.tab === 'trends') html = trendsView();
  else if (ui.tab === 'career') html = careerView();
  else if (ui.tab === 'review') html = reviewView();
  else html = settingsView();
  main.innerHTML = html;
  const look = document.getElementById('look');
  if (look && window.CompLook) window.CompLook.mount(look);
  const acc = document.getElementById('account'); if (acc) cloudCall('mount', acc);
  bindCharts(main);
  refocus();
  setTimeout(lateUpdate, 0);
}
const ICONS = {
  today: '<path d="M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  trends: '<path d="M4 19.5h16"/><path d="M5 15.5l4-4.5 4 3 6-7"/>',
  career: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 16.5h7"/><path d="M9 12.5v-2.5M12 12.5V8M15 12.5V6.5"/>',
  review: '<rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5h6v3H9z"/><path d="M9 13.5l2 2 4-4.5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
};
function renderNav() {
  const due = L.reviewDue(db.meta, A.firstDate, todayStr(), A.settings.reviewDays);
  const tabs = [['today', 'Today'], ['history', 'History'], ['career', 'Career'], ['review', 'Review'], ['settings', 'Settings']];
  const cur = ui.tab === 'trends' ? 'career' : ui.tab;
  $('#nav').innerHTML = `<div class="tabs">${tabs.map(([k, label]) => `<button class="tab ${cur === k ? 'on' : ''}" data-act="tab" data-tab="${k}" aria-current="${cur === k ? 'page' : 'false'}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>${label}${k === 'review' && due ? '<span class="dot" aria-label="due"></span>' : ''}</button>`).join('')}</div>`;
}

// ================================================================ SETUP (first run)
const setupVal = (lf) => ({ sets: lf.sets, reps: lf.reps, w: '', ramp: lf.ramp.map(() => ''), drop: '', base: lf.base || 0 });
function initSetup() {
  if (!ui.setup) ui.setup = db.meta.setupDraft || { step: 0, v: {}, bw: '', focus: [], name: '', template: null };
  // keep entered numbers in step with the routine (lifts added or removed during setup)
  const v = ui.setup.v || (ui.setup.v = {});
  Object.values(db.routine.lifts).forEach((lf) => { if (!v[lf.id]) v[lf.id] = setupVal(lf); });
  Object.keys(v).forEach((id) => { if (!db.routine.lifts[id]) delete v[id]; });
  ui.setup.focus = (ui.setup.focus || []).filter((id) => db.routine.lifts[id]);
}
const SETUP_STEPS = ['Welcome', 'Split', 'Lifts', 'Numbers', 'Focus'];
const stepDots = (k) => `<div class="step-dots" aria-label="Step ${k + 1} of ${SETUP_STEPS.length}">${SETUP_STEPS.map((n, i) => `<span class="${i <= k ? 'on' : ''}" title="${n}"></span>`).join('')}</div>`;
const setupLiftIds = () => db.routine.days.flatMap((d) => d.liftIds).filter((id, i, a) => a.indexOf(id) === i && lift(id));
function setupView() {
  initSetup();
  const s = ui.setup;
  if (s.step === 0) {
    const iosWarn = isIOS() && !isStandalone()
      ? `<div class="banner warn"><span class="ico">⚠</span><div class="grow"><b>Install first.</b> Tap Share → <b>Add to Home Screen</b>, then open CBE from your home screen and set up there. Safari and the home-screen app keep separate data.</div></div>` : '';
    return `<div class="welcome">
      <div class="welcome-mark">${markSVG('mark xl')}</div>
      <div class="eyebrow">Pat Riley's program, for lifting</div>
      <h1 class="hero-title">Career Best Effort</h1>
      <p class="lede">One small step past your best, every session. An average 1% higher every 8-week season. A clear flag when you fall behind your own number.</p>
    </div>
      ${iosWarn}
      <div class="card how"><ol class="steps-list">
        <li><b>Pick a split</b> and make it yours.</li>
        <li><b>Enter the weights you use now.</b> They become your starting number.</li>
        <li><b>Train.</b> Every lift shows today's target, your number, and your career best.</li>
      </ol></div>
      <div class="field"><label for="su-name">Your name <span class="muted">for your player card · optional</span></label>
        <input id="su-name" class="input" maxlength="28" autocomplete="nickname" data-su-name value="${esc(s.name || '')}" placeholder="e.g. Jordan"></div>
      <p class="hint small">Everything stays on this phone unless you sign in or turn on the desk hub in Settings.</p>
      <button class="btn primary big" data-act="setup-step" data-step="1">Get started</button>
      <div class="btn-row"><button class="btn ghost" data-act="account">I already use CBE</button><button class="btn ghost" data-act="import">Restore a backup</button></div>`;
  }
  if (s.step === 1) {
    const cards = TEMPLATES.map((t) => {
      const days = t.spec.map((d) => d.name).join(' · ');
      return `<button class="tpl ${s.template === t.id ? 'on' : ''}" data-act="setup-template" data-id="${t.id}" aria-pressed="${s.template === t.id}">
        <span class="tpl-h"><b>${esc(t.name)}</b><span class="badge">${plural(t.days, 'day')}</span></span>
        <span class="tpl-days">${esc(days)}</span><span class="hint small">${esc(t.blurb)}</span></button>`;
    }).join('');
    return `${stepDots(1)}<div class="title-row"><h1>Pick your split</h1><button class="link" data-act="setup-step" data-step="0">Back</button></div>
      <p class="hint">Days rotate in order, not by weekday: whenever you train, it's the next day up. You can change every lift on the next screen and any time in Settings.</p>
      <div class="tpls">${cards}</div>
      <div class="btn-row"><button class="btn primary big" data-act="setup-step" data-step="2" ${s.template ? '' : 'disabled'}>Next</button></div>`;
  }
  if (s.step === 2) {
    const eqOpts = (sel) => L.EQUIPMENT.map((e) => `<option value="${e}" ${sel === e ? 'selected' : ''}>${L.EQUIPMENT_LABEL[e]}</option>`).join('');
    const days = db.routine.days.map((d) => `<div class="card su-day">
        <div class="su-day-h"><input class="input day-name" data-su-day="${d.id}" value="${esc(d.name)}" aria-label="Day name" maxlength="24">
          ${db.routine.days.length > 1 ? `<button class="btn sm ghost" data-act="su-day-remove" data-id="${d.id}" aria-label="Remove ${esc(d.name)}">Remove day</button>` : ''}</div>
        <ul class="su-lifts">${d.liftIds.map((id) => { const lf = lift(id); return lf ? `<li><span class="grow"><b>${esc(lf.name)}</b><span class="muted small"> · ${L.EQUIPMENT_LABEL[lf.equipment]} · ${lf.sets} × ${lf.reps}</span></span>
            <button class="sb x-btn" data-act="su-lift-remove" data-day="${d.id}" data-id="${id}" aria-label="Remove ${esc(lf.name)}">×</button></li>` : ''; }).join('') || '<li class="muted small">No lifts yet.</li>'}</ul>
        <div class="su-add" data-add-day="${d.id}">
          <input class="input" data-na="name" placeholder="Add a lift, e.g. Bench press" maxlength="40" aria-label="New lift name">
          <div class="su-add-row"><select class="input" data-na="eq" aria-label="Equipment">${eqOpts('dumbbell')}</select>
            <input class="input small" inputmode="numeric" data-na="sets" value="3" aria-label="Sets"><span>×</span><input class="input small" inputmode="numeric" data-na="reps" value="10" aria-label="Reps">
            <button class="btn sm" data-act="su-lift-add" data-day="${d.id}">Add</button></div></div>
      </div>`).join('');
    return `${stepDots(2)}<div class="title-row"><h1>Your lifts</h1><button class="link" data-act="setup-step" data-step="1">Back</button></div>
      <p class="hint">Remove what you don't do and add what you do. Sets × reps is where you are now; CBE moves it from there.</p>
      ${days}
      <button class="btn" data-act="su-day-add">+ Add a day</button>
      <div class="btn-row"><button class="btn primary big" data-act="setup-step" data-step="3">Next</button></div>`;
  }
  if (s.step === 3) {
    const days = db.routine.days.filter((d) => d.liftIds.length).map((d) => `<h2>${esc(d.name)}</h2>${d.liftIds.map((id) => setupLift(id)).join('')}`).join('');
    return `${stepDots(3)}<div class="title-row"><h1>Your numbers</h1><button class="link" data-act="setup-step" data-step="2">Back</button></div>
      <p class="hint">Enter the working weight you use now for each lift, in lb. Ramp and drop weights are optional; they'll fill in from last time after your first session.</p>
      ${days}
      <div class="btn-row"><button class="btn primary big" data-act="setup-step" data-step="4">Next</button></div>`;
  }
  const chips = db.routine.days.filter((d) => d.liftIds.length).map((d) => `<h3>${esc(d.name)}</h3><div class="chips">${d.liftIds.map((id) => `<button class="chip ${s.focus.includes(id) ? 'on' : ''}" data-act="setup-focus" data-id="${id}">${s.focus.includes(id) ? '★ ' : ''}${esc(liftName(id))}</button>`).join('')}</div>`).join('');
  return `${stepDots(4)}<div class="title-row"><h1>Almost there</h1><button class="link" data-act="setup-step" data-step="3">Back</button></div>
    <div class="card"><div class="field"><label for="su-bw">Bodyweight (lb) <span class="muted">optional</span></label>
      <input id="su-bw" class="input" inputmode="decimal" data-su-bw value="${esc(s.bw)}" placeholder="e.g. 195"></div>
      <p class="hint small">Only used to score bodyweight lifts like pull-ups. Editable in Settings.</p></div>
    <h2>Focus lifts <span class="muted">${s.focus.length}/5</span></h2>
    <p class="hint">Riley's pitch was 1% in five areas. Focus lifts show first in reports, with their own season pace and CBE badges. You can skip this.</p>
    ${chips}
    <div class="btn-row" style="margin-top:22px"><button class="btn primary big" data-act="setup-finish">Start Season 1</button></div>`;
}
function setupLift(id) {
  const lf = lift(id);
  const v = ui.setup.v[id];
  const unit = lf.perSide ? 'lb/side' : 'lb';
  const ramp = lf.ramp.map((r, i) => `<div class="su-row"><span class="su-k">Ramp ${i + 1}</span>
      <input class="input small w" inputmode="decimal" data-su="${id}" data-f="ramp" data-i="${i}" value="${esc(v.ramp[i] ?? '')}" placeholder="lb" aria-label="Ramp ${i + 1} weight"> × ${r.r} <span class="muted small">optional</span></div>`).join('');
  const drop = lf.drop.length ? `<div class="su-row"><span class="su-k">Drop set</span>
      <input class="input small w" inputmode="decimal" data-su="${id}" data-f="drop" value="${esc(v.drop)}" placeholder="lb" aria-label="Drop set weight"> <span class="muted small">optional</span></div>` : '';
  const base = lf.showBase ? `<div class="su-row"><span class="su-k">Base</span>
      <input class="input small w" inputmode="decimal" data-su="${id}" data-f="base" value="${esc(v.base)}" aria-label="Base load"> lb <span class="muted small">machine's own resistance</span></div>` : '';
  return `<div class="card setup-lift" id="su-${id}">
    <div class="lift-title">${esc(lf.name)} <span class="muted small">${L.EQUIPMENT_LABEL[lf.equipment]}</span></div>
    <div class="su-row"><span class="su-k">Working</span>
      <input class="input small" inputmode="numeric" data-su="${id}" data-f="sets" value="${esc(v.sets)}" aria-label="Working sets"> ×
      <input class="input small" inputmode="numeric" data-su="${id}" data-f="reps" value="${esc(v.reps)}" aria-label="Reps"> @
      <input class="input small w" inputmode="decimal" data-su="${id}" data-f="w" value="${esc(v.w)}" placeholder="${lf.showBase ? '0' : 'lb'}" aria-label="Working weight"> ${unit}</div>
    ${ramp}${drop}${base}
    ${lf.note ? `<p class="hint small">${esc(lf.note)}</p>` : ''}
    <div class="err-msg" hidden></div></div>`;
}
function validateSetup() {
  const errs = [];
  for (const d of db.routine.days) {
    for (const id of d.liftIds) {
      if (!ui.setup.v[id]) continue;
      const lf = lift(id), v = ui.setup.v[id];
      const w = num(v.w), sets = num(v.sets), reps = num(v.reps), base = num(v.base) || 0;
      let msg = '';
      if (!(sets >= 1 && Number.isInteger(sets))) msg = 'Sets must be a whole number of 1 or more.';
      else if (!(reps >= 1 && Number.isInteger(reps))) msg = 'Reps must be a whole number of 1 or more.';
      else if (w === null || w < 0) msg = lf.showBase ? 'Enter plates added (0 if none).' : 'Enter your working weight.';
      else if (!lf.bodyweight && w + base <= 0) msg = 'Weight plus base must be more than 0. Enter a base (a stand-in is fine).';
      errs.push({ id, msg });
    }
  }
  return errs.filter((e) => e.msg);
}
function showSetupErrors(errs) {
  document.querySelectorAll('.setup-lift .err-msg').forEach((el) => { el.hidden = true; });
  errs.forEach((e) => { const el = $(`#su-${CSS.escape(e.id)} .err-msg`); if (el) { el.textContent = e.msg; el.hidden = false; } });
  if (errs.length) { const first = $(`#su-${CSS.escape(errs[0].id)}`); if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(`${plural(errs.length, 'lift')} still need${errs.length === 1 ? 's' : ''} a number`); }
}
async function finishSetup() {
  const s = ui.setup;
  const bw = num(s.bw);
  const bare = setupLiftIds().find((id) => lift(id).bodyweight && !(num((s.v[id] || {}).w) > 0));
  if (bare && !(bw > 0)) { toast(`Enter your bodyweight: ${liftName(bare)} has no other weight to score.`); const el = $('#su-bw'); if (el) el.focus(); return; }
  const today = todayStr();
  for (const lf of Object.values(db.routine.lifts)) {
    const v = s.v[lf.id];
    if (!v) continue;
    const sets = num(v.sets), reps = num(v.reps), w = num(v.w);
    lf.sets = sets;
    lf.reps = reps;
    lf.base = lf.showBase ? (num(v.base) || 0) : lf.base;
    lf.ramp = lf.ramp.map((r, i) => ({ w: num(v.ramp[i]), r: r.r }));
    lf.drop = lf.drop.map((d) => ({ w: num(v.drop), r: d.r ?? 10 }));
    lf.seed = { sets: Array.from({ length: sets }, () => ({ w, r: reps })), bw, date: today };
  }
  db.settings.bodyweight = bw;
  if (s.name && s.name.trim()) db.settings.name = s.name.replace(/\s+/g, ' ').trim().slice(0, 28);
  db.meta.focus = { 0: s.focus.slice(0, 5) };
  db.meta.setupDone = true;
  db.meta.setupDraft = null;
  db.meta.setupAt = today;
  await Promise.all([saveKV('routine'), saveKV('settings'), saveKV('meta')]);
  db.meta.persist = await store.requestPersist();
  saveKV('meta');
  ui.setup = null;
  recompute();
  ui.tab = 'today';
  render();
  window.scrollTo(0, 0);
  toast('Season 1 is on. Your first targets are ready.');
}

// ================================================================ TODAY
function newDraft(dayId) {
  const day = dayById(dayId);
  const d = { id: uid(), dayId, dayName: day ? day.name : '', date: todayStr(), startedAt: Date.now(), lifts: {} };
  (day ? day.liftIds : []).forEach((id) => { const dl = draftLift(id); if (dl) d.lifts[id] = dl; });
  return d;
}
function draftLift(id) {
  const lf = lift(id);
  const P = A.perLift[id];
  if (!lf || lf.archived || !lf.seed || !P) return null;
  const prev = lastEntry(id);
  const pick = (defaults, prevSets) => defaults.map((s, i) => {
    const p = prevSets && prevSets[i];
    return { w: p && p.w !== null && p.w !== undefined && p.w !== '' ? p.w : s.w, r: p && p.r ? p.r : s.r, done: false };
  });
  return {
    name: lf.name, target: deep(P.target.sets), kind: P.target.kind, held: !!lf.hold, skipped: false,
    prescribed: lf.sets,
    ramp: pick(lf.ramp, prev && prev.ramp),
    work: P.target.sets.map((s) => ({ w: s.w, r: s.r, done: false })),
    drop: pick(lf.drop, prev && prev.drop),
  };
}
const workDone = (dl) => dl.work.some((s) => s.done);
const liftStarted = (dl) => ['work', 'ramp', 'drop'].some((k) => dl[k].some((s) => s.done));
const draftHasDone = () => draftDone(db.draft);
/** The day being trained. It can be gone from the plan by now: what is ticked stays, under the day's old name. */
const draftDay = () => dayById(db.draft.dayId) || { id: db.draft.dayId, name: db.draft.dayName || 'Workout', liftIds: Object.keys(db.draft.lifts) };
/** Today's lifts: the day's, plus one that left the day but already has a set done. */
function draftIds() {
  const d = db.draft, has = (id) => d.lifts[id] && lift(id) && A.perLift[id], ids = draftDay().liftIds.filter(has);
  return [...ids, ...Object.keys(d.lifts).filter((id) => has(id) && !ids.includes(id) && liftStarted(d.lifts[id]))];
}
/** Done sets of a lift that is no longer in your plan at all: no card, but they are saved with the workout. */
const goneLifts = () => Object.keys(db.draft.lifts).filter((id) => !(lift(id) && A.perLift[id]) && liftStarted(db.draft.lifts[id]));
const draftName = (id) => (lift(id) ? lift(id).name : (db.draft && db.draft.lifts[id] && db.draft.lifts[id].name) || id);
/** A workout with sets done that another tab's workout pushed aside comes back once nothing else is going on. */
function fromAside() {
  inLine(() => store.takeAside()).then((d) => {
    if (!d) return;
    if (draftHasDone()) { known.draft = null; saveDraftNow(); return; } // you started ticking meanwhile: the save puts it aside again
    db.draft = deep(d); known.draft = deep(d);
    const s = db.sessions.find((x) => x.id === d.id);
    if (!s || !sameDone(s, d)) toast('An unfinished workout from another tab is back.', { ms: 5000 });
    redrawSoon();
  }).catch(() => {});
}
const sameDone = (s, d) => doneSets(Object.entries(d.lifts)) === doneSets(s.lifts.map((e) => [e.liftId, e]));
const doneSets = (lifts) => JSON.stringify(lifts.map(([id, l]) => [id, ['work', 'ramp', 'drop'].map((k) => (l[k] || []).filter((s) => s.done).map((s) => [num(s.w), num(s.r)]))]).filter((x) => x[1].some((y) => y.length)).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
function ensureDraft() {
  const last = lastSession(), next = L.nextDayId(rotation(), last ? last.dayId : null), d = db.draft;
  if (d) {
    const saved = db.sessions.find((s) => s.id === d.id);
    if (saved && (!draftHasDone() || sameDone(saved, d))) db.draft = null; // already saved
    else if (!draftHasDone() && (d.date !== todayStr() || !dayById(d.dayId) || (d.auto && d.dayId !== next))) db.draft = null; // untouched: today, and the day that is up
    else if (dayById(d.dayId)) d.dayName = dayById(d.dayId).name;
  }
  if (!db.draft) {
    db.draft = newDraft(next);
    fromAside();
    db.draft.auto = true; // picked by the rotation, not by you
    saveDraftNow();
  }
  syncDraft();
  return db.draft;
}
/** Keep the draft in step with the routine and with targets that changed (hold, step back, edits). */
function syncDraft() {
  const d = db.draft;
  const day = draftDay();
  let changed = false;
  day.liftIds.forEach((id) => {
    const lf = lift(id);
    if (!lf || lf.archived) return;
    if (!d.lifts[id]) { const dl = draftLift(id); if (dl) { d.lifts[id] = dl; changed = true; } return; }
    const dl = d.lifts[id];
    const P = A.perLift[id];
    if (P && !workDone(dl) && JSON.stringify(P.target.sets) !== JSON.stringify(dl.target)) {
      dl.target = deep(P.target.sets); dl.kind = P.target.kind; dl.prescribed = lf.sets;
      dl.work = dl.target.map((s) => ({ w: s.w, r: s.r, done: false }));
      changed = true;
    }
    if (dl.held !== !!lf.hold && !workDone(dl)) { dl.held = !!lf.hold; changed = true; }
  });
  if (changed) saveDraftSoon();
}
function seasonChip() {
  if (A.currentSeason < 0) return '<span class="season-chip">Preseason</span>';
  const s = A.seasons[A.currentSeason];
  return `<span class="season-chip">Season ${A.currentSeason + 1} · ${plural(L.daysBetween(todayStr(), L.seasonEnd(s)), 'day')} left</span>`;
}
/** Sets and targets done so far today, for the progress bar. */
function dayProgress() {
  const d = db.draft;
  if (!d) return { lifts: 0, sets: 0, done: 0, hit: 0, complete: 0 };
  const ids = draftIds().filter((id) => !d.lifts[id].skipped);
  let sets = 0, done = 0, hit = 0, complete = 0;
  ids.forEach((id) => {
    const dl = d.lifts[id];
    sets += dl.prescribed;
    done += Math.min(dl.prescribed, dl.work.filter((s) => s.done).length);
    if (liftComplete(id)) { complete += 1; if (liftHit(id)) hit += 1; }
  });
  return { lifts: ids.length, sets, done, hit, complete };
}
function heroProgHTML() {
  const p = dayProgress();
  const w = p.sets ? Math.round((p.done / p.sets) * 100) : 0;
  return `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.sets}" aria-valuenow="${p.done}" aria-label="Working sets done"><span style="width:${w}%"></span></div>
    <span class="dh-count">${p.done} of ${p.sets} sets${p.complete ? ` · ${p.hit}/${p.complete} targets hit` : ''}</span>`;
}
function patchHero() {
  const el = document.getElementById('dh-prog'); if (el) el.innerHTML = heroProgHTML();
  const p = dayProgress(); const f = document.querySelector('.finish-bar [data-act="finish"]');
  if (f) f.classList.toggle('ready', p.lifts > 0 && p.complete === p.lifts);
}
function todayView() {
  const d = ensureDraft();
  const day = draftDay();
  const chips = db.routine.days.map((x) => `<button class="chip ${x.id === d.dayId ? 'on' : ''}" data-act="switch-day" data-id="${x.id}" aria-pressed="${x.id === d.dayId}">${esc(x.name)}</button>`).join('');
  const CR = careerNow();
  const p = dayProgress();
  const banners = [];
  const unseen = unseenSeasonEnd();
  if (unseen >= 0) banners.push(`<div class="banner accent"><span class="ico">🏁</span><div class="grow">Season ${unseen + 1} is over. See your CBE results.</div><button class="btn sm" data-act="open-season-end" data-i="${unseen}">Open</button></div>`);
  if (L.reviewDue(db.meta, A.firstDate, todayStr(), A.settings.reviewDays)) banners.push(`<div class="banner accent"><span class="ico">📋</span><div class="grow">Your two-week review is ready.</div><button class="btn sm" data-act="tab" data-tab="review">Open</button></div>`);
  if (A.slip.slipping) banners.push(`<div class="banner warn"><span class="ico">⚠</span><div class="grow"><b>Effort slipping.</b> Last 3 sessions average ${f0(A.slip.recent)}, against your norm of ${f0(A.slip.norm)}.</div></div>`);
  if (d.date !== todayStr()) banners.push(`<div class="banner"><span class="ico">🕓</span><div class="grow">This session started ${dLabel(d.date)}. It will be saved on that date.</div><button class="btn sm" data-act="discard-draft">Discard</button></div>`);
  if (goneLifts().length) banners.push(`<div class="banner"><span class="ico">ℹ</span><div class="grow">${goneLifts().map((id) => esc(draftName(id))).join(', ')} left your plan during this workout. The sets you did are saved with it.</div></div>`);
  const ids = draftIds();
  const cards = ids.map((id) => liftCard(id)).join('') || `<div class="card"><p class="hint">No lifts on this day yet. Add some in Settings → Days &amp; lifts.</p></div>`;
  const streak = CR.streak.weeks >= 2 ? ` · ${CR.streak.weeks}-week streak` : '';
  return `${appBar()}
    <section class="day-hero">
      <h1 class="dh-name" style="--len:${Math.max(5, day.name.length)}">${esc(day.name)}</h1>
      <div class="dh-prog" id="dh-prog">${heroProgHTML()}</div>
      <div class="dh-sub"><span>Session ${CR.sessions + 1} · ${plural(p.lifts, 'lift')}${streak}</span>${seasonChip()}</div>
      <div class="day-chips" role="group" aria-label="Training day">${chips}</div>
    </section>
    ${banners.join('')}
    <div class="cards">${cards}</div>
    <div class="finish-bar"><div><button class="btn primary big${p.lifts && p.complete === p.lifts ? ' ready' : ''}" data-act="finish">Finish ${esc(day.name)}</button></div></div>`;
}
function hitSet(s, t, off) {
  if (!t || !s.done) return null;
  const w = num(s.w), r = num(s.r);
  if (w === null || !(r > 0)) return false;
  return w >= t.w - 1e-9 && L.epley(w + off, r) >= L.epley(t.w + off, t.r) - 1e-9;
}
function setRow(id, kind, i, s, t, flag, label, off, next = false, counts = false) {
  let cls = `set ${kind}`;
  if (s.done) cls += ' done';
  if (next) cls += ' next';
  const h = kind === 'work' ? hitSet(s, t, off) : null;
  if (h === true) cls += ' hit';
  if (h === false) cls += ' short';
  if (flag) cls += ' ch';
  if (counts) cls += ' counts';
  const name = kind === 'work' ? `Set ${i + 1}` : kind === 'ramp' ? `Ramp ${i + 1}` : 'Drop set';
  return `<div class="${cls}" data-lift="${id}" data-kind="${kind}" data-i="${i}">
    <div class="stp"><button class="sb" data-act="step" data-f="w" data-d="-1" aria-label="${name}: less weight">−</button><input class="num" inputmode="decimal" autocomplete="off" data-f="w" value="${esc(s.w ?? '')}" aria-label="${name} weight"><button class="sb" data-act="step" data-f="w" data-d="1" aria-label="${name}: more weight">+</button></div>
    <span class="x">×</span>
    <div class="stp"><button class="sb" data-act="step" data-f="r" data-d="-1" aria-label="${name}: fewer reps">−</button><input class="num" inputmode="numeric" autocomplete="off" data-f="r" value="${esc(s.r ?? '')}" aria-label="${name} reps"><button class="sb" data-act="step" data-f="r" data-d="1" aria-label="${name}: more reps">+</button></div>
    <button class="done-btn" data-act="toggle-done" aria-pressed="${!!s.done}" aria-label="${name} ${s.done ? 'done' : 'not done'}">${s.done ? (flag ? '🏆' : '✓') : esc(label)}</button>
    ${kind === 'ramp' ? '<span class="counts-note">Counts as a working set</span>' : ''}
  </div>`;
}
const numSets = (sets) => sets.map((s) => ({ w: num(s.w), r: num(s.r), done: !!s.done }));
const rampCounts = (dl, s) => L.countedRamp(numSets([s]), dl.target).length > 0;
/** The sets that score: the working sets, plus a warm-up done at full working weight and reps. */
const scoredSets = (dl) => [...L.countedRamp(numSets(dl.ramp), dl.target), ...numSets(dl.work)];
/** Every prescribed working set ticked. */
function liftComplete(id) {
  const dl = db.draft && db.draft.lifts[id];
  return !!dl && !dl.skipped && dl.work.filter((s) => s.done).length >= dl.prescribed;
}
function liftHit(id) {
  const dl = db.draft.lifts[id];
  return L.evaluateTarget(dl.target, scoredSets(dl), L.offsetFor(lift(id), bwScore())).hit;
}
/** A finished lift folds to one line so the next lift is right there. Tap to reopen. */
function doneCard(id) {
  const lf = lift(id), dl = db.draft.lifts[id], P = A.perLift[id];
  const star = focusNow().includes(id) ? '<span class="star" aria-label="Focus lift">★</span>' : '';
  const work = scoredSets(dl);
  const off = L.offsetFor(lf, bwScore());
  const hit = liftHit(id);
  const sc = L.liftScore(work, dl.prescribed, off);
  const vs = P.number > 0 ? (sc / P.number - 1) * 100 : null;
  const ev = L.chSession(P.ch, work).events;
  const heavy = ev.some((e) => e.type === 'heaviest');
  const mascot = heavy ? clankSVG('clank sm') : '';
  const stamp = dl.held ? '<span class="stamp held">Held</span>' : hit ? '<span class="stamp hit">✓ Target hit</span>' : '<span class="stamp miss">Best holds</span>';
  const fresh = ui.justDone === id ? ' fresh' : '';
  return `<section class="card lift folded${hit ? ' is-hit' : ''}${heavy ? ' is-best' : ''}${fresh}" id="card-${id}">
    <button class="fold-row" data-act="expand" data-id="${id}" aria-expanded="false" aria-label="${esc(lf.name)}: done. Show sets">
      ${mascot}<span class="grow"><span class="lift-title">${star}${esc(lf.name)}</span>
        <span class="lift-meta">${esc(fsl(lf, L.heavyFirst(work.filter(L.isDone))))} · score ${f1(sc)} <span class="${ok(vs) && vs >= 0 ? 'up' : 'down'}">${pct(vs)}</span></span></span>
      <span class="fold-r">${stamp}${heavy ? '<span class="stamp gold">🏆 Career best</span>' : ev.length ? '<span class="stamp gold-soft">🏆 Rep record</span>' : ''}</span>
    </button></section>`;
}
function liftCard(id) {
  const lf = lift(id), dl = db.draft.lifts[id], P = A.perLift[id];
  if (!lf || !dl || !P) return '';
  if (liftComplete(id) && !(ui.open && ui.open[id])) return doneCard(id);
  const star = focusNow().includes(id) ? '<span class="star" aria-label="Focus lift">★</span>' : '';
  if (dl.skipped) {
    return `<section class="card skipped" id="card-${id}"><div class="lift-h"><div><div class="lift-title">${star}${esc(lf.name)}</div>
      <div class="lift-meta">Skipped today: no score, no miss.</div></div><button class="btn sm" data-act="skip" data-id="${id}">Undo</button></div></section>`;
  }
  const off = L.offsetFor(lf, bwScore());
  const badges = [];
  if (P.behind) badges.push('<span class="badge bad">▼ Behind</span>');
  if (dl.held) badges.push('<span class="badge accent">⏸ Held</span>');
  if (P.suggestion) badges.push('<span class="badge warn">⚠ Step back?</span>');
  const W = maxW(P.baseline);
  const reps = P.ch.repsAt[wKey(W)];
  const chText = !Number.isFinite(P.ch.heaviest) ? '–' : lf.bodyweight ? (P.ch.heaviest > 0 ? `BW+${fw(P.ch.heaviest)}` : 'BW') : `${fw(P.ch.heaviest)} lb`;
  const chSub = reps ? `${reps} reps @ ${lf.bodyweight ? (W > 0 ? `BW+${fw(W)}` : 'BW') : fw(W)}` : '';
  const kindTag = dl.held ? ' <span class="badge accent">held</span>'
    : dl.kind === 'stepback' ? ' <span class="badge warn">↓ backed off</span>'
    : dl.kind === 'moveup' || dl.kind === 'catchup' ? ' <span class="badge accent">↑ weight</span>' : '';
  const meta = [L.EQUIPMENT_LABEL[lf.equipment], lf.repMin === lf.repMax ? `${lf.repMin} reps` : `${lf.repMin}–${lf.repMax} reps`,
    incLabel(lf), lf.perSide ? 'per side' : '', lf.bodyweight ? 'bodyweight + added' : '',
    !lf.bodyweight && lf.base ? `base ${fw(lf.base)} lb` : ''].filter(Boolean).join(' · ');
  const scored = scoredSets(dl), today = L.chSession(P.ch, scored);
  const flags = today.flags.slice(scored.length - dl.work.length);
  const heaviest = topHeaviest(today.events);
  const last = lastEntry(id);
  const lastSets = last && last.work ? L.heavyFirst(last.work.filter(L.isDone)) : [];
  const rows = [];
  if (dl.ramp.length) rows.push('<div class="set-group-label">Ramp</div>', ...dl.ramp.map((s, i) => setRow(id, 'ramp', i, s, null, null, `R${i + 1}`, off, false, rampCounts(dl, s))));
  if (dl.ramp.length || dl.drop.length) rows.push('<div class="set-group-label">Working</div>');
  const nextI = dl.work.findIndex((s) => !s.done);
  rows.push(...dl.work.map((s, i) => setRow(id, 'work', i, s, dl.target[i], flags[i], String(i + 1), off, i === nextI)));
  if (dl.drop.length) rows.push('<div class="set-group-label">Drop · logged, not scored</div>', ...dl.drop.map((s, i) => setRow(id, 'drop', i, s, null, null, 'D', off)));
  const extra = dl.work.length > dl.prescribed ? `<button class="btn" data-act="remove-set" data-id="${id}">− Set</button>` : '';
  return `<section class="card lift" id="card-${id}">
    <div class="lift-h"><div><div class="lift-title">${star}${esc(lf.name)}</div><div class="lift-meta">${esc(meta)}</div></div><div class="badges">${badges.join('')}</div></div>
    <div class="lift-stats">
      <div class="tgt-block"><span class="k">Today's target</span><span class="tgt" style="--len:${fsl(lf, dl.target).length}">${esc(fsl(lf, dl.target))}</span>${kindTag}</div>
      ${lastSets.length ? `<div class="kv"><span class="k">Last time</span><span class="v">${esc(fsl(lf, lastSets))}</span></div>` : ''}
      <div class="kv"><span class="k">Number</span><span class="v">${f1(P.number)}</span></div>
      <div class="kv"><span class="k">Career best</span><span class="v">${esc(chText)}</span>${chSub ? `<span class="k">${esc(chSub)}</span>` : ''}</div>
    </div>
    ${platesHTML(lf, dl.target)}
    ${suggestHTML(id)}
    <div class="sets">${rows.join('')}</div>
    ${heaviest ? heaviestHTML(lf, heaviest, P.ch.heaviest, ui.celebrate && ui.celebrate.id === id && ui.celebrate.big) : ''}
    <div class="lift-foot">
      <button class="btn" data-act="add-set" data-id="${id}">+ Set</button>${extra}
      <button class="btn ${dl.held ? 'on' : ''}" data-act="hold" data-id="${id}" aria-pressed="${dl.held}">Hold</button>
      <button class="btn" data-act="skip" data-id="${id}">Skip</button>${liftComplete(id) ? `<button class="btn" data-act="collapse" data-id="${id}">Fold</button>` : ''}
      <span class="live" id="live-${id}" aria-live="polite">${liveHTML(id)}</span>
    </div></section>`;
}
const myPlates = () => (db.settings && Array.isArray(db.settings.plates) && db.settings.plates.length ? db.settings.plates : L.DEFAULT_PLATES);
/** Plate-loaded lifts: what to load on each side for each target weight. */
const gymStack = (eq) => (db.settings && db.settings.stacks && db.settings.stacks[eq]) || '';
const barW = () => (db.settings && Number(db.settings.barWeight) > 0 ? Number(db.settings.barWeight) : 45);
function platesHTML(lf, sets) {
  if ((lf.equipment !== 'plate' && lf.equipment !== 'barbell') || !sets || !sets.length) return '';
  const ws = [...new Set(sets.map((s) => L.rw(Number(s.w))))].filter((w) => L.perSideLoad(lf.equipment, w, barW()) > 0);
  if (!ws.length) return '';
  const parts = ws.map((w) => {
    const r = L.platesFor(L.perSideLoad(lf.equipment, w, barW()), myPlates());
    const txt = r.plates.length ? L.fmtPlates(r.plates) : '';
    return `${ws.length > 1 ? `${fw(w)}: ` : ''}${txt || '–'}${r.rest ? ` <span class="warn-ink">(+${fw(r.rest)} short)</span>` : ''}`;
  });
  return `<div class="plates">${lf.equipment === 'barbell' ? `${fw(barW())} lb bar, each side` : 'Each side'}: ${parts.join(' · ')}</div>`;
}
function liveHTML(id) {
  const lf = lift(id), dl = db.draft.lifts[id], P = A.perLift[id];
  const off = L.offsetFor(lf, bwScore());
  const work = scoredSets(dl);
  const n = dl.work.filter((s) => s.done).length;
  if (!n) return `${plural(dl.prescribed, 'working set')}`;
  if (n < dl.prescribed) return `${n}/${dl.prescribed} sets done`;
  const sc = L.liftScore(work, dl.prescribed, off);
  const hit = L.evaluateTarget(dl.target, work, off).hit;
  const vs = P.number > 0 ? (sc / P.number - 1) * 100 : null;
  return `${hit ? '<span class="up">✓ target</span>' : '<span class="down">✗ target</span>'} · Score <b>${f1(sc)}</b> (${pct(vs)})`;
}
/** "182.5 → 172.5" for a back-off; reps when nothing lighter exists. */
function dropText(b) {
  const one = ({ from, to }) => (from.w === to.w ? `${fw(from.w)} × ${from.r} → × ${to.r}` : `${fw(from.w)} → ${fw(to.w)} lb`);
  return [...new Set(b.drops.map(one))].join(', ');
}
const keepText = (b) => `Keep ${[...new Set(b.drops.map((x) => (x.from.w === x.to.w ? `${fw(x.from.w)} × ${x.from.r}` : `${fw(x.from.w)} lb`)))].join(' and ')}`;
function backoffHTML(id, b) {
  const started = workDone(db.draft.lifts[id]);
  return `<div class="suggest"><b>Backed off: ${esc(dropText(b))}.</b> You missed the target two sessions in a row. This target repeats until you ${b.left > 1 ? `hit it ${b.left} more times, or beat it` : 'hit it'}; two more misses lower it again.
    <div class="chips">${b.misses.map((m) => `<span class="chip static">${esc(`${dLabel(m.date)}: ${m.tags.length ? m.tags.map((t) => L.TAG_LABEL[t]).join(', ') : 'missed'}`)}</span>`).join('')}</div>
    ${started ? '' : `<div class="btn-row"><button class="btn sm" data-act="sb-dismiss" data-id="${id}">${esc(keepText(b))}</button></div>`}</div>`;
}
function suggestHTML(id) {
  const P = A.perLift[id];
  if (P.backoff) return backoffHTML(id, P.backoff);
  const s = P.suggestion;
  if (!s) return '';
  const next = L.computeTarget(s.sets, lift(id), A.settings).sets;
  const how = s.kind === 'lighter' ? 'about 10% lighter' : s.kind === 'set-down' ? 'heaviest set down one weight' : 'about 10% fewer reps';
  const ctx = s.misses.map((m) => `${dLabel(m.date)}: ${m.tags.length ? m.tags.map((t) => L.TAG_LABEL[t]).join(', ') : 'no tags'}`);
  return `<div class="suggest"><b>3 missed targets in a row.</b> Step back (${how})? Next target would be <b>${esc(fs(next))}</b>.
    <div class="chips">${ctx.map((t) => `<span class="chip static">${esc(t)}</span>`).join('')}</div>
    <div class="btn-row"><button class="btn sm primary" data-act="sb-accept" data-id="${id}">Step back</button><button class="btn sm" data-act="sb-dismiss" data-id="${id}">Dismiss</button></div></div>`;
}
/** The moment a set beats your career best: gold pulse on the row (a sweep across the card for a new heaviest) and a haptic pattern. */
function celebrate(id, i, big) {
  ui.celebrate = { id, i, big, at: Date.now() };
  if (navigator.vibrate) navigator.vibrate(big ? [20, 50, 20, 50, 60] : [20, 50, 40]);
}
/** One-hand flow: after a set, bring the next set (or the next lift) into view. */
function goNext(id, liftDone) {
  if (!db.draft || !db.draft.lifts[id] || ui.tab !== 'today' || ui.sheet) return; // the session may have been saved in the meantime
  const smooth = reduceMotion() ? 'auto' : 'smooth';
  const visible = (el) => { const r = el.getBoundingClientRect(); const bottom = window.innerHeight - (document.body.classList.contains('resting') ? 230 : 160); return r.top >= 60 && r.bottom <= bottom; };
  if (!liftDone) {
    const row = document.querySelector(`#card-${CSS.escape(id)} .set.work.next`);
    const band = document.querySelector(`#card-${CSS.escape(id)} .clank-band.in`);
    if (band && !visible(band)) { band.scrollIntoView({ behavior: smooth, block: 'center' }); return; }
    if (row && !visible(row)) row.scrollIntoView({ behavior: smooth, block: 'center' });
    return;
  }
  const ids = draftIds();
  const k = ids.indexOf(id);
  const order = [...ids.slice(k + 1), ...ids.slice(0, k)];
  const nextId = order.find((x) => !db.draft.lifts[x].skipped && !liftComplete(x));
  if (!nextId) { const f = document.querySelector('[data-act="finish"]'); if (f) f.focus({ preventScroll: true }); return; }
  const card = document.getElementById(`card-${nextId}`);
  if (card) card.scrollIntoView({ behavior: smooth, block: 'start' });
}
function rerenderCard(id) {
  const el = document.getElementById(`card-${id}`);
  if (el) el.outerHTML = liftCard(id);
  const c = ui.celebrate;
  if (c && c.id === id && Date.now() - c.at < 1000) {
    ui.celebrate = null;
    const card = document.getElementById(`card-${id}`);
    const row = card && card.querySelector(`.set.work[data-i="${c.i}"]`);
    if (row) row.classList.add('pop');
    if (card && c.big) card.classList.add('sweep');
  }
}
function patchCard(id) {
  const card = document.getElementById(`card-${id}`);
  if (!card || !db.draft.lifts[id] || db.draft.lifts[id].skipped) return;
  const lf = lift(id), dl = db.draft.lifts[id];
  const off = L.offsetFor(lf, bwScore());
  card.querySelectorAll('.set.work').forEach((row) => {
    const i = +row.dataset.i;
    const h = hitSet(dl.work[i], dl.target[i], off);
    row.classList.toggle('hit', h === true);
    row.classList.toggle('short', h === false);
  });
  card.querySelectorAll('.set.ramp').forEach((row) => row.classList.toggle('counts', rampCounts(dl, dl.ramp[+row.dataset.i])));
  const live = document.getElementById(`live-${id}`);
  if (live) live.innerHTML = liveHTML(id);
  patchHero();
}
function rowCtx(el) {
  const row = el.closest('.set');
  const { lift: id, kind } = row.dataset;
  const i = +row.dataset.i;
  return { row, id, kind, i, dl: db.draft.lifts[id], s: db.draft.lifts[id][kind][i] };
}
function syncRow(row, s) {
  row.querySelectorAll('input.num').forEach((inp) => {
    setField(s, inp.dataset.f, inp.value);
  });
}
/** What is typed into a set. A ticked set keeps its number while the box is empty: clearing it never undoes the set. */
function setField(s, f, text) {
  let v = num(text);
  if (f === 'r' && v !== null) v = Math.round(v);
  if (s.done && (v === null || (f === 'r' && !(v > 0)))) return;
  s[f] = v;
}

// ================================================================ REST TIMER
// Starts when a ramp or working set is marked done. Lives in the draft (end time, not a countdown), so it
// survives a reload or the phone sleeping; the alert fires as soon as the app is looked at again.
const REST_CHOICES = [0, 45, 60, 90, 120, 150, 180, 240, 300];
const restSec = () => { const v = db.settings ? db.settings.restSec : undefined; return Number.isFinite(v) && v >= 0 ? v : 90; };
const restSound = () => !(db.settings && db.settings.restSound === false);
let restTick = null;
let audioCtx = null;
function unlockAudio() {
  try {
    if (!restSound()) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch { audioCtx = null; }
}
function beep() {
  try {
    if (!audioCtx || !restSound()) return;
    const t0 = audioCtx.currentTime;
    [0, 0.22].forEach((dt) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(0.25, t0 + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.16);
      o.connect(g); g.connect(audioCtx.destination); o.start(t0 + dt); o.stop(t0 + dt + 0.18);
    });
  } catch { /* sound is a bonus */ }
}
function startRest() {
  const sec = restSec();
  if (!sec || !db.draft) return;
  db.draft.rest = { end: Date.now() + sec * 1000, total: sec * 1000, fired: false };
  unlockAudio();
  showRest();
}
function stopRest() { if (db.draft && db.draft.rest) { db.draft.rest = null; saveDraftSoon(); } hideRest(); }
function showRest() { clearInterval(restTick); restTick = setInterval(paintRest, 250); paintRest(); }
function hideRest() {
  clearInterval(restTick); restTick = null;
  const el = $('#rest'); if (el) { el.hidden = true; el.innerHTML = ''; el.dataset.state = ''; }
  document.body.classList.remove('resting');
}
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${pad2(s % 60)}`; };
function paintRest() {
  const r = db.draft && db.draft.rest;
  const el = $('#rest');
  if (!r || !el) { hideRest(); return; }
  const left = r.end - Date.now();
  if (left <= -30000) { stopRest(); return; } // the "go" state lingers 30 s, then clears itself
  const go = left <= 0;
  if (go && !r.fired) { r.fired = true; saveDraftSoon(); if (navigator.vibrate) navigator.vibrate([180, 80, 180]); beep(); }
  const state = go ? 'go' : 'rest';
  if (el.dataset.state !== state) {
    el.dataset.state = state;
    el.innerHTML = `<div class="rest-inner ${go ? 'go' : ''}"><div class="rest-fill" aria-hidden="true"></div>
      <span class="rest-label">${go ? 'Rest done. Next set.' : 'Rest'}</span><span class="rest-time" role="timer">${go ? '' : clock(left)}</span>
      ${go ? '' : '<button class="btn sm" data-act="rest-adj" data-d="-15" aria-label="15 seconds less">−15</button><button class="btn sm" data-act="rest-adj" data-d="15" aria-label="15 seconds more">+15</button>'}
      <button class="btn sm" data-act="rest-skip">${go ? 'OK' : 'Skip'}</button></div>`;
    el.setAttribute('aria-label', go ? 'Rest done' : 'Rest timer');
    el.hidden = false;
    document.body.classList.add('resting');
  }
  const t = el.querySelector('.rest-time'); if (t && !go) t.textContent = clock(left);
  const f = el.querySelector('.rest-fill'); if (f) f.style.transform = `scaleX(${go ? 1 : Math.min(1, Math.max(0, 1 - left / r.total))})`;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && db.draft && db.draft.rest) showRest(); });

// ================================================================ FINISH + SAVE
function everyTargetHit() {
  const d = db.draft;
  const ids = draftIds();
  return ids.length > 0 && ids.every((id) => {
    const dl = d.lifts[id];
    if (dl.skipped) return false;
    const off = L.offsetFor(lift(id), bwScore());
    return L.evaluateTarget(dl.target, scoredSets(dl), off).hit;
  });
}
function finishHTML() {
  const f = ui.fin;
  const d = db.draft;
  const ids = draftIds();
  const didSkip = ids.filter((id) => d.lifts[id].skipped && workDone(d.lifts[id])), willSkip = ids.filter((id) => !workDone(d.lifts[id]));
  const partial = ids.filter((id) => !d.lifts[id].skipped && workDone(d.lifts[id]) && scoredSets(d.lifts[id]).filter((s) => s.done).length < d.lifts[id].prescribed);
  const check = (k, text, sub = '') => `<button class="check ${f[k] ? 'on' : ''}" data-act="fin-check" data-k="${k}" aria-pressed="${!!f[k]}">
      <span class="box">✓</span><span>${text}${sub ? `<span class="hint small" style="display:block">${sub}</span>` : ''}</span><span class="yn">${f[k] ? 'Yes' : 'No'}</span></button>`;
  return `<div class="sheet-h"><h2>Finish session</h2><button class="btn sm ghost" data-act="close-sheet">Cancel</button></div>
    ${didSkip.length ? `<div class="banner"><span class="ico">ℹ</span><div class="grow">${didSkip.map((id) => esc(liftName(id))).join(', ')}: skipped, so not scored. The sets you ticked stay in the record.</div></div>` : ''}
    ${willSkip.length ? `<div class="banner"><span class="ico">ℹ</span><div class="grow">No sets logged for ${willSkip.map((id) => esc(liftName(id))).join(', ')}. They'll be saved as skipped: no score, no miss.</div></div>` : ''}
    ${partial.length ? `<div class="banner warn"><span class="ico">⚠</span><div class="grow">Missing sets on ${partial.map((id) => esc(liftName(id))).join(', ')} count as 0 in the lift score.</div></div>` : ''}
    <h3>Effort: the part the box score can't see</h3>
    ${check('clean', 'Clean reps, full range of motion on every working set', f.clean ? '' : 'No = today still scores, but no best moves up and no target counts.')}
    ${check('nearFailure', 'Last working set of each lift within 2 reps of failure')}
    ${check('attempted', 'Attempted every target, including the ones I missed', f.prefilled ? 'Pre-checked: you hit every target.' : '')}
    <h3>Context <span class="muted">optional · never changes a number</span></h3>
    <div class="chips">${L.TAGS.map((t) => `<button class="chip ${f.tags.includes(t) ? 'on' : ''}" data-act="fin-tag" data-t="${t}" aria-pressed="${f.tags.includes(t)}">${esc(L.TAG_LABEL[t])}</button>`).join('')}</div>
    <div class="field"><textarea class="input" data-fin-note placeholder="Note (optional)" aria-label="Note">${esc(f.note)}</textarea></div>
    <button class="btn primary big" data-act="save-session">Save session</button>`;
}
let savingSession = false;
/** One tap, two taps or two tabs: a workout is saved once. */
async function saveSession() {
  if (savingSession || !db.draft || !ui.fin) return;
  savingSession = true;
  try { await saveSessionOnce(); } finally { savingSession = false; }
}
async function saveSessionOnce(tries = 0) {
  clearTimeout(draftTimer);
  // First take in what another tab ticked in this workout. If this can't be stored, saving the session won't fit either.
  if (!await saveKV('draft') || !db.draft || !ui.fin) { if (!db.draft) { closeSheet(); render(); } else toast('Not saved. This phone could not store the workout.', { ms: 6000, plain: true }); return; }
  const d = db.draft;
  const f = ui.fin;
  const day = draftDay();
  const clean = (arr) => arr.map((s) => ({ w: num(s.w), r: num(s.r), done: !!s.done && num(s.r) > 0 && num(s.w) !== null }));
  const lifts = [];
  for (const [id, dl] of Object.entries(d.lifts)) {
    if (!day.liftIds.includes(id) && !liftStarted(dl)) continue;
    const work = clean(dl.work);
    const status = dl.skipped || !work.some((s) => s.done) ? 'skipped' : 'done';
    lifts.push({
      liftId: id, name: draftName(id), status, held: !!dl.held, target: deep(dl.target), prescribed: dl.prescribed,
      work: work.some((s) => s.done) ? work : [], ramp: clean(dl.ramp), drop: clean(dl.drop), rules: L.RULES,
    });
  }
  const session = {
    id: d.id, date: d.date, startedAt: d.startedAt, finishedAt: Date.now(), dayId: d.dayId, dayName: day.name,
    bw: bwNow(), tags: f.tags.slice(), note: f.note.trim(), cleanGate: true, rules: L.RULES,
    effort: { clean: !!f.clean, nearFailure: !!f.nearFailure, attempted: !!f.attempted }, lifts,
  };
  let had;
  try {
    const r = await inLine(() => store.saveNewSession(session, { draft: known.draft }));
    if (r.late && tries < 5) return saveSessionOnce(tries + 1);
    if (r.late) throw new Error('another tab keeps changing this workout. Close it and try again');
    had = r.had || null;
    if (had && !sameWorkout(had, session)) {
      const mine = await confirmSheet('Already saved', 'This workout was saved in another tab, with other sets or answers. Keep that one, or replace it with what you see here?', 'Replace');
      if (mine) { await inLine(() => store.saveNewSession(session, { replace: true })); had = null; }
    }
  } catch (err) { toast(`Couldn't save the session: ${err.message || err}`, { sticky: true, plain: true }); return; }
  const before = careerNow();
  keepSession(had || session);
  db.draft = null; known.draft = null;
  ui.open = {};
  recompute();
  const after = careerNow();
  ui.earned = { sid: session.id, badges: C.newlyEarned(before, after), rankUp: after.rank.level > before.rank.level ? after.rank : null };
  if (!had) deskCall('sendSessionEvent', db, A, session);
  ui.fin = null;
  ui.tab = 'today';
  render();
  window.scrollTo(0, 0);
  openSheet(reportHTML(session.id, true), 'report');
  finalMoment(session.id);
}
const sameWorkout = (a, b) => ['date', 'dayId', 'tags', 'note', 'effort', 'lifts'].every((k) => equal(a[k], b[k]));
/** After a save: count the rating up, and fire confetti only when something was earned. */
function finalMoment(sid) {
  const st = A.sessionStats.find((x) => x.id === sid);
  const el = document.querySelector('.final .rating-v');
  const e = ui.earned && ui.earned.sid === sid ? ui.earned : null;
  const heavy = st && st.ch.some((c) => c.type === 'heaviest');
  const earned = heavy || (e && (e.badges.length || e.rankUp));
  if (earned && navigator.vibrate) navigator.vibrate([20, 50, 20, 50, 80]);
  if (reduceMotion()) return;
  if (el && st && ok(st.rating)) {
    const end = Math.round(st.rating), t0 = performance.now(), dur = 900;
    const tick = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = String(Math.round(end * (1 - (1 - k) ** 3))); if (k < 1) requestAnimationFrame(tick); };
    el.textContent = '0'; requestAnimationFrame(tick);
  }
  if (earned) confetti();
}
function confetti() {
  const cv = document.createElement('canvas');
  cv.className = 'confetti'; cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  document.body.appendChild(cv);
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const cs = getComputedStyle(document.documentElement);
  const colors = [cs.getPropertyValue('--gold').trim() || '#e8b43a', '#f6d77a', '#8a8a8d', cs.getPropertyValue('--text').trim() || '#ffffff'];
  const P = Array.from({ length: 110 }, () => ({ x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.32, vx: (Math.random() - 0.5) * 11, vy: -Math.random() * 12 - 4, s: 4 + Math.random() * 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: colors[(Math.random() * colors.length) | 0] }));
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / 1800;
    g.clearRect(0, 0, innerWidth, innerHeight);
    P.forEach((p) => { p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.globalAlpha = Math.max(0, 1 - k); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); });
    if (k < 1) requestAnimationFrame(frame); else cv.remove();
  };
  requestAnimationFrame(frame);
}

// ================================================================ REPORT CARD
function reportHTML(sid, fresh = false) {
  const st = A.sessionStats.find((x) => x.id === sid);
  const s = db.sessions.find((x) => x.id === sid);
  if (!st || !s) return `<div class="sheet-h"><h2>Not found</h2><button class="btn sm" data-act="close-sheet">Close</button></div>`;
  const sIndex = L.seasonIndexFor(A.seasons, s.date);
  const focus = L.focusFor(db.meta, Math.max(0, sIndex));
  const pace = L.seasonPace(A, s.date, focus);
  const rating = st.rating;
  const chList = st.ch.map((c) => `<li><span>🏆 ${starName(c.liftId)}</span><span class="muted">${c.type === 'heaviest' ? `${fw(c.w)} × ${c.r} · heaviest ever` : `${c.total} reps @ ${fw(c.w)} · most ever`}</span></li>`).join('');
  const flags = [];
  st.behind.forEach((id) => flags.push(`<span class="badge bad">▼ Behind · ${esc(liftName(id))}</span>`));
  if (st.slipping) flags.push(`<span class="badge warn">⚠ Effort slipping (${f0(st.slip.recent)} vs norm ${f0(st.slip.norm)})</span>`);
  const order = orderedLiftIds(st.lifts.map((x) => x.liftId));
  const rows = order.map((id) => {
    const x = st.lifts.find((y) => y.liftId === id);
    const status = x.held ? '<span class="muted">⏸ held</span>' : st.unclean ? '<span class="muted">form · holds</span>' : x.hit ? '<span class="up">✓ hit</span>' : '<span class="down">✗ miss</span>';
    return `<tr><td class="name">${starName(id)}${x.moveUp ? ' <span class="muted">↑</span>' : ''}</td><td>${f1(x.score)}</td><td>${pct((x.ratio - 1) * 100)}</td><td>${status}</td></tr>`;
  }).join('');
  const skipped = s.lifts.filter((e) => e.status === 'skipped').map((e) => esc(liftName(e.liftId)));
  const verdict = verdictLine(st);
  const actions = fresh ? `<button class="btn primary big" data-act="close-sheet">Done</button>`
    : `<div class="btn-row"><button class="btn" data-act="edit-session" data-id="${sid}">Edit</button><button class="btn danger" data-act="delete-session" data-id="${sid}">Delete</button></div>`;
  const e = fresh && ui.earned && ui.earned.sid === sid ? ui.earned : null;
  const heavyN = st.ch.filter((c) => c.type === 'heaviest').length;
  const earnedHTML = e && (e.badges.length || e.rankUp) ? `<div class="earned">
      ${e.rankUp ? `<div class="rank-up tier-${e.rankUp.id}"><span class="eyebrow">New rank</span><b>${esc(e.rankUp.name)}</b></div>` : ''}
      ${e.badges.length ? `<div class="eyebrow">Earned today</div><div class="medals">${e.badges.map((b) => `<div class="medal on new"><span class="m-ico">${BADGE_ICON[b.id] || '★'}</span><span class="m-name">${esc(b.name)}</span><span class="m-sub">${esc(b.goal)}</span></div>`).join('')}</div>` : ''}</div>` : '';
  return `<div class="sheet-h"><div><div class="eyebrow">${fresh ? 'Final' : 'Report card'}</div><h2>${esc(s.dayName || '')} · ${dLabel(s.date)}</h2></div><button class="btn sm" data-act="close-sheet">${fresh ? 'Done' : 'Close'}</button></div>
    <div class="final${ok(rating) && rating >= 1000 ? ' good' : ''}">
      <div class="final-score"><div class="rating-v">${f0(rating)}</div><div class="rating-k">Session rating<span>1000 = your normal day</span></div></div>
      <div class="stamps"><span class="stamp ${st.targets && st.hits === st.targets ? 'hit' : ''}">${st.hits}/${st.targets} targets</span>${heavyN ? `<span class="stamp gold">🏆 ${plural(heavyN, 'career best')}</span>` : ''}<span class="stamp">Effort ${eff(st.effort)}</span></div>
    </div>
    ${fresh && heavyN ? `<div class="clank-band">${clankSVG()}<div><b>Heaviest yet.</b><span>${st.ch.filter((c) => c.type === 'heaviest').map((c) => `${esc(liftName(c.liftId))}: ${fw(c.w)} for ${c.r}.`).slice(0, 3).join(' ')}</span></div></div>` : ''}
    ${st.unclean ? '<p class="verdict">Form check: reps weren\'t clean, so every best holds and today\'s targets repeat.</p>' : verdict ? `<p class="verdict">${verdict}</p>` : ''}
    ${earnedHTML}
    ${st.held || st.skipped ? `<p class="hint small">Held ${st.held} · skipped ${st.skipped}: no targets, no misses.</p>` : ''}
    ${chList ? `<div class="card tight"><ul class="list">${chList}</ul></div>` : ''}
    ${flags.length ? `<div class="chips" style="margin:10px 0">${flags.join('')}</div>` : '<p class="hint small">No Behind or effort flags.</p>'}
    ${s.tags.length || s.note ? `<div class="card tight"><div class="chips">${s.tags.map((t) => `<span class="chip static">${esc(L.TAG_LABEL[t])}</span>`).join('')}</div>${s.note ? `<p class="hint">${esc(s.note)}</p>` : ''}<p class="hint small">Context only. Everything still counts.</p></div>` : ''}
    ${paceHTML(pace)}
    <h3>Lifts</h3>
    <div class="t-wrap"><table class="t"><thead><tr><th>Lift</th><th>Score</th><th>vs number</th><th>Target</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${skipped.length ? `<p class="hint small">Skipped: ${skipped.join(', ')}</p>` : ''}
    <div style="margin-top:16px">${actions}</div>`;
}
/** One line that says what the session means, from the numbers only. No praise that isn't earned. */
function verdictLine(st) {
  const heavy = [...new Set(st.ch.filter((c) => c.type === 'heaviest').map((c) => c.liftId))];
  const parts = [];
  if (heavy.length) parts.push(`New heaviest on ${heavy.length === 1 ? esc(liftName(heavy[0])) : plural(heavy.length, 'lift')}.`);
  if (st.targets && st.hits === st.targets) parts.push(`Every target hit. Your best moves up on ${plural(st.hits, 'lift')}.`);
  else if (st.targets) parts.push(`${st.hits} of ${st.targets} targets hit. A miss holds your best: same target next time.`);
  else if (st.held) parts.push('Held lifts only: no targets, no misses.');
  if (st.behind.length) parts.push(`${plural(st.behind.length, 'lift')} behind ${st.behind.length === 1 ? 'its' : 'their'} number. Show up and beat it.`);
  return parts.join(' ');
}
function paceHTML(pace) {
  if (!pace) return '';
  const S = A.settings;
  const pOk = pace.overallPct !== null && pace.overallPct >= S.cbePct - 1e-9;
  const eOk = pace.effortAvg !== null && pace.effortAvg >= S.effortGate - 1e-9;
  const focus = pace.focus.map((p) => {
    const on = p.avg !== null && p.avg >= p.bar - 1e-9;
    return `<li><span>${starName(p.liftId)}</span><span>${p.count ? `${pct(p.pct)} <span class="${on ? 'up' : 'down'}">${on ? '✓ on pace' : '✗ under bar'}</span>` : '<span class="muted">no sessions yet</span>'}</span></li>`;
  }).join('');
  return `<div class="card"><div class="title-row"><h3 style="margin:0">Season ${pace.index + 1} pace</h3><span class="muted small">${plural(pace.daysLeft, 'day')} left</span></div>
    <div class="lift-stats">
      <div class="kv"><span class="k">Overall vs +${S.cbePct}% bar</span><span class="v ${pOk ? 'up' : 'down'}">${pct(pace.overallPct)} ${pace.overallPct === null ? '' : pOk ? '✓' : '✗'}</span></div>
      <div class="kv"><span class="k">Effort avg (gate ${eff(S.effortGate)})</span><span class="v ${eOk ? 'up' : 'down'}">${eff(pace.effortAvg)} ${pace.effortAvg === null ? '' : eOk ? '✓' : '✗'}</span></div>
    </div>
    ${focus ? `<div class="k small muted">Focus lifts vs their bar</div><ul class="list">${focus}</ul>` : '<p class="hint small">No focus lifts picked. Set them in Settings.</p>'}
  </div>`;
}

// ================================================================ REVIEW (every 2 weeks)
function reviewHTML(inSheet) {
  const today = todayStr();
  const R = L.buildReview(A, db.meta, today, db.meta.lastExportAt, db.routine);
  const due = L.reviewDue(db.meta, A.firstDate, today, A.settings.reviewDays);
  if (!A.sessionStats.length) return `${inSheet ? '' : '<h1>Review</h1>'}<div class="card"><p class="hint">Your first two-week review shows up 14 days after your first session. It compares every lift with its number, tracks effort and consistency, and lists anything that needs a decision.</p></div>`;
  const lifts = orderedLiftIds(R.lifts.map((x) => x.liftId)).map((id) => R.lifts.find((x) => x.liftId === id)).map((x) => `<tr>
      <td class="name">${starName(x.liftId)}${x.behind ? ' <span class="badge bad">▼</span>' : ''}</td>
      <td class="${x.ahead ? 'up' : 'down'}">${x.ahead ? '▲' : '▼'} ${pct(x.vsNumberPct)}</td>
      <td>${pct(x.change2w)}</td></tr>`).join('');
  const e = R.effort;
  const effDelta = ok(e.recent) && ok(e.previous) ? (e.recent - e.previous) * 100 : null;
  const c2 = R.consistency.twoWeeks, cs = R.consistency.season;
  const ctx = R.context.length ? `<div class="t-wrap"><table class="t"><thead><tr><th>Tag</th><th>n</th><th>Rating tagged / not</th><th>Effort tagged / not</th></tr></thead><tbody>${R.context.map((c) => `<tr>
      <td>${esc(L.TAG_LABEL[c.tag])}</td><td>${c.n}</td><td>${f0(c.ratingTagged)} / ${f0(c.ratingUntagged)}</td><td>${eff(c.effortTagged)} / ${eff(c.effortUntagged)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="hint small">Shows once a tag has 3+ sessions.</p>';
  const sugg = R.suggestions.length ? R.suggestions.map((sg) => `<li><span>${starName(sg.liftId)}<span class="hint small" style="display:block">Step back → ${esc(fs(L.computeTarget(sg.sets, lift(sg.liftId), A.settings).sets))}</span></span>
      <span class="btn-row" style="margin:0;flex:0 0 auto"><button class="btn sm primary" data-act="sb-accept" data-id="${sg.liftId}">Accept</button><button class="btn sm" data-act="sb-dismiss" data-id="${sg.liftId}">Dismiss</button></span></li>`).join('') : '';
  const backs = R.backoffs.map((b) => `<li><span>${starName(b.liftId)}<span class="hint small" style="display:block">Backed off: ${esc(dropText(b))}</span></span>
      <span class="btn-row" style="margin:0;flex:0 0 auto"><button class="btn sm" data-act="sb-dismiss" data-id="${b.liftId}">${esc(keepText(b))}</button></span></li>`).join('');
  const spark = sparkline(e.series.map((x) => x.effort));
  return `${inSheet ? '' : `<div class="title-row"><h1>Review</h1><span class="muted small">${due ? 'Due' : db.meta.lastReviewAt ? `Last: ${dLabel(db.meta.lastReviewAt)}` : ''}</span></div>`}
    <p class="hint">${dLabel(R.from)} – ${dLabel(R.to)}. Riley met with the team every two weeks. Nobody got to explain away a bad stretch.</p>
    <h2>Lifts vs their number</h2>
    <div class="t-wrap"><table class="t"><thead><tr><th>Lift</th><th>Latest vs number</th><th>Number, 2 wk</th></tr></thead><tbody>${lifts}</tbody></table></div>
    <h2>Effort</h2>
    <div class="tiles">
      <div class="stat"><div class="k">Last 2 wk</div><div class="v">${eff(e.recent)}</div></div>
      <div class="stat"><div class="k">2 wk before</div><div class="v">${eff(e.previous)}</div></div>
      <div class="stat"><div class="k">Change</div><div class="v ${ok(effDelta) ? (effDelta >= 0 ? 'up' : 'down') : ''}">${ok(effDelta) ? `${effDelta >= 0 ? '+' : '−'}${Math.abs(Math.round(effDelta))}` : '–'}</div></div>
    </div>
    ${spark ? `<div class="card tight"><div class="k small muted">Effort, last ${e.series.length} sessions (0–100)</div>${spark}</div>` : ''}
    ${e.slip.slipping ? `<div class="banner warn"><span class="ico">⚠</span><div class="grow"><b>Effort slipping:</b> last 3 average ${f0(e.slip.recent)} vs norm ${f0(e.slip.norm)}.</div></div>` : ''}
    <h2>Consistency</h2>
    <div class="tiles">
      <div class="stat"><div class="k">Rated 1000+ (2 wk)</div><div class="v">${c2.pct1000 === null ? '–' : `${Math.round(c2.pct1000)}%`}</div></div>
      <div class="stat"><div class="k">Sessions/wk (2 wk)</div><div class="v">${c2.perWeek.toFixed(1)}</div></div>
      <div class="stat"><div class="k">Sessions/wk (season)</div><div class="v">${cs ? cs.perWeek.toFixed(1) : '–'}</div></div>
    </div>
    <h2>Context</h2>${ctx}
    <h2>Decisions</h2>
    ${sugg || backs ? `<ul class="list">${backs}${sugg}</ul>` : '<p class="hint small">No lift has backed off.</p>'}
    <button class="btn" data-act="go-editor">Change the plan</button>
    ${R.backupDue ? `<div class="banner warn" style="margin-top:14px"><span class="ico">💾</span><div class="grow">Last backup: ${R.backupAge === null ? 'never' : `${plural(R.backupAge, 'day')} ago`}. Export one so a lost phone doesn't cost you your history.</div><button class="btn sm" data-act="export">Export</button></div>` : ''}
    <div style="margin-top:18px"><button class="btn primary big" data-act="mark-reviewed">${inSheet ? 'Done: mark reviewed' : 'Mark reviewed'}</button></div>`;
}
function reviewView() { return reviewHTML(false); }
function sparkline(vals) {
  const v = vals.filter(ok);
  if (v.length < 2) return '';
  const w = 300, h = 40, n = vals.length;
  const X = (i) => 4 + (i * (w - 8)) / (n - 1);
  const Y = (x) => 4 + (h - 8) * (1 - x);
  const pts = vals.map((x, i) => (ok(x) ? `${X(i).toFixed(1)},${Y(x).toFixed(1)}` : null)).filter(Boolean).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Effort trend"><line x1="0" x2="${w}" y1="${Y(A.settings.effortGate)}" y2="${Y(A.settings.effortGate)}" stroke="var(--grid)" stroke-width="1"/><polyline points="${pts}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

// ================================================================ SEASON END
function unseenSeasonEnd() {
  if (!A || !A.seasons.length) return -1;
  const seen = db.meta.seasonsSeen || [];
  const today = todayStr();
  let latest = -1;
  A.seasons.forEach((s, i) => { if (L.seasonEnd(s) <= today && !seen.includes(i)) latest = i; });
  return latest;
}
function seasonEndHTML(i, readOnly = false) {
  const r = L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: i, sessions: A.sessionStats, settings: A.settings });
  const focus = L.focusFor(db.meta, i);
  const S = A.settings;
  const inc = r.perLift.filter((p) => p.included);
  const sat = r.perLift.filter((p) => !p.included && lift(p.liftId) && !lift(p.liftId).archived);
  const order = orderedLiftIdsFor(inc.map((p) => p.liftId), focus);
  const rows = order.map((id) => { const p = inc.find((x) => x.liftId === id); return `<tr><td class="name">${focus.includes(id) ? '<span class="star">★</span>' : ''}${esc(liftName(id))}</td><td>${f1(p.avg)}</td><td>${f1(p.bar)}</td><td>${pct(p.pct)}</td><td>${p.cbe ? '<span class="badge gold">CBE ✓</span>' : '<span class="muted">—</span>'}</td></tr>`; }).join('');
  const sorted = inc.slice().sort((a, b) => b.pct - a.pct);
  const gains = sorted.filter((p) => p.pct > 0).slice(0, 3);
  const drops = sorted.filter((p) => p.pct < 0).slice(-3).reverse();
  const cons = L.consistency(A.sessionStats, r.start, r.end);
  const verdict = r.overall === null ? '<div class="verdict"><div><div class="big">No verdict</div><div class="hint">Not enough sessions this season.</div></div></div>'
    : `<div class="verdict ${r.overall ? 'good' : 'bad'}"><div class="big">${r.overall ? '🏆 Career Best Effort' : 'No CBE this season'}</div></div>
       <div class="tiles"><div class="stat"><div class="k">Mean change</div><div class="v ${r.pctOk ? 'up' : 'down'}">${pct(r.overallPct)}</div><div class="sub">needs +${S.cbePct}% ${r.pctOk ? '✓' : '✗'}</div></div>
       <div class="stat"><div class="k">Effort avg</div><div class="v ${r.effortOk ? 'up' : 'down'}">${eff(r.effortAvg)}</div><div class="sub">needs ${eff(S.effortGate)} ${r.effortOk ? '✓' : '✗'}</div></div>
       <div class="stat"><div class="k">Lift CBEs</div><div class="v">${inc.filter((p) => p.cbe).length}/${inc.length}</div></div></div>
       ${r.overall ? `<div class="banner gold"><span class="ico">🏆</span><div class="grow">Season CBE. It's on your career line and your player card for good. Rank: <b>${esc(careerNow().rank.name)}</b>.</div><button class="btn sm" data-act="share-card">Share</button></div>` : ''}`;
  const nextFocus = ui.nextFocus || L.focusFor(db.meta, i + 1).slice(); // a copy: picking next season's never edits last season's
  ui.nextFocus = nextFocus;
  const picker = readOnly ? '' : `<h2>Season ${i + 2} focus lifts <span class="muted">${nextFocus.length}/5</span></h2>
    <p class="hint">Carried over by default. Pick the lifts that matter most for you next.</p>
    ${db.routine.days.map((d) => `<h3>${esc(d.name)}</h3><div class="chips">${d.liftIds.filter((id) => lift(id) && !lift(id).archived).map((id) => `<button class="chip ${nextFocus.includes(id) ? 'on' : ''}" data-act="next-focus" data-id="${id}">${nextFocus.includes(id) ? '★ ' : ''}${esc(liftName(id))}</button>`).join('')}</div>`).join('')}
    <div style="margin-top:18px"><button class="btn primary big" data-act="season-confirm" data-i="${i}">Confirm focus and continue</button></div>`;
  return `<div class="sheet-h"><div><div class="eyebrow">Season ${i + 1} · ${dLabel(r.start)} – ${dLabel(L.addDays(r.end, -1))}</div><h2>Season results</h2></div>${readOnly ? '<button class="btn sm" data-act="close-sheet">Close</button>' : ''}</div>
    ${verdict}
    <h3>Per lift <span class="muted">average vs bar (1.01 × best of seed and earlier seasons)</span></h3>
    ${rows ? `<div class="t-wrap"><table class="t"><thead><tr><th>Lift</th><th>Avg</th><th>Bar</th><th>Change</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="hint">No lift had 2+ sessions this season.</p>'}
    ${sat.length ? `<p class="hint small">Sat out (fewer than 2 sessions, or no weight to score): ${sat.map((p) => esc(liftName(p.liftId))).join(', ')}</p>` : ''}
    <div class="grid2">
      <div class="card tight"><div class="k small muted">Biggest gains</div><ul class="list">${gains.map((p) => `<li><span>${esc(liftName(p.liftId))}</span><span class="up">${pct(p.pct)}</span></li>`).join('') || '<li class="muted">—</li>'}</ul></div>
      <div class="card tight"><div class="k small muted">Biggest drops</div><ul class="list">${drops.map((p) => `<li><span>${esc(liftName(p.liftId))}</span><span class="down">${pct(p.pct)}</span></li>`).join('') || '<li class="muted">—</li>'}</ul></div>
    </div>
    <div class="tiles"><div class="stat"><div class="k">Sessions</div><div class="v">${cons.count}</div></div>
      <div class="stat"><div class="k">Per week</div><div class="v">${cons.perWeek.toFixed(1)}</div></div>
      <div class="stat"><div class="k">Rated 1000+</div><div class="v">${cons.pct1000 === null ? '–' : `${Math.round(cons.pct1000)}%`}</div></div></div>
    ${picker}`;
}
function orderedLiftIdsFor(ids, focus) {
  const order = activeLiftIds();
  const rank = (id) => (focus.includes(id) ? focus.indexOf(id) : 100 + (order.indexOf(id) >= 0 ? order.indexOf(id) : 999));
  return ids.slice().sort((a, b) => rank(a) - rank(b));
}


// ================================================================ CAREER (who you are as a lifter, from the numbers)
const BADGE_ICON = {
  'day-one': '1', 'first-best': '🏆', 'clean-sweep': '✓', 'all-in': '3/3', 'four-a-week': '4×', comeback: '↺', climber: '↑',
  'sessions-25': '25', 'bests-10': '10', 'eight-straight': '8', 'full-season': 'S', 'season-cbe': 'CBE', 'sessions-100': '100', 'bests-50': '50',
};
const lifterName = () => (db.settings && typeof db.settings.name === 'string' ? db.settings.name.trim() : '');
function playerCardHTML(CR) {
  const r = CR.rank;
  const name = lifterName();
  const sig = CR.signature ? `<div class="pc-sig"><span class="k">Signature lift</span> ${esc(liftName(CR.signature.liftId))} <b>${pct(CR.signature.pct, 0)}</b></div>` : '<div class="pc-sig"><span class="k">Signature lift</span> shows after 3 sessions of a lift</div>';
  const since = CR.firstDate ? `Rookie season ${CR.firstDate.slice(0, 4)}` : 'Rookie season: your first session';
  return `<section class="pcard tier-${r.id}" aria-label="Player card">
    <div class="pc-foil" aria-hidden="true"></div>
    <div class="pc-top"><span class="pc-brand">${markSVG('mark sm')}CBE</span><span class="pc-season">${A.currentSeason >= 0 ? `Season ${A.currentSeason + 1}` : 'Preseason'}</span></div>
    <div class="pc-name">${name ? esc(name) : '<button class="link" data-act="name-edit">Add your name</button>'}</div>
    <div class="pc-rank">${esc(r.name)}</div>
    ${sig}
    <div class="pc-stats">
      <div><b>${CR.sessions}</b><span>Sessions</span></div>
      <div><b>${CR.bests}</b><span>Career bests</span></div>
      <div><b>${CR.hitPct === null ? '–' : `${Math.round(CR.hitPct)}%`}</b><span>Targets hit</span></div>
      <div><b>${CR.seasonCBEs}</b><span>Season CBEs</span></div>
    </div>
    <div class="pc-foot"><span>${esc(since)}</span><span>${CR.earnedCount}/${CR.badges.length} badges</span></div>
  </section>`;
}
function careerView() {
  const CR = careerNow();
  const r = CR.rank;
  const next = r.next ? `<div class="next-rank"><span class="k">Next: <b>${esc(r.next.name)}</b></span> ${esc(r.next.need)}${r.level >= 2 ? ` <span class="muted">(${CR.seasonCBEs} so far)</span>` : ''}</div>` : '<div class="next-rank"><b>Top rank.</b> Keep the number moving.</div>';
  const line = CR.line.map((x) => `<tr><td>S${x.index + 1}${x.done ? '' : ' <span class="muted small">now</span>'}</td><td>${x.sessions}</td><td>${x.hitPct === null ? '–' : `${Math.round(x.hitPct)}%`}</td><td>${x.bests}</td><td class="${ok(x.changePct) ? (x.changePct >= A.settings.cbePct ? 'up' : 'down') : ''}">${pct(x.changePct)}</td><td>${x.cbe === true ? '<span class="badge gold">CBE</span>' : x.done ? '<span class="muted">—</span>' : '<span class="muted small">…</span>'}</td></tr>`).join('');
  const total = `<tr class="tot"><td>Career</td><td>${CR.sessions}</td><td>${CR.hitPct === null ? '–' : `${Math.round(CR.hitPct)}%`}</td><td>${CR.bests}</td><td></td><td>${CR.seasonCBEs ? `<span class="badge gold">${CR.seasonCBEs}</span>` : ''}</td></tr>`;
  const badges = CR.badges.map((b) => `<div class="medal ${b.earned ? 'on' : ''}" title="${esc(b.goal)}"><span class="m-ico">${BADGE_ICON[b.id] || '★'}</span><span class="m-name">${esc(b.name)}</span><span class="m-sub">${b.earned ? dLabel(b.earned) : esc(b.goal)}</span></div>`).join('');
  const feed = [];
  Object.values(A.perLift).forEach((P) => C.bestsTimeline(P).forEach((b) => feed.push({ ...b, liftId: P.liftId })));
  feed.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const feedHTML = feed.slice(0, 8).map((b) => `<li><span>🏆 ${starName(b.liftId)}</span><span class="muted">${fw(b.w)} × ${b.r} · ${dLabel(b.date)}</span></li>`).join('');
  return `${appBar()}
    ${playerCardHTML(CR)}
    <div class="btn-row"><button class="btn" data-act="share-card">Share card</button>${lifterName() ? '<button class="btn ghost" data-act="name-edit">Edit name</button>' : ''}</div>
    ${next}
    <div class="tiles">
      <div class="stat"><div class="k">Week streak</div><div class="v">${CR.streak.weeks}</div><div class="sub">3+ sessions/wk · best ${CR.streak.best}</div></div>
      <div class="stat"><div class="k">This week</div><div class="v">${CR.streak.thisWeek}</div><div class="sub">sessions since Monday</div></div>
      <div class="stat"><div class="k">Reps</div><div class="v">${CR.reps >= 10000 ? `${(CR.reps / 1000).toFixed(1)}k` : CR.reps}</div><div class="sub">working reps, career</div></div>
    </div>
    <h2>Career line</h2>
    ${CR.line.length ? `<div class="t-wrap"><table class="t line"><thead><tr><th>Season</th><th>Sess</th><th>Hit</th><th>Bests</th><th>Change</th><th>CBE</th></tr></thead><tbody>${line}${total}</tbody></table></div>
      <p class="hint small">Change: average lift score against your best before that season. A season CBE needs +${A.settings.cbePct}% and effort ${eff(A.settings.effortGate)}+.</p>` : '<p class="hint">Season 1 starts with your first session.</p>'}
    <h2>Badges <span class="muted">${CR.earnedCount}/${CR.badges.length}</span></h2>
    <div class="medals">${badges}</div>
    <h2>Latest career bests</h2>
    ${feedHTML ? `<div class="card tight"><ul class="list">${feedHTML}</ul></div>` : '<p class="hint">Your first new heaviest set shows up here.</p>'}
    <h2>Seasons &amp; trends</h2>
    <button class="row-btn" data-act="tab" data-tab="trends"><span>Month vs month, year over year<span class="sub">Every lift's average score, effort and sessions</span></span><span class="chev">›</span></button>`;
}

// ---------------------------------------------------------------- shareable card image (drawn on a canvas, nothing uploaded)
async function cardPNG(CR) {
  try { await Promise.all([document.fonts.load('800 80px "Barlow Condensed"'), document.fonts.load('600 40px "Barlow Condensed"')]); } catch { /* falls back to system fonts */ }
  const W = 1080, H = 1350, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const col = (v, d) => (css.getPropertyValue(v).trim() || d);
  const gold = col('--gold', '#e8b43a'), chalk = '#ffffff';
  const D = (w, px) => `${w} ${px}px "Barlow Condensed", system-ui, sans-serif`;
  const bg = g.createRadialGradient(W * 0.2, H * 0.1, 40, W * 0.4, H * 0.4, H);
  bg.addColorStop(0, '#333335'); bg.addColorStop(0.5, '#161617'); bg.addColorStop(1, '#0b0b0b');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // frame: gold only when a season CBE has been earned
  const earned = CR.rank.level >= 2;
  const fr = g.createLinearGradient(0, 0, W, H);
  if (earned) { fr.addColorStop(0, '#f6d77a'); fr.addColorStop(0.5, gold); fr.addColorStop(1, '#a87b1c'); }
  else if (CR.rank.level === 1) { fr.addColorStop(0, chalk); fr.addColorStop(1, '#8a8a8d'); }
  else { fr.addColorStop(0, '#d7d6d0'); fr.addColorStop(1, '#6c6b66'); }
  g.lineWidth = 18; g.strokeStyle = fr;
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  rr(40, 40, W - 80, H - 80, 48); g.stroke();
  // mark
  const mx = 96, my = 104, ms = 0.32;
  g.fillStyle = 'rgba(255,255,255,.32)'; rr(mx, my + 192 * ms, 96 * ms, 96 * ms, 5); g.fill();
  g.fillStyle = 'rgba(255,255,255,.62)'; rr(mx + 108 * ms, my + 118 * ms, 96 * ms, 170 * ms, 5); g.fill();
  g.fillStyle = gold; rr(mx + 216 * ms, my + 44 * ms, 96 * ms, 244 * ms, 5); g.fill();
  g.strokeStyle = chalk; g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(mx + 216 * ms, my + 22 * ms); g.lineTo(mx + 216 * ms, my + 4); g.lineTo(mx + 312 * ms, my + 4); g.lineTo(mx + 312 * ms, my + 22 * ms); g.stroke();
  g.fillStyle = '#fff'; g.font = D(800, 64); g.textBaseline = 'alphabetic'; g.fillText('CBE', 212, 196);
  g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.7)'; g.font = D(600, 44);
  g.fillText(A.currentSeason >= 0 ? `SEASON ${A.currentSeason + 1}` : 'PRESEASON', W - 96, 190);
  g.textAlign = 'left';
  // name + rank
  const name = (lifterName() || 'Career Best Effort').toUpperCase();
  let size = 150; g.font = D(800, size);
  while (g.measureText(name).width > W - 192 && size > 60) { size -= 6; g.font = D(800, size); }
  g.fillStyle = '#fff'; g.fillText(name, 96, 470);
  g.font = D(800, 84); g.fillStyle = earned ? gold : CR.rank.level === 1 ? chalk : '#c3c2b7';
  g.fillText(CR.rank.name.toUpperCase(), 96, 575);
  if (CR.signature) {
    g.font = D(600, 44); g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText('SIGNATURE LIFT', 96, 668);
    g.font = D(800, 58); g.fillStyle = '#fff'; g.fillText(`${liftName(CR.signature.liftId)}  ${pct(CR.signature.pct, 0)}`, 96, 734);
  }
  // stat line
  const stats = [[CR.sessions, 'SESSIONS'], [CR.bests, 'CAREER BESTS'], [CR.hitPct === null ? '–' : `${Math.round(CR.hitPct)}%`, 'TARGETS HIT'], [CR.seasonCBEs, 'SEASON CBEs']];
  const top = 830, cw = (W - 192) / 2;
  g.strokeStyle = 'rgba(255,255,255,.14)'; g.lineWidth = 2;
  stats.forEach(([v, k], i) => {
    const x = 96 + (i % 2) * cw, y = top + Math.floor(i / 2) * 190;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + cw - 24, y); g.stroke();
    g.fillStyle = i === 3 && CR.seasonCBEs ? gold : '#fff'; g.font = D(800, 104); g.fillText(String(v), x, y + 112);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = D(600, 36); g.fillText(k, x, y + 160);
  });
  g.fillStyle = 'rgba(255,255,255,.55)'; g.font = D(600, 34);
  g.fillText(CR.firstDate ? `ROOKIE SEASON ${CR.firstDate.slice(0, 4)} · ${CR.earnedCount}/${CR.badges.length} BADGES` : 'ONE STEP PAST YOUR BEST', 96, H - 104);
  return new Promise((res) => cv.toBlob((b) => res(b), 'image/png'));
}
async function shareCard() {
  const blob = await cardPNG(careerNow());
  if (!blob) { toast('Couldn\'t draw the card on this device.'); return; }
  const name = `cbe-card-${todayStr()}.png`;
  try {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'My CBE card' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`Card saved: ${name}`);
}
function nameSheet() {
  return `<div class="sheet-h"><h2>Your name</h2><button class="btn sm ghost" data-act="close-sheet">Cancel</button></div>
    <p class="hint">Shown on your player card and its share image.</p>
    <div class="field"><input id="nm" class="input" maxlength="28" autocomplete="nickname" data-name-in value="${esc(lifterName())}" placeholder="e.g. Jordan" aria-label="Name"></div>
    <button class="btn primary big" data-act="name-save">Save</button>`;
}

// ================================================================ TRENDS
function trendsView() {
  const tm = ui.trendsMonth || L.monthKey(todayStr());
  const lm = L.addMonths(tm, -1), ly = L.addMonths(tm, -12);
  const c = L.monthCompare(A, tm, lm);
  const y = L.monthCompare(A, tm, ly);
  const ids = orderedLiftIds(c.perLift.filter((p) => p.a !== null || p.b !== null).map((p) => p.liftId));
  const row = (cmp, id) => { const p = cmp.perLift.find((x) => x.liftId === id); return `<td>${f1(p.b)}</td><td>${f1(p.a)}</td><td class="${ok(p.pct) ? (p.pct >= 0 ? 'up' : 'down') : ''}">${pct(p.pct)}</td>`; };
  const table = (cmp, labelB) => `<div class="t-wrap"><table class="t"><thead><tr><th>Lift</th><th>${esc(labelB)}</th><th>${esc(monthLabel(tm).split(' ')[0])}</th><th>Change</th></tr></thead><tbody>
      ${ids.map((id) => `<tr><td class="name">${starName(id)}</td>${row(cmp, id)}</tr>`).join('')}</tbody></table></div>`;
  const tiles = (cmp) => `<div class="tiles">
      <div class="stat"><div class="k">Mean lift change</div><div class="v ${ok(cmp.overallPct) ? (cmp.overallPct >= 0 ? 'up' : 'down') : ''}">${pct(cmp.overallPct)}</div></div>
      <div class="stat"><div class="k">Effort</div><div class="v">${eff(cmp.effortA)}</div><div class="sub">was ${eff(cmp.effortB)}</div></div>
      <div class="stat"><div class="k">Sessions</div><div class="v">${cmp.countA}</div><div class="sub">was ${cmp.countB}</div></div></div>`;
  const seasons = A.seasons.map((s, i) => {
    const done = L.seasonEnd(s) <= todayStr();
    if (done) {
      const r = L.seasonResults({ lifts: Object.values(A.perLift), seasons: A.seasons, index: i, sessions: A.sessionStats, settings: A.settings });
      return `<button class="row-btn" data-act="open-season-end" data-i="${i}" data-ro="1"><span>Season ${i + 1}<span class="sub">${dLabel(s.start)} – ${dLabel(L.addDays(L.seasonEnd(s), -1))}</span></span><span class="r">${r.overall === null ? '<span class="muted">no verdict</span>' : r.overall ? '<span class="badge gold">CBE ✓</span>' : '<span class="muted">no CBE</span>'} ${pct(r.overallPct)} <span class="chev">›</span></span></button>`;
    }
    const p = L.seasonPace(A, todayStr(), L.focusFor(db.meta, i));
    return `<div class="row-btn"><span>Season ${i + 1} <span class="badge accent">current</span><span class="sub">${plural(p.daysLeft, 'day')} left · ${p.sessionCount} sessions</span></span><span class="r">${pct(p.overallPct)} <span class="sub">vs +${A.settings.cbePct}% bar</span></span></div>`;
  }).reverse().join('');
  return `<div class="title-row"><button class="link" data-act="tab" data-tab="career">‹ Career</button></div><div class="title-row"><h1>Trends</h1></div>
    <div class="top-row"><button class="btn sm" data-act="trend-month" data-d="-1" aria-label="Previous month">‹</button><b>${esc(monthLabel(tm))}</b><button class="btn sm" data-act="trend-month" data-d="1" aria-label="Next month" ${tm >= L.monthKey(todayStr()) ? 'disabled' : ''}>›</button></div>
    <h2>vs ${esc(monthLabel(lm))}</h2>
    ${c.countA || c.countB ? `${tiles(c)}${ids.length ? table(c, monthLabel(lm).split(' ')[0]) : ''}` : '<p class="hint">No sessions in either month yet.</p>'}
    ${y.hasB ? `<h2>vs ${esc(monthLabel(ly))}</h2>${tiles(y)}${table(y, monthLabel(ly).split(' ')[0] + ' ' + ly.slice(0, 4))}` : `<p class="hint small">Year-over-year shows up once you have a ${esc(monthLabel(ly))}.</p>`}
    <p class="hint small">Average lift score per lift; the overall number is the mean of per-lift % changes for lifts done in both months.</p>
    <h2>Seasons</h2>
    ${seasons || '<p class="hint">Season 1 starts with your first session.</p>'}`;
}

// ================================================================ HISTORY
function historyView() {
  if (ui.hist.liftId) return liftDetailHTML(ui.hist.liftId);
  const m = ui.hist.mode;
  const seg = `<div class="chips" style="margin:6px 0 4px"><button class="chip ${m === 'lifts' ? 'on' : ''}" data-act="hist-mode" data-m="lifts">Lifts</button><button class="chip ${m === 'sessions' ? 'on' : ''}" data-act="hist-mode" data-m="sessions">Sessions</button></div>`;
  if (m === 'sessions') {
    const list = A.sessionStats.slice().reverse().map((st) => `<button class="row-btn" data-act="open-report" data-id="${st.id}">
        <span>${esc(st.dayName || '')} · ${dLabel(st.date)}<span class="sub">${st.hits}/${st.targets} targets · effort ${eff(st.effort)}${st.tags.length ? ` · ${st.tags.map((t) => esc(L.TAG_LABEL[t])).join(', ')}` : ''}</span></span>
        <span class="r"><b class="${ok(st.rating) && st.rating >= 1000 ? 'up' : ''}">${f0(st.rating)}</b> <span class="chev">›</span></span></button>`).join('');
    return `<h1>History</h1>${seg}${list || '<p class="hint">No sessions yet.</p>'}`;
  }
  const ids = orderedLiftIds(activeLiftIds());
  const loose = looseLiftIds().filter((id) => A.perLift[id] && A.perLift[id].timeline.length);
  const archived = Object.values(db.routine.lifts).filter((l) => l.archived && A.perLift[l.id] && A.perLift[l.id].timeline.length).map((l) => l.id);
  const row = (id) => {
    const P = A.perLift[id];
    if (!P) return '';
    const last = P.timeline[P.timeline.length - 1];
    return `<button class="row-btn" data-act="open-lift" data-id="${id}"><span>${starName(id)}${P.behind ? ' <span class="badge bad">▼ Behind</span>' : ''}<span class="sub">${P.timeline.length} sessions · target ${esc(fs(P.target.sets))}</span></span>
      <span class="r">${f1(P.number)}${last ? `<span class="sub">${pct((last.ratio - 1) * 100)} last</span>` : ''} <span class="chev">›</span></span></button>`;
  };
  return `<h1>History</h1>${seg}${ids.map(row).join('')}${loose.length ? `<h3>Not on a day</h3>${loose.map(row).join('')}` : ''}${archived.length ? `<h3>Archived</h3>${archived.map(row).join('')}` : ''}`;
}
function liftDetailHTML(id) {
  const lf = lift(id), P = A.perLift[id];
  if (!lf || !P) { ui.hist.liftId = null; return historyView(); }
  const tl = P.timeline;
  const off0 = P.seedOffset;
  const labels = ['Seed', ...tl.map((t) => dLabel(t.date))];
  const seasonSegs = [];
  A.seasons.forEach((s, si) => {
    const idx = tl.map((t, i) => (t.date >= s.start && t.date < L.seasonEnd(s) ? i + 1 : -1)).filter((i) => i >= 0);
    if (idx.length) seasonSegs.push({ a: idx[0], b: idx[idx.length - 1], y: L.mean(idx.map((i) => tl[i - 1].score)), label: `S${si + 1} avg` });
  });
  const tagged = tl.map((t, i) => (t.tags.length ? { i: i + 1, v: t.score, note: t.tags.map((x) => L.TAG_LABEL[x]).join(', ') } : null)).filter(Boolean);
  const chartA = lineChart(`a-${id}`, {
    labels,
    series: [
      { name: 'Lift score', values: [P.seedScore, ...tl.map((t) => t.score)], color: 'var(--s1)', dots: true },
      { name: 'Number (before session)', values: [P.seedScore, ...tl.map((t) => t.number)], color: 'var(--ref)' },
    ],
    segments: seasonSegs.map((s) => ({ ...s, color: 'var(--s3)' })),
    markers: tagged.map((m) => ({ ...m, color: 'var(--s2)' })),
  });
  const chartB = lineChart(`b-${id}`, {
    labels,
    series: [
      { name: 'Heaviest working set', values: [maxW(lf.seed.sets), ...tl.map((t) => t.heaviest)], color: 'var(--s1)', dots: true, unit: 'lb' },
      { name: 'Est. 1RM (Epley)', values: [L.bestE1rm(lf.seed.sets, off0), ...tl.map((t) => t.e1rm)], color: 'var(--s2)', dots: true, unit: 'lb' },
    ],
  });
  const rows = tl.slice().reverse().map((t) => `<tr><td>${dLabel(t.date)}${t.tags.length ? ` <span class="muted small" title="${esc(t.tags.map((x) => L.TAG_LABEL[x]).join(', '))}">●</span>` : ''}</td>
      <td style="text-align:left">${esc(fs(L.heavyFirst(t.work.filter(L.isDone))))}</td><td>${f1(t.score)}</td><td>${f1(t.number)}</td>
      <td>${t.held ? '⏸' : t.hit ? '<span class="up">✓</span>' : '<span class="down">✗</span>'}${t.behind ? ' <span class="down">▼</span>' : ''}${t.moveUp ? ' ↑' : ''}</td></tr>`).join('');
  const W = maxW(P.baseline);
  return `<div class="title-row"><button class="link" data-act="close-lift">‹ History</button></div>
    <h1>${starName(id)}</h1>
    <div class="lift-meta">${esc(L.EQUIPMENT_LABEL[lf.equipment])} · ${lf.repMin === lf.repMax ? lf.repMin : `${lf.repMin}–${lf.repMax}`} reps · ${esc(incLabel(lf))}${lf.archived ? ' · archived' : ''}</div>
    <div class="tiles">
      <div class="stat"><div class="k">Number</div><div class="v">${f1(P.number)}</div><div class="sub">seed ${f1(P.seedScore)}</div></div>
      <div class="stat"><div class="k">Heaviest</div><div class="v">${Number.isFinite(P.ch.heaviest) ? fw(P.ch.heaviest) : '–'}</div><div class="sub">${P.ch.repsAt[wKey(W)] || 0} reps @ ${fw(W)}</div></div>
      <div class="stat"><div class="k">Status</div><div class="v" style="font-size:16px">${P.behind ? '<span class="down">▼ Behind</span>' : '<span class="up">On it</span>'}</div><div class="sub">${P.missStreak ? `${plural(P.missStreak, 'miss')} in a row` : 'no miss streak'}</div></div>
    </div>
    <div class="card"><div class="kv"><span class="k">Best at current weight</span><span class="v">${esc(fs(P.baseline))}</span></div>
      <div class="kv" style="margin-top:6px"><span class="k">Next target</span><span class="v">${esc(fs(P.target.sets))}${lf.hold ? ' (held)' : ''}</span></div></div>
    <div class="card chart-card"><h3>Lift score vs your number</h3>${chartA}
      <div class="legend"><span class="key"><span class="sw" style="background:var(--s1)"></span>Lift score</span><span class="key"><span class="sw" style="background:var(--ref)"></span>Number before session</span>${seasonSegs.length ? '<span class="key"><span class="sw" style="background:var(--s3);height:3px"></span>Season average</span>' : ''}${tagged.length ? '<span class="key"><span class="sw dot" style="background:var(--s2)"></span>Tagged session</span>' : ''}</div></div>
    <div class="card chart-card"><h3>Heaviest set and estimated 1RM (lb)</h3>${chartB}
      <div class="legend"><span class="key"><span class="sw" style="background:var(--s1)"></span>Heaviest working set</span><span class="key"><span class="sw" style="background:var(--s2)"></span>Est. 1RM (Epley)</span></div></div>
    ${(() => { const bt = C.bestsTimeline(P).reverse(); return bt.length ? `<h3>Career bests <span class="muted">${bt.length}</span></h3><div class="card tight"><ul class="list">${bt.map((b, i) => `<li><span>${i === 0 ? '🏆 ' : ''}<b>${fw(b.w)} × ${b.r}</b></span><span class="muted">${dLabel(b.date, true)}</span></li>`).join('')}</ul></div>` : ''; })()}
    <h3>Sessions</h3>
    ${rows ? `<div class="t-wrap"><table class="t"><thead><tr><th>Date</th><th style="text-align:left">Working sets</th><th>Score</th><th>Number</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="hint">No sessions yet. The seed is your starting number.</p>'}
    <div class="btn-row"><button class="btn" data-act="edit-lift" data-id="${id}">Edit lift</button></div>`;
}

// ---------------------------------------------------------------- charts (SVG, hover/touch crosshair)
const CHARTS = {};
function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}
function lineChart(key, cfg) {
  const { labels, series, segments = [], markers = [] } = cfg;
  const all = [...series.flatMap((s) => s.values), ...segments.map((s) => s.y)].filter(ok);
  if (!all.length) return '<p class="hint">No data yet.</p>';
  const Wd = 340, H = 190, pl = 38, pr = 10, pt = 10, pb = 26;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const step = niceStep(hi - lo, 4);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const n = labels.length;
  const X = (i) => pl + (n <= 1 ? (Wd - pl - pr) / 2 : (i * (Wd - pl - pr)) / (n - 1));
  const Y = (v) => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo));
  CHARTS[key] = { ...cfg, geo: { Wd, H, pl, pr, pt, pb, n } };
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
  const grid = ticks.map((v) => `<line class="grid" x1="${pl}" x2="${Wd - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis-t" x="${pl - 6}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(1)}</text>`).join('');
  const xl = [0, n - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => `<text class="axis-t" x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : 'end'}">${esc(labels[i])}</text>`).join('');
  const paths = series.map((s) => {
    let d = '';
    s.values.forEach((v, i) => { if (ok(v)) d += `${d && ok(s.values[i - 1]) ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; });
    const dots = s.dots && n <= 60 ? s.values.map((v, i) => (ok(v) ? `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>` : '')).join('') : '';
    return `<path class="ln" d="${d}" stroke="${s.color}"/>${dots}`;
  }).join('');
  const segs = segments.map((s) => `<line x1="${(X(s.a) - (s.a === s.b ? 6 : 0)).toFixed(1)}" x2="${(X(s.b) + (s.a === s.b ? 6 : 0)).toFixed(1)}" y1="${Y(s.y).toFixed(1)}" y2="${Y(s.y).toFixed(1)}" stroke="${s.color}" stroke-width="2.5" stroke-linecap="round"/>`).join('');
  const marks = markers.map((m) => { const x = X(m.i), y = Y(m.v); return `<path d="M${x.toFixed(1)},${(y - 6).toFixed(1)}L${(x + 6).toFixed(1)},${y.toFixed(1)}L${x.toFixed(1)},${(y + 6).toFixed(1)}L${(x - 6).toFixed(1)},${y.toFixed(1)}Z" fill="${m.color}" stroke="var(--surface)" stroke-width="2"/>`; }).join('');
  const desc = series.map((s) => `${s.name}: ${s.values.filter(ok).length} points`).join('; ');
  return `<div class="chart-wrap" data-chart="${key}"><svg class="chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="${esc(desc)}">${grid}${segs}${paths}${marks}${xl}
    <line class="cross" x1="0" x2="0" y1="${pt}" y2="${H - pb}" visibility="hidden"/></svg><div class="tip" hidden></div></div>`;
}
function bindCharts(root) {
  root.querySelectorAll('.chart-wrap').forEach((wrap) => {
    if (wrap.dataset.bound) return;
    wrap.dataset.bound = '1';
    const cfg = CHARTS[wrap.dataset.chart];
    if (!cfg) return;
    const svg = wrap.querySelector('svg'), cross = wrap.querySelector('.cross'), tip = wrap.querySelector('.tip');
    const { Wd, pl, pr, n } = cfg.geo;
    const show = (ev) => {
      const rect = svg.getBoundingClientRect();
      const sx = ((ev.clientX - rect.left) / rect.width) * Wd;
      const i = n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((sx - pl) / (Wd - pl - pr)) * (n - 1))));
      const x = pl + (n <= 1 ? (Wd - pl - pr) / 2 : (i * (Wd - pl - pr)) / (n - 1));
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
      tip.replaceChildren();
      const head = document.createElement('div'); head.className = 'tt'; head.textContent = cfg.labels[i]; tip.appendChild(head);
      cfg.series.forEach((s) => {
        const v = s.values[i];
        const r = document.createElement('div'); r.className = 'tr';
        const k = document.createElement('span'); k.className = 'lk'; k.style.background = s.color;
        const b = document.createElement('b'); b.textContent = ok(v) ? (Math.abs(v) >= 100 ? v.toFixed(1) : (+v.toFixed(2)).toString()) : '–';
        const nm = document.createElement('span'); nm.textContent = s.name;
        r.append(k, b, nm); tip.appendChild(r);
      });
      (cfg.segments || []).filter((sg) => i >= sg.a && i <= sg.b).forEach((sg) => {
        const r = document.createElement('div'); r.className = 'tr';
        const k = document.createElement('span'); k.className = 'lk'; k.style.background = sg.color;
        const b = document.createElement('b'); b.textContent = sg.y.toFixed(1);
        const nm = document.createElement('span'); nm.textContent = sg.label;
        r.append(k, b, nm); tip.appendChild(r);
      });
      (cfg.markers || []).filter((m) => m.i === i).forEach((m) => {
        const r = document.createElement('div'); r.className = 'tr';
        const nm = document.createElement('span'); nm.textContent = `Tagged: ${m.note}`;
        r.append(nm); tip.appendChild(r);
      });
      tip.hidden = false;
      const px = (x / Wd) * rect.width;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(rect.width - tw, px > rect.width / 2 ? px - tw - 10 : px + 10))}px`;
    };
    wrap.addEventListener('pointerdown', show);
    wrap.addEventListener('pointermove', show);
    wrap.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); } });
  });
}

// ================================================================ SETTINGS + EDITOR
function settingsView() {
  const p = ui.set.page;
  if (p === 'days') return daysPage();
  if (p === 'day') return dayPage(ui.set.dayId);
  if (p === 'lift') return liftForm();
  if (p === 'lifts') return allLiftsPage();
  if (p === 'focus') return focusPage();
  if (p === 'rules') return rulesPage();
  if (p === 'about') return aboutPage();
  if (p === 'hub') return hubPage();
  const S = A.settings;
  const lastExp = db.meta.lastExportAt ? `${dLabel(db.meta.lastExportAt)} (${plural(L.daysBetween(db.meta.lastExportAt, todayStr()), 'day')} ago)` : 'never';
  const persist = db.meta.persist || 'unknown';
  return `<h1>Settings</h1>
    <h3>Plan</h3>
    <button class="row-btn" data-act="set-page" data-p="days"><span>Days &amp; rotation<span class="sub">${db.routine.days.map((d) => esc(d.name)).join(' → ')}</span></span><span class="chev">›</span></button>
    <button class="row-btn" data-act="set-page" data-p="lifts"><span>All lifts<span class="sub">${activeLiftIds().length} active · sets, reps, increments, equipment</span></span><span class="chev">›</span></button>
    <button class="row-btn" data-act="set-page" data-p="focus"><span>Focus lifts · Season ${seasonIdx() + 1}<span class="sub">${focusNow().map((id) => esc(liftName(id))).join(', ') || 'none'}</span></span><span class="chev">›</span></button>
    <h3>You</h3>
    <button class="row-btn" data-act="name-edit"><span>Name<span class="sub">${lifterName() ? esc(lifterName()) : 'Not set · shown on your player card'}</span></span><span class="chev">›</span></button>
    <div class="card"><div class="field"><label for="bw">Bodyweight (lb)</label><input id="bw" class="input" inputmode="decimal" data-setting="bodyweight" value="${esc(db.settings.bodyweight ?? '')}" placeholder="optional"></div>
      <p class="hint small">Scores bodyweight lifts (load = bodyweight + added). Saved with each session.</p></div>
    <h3>Look</h3>
    <div class="card tight"><div id="look"></div><p class="hint small">Auto follows your phone. This choice stays on this phone.</p></div>
    <h3>Gym</h3>
    <div class="card"><div class="field"><label for="rest-sec">Rest timer</label><select id="rest-sec" class="input" data-setting="restSec">${REST_CHOICES.map((v) => `<option value="${v}" ${restSec() === v ? 'selected' : ''}>${v ? `${clock(v * 1000)} after each set` : 'Off'}</option>`).join('')}</select></div>
      <div class="toggle-row"><span>Sound when rest is up <span class="muted small">(phone must be unmuted)</span></span><button class="switch ${restSound() ? 'on' : ''}" data-act="rest-sound" aria-pressed="${restSound()}" aria-label="Rest timer sound"></button></div>
      <p class="hint small">Starts when you tick a ramp or working set. It keeps time while the phone sleeps and alerts as soon as you look again.</p></div>
    <div class="card"><p class="hint" style="margin-top:0">Weight stacks: the weights your gym's equipment can actually be set to. Targets and the +/− buttons only use these, so you never get a weight you can't pick. A lift's own stack (in its editor) wins.</p>
      ${['cable', 'dumbbell', 'machine'].map((eq) => `<div class="field"><label for="stk-${eq}">${eq === 'cable' ? 'Cable stack' : eq === 'dumbbell' ? 'Dumbbells' : 'Machines'}</label><input id="stk-${eq}" class="input" data-setting="stack" data-eq="${eq}" value="${esc(gymStack(eq))}" placeholder="${eq === 'cable' ? 'e.g. 11+5.5' : eq === 'dumbbell' ? 'e.g. 5, 7.5, 10, 12.5, 15+5' : 'blank = each lift\'s increment'}" autocomplete="off"></div>`).join('')}
      <p class="hint small">"11+5.5" = 11, 16.5, 22, 27.5… Mix lists and runs: "2.5, 5, 7.5, 10+5".</p></div>
    <h3>Rules</h3>
    <button class="row-btn" data-act="set-page" data-p="rules"><span>CBE defaults<span class="sub">Season ${S.seasonWeeks} wk · number window ${S.numberWindow} · Behind after ${S.behindAfter} · slip ${S.effortSlipPoints} pts · gate ${eff(S.effortGate)}</span></span><span class="chev">›</span></button>
    <h3>Plates</h3>
    <div class="card"><p class="hint" style="margin-top:0">Plates your gym has. Plate-loaded and barbell lifts show what to put on each side.</p>
      <div class="field"><label for="bar-w">Barbell weight (lb)</label><select id="bar-w" class="input" data-setting="barWeight">${[45, 35, 33, 25, 20, 15].map((v) => `<option value="${v}" ${barW() === v ? 'selected' : ''}>${v} lb</option>`).join('')}</select></div>
      <div class="chips">${L.PLATE_SIZES.map((p) => `<button class="chip ${myPlates().includes(p) ? 'on' : ''}" data-act="plate-toggle" data-p="${p}" aria-pressed="${myPlates().includes(p)}">${fw(p)}</button>`).join('')}</div></div>
    <h3>Account</h3>
    <div class="card"><div id="account" class="acct"><p class="small muted">Loading…</p></div></div>
    <h3>Backup</h3>
    <div class="card"><p class="hint" style="margin-top:0">Last backup: <b>${lastExp}</b>. ${signedIn() ? 'Your account holds your history too. A file is your own spare copy.' : 'Until you sign in, your data lives only on this phone. Export regularly and keep the file in iCloud Drive, Google Drive, or email.'}</p>
      <div class="btn-row"><button class="btn primary" data-act="export">Export backup</button><button class="btn" data-act="import">Import backup</button></div>
      <p class="hint small">Storage: ${persist === 'persistent' ? 'persistent ✓ (the browser won\'t clear it on its own)' : `${esc(persist)}`}${persist !== 'persistent' ? ' · <button class="link" data-act="persist">Request persistent storage</button>' : ''}</p></div>
    <h3>Desk hub <span class="muted">optional</span></h3>
    <button class="row-btn" data-act="set-page" data-p="hub"><span>Hub link<span class="sub" id="hub-sub">${hubConfigured() ? 'On' : 'Off'}</span></span><span class="chev">›</span></button>
    <h3>About</h3>
    <button class="row-btn" data-act="set-page" data-p="about"><span>How CBE works · version · self-tests</span><span class="chev">›</span></button>
    <h3>Danger zone</h3>
    <button class="btn danger" data-act="erase">Erase all data on this device</button>`;
}
function backBtn(page = null, label = 'Settings') { return `<button class="link" data-act="set-page" data-p="${page || ''}">‹ ${esc(label)}</button>`; }
function daysPage() {
  const days = db.routine.days;
  const rows = days.map((d, i) => `<div class="row-btn"><button class="link" style="flex:1;text-align:left;color:var(--text)" data-act="open-day" data-id="${d.id}">${i + 1}. ${esc(d.name)}<span class="sub">${plural(d.liftIds.filter((id) => lift(id) && !lift(id).archived).length, 'lift')}</span></button>
      <span class="r"><button class="btn sm" data-act="day-move" data-id="${d.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button> <button class="btn sm" data-act="day-move" data-id="${d.id}" data-d="1" ${i === days.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></span></div>`).join('');
  return `${backBtn()}<h1>Days &amp; rotation</h1><p class="hint">The app opens to the day after the last one you did, in this order. Days aren't tied to weekdays.</p>${rows}
    <div class="btn-row"><button class="btn" data-act="add-day">+ Add day</button></div>`;
}
function dayPage(dayId) {
  const d = dayById(dayId);
  if (!d) { ui.set.page = 'days'; return daysPage(); }
  const ids = d.liftIds.filter((id) => lift(id) && !lift(id).archived);
  const rows = ids.map((id, i) => `<div class="row-btn"><button class="link" style="flex:1;text-align:left;color:var(--text)" data-act="edit-lift" data-id="${id}">${esc(liftName(id))}<span class="sub">${esc(L.EQUIPMENT_LABEL[lift(id).equipment])} · ${lift(id).sets} sets</span></button>
      <span class="r"><button class="btn sm" data-act="lift-move" data-id="${id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button> <button class="btn sm" data-act="lift-move" data-id="${id}" data-d="1" ${i === ids.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button> <button class="btn sm" data-act="lift-remove" data-id="${id}" aria-label="Remove from day">✕</button></span></div>`).join('');
  const others = Object.values(db.routine.lifts).filter((l) => !d.liftIds.includes(l.id) || l.archived);
  return `${backBtn('days', 'Days')}<div class="field"><label for="dayname">Day name</label><input id="dayname" class="input" data-dayname="${d.id}" value="${esc(d.name)}"></div>
    <h3>Lifts, in order</h3>${rows || '<p class="hint">No lifts yet.</p>'}
    <div class="btn-row"><button class="btn primary" data-act="new-lift" data-day="${d.id}">+ New lift</button></div>
    ${others.length ? `<div class="field"><label for="add-existing">Add an existing lift</label><select id="add-existing" class="input" data-add-existing="${d.id}"><option value="">Choose…</option>${others.map((l) => `<option value="${l.id}">${esc(l.name)}${l.archived ? ' (archived)' : ''}</option>`).join('')}</select></div>` : ''}
    ${db.routine.days.length > 1 ? `<div class="btn-row" style="margin-top:24px"><button class="btn danger" data-act="delete-day" data-id="${d.id}">Delete this day</button></div>` : ''}`;
}
function allLiftsPage() {
  const act = activeLiftIds();
  const loose = looseLiftIds();
  const arch = Object.values(db.routine.lifts).filter((l) => l.archived).map((l) => l.id);
  const row = (id) => `<button class="row-btn" data-act="edit-lift" data-id="${id}"><span>${esc(liftName(id))}<span class="sub">${esc(L.EQUIPMENT_LABEL[lift(id).equipment])} · ${lift(id).sets} sets · ${lift(id).repMin}–${lift(id).repMax} · ${esc(incLabel(lift(id)))}</span></span><span class="chev">›</span></button>`;
  return `${backBtn()}<h1>All lifts</h1>${act.map(row).join('')}${loose.length ? `<h3>Not on a day</h3>${loose.map(row).join('')}` : ''}${arch.length ? `<h3>Archived</h3>${arch.map(row).join('')}` : ''}<p class="hint small">To add a lift, open a day in Days &amp; rotation.</p>`;
}
function openLiftForm(id, dayId = null) {
  if (id) {
    const lf = lift(id), P = A.perLift[id];
    ui.form = {
      isNew: false, id, dayId, name: lf.name, equipment: lf.equipment, perSide: lf.perSide, sets: lf.sets,
      repMin: lf.repMin, repMax: lf.repMax, increment: lf.increment, base: lf.base || 0, stack: lf.stack || '',
      ramp: lf.ramp.map((s) => ({ w: s.w ?? '', r: s.r ?? 10 })), drop: lf.drop.length > 0, dropW: lf.drop[0] ? lf.drop[0].w ?? '' : '',
      work: (P ? P.baseline : lf.seed && lf.seed.sets.length ? lf.seed.sets : Array.from({ length: lf.sets || 3 }, () => ({ w: '', r: lf.reps || 10 }))).map((s) => ({ w: s.w, r: s.r })), archived: lf.archived,
    };
  } else {
    const d = L.equipmentDefaults('machine');
    ui.form = { isNew: true, id: null, dayId, name: '', equipment: 'machine', perSide: false, sets: 3, repMin: d.repMin, repMax: d.repMax, increment: d.increment, base: 0, stack: '', ramp: [], drop: false, dropW: '', work: [{ w: '', r: 10 }, { w: '', r: 10 }, { w: '', r: 10 }], archived: false };
  }
  ui.tab = 'settings';
  ui.set = { page: 'lift', dayId, back: ui.set.page };
}
function liftForm() {
  const f = ui.form;
  if (!f) { ui.set.page = null; return settingsView(); }
  const stepper = (act, val, label) => `<div class="stp" style="width:150px"><button class="sb" data-act="${act}" data-d="-1" aria-label="Fewer ${label}">−</button><span class="num" style="line-height:46px">${val}</span><button class="sb" data-act="${act}" data-d="1" aria-label="More ${label}">+</button></div>`;
  const work = f.work.map((s, i) => `<div class="su-row" style="display:flex;gap:6px;align-items:center;margin-top:6px"><span class="muted small" style="width:44px">Set ${i + 1}</span>
      <input class="input small" inputmode="decimal" data-fw="${i}" data-k="w" value="${esc(s.w ?? '')}" aria-label="Set ${i + 1} weight"> lb ×
      <input class="input small" inputmode="numeric" data-fw="${i}" data-k="r" value="${esc(s.r ?? '')}" aria-label="Set ${i + 1} reps"></div>`).join('');
  const ramp = f.ramp.map((s, i) => `<div class="su-row" style="display:flex;gap:6px;align-items:center;margin-top:6px"><span class="muted small" style="width:44px">Ramp ${i + 1}</span>
      <input class="input small" inputmode="decimal" data-fr="${i}" data-k="w" value="${esc(s.w ?? '')}" placeholder="lb" aria-label="Ramp ${i + 1} weight"> lb ×
      <input class="input small" inputmode="numeric" data-fr="${i}" data-k="r" value="${esc(s.r ?? '')}" aria-label="Ramp ${i + 1} reps"></div>`).join('');
  return `${f.isNew ? backBtn('day', 'Day') : backBtn(ui.set.back || 'lifts', 'Back')}
    <h1>${f.isNew ? 'New lift' : esc(f.name)}</h1>
    <div class="field"><label for="ef-name">Name</label><input id="ef-name" class="input" data-ef="name" value="${esc(f.name)}"></div>
    <div class="grid2">
      <div class="field"><label for="ef-eq">Equipment</label><select id="ef-eq" class="input" data-ef="equipment">${L.EQUIPMENT.map((e) => `<option value="${e}" ${f.equipment === e ? 'selected' : ''}>${L.EQUIPMENT_LABEL[e]}</option>`).join('')}</select></div>
      <div class="field"><label for="ef-inc">Increment (lb)</label><input id="ef-inc" class="input" inputmode="decimal" data-ef="increment" value="${esc(f.increment)}"></div>
    </div>
    <p class="hint small">${L.family(f.equipment) === 'together' ? 'Plate-loaded and machines: all working sets move up together.' : 'Cables, dumbbells, bodyweight: one set moves up a weight at a time and restarts at 6+ reps.'}</p>
    ${['cable', 'machine', 'dumbbell'].includes(f.equipment) ? `<div class="field"><label for="ef-stack">Weight stack <span class="muted small">(optional)</span></label><input id="ef-stack" class="input" data-ef="stack" value="${esc(f.stack || '')}" placeholder="${esc(gymStack(f.equipment) || 'e.g. 11+5.5 or 5, 7.5, 10, 12.5')}" autocomplete="off"><span class="hint small">The weights this ${f.equipment === 'dumbbell' ? 'rack has' : 'machine can be set to'}. "11+5.5" = 11, 16.5, 22, 27.5… Targets only ever use these. ${gymStack(f.equipment) ? 'Blank = your gym default in Settings.' : 'Blank = the increment.'}</span></div>` : ''}
    <div class="grid2">
      <div class="field"><label for="ef-rmin">Rep range: low</label><input id="ef-rmin" class="input" inputmode="numeric" data-ef="repMin" value="${esc(f.repMin)}"></div>
      <div class="field"><label for="ef-rmax">Rep range: top</label><input id="ef-rmax" class="input" inputmode="numeric" data-ef="repMax" value="${esc(f.repMax)}"></div>
    </div>
    <div class="grid2">
      ${f.equipment === 'bodyweight' ? '<div class="field"><span class="label">Load</span><p class="hint small">Bodyweight + added weight.</p></div>'
      : `<div class="field"><label for="ef-base">Base load (lb)</label><input id="ef-base" class="input" inputmode="decimal" data-ef="base" value="${esc(f.base)}"><span class="hint small">Added to every logged weight when scoring. Usually 0.</span></div>`}
      <div class="field"><span class="label">Per side</span><div class="toggle-row"><span class="hint small">Label only</span><button class="switch ${f.perSide ? 'on' : ''}" data-act="ef-toggle" data-k="perSide" aria-pressed="${f.perSide}" aria-label="Per side"></button></div></div>
    </div>
    <h3>Working sets ${stepper('ef-sets', f.sets, 'sets')}</h3>
    <p class="hint small">${f.isNew ? 'Starting sets. They become this lift\'s seed (its first number).' : 'Your best at the current weight. Changing these resets your baseline; your history and number stay.'}</p>
    ${work}
    <h3>Ramp sets ${stepper('ef-ramp', f.ramp.length, 'ramp sets')}</h3>
    <p class="hint small">Warm-ups. Pre-filled from last time, logged, never pushed.</p>
    ${ramp}
    <div class="toggle-row" style="margin-top:12px"><span>Drop set after the last set <span class="muted small">(logged, not scored)</span></span><button class="switch ${f.drop ? 'on' : ''}" data-act="ef-toggle" data-k="drop" aria-pressed="${f.drop}" aria-label="Drop set"></button></div>
    ${f.drop ? `<div class="su-row" style="display:flex;gap:6px;align-items:center"><span class="muted small" style="width:44px">Drop</span><input class="input small" inputmode="decimal" data-ef="dropW" value="${esc(f.dropW)}" placeholder="lb" aria-label="Drop set weight"> lb</div>` : ''}
    <div class="err-msg" id="ef-err" style="color:var(--bad-ink);margin-top:12px" hidden></div>
    <div class="btn-row" style="margin-top:18px"><button class="btn primary big" data-act="ef-save">${f.isNew ? 'Add lift' : 'Save'}</button></div>
    ${f.isNew ? '' : `<div class="btn-row" style="margin-top:18px">${f.archived ? `<button class="btn" data-act="ef-unarchive">Unarchive</button>` : `<button class="btn danger" data-act="ef-archive">Archive lift</button>`}</div>
      <p class="hint small">Archiving removes it from every day. History, seasons, and trends keep it.</p>`}`;
}
async function saveLiftForm() {
  const f = ui.form;
  const err = (m) => { const el = $('#ef-err'); el.textContent = m; el.hidden = false; el.scrollIntoView({ block: 'center' }); };
  const name = String(f.name || '').trim();
  const inc = num(f.increment), rmin = num(f.repMin), rmax = num(f.repMax), base = f.equipment === 'bodyweight' ? 0 : num(f.base) || 0;
  if (!name) return err('Give the lift a name.');
  if (!(inc > 0)) return err('Increment must be more than 0.');
  const stack = ['cable', 'machine', 'dumbbell'].includes(f.equipment) ? String(f.stack || '').trim() : '';
  if (stack && !L.parseStack(stack)) return err('Weight stack: list weights (5, 7.5, 10) or start+step (11+5.5).');
  if (!(rmin >= 1 && rmax >= rmin && Number.isInteger(rmin) && Number.isInteger(rmax))) return err('Rep range: whole numbers, top at or above low.');
  const work = f.work.map((s) => ({ w: num(s.w), r: num(s.r) }));
  if (work.some((s) => s.w === null || s.w < 0 || !(s.r >= 1))) return err('Every working set needs a weight (0 or more) and reps.');
  const bodyweight = f.equipment === 'bodyweight';
  if (!bodyweight && work.some((s) => s.w + base <= 0)) return err('Weight plus base load must be more than 0.');
  if (bodyweight && !bwNow() && work.some((s) => s.w <= 0)) return err('Add your bodyweight in Settings first, so this lift has a load to score.');
  const ramp = f.ramp.map((s) => ({ w: num(s.w), r: num(s.r) || 10 }));
  const drop = f.drop ? [{ w: num(f.dropW), r: 10 }] : [];
  const today = todayStr();
  if (f.isNew) {
    const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'lift'}-${Math.random().toString(36).slice(2, 6)}`;
    const lf = makeLift(id, name, f.equipment, work.length, work[0].r, { repMin: rmin, repMax: rmax, increment: inc, perSide: f.perSide, base, stack });
    lf.ramp = ramp; lf.drop = drop;
    lf.seed = { sets: L.heavyFirst(work), bw: bwNow(), date: today };
    db.routine.lifts[id] = lf;
    const d = dayById(f.dayId) || db.routine.days[0];
    d.liftIds.push(id);
    await saveKV('routine');
    recompute();
    ui.form = null; ui.set = { page: 'day', dayId: d.id };
    toast(`${name} added. Its number starts at those sets.`);
    render();
    return;
  }
  const lf = lift(f.id), P = A.perLift[f.id];
  const fresh = !(lf.seed && lf.seed.sets && lf.seed.sets.length); // a lift that never got its starting sets: these are them
  const before = JSON.stringify(L.heavyFirst(P ? P.baseline : fresh ? [] : lf.seed.sets));
  Object.assign(lf, { name, equipment: f.equipment, perSide: !!f.perSide, repMin: rmin, repMax: rmax, increment: inc, base, stack, bodyweight, ramp, drop, sets: work.length });
  if (fresh) lf.seed = { sets: L.heavyFirst(work), bw: bwNow(), date: today };
  else if (JSON.stringify(L.heavyFirst(work)) !== before) {
    db.events.push({ id: uid(), type: 'rebase', liftId: lf.id, ts: Date.now(), date: today, sets: L.heavyFirst(work) });
    await saveKV('events');
  }
  if (lf.hold) lf.hold = null; // plan changed: the target follows the new plan
  await saveKV('routine');
  recompute();
  if (db.draft) { syncDraft(); saveDraftNow(); }
  toast('Saved. Targets updated.');
  ui.form = null;
  ui.set = { page: ui.set.back === 'day' ? 'day' : ui.set.back || 'lifts', dayId: ui.set.dayId };
  render();
}
function focusPage() {
  const sel = ui.focusSel || (ui.focusSel = focusNow().slice());
  const groups = db.routine.days.map((d) => `<h3>${esc(d.name)}</h3><div class="chips">${d.liftIds.filter((id) => lift(id) && !lift(id).archived).map((id) => `<button class="chip ${sel.includes(id) ? 'on' : ''}" data-act="focus-toggle" data-id="${id}">${sel.includes(id) ? '★ ' : ''}${esc(liftName(id))}</button>`).join('')}</div>`).join('');
  return `${backBtn()}<h1>Focus lifts</h1><p class="hint">Up to 5 for Season ${seasonIdx() + 1}. They show first in reports, reviews, and trends, with their own season pace. Each new season carries them over unless you change them.</p>
    <p><b>${sel.length}/5</b> picked</p>${groups}<div class="btn-row" style="margin-top:18px"><button class="btn primary big" data-act="focus-save">Save focus lifts</button></div>`;
}
function rulesPage() {
  const S = A.settings;
  const gates = [[1 / 3, '1 of 3 (33)'], [1 / 2, 'Half (50)'], [2 / 3, '2 of 3 (67)'], [3 / 4, '3 of 4 (75)'], [5 / 6, '5 of 6 (83)'], [1, 'All 3 (100)']];
  const field = (k, label, help) => `<div class="field"><label for="r-${k}">${label}</label><input id="r-${k}" class="input" inputmode="numeric" data-rule="${k}" value="${esc(S[k])}"><span class="hint small">${help}</span></div>`;
  return `${backBtn()}<h1>CBE defaults</h1>
    ${field('seasonWeeks', 'Season length (weeks)', 'A change applies from the next season, so finished seasons never shift.')}
    ${field('numberWindow', 'Number window (sessions)', 'Your number = the mean of this many recent lift scores.')}
    ${field('behindAfter', 'Behind after (sessions in a row)', 'Lift score below the number this many sessions in a row → Behind.')}
    ${field('effortSlipPoints', 'Effort slip (points)', 'Last 3 sessions this far below your effort norm → slipping.')}
    <div class="field"><label for="r-gate">Effort gate for an overall CBE</label><select id="r-gate" class="input" data-rule="effortGate">${gates.map(([v, l]) => `<option value="${v}" ${Math.abs(S.effortGate - v) < 1e-6 ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="btn-row"><button class="btn primary big" data-act="rules-save">Save</button></div>
    <button class="link" data-act="rules-reset">Reset to defaults</button>`;
}
// ---------------------------------------------------------------- desk hub (optional)
const hubConfigured = () => !!(db.settings && db.settings.hubUrl && db.settings.hubKey);
function hubPage() {
  const has = (k) => !!(db.settings && db.settings[k]);
  // Saved values are never written back into the page: the URL holds a secret path and the key is a credential.
  const field = (k, label, type, ph) => `<div class="field"><label for="hub-${k}">${label}</label>
    ${has(k) ? `<div class="toggle-row"><span>Saved ✓</span><button class="btn sm" data-act="hub-clear" data-k="${k}">Clear</button></div>` : ''}
    <input id="hub-${k}" class="input" type="${type}" autocomplete="off" autocapitalize="off" spellcheck="false" data-hub="${k}" placeholder="${has(k) ? 'Paste to replace' : ph}"></div>`;
  return `${backBtn()}<h1>Desk hub</h1>
    <p class="hint">Optional. Sends your next day's targets and a one-line result for each saved session to your own desk hub. Only lift names, set targets, dates, and counts are sent: never bodyweight, notes, effort answers, or context tags. Leave blank to keep it off.</p>
    <div class="card">${field('hubUrl', 'Hub URL', 'url', 'https://…/')}${field('hubKey', 'App key', 'password', 'key')}
      <div class="btn-row"><button class="btn primary" data-act="hub-save">Save</button></div>
      <p class="hint small" id="hub-status">${hubConfigured() ? 'Status: checking…' : 'Status: off'}</p>
      <p class="hint small">Stored only on this device. Backups never include the URL or key, so set them again after a restore on a new phone.</p></div>`;
}
async function showHubStatus() {
  const el = document.getElementById('hub-status');
  if (!el || !hubConfigured()) return;
  const s = await deskCall('status', db.settings);
  if (!s) { el.textContent = 'Status: on'; return; }
  const t = s.lastTry;
  const when = t ? new Date(t.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  let msg = 'Status: on, nothing sent yet';
  if (t && t.ok) msg = `Status: on · last sent ${when}`;
  else if (t && t.code === 0) msg = `Status: on · offline at ${when}, will retry`;
  else if (t && (t.code === 404 || t.code === 401 || t.code === 403)) msg = `Status: not accepted (${t.code}). Check the URL and key.`;
  else if (t) msg = `Status: on · hub answered ${t.code} at ${when}`;
  if (s.pending) msg += ` · ${plural(s.pending, 'session')} waiting`;
  el.textContent = msg;
}
function aboutPage() {
  return `${backBtn()}<h1>How CBE works</h1>
    <div class="card"><p><b>Every session:</b> each lift's target is one small step past your best at your current weight. Hit it and your best moves up. Miss and your best holds, so the target repeats. Miss two sessions in a row and the sets you missed go 5 to 10% lighter by themselves (at least one real step), until you hit that. Two more misses lower it again. "Keep" on the lift undoes it.</p>
    <p><b>How far down:</b> the first time at a weight, never below a lighter one you just did for all the reps, on that set or a later one. If you miss twice there again, it's the normal 5 to 10%. Where the next weight down is more than 10% lighter, the reps go down first. With nothing lighter to go to, you're asked for the reps you did. Hit that three times, or beat it once, and it asks for one more rep. A set you didn't try is never lowered.</p>
    <p><b>Sets:</b> every working set keeps its own weight, so a heavier first set never pulls the others up. Warm-ups don't score, unless one is done at your working weight and reps: then it counts as a working set. Drop sets are logged, never scored.</p>
    <p><b>Weight before reps:</b> once your reps show you can already handle the next real weight (with a rep to spare), the target moves the weight instead of asking for more reps. The top of the rep range is the latest it waits. A jump of more than 10% waits longer: until your reps show you can do 6 there, or 5 reps past the top. Targets only use weights your equipment has (Settings → Weight stacks).</p>
    <p><b>Form gate:</b> answer No to "clean reps, full range of motion" and the session still scores, but no best moves up, no target counts and no career best is recorded. Reps only count toward progress when they're good reps.</p>
    <p><b>Lift score</b> = average Epley estimate (load × (1 + reps/30)) across your working sets. A skipped set counts as 0.</p>
    <p><b>Your number</b> = the mean of your last ${A.settings.numberWindow} lift scores. <b>Session rating</b> = 1000 × average(lift score ÷ number). 1000 is a normal day.</p>
    <p><b>Behind</b> = below your number ${A.settings.behindAfter} sessions in a row. <b>Effort</b> = your three yes/no checks; it's the early signal.</p>
    <p><b>Season (${A.settings.seasonWeeks} weeks):</b> a lift earns a CBE when its season average is at least 1% above its best before. Overall CBE also needs your effort average to reach the gate.</p>
    <p class="hint small">Context tags explain the data. They never excuse it: everything still counts.</p></div>
    <div class="card"><p class="hint" style="margin:0">Version: <b id="ver">…</b></p>
      <div class="btn-row"><a class="btn" href="tests.html">Run self-tests</a></div></div>`;
}

// ================================================================ BACKUP
async function exportBackup() {
  const data = { app: 'cbe-tracker', schema: 1, exportedAt: new Date().toISOString(), settings: redactHub(db.settings), routine: db.routine, events: db.events, meta: db.meta, draft: db.draft, sessions: db.sessions };
  const json = JSON.stringify(data, null, 1);
  const name = `cbe-backup-${todayStr()}.json`;
  let shared = false;
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iphone|ipad|ipod|android/i.test(navigator.userAgent)) {
      await navigator.share({ files: [file], title: 'CBE backup' });
      shared = true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') { toast('Export cancelled'); return; }
  }
  if (!shared) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  db.meta.lastExportAt = todayStr();
  await saveKV('meta');
  toast(`Backup exported: ${name}`, { plain: true });
  render();
}
/** Settings without the hub URL (secret path) and key. Local copy so export works even if desk.js didn't load. */
function redactHub(settings) { const out = { ...(settings || {}) }; delete out.hubUrl; delete out.hubKey; return out; }
/** What a restore would take away, in one or two sentences. */
function goingText(g, sets) {
  const less = [[g.sessions.less, 'session'], [g.lifts.less, 'lift'], [g.events.less, 'plan change']], other = [[g.sessions.other, 'session'], [g.lifts.other, 'lift'], [g.events.other, 'plan change']];
  const list = (a) => { const x = a.filter(([n]) => n).map(([n, w]) => plural(n, w)); return x.length > 1 ? `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}` : x[0] || ''; };
  const goes = list(less), changes = list(other);
  return [goes ? `Not in the file, so deleted here: ${goes}.` : 'Nothing you have now would be deleted.', changes ? `Changed to the file's version: ${changes}.` : '', sets ? `The workout in progress loses ${plural(sets, 'done set')}.` : ''].filter(Boolean).join(' ');
}
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('That file isn\'t valid JSON.', { plain: true }); return; }
  const c = checkBackup(data);
  if (!c.ok) { toast(`Nothing was changed. ${c.error}`, { ms: 9000, plain: true }); return; }
  const when = data.exportedAt && !Number.isNaN(Date.parse(data.exportedAt)) ? new Date(data.exportedAt).toLocaleString() : 'that file';
  // Counted on what is really saved, and counted again after your answer in case another tab or a sync added something.
  const count = async () => {
    await inLine(() => {}); const now = await store.loadAll(), d = now.draft, g = wouldGo(now, data);
    const f = data.draft && d && data.draft.id === d.id ? data.draft.lifts : {};      // the same workout in the file: only what it lacks counts
    const sets = d ? Object.entries(d.lifts || {}).reduce((n, [id, l]) => n + ['work', 'ramp', 'drop'].reduce((m, k) => m + (l[k] || []).filter((s, i) => s.done && !equal(s, f[id] && f[id][k] && f[id][k][i])).length, 0), 0) : 0;
    return { g, sets, now };
  };
  let seen = await count();
  for (;;) {
    const n = seen.g.sessions.less;
    const yes = await confirmSheet('Replace all data?', `This replaces everything on this device with the backup from ${when}: ${plural(data.sessions.length, 'session')}, ${plural(Object.keys(data.routine.lifts).length, 'lift')} and ${plural(data.events.length, 'plan change')}. ${goingText(seen.g, seen.sets)}${signedIn() ? ' You are asked about your account after this.' : ''}`, n ? `Replace, delete ${plural(n, 'session')}` : 'Replace', true);
    if (!yes) return;
    const again = await count();
    if (equal(again.g, seen.g) && again.sets === seen.sets) break;
    seen = again;
  }
  // The hub link belongs to this device: keep it, and never take one from a file.
  const settings = { ...redactHub(data.settings || {}) };
  if (db.settings && db.settings.hubUrl) settings.hubUrl = db.settings.hubUrl;
  if (db.settings && db.settings.hubKey) settings.hubKey = db.settings.hubKey;
  clearTimeout(draftTimer); clearTimeout(setupTimer);
  try {
    await inLine(async () => {
      await store.replaceAll({ settings, routine: data.routine, events: data.events, meta: data.meta, draft: data.draft || null, sessions: data.sessions }, { keep: ['hub'] });
      await loadState();
    });
  } catch (err) { toast(`Nothing was changed. The backup could not be stored: ${err.message || err}`, { ms: 9000, plain: true }); return; }
  ui.setup = null; ui.form = null; ui.open = {};
  recompute();
  ui.tab = 'today'; ui.set = { page: null };
  render();
  toast('Backup restored.');
}

// ================================================================ ACTIONS
const ACT = {
  tab(el) { ui.form = null; ui.tab = el.dataset.tab; if (ui.tab !== 'history') ui.hist.liftId = null; if (ui.tab === 'settings') ui.set = { page: null }; render(); window.scrollTo(0, 0); },
  'close-sheet'() {
    if (ui.sheet === 'review') markReviewed(false);
    closeSheet(); render(); launchChecks({ review: false });
  },
  'confirm-yes'() { settleConfirm(true); },
  'share-card'() { shareCard(); },
  'name-edit'() { openSheet(nameSheet(), 'name'); },
  async 'name-save'() {
    const v = ($('[data-name-in]') || {}).value || '';
    db.settings.name = v.replace(/\s+/g, ' ').trim().slice(0, 28);
    await saveKV('settings'); closeSheet(); render(); toast(db.settings.name ? 'Name saved.' : 'Name cleared.');
  },
  'confirm-no'() { settleConfirm(false); },
  // setup
  'setup-step'(el) {
    const step = +el.dataset.step;
    if (step === 2 && !ui.setup.template) { toast('Pick a split first'); return; }
    if (step === 3 && !db.routine.days.some((d) => d.liftIds.length)) { toast('Add at least one lift'); return; }
    if (step === 4) { const errs = validateSetup(); if (errs.length) { showSetupErrors(errs); return; } }
    ui.setup.step = step; saveSetupSoon(); render(); window.scrollTo(0, 0);
  },
  async 'setup-template'(el) {
    const id = el.dataset.id;
    if (ui.setup.template === id) return;
    db.routine = routineFromTemplate(id);
    ui.setup.template = id;
    initSetup(); await saveKV('routine'); saveSetupSoon(); render();
  },
  async 'su-lift-remove'(el) {
    const d = dayById(el.dataset.day); d.liftIds = d.liftIds.filter((x) => x !== el.dataset.id);
    if (!db.routine.days.some((x) => x.liftIds.includes(el.dataset.id))) delete db.routine.lifts[el.dataset.id];
    initSetup(); await saveKV('routine'); saveSetupSoon(); render();
  },
  async 'su-lift-add'(el) {
    const box = el.closest('[data-add-day]');
    const val = (k) => box.querySelector(`[data-na="${k}"]`).value;
    const name = val('name').replace(/\s+/g, ' ').trim().slice(0, 40);
    const sets = parseInt(val('sets'), 10), reps = parseInt(val('reps'), 10);
    if (!name) { toast('Name the lift first'); box.querySelector('[data-na="name"]').focus(); return; }
    if (!(sets >= 1 && sets <= 10) || !(reps >= 1 && reps <= 50)) { toast('Sets 1–10, reps 1–50'); return; }
    const id = liftIdFor(name, db.routine.lifts);
    db.routine.lifts[id] = makeLift(id, name, L.EQUIPMENT.includes(val('eq')) ? val('eq') : 'dumbbell', sets, reps);
    dayById(el.dataset.day).liftIds.push(id);
    initSetup(); await saveKV('routine'); saveSetupSoon(); render();
    const nb = document.querySelector(`[data-add-day="${CSS.escape(el.dataset.day)}"] [data-na="name"]`); if (nb) nb.focus();
  },
  async 'su-day-add'() {
    const id = liftIdFor(`day-${db.routine.days.length + 1}`, Object.fromEntries(db.routine.days.map((d) => [d.id, 1])));
    db.routine.days.push({ id, name: `Day ${db.routine.days.length + 1}`, liftIds: [] });
    await saveKV('routine'); render();
  },
  async 'su-day-remove'(el) {
    if (db.routine.days.length <= 1) return;
    const d = dayById(el.dataset.id);
    db.routine.days = db.routine.days.filter((x) => x.id !== d.id);
    d.liftIds.forEach((id) => { if (!db.routine.days.some((x) => x.liftIds.includes(id))) delete db.routine.lifts[id]; });
    initSetup(); await saveKV('routine'); saveSetupSoon(); render();
  },
  'setup-focus'(el) { toggleIn(ui.setup.focus, el.dataset.id, 5); saveSetupSoon(); render(); },
  'setup-finish'() { const errs = validateSetup(); if (errs.length) { ui.setup.step = 3; render(); showSetupErrors(errs); return; } finishSetup(); },
  // today
  async 'switch-day'(el) {
    const id = el.dataset.id;
    if (db.draft && id === db.draft.dayId) return;
    if (draftHasDone() && !(await confirmSheet('Switch day?', 'Sets you marked done in this session will be cleared.', 'Switch'))) return;
    db.draft = newDraft(id); ui.open = {}; await saveDraftNow(); render(); window.scrollTo(0, 0);
  },
  async 'discard-draft'() {
    if (!(await confirmSheet('Discard this session?', 'Everything logged in it will be cleared.', 'Discard', true))) return;
    db.draft = null; await saveDraftNow(); render();
  },
  step(el) {
    const c = rowCtx(el);
    syncRow(c.row, c.s);
    const d = +el.dataset.d;
    if (el.dataset.f === 'w') { const nw = L.stepWeight(num(c.s.w) ?? 0, lift(c.id), A.settings, d); if (nw !== null) c.s.w = Math.max(0, nw); }
    else c.s.r = Math.max(c.s.done ? 1 : 0, (num(c.s.r) ?? 0) + d);
    db.draft.auto = false;
    saveDraftNow(); rerenderCard(c.id); patchHero();
  },
  'toggle-done'(el) {
    const c = rowCtx(el);
    syncRow(c.row, c.s);
    const wasComplete = liftComplete(c.id);
    if (!c.s.done) {
      if (num(c.s.w) === null || !(num(c.s.r) > 0)) { toast('Enter weight and reps first'); return; }
      if (!draftHasDone()) { db.draft.date = todayStr(); db.draft.startedAt = Date.now(); } // the workout starts with its first set
      c.s.done = true;
      if (navigator.vibrate) navigator.vibrate(12);
      if (c.kind === 'work' || c.kind === 'ramp') startRest();
      if (c.kind === 'work') {
        const P = A.perLift[c.id];
        const scored = scoredSets(c.dl), res = L.chSession(P.ch, scored);
        const ev = res.events.find((e) => e.set === c.i + scored.length - c.dl.work.length);
        if (ev) {
          celebrate(c.id, c.i, ev.type === 'heaviest');
          // Clank's band on the card says it for a new heaviest; the toast steps in when the lift folds away
          if (ev.type !== 'heaviest' || liftComplete(c.id)) toast(ev.type === 'heaviest' ? `🏆 Career best. ${fw(ev.w)} × ${ev.r}: the heaviest you've ever moved it.` : `🏆 Career best. ${ev.total} reps at ${fw(ev.w)}: more than ever.`, { gold: true });
        }
      }
    } else c.s.done = false;
    const nowComplete = liftComplete(c.id);
    if (c.kind === 'work' && !wasComplete && nowComplete) {
      // the lift is finished: fold it, mark the moment, and bring the next lift up
      ui.open = ui.open || {}; delete ui.open[c.id];
      ui.justDone = c.id;
      if (navigator.vibrate && liftHit(c.id)) navigator.vibrate([12, 40, 12, 40, 24]);
    }
    saveDraftNow(); rerenderCard(c.id); patchHero();
    if (c.kind === 'work' && c.s.done) setTimeout(() => goNext(c.id, nowComplete && !wasComplete), 60);
    setTimeout(() => { if (ui.justDone === c.id) ui.justDone = null; }, 1500);
  },
  expand(el) { ui.open = ui.open || {}; ui.open[el.dataset.id] = true; rerenderCard(el.dataset.id); },
  collapse(el) { if (ui.open) delete ui.open[el.dataset.id]; rerenderCard(el.dataset.id); },
  'rest-adj'(el) {
    const r = db.draft && db.draft.rest; if (!r) return;
    const d = +el.dataset.d * 1000;
    r.end = Math.max(Date.now() + 1000, r.end + d); r.total = Math.max(1000, r.total + d);
    saveDraftSoon(); paintRest();
  },
  'rest-skip'() { stopRest(); },
  async 'rest-sound'() { db.settings.restSound = !restSound(); await saveKV('settings'); render(); },
  'add-set'(el) { const dl = db.draft.lifts[el.dataset.id]; const last = dl.work[dl.work.length - 1] || { w: 0, r: 10 }; dl.work.push({ w: last.w, r: last.r, done: false }); saveDraftNow(); rerenderCard(el.dataset.id); },
  'remove-set'(el) { const dl = db.draft.lifts[el.dataset.id]; if (dl.work.length > dl.prescribed) dl.work.pop(); saveDraftNow(); rerenderCard(el.dataset.id); },
  skip(el) { const dl = db.draft.lifts[el.dataset.id]; dl.skipped = !dl.skipped; db.draft.auto = false; saveDraftNow(); rerenderCard(el.dataset.id); patchHero(); },
  async hold(el) {
    const id = el.dataset.id, lf = lift(id), dl = db.draft.lifts[id];
    if (!lf.hold) { lf.hold = { sets: deep(dl.target), since: todayStr() }; dl.held = true; toast('Held: this target repeats and misses don\'t count.'); }
    else {
      lf.hold = null; dl.held = false;
      await saveKV('routine'); recompute();
      const P = A.perLift[id];
      dl.target = deep(P.target.sets); dl.kind = P.target.kind;
      if (!workDone(dl)) dl.work = dl.target.map((s) => ({ w: s.w, r: s.r, done: false }));
      toast('Hold off. Progression resumes from your best.');
    }
    await saveKV('routine'); recompute(); saveDraftNow(); rerenderCard(id);
  },
  async 'sb-accept'(el) {
    const id = el.dataset.id, P = A.perLift[id];
    if (!P || !P.suggestion) return;
    db.events.push({ id: uid(), type: 'stepback', liftId: id, ts: Date.now(), date: todayStr(), sets: deep(P.suggestion.sets) });
    await saveKV('events'); recompute();
    if (db.draft && db.draft.lifts[id]) { syncDraft(); saveDraftNow(); }
    toast(`Stepped back. ${liftName(id)} target: ${fs(A.perLift[id].target.sets)}`);
    refreshCurrent();
  },
  async 'sb-dismiss'(el) {
    const id = el.dataset.id, was = A.perLift[id] && A.perLift[id].backoff;
    db.events.push({ id: uid(), type: 'dismiss', liftId: id, ts: Date.now(), date: todayStr() });
    await saveKV('events'); recompute();
    if (db.draft && db.draft.lifts[id]) { syncDraft(); saveDraftNow(); }
    toast(was ? `Kept. ${liftName(id)} target: ${fs(A.perLift[id].target.sets)}` : 'Dismissed. Two more misses and it backs off by itself.'); refreshCurrent();
  },
  finish() {
    if (!draftHasDone() || !Object.values(db.draft.lifts).some((dl) => !dl.skipped && workDone(dl))) { toast('Mark at least one working set done first'); return; }
    const hole = Object.entries(db.draft.lifts).find(([, dl]) => ['work', 'ramp', 'drop'].some((k) => dl[k].some((x) => x.done && (num(x.w) === null || !(num(x.r) > 0)))));
    if (hole) { ui.open = { ...(ui.open || {}), [hole[0]]: true }; render(); const el = document.getElementById(`card-${hole[0]}`); if (el) el.scrollIntoView({ block: 'center' }); toast(`${draftName(hole[0])}: a ticked set has no weight or reps. Fill it in, or untick it.`, { ms: 6000 }); return; }
    const all = everyTargetHit();
    ui.fin = { clean: false, nearFailure: false, attempted: all, prefilled: all, tags: [], note: '' };
    openSheet(finishHTML(), 'finish');
  },
  'fin-check'(el) { ui.fin[el.dataset.k] = !ui.fin[el.dataset.k]; if (el.dataset.k === 'attempted') ui.fin.prefilled = false; reopenFinish(); },
  'fin-tag'(el) { toggleIn(ui.fin.tags, el.dataset.t, 99); reopenFinish(); },
  'save-session'() { saveSession(); },
  // report / history
  'open-report'(el) { openSheet(reportHTML(el.dataset.id, false), 'report'); },
  'edit-session'(el) { const s = db.sessions.find((x) => x.id === el.dataset.id); if (!s) return; ui.edit = deep(s); ui.editBase = deep(s); openSheet(editSessionHTML(), 'edit'); },
  async 'delete-session'(el) {
    if (!(await confirmSheet('Delete this session?', 'Its scores, misses, and flags are removed and everything after it recalculates.', 'Delete', true))) return;
    await inLine(() => store.deleteSession(el.dataset.id));
    deskCall('dropEvent', el.dataset.id);
    db.sessions = db.sessions.filter((s) => s.id !== el.dataset.id);
    recompute(); cloudCall('changed', true); closeSheet(); render(); toast('Session deleted.');
  },
  'es-check'(el) { const s = ui.edit; s.effort[el.dataset.k] = !s.effort[el.dataset.k]; reopenEdit(); },
  'es-tag'(el) { toggleIn(ui.edit.tags, el.dataset.t, 99); reopenEdit(); },
  'es-done'(el) { const e = ui.edit.lifts[+el.dataset.li]; const s = e.work[+el.dataset.i]; s.done = !s.done; reopenEdit(); },
  'es-status'(el) { const e = ui.edit.lifts[+el.dataset.li]; e.status = e.status === 'done' ? 'skipped' : 'done'; if (e.status === 'done' && !e.work.length) e.work = e.target.map((t) => ({ w: t.w, r: t.r, done: true })); reopenEdit(); },
  async 'es-save'() { await saveEditedSession(); },
  'hist-mode'(el) { ui.hist.mode = el.dataset.m; render(); },
  'open-lift'(el) { ui.hist.liftId = el.dataset.id; render(); window.scrollTo(0, 0); },
  'close-lift'() { ui.hist.liftId = null; render(); },
  'trend-month'(el) { const cur = ui.trendsMonth || L.monthKey(todayStr()); const next = L.addMonths(cur, +el.dataset.d); if (next <= L.monthKey(todayStr())) { ui.trendsMonth = next; render(); } },
  // seasons
  'open-season-end'(el) { ui.nextFocus = null; openSheet(seasonEndHTML(+el.dataset.i, el.dataset.ro === '1'), 'season'); },
  'next-focus'(el) { toggleIn(ui.nextFocus, el.dataset.id, 5); const sh = $('#sheet'); const top = sh.scrollTop; const i = +$('[data-act="season-confirm"]').dataset.i; openSheet(seasonEndHTML(i), 'season'); sh.scrollTop = top; },
  async 'season-confirm'(el) {
    const i = +el.dataset.i;
    db.meta.focus = { ...(db.meta.focus || {}), [i + 1]: (ui.nextFocus || []).slice(0, 5) };
    db.meta.seasonsSeen = [...new Set([...(db.meta.seasonsSeen || []), ...A.seasons.map((s, j) => j).filter((j) => j <= i)])];
    ui.nextFocus = null;
    await saveKV('meta'); recompute(); closeSheet(); render(); launchChecks();
  },
  // review
  'mark-reviewed'() { markReviewed(true); },
  'go-editor'() { closeSheet(); ui.tab = 'settings'; ui.set = { page: 'days' }; render(); window.scrollTo(0, 0); },
  // settings
  'set-page'(el) { ui.form = null; ui.set = { page: el.dataset.p || null, dayId: ui.set.dayId }; ui.focusSel = null; render(); window.scrollTo(0, 0); },
  'open-day'(el) { ui.set = { page: 'day', dayId: el.dataset.id }; render(); window.scrollTo(0, 0); },
  async 'day-move'(el) { moveIn(db.routine.days, db.routine.days.findIndex((d) => d.id === el.dataset.id), +el.dataset.d); await saveKV('routine'); recompute(); render(); },
  async 'add-day'() { const id = `day-${Math.random().toString(36).slice(2, 7)}`; db.routine.days.push({ id, name: `Day ${db.routine.days.length + 1}`, liftIds: [] }); await saveKV('routine'); recompute(); ui.set = { page: 'day', dayId: id }; render(); },
  async 'delete-day'(el) {
    if (!(await confirmSheet('Delete this day?', 'Its lifts stay in your history and can be added to another day.', 'Delete', true))) return;
    if (db.draft && db.draft.dayId === el.dataset.id) db.draft.dayName = draftDay().name;
    db.routine.days = db.routine.days.filter((d) => d.id !== el.dataset.id);
    if (db.draft && db.draft.dayId === el.dataset.id && !draftHasDone()) db.draft = null;
    await saveKV('routine'); await saveDraftNow(); recompute(); ui.set = { page: 'days' }; render();
  },
  async 'lift-move'(el) { const d = dayById(ui.set.dayId); moveIn(d.liftIds, d.liftIds.indexOf(el.dataset.id), +el.dataset.d); await saveKV('routine'); recompute(); render(); },
  async 'lift-remove'(el) { const d = dayById(ui.set.dayId); d.liftIds = d.liftIds.filter((x) => x !== el.dataset.id); await saveKV('routine'); recompute(); render(); toast('Removed from this day. History kept.'); },
  'new-lift'(el) { openLiftForm(null, el.dataset.day); render(); window.scrollTo(0, 0); },
  'edit-lift'(el) { const back = ui.tab === 'history' ? null : ui.set.page; openLiftForm(el.dataset.id, ui.set.dayId); ui.set.back = back === 'day' ? 'day' : back || 'lifts'; render(); window.scrollTo(0, 0); },
  'ef-toggle'(el) { ui.form[el.dataset.k] = !ui.form[el.dataset.k]; render(); },
  'ef-sets'(el) { const f = ui.form; const n = Math.max(1, Math.min(10, f.work.length + +el.dataset.d)); while (f.work.length < n) f.work.push({ ...f.work[f.work.length - 1] }); f.work.length = n; f.sets = n; render(); },
  'ef-ramp'(el) { const f = ui.form; const n = Math.max(0, Math.min(6, f.ramp.length + +el.dataset.d)); while (f.ramp.length < n) f.ramp.push({ w: '', r: 10 }); f.ramp.length = n; render(); },
  'ef-save'() { saveLiftForm(); },
  async 'ef-archive'() {
    const id = ui.form.id;
    if (!(await confirmSheet('Archive this lift?', 'It leaves every day. History, seasons, and trends keep it.', 'Archive', true))) return;
    lift(id).archived = true; db.routine.days.forEach((d) => { d.liftIds = d.liftIds.filter((x) => x !== id); });
    if (db.draft && db.draft.lifts[id] && !liftStarted(db.draft.lifts[id])) delete db.draft.lifts[id];
    await saveKV('routine'); await saveDraftNow(); recompute(); ui.form = null; ui.set = { page: 'lifts' }; render(); toast('Archived.');
  },
  async 'ef-unarchive'() { lift(ui.form.id).archived = false; ui.form.archived = false; await saveKV('routine'); recompute(); render(); toast('Unarchived. Add it to a day in Days & rotation.'); },
  async 'plate-toggle'(el) {
    const p = Number(el.dataset.p);
    const cur = myPlates().slice();
    const i = cur.indexOf(p);
    if (i >= 0) { if (cur.length === 1) { toast('Keep at least one plate size'); return; } cur.splice(i, 1); } else cur.push(p);
    db.settings.plates = cur.sort((a, b) => b - a);
    await saveKV('settings'); render();
  },
  'focus-toggle'(el) { toggleIn(ui.focusSel, el.dataset.id, 5); render(); },
  async 'focus-save'() { db.meta.focus = { ...(db.meta.focus || {}), [seasonIdx()]: ui.focusSel.slice(0, 5) }; ui.focusSel = null; await saveKV('meta'); recompute(); ui.set = { page: null }; render(); toast('Focus lifts saved.'); },
  async 'rules-save'() {
    const vals = {};
    document.querySelectorAll('[data-rule]').forEach((inp) => { vals[inp.dataset.rule] = num(inp.value); });
    const okInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!okInt(vals.seasonWeeks, 1, 52)) return toast('Season length: 1–52 weeks');
    if (!okInt(vals.numberWindow, 1, 50)) return toast('Number window: 1–50 sessions');
    if (!okInt(vals.behindAfter, 1, 20)) return toast('Behind after: 1–20 sessions');
    if (!(vals.effortSlipPoints > 0 && vals.effortSlipPoints <= 100)) return toast('Effort slip: 1–100 points');
    Object.assign(db.settings, vals);
    await saveKV('settings'); recompute(); ui.set = { page: null }; render(); toast('Rules saved.');
  },
  async 'rules-reset'() { ['seasonWeeks', 'numberWindow', 'behindAfter', 'effortSlipPoints', 'effortGate'].forEach((k) => { db.settings[k] = L.DEFAULT_SETTINGS[k]; }); await saveKV('settings'); recompute(); render(); toast('Defaults restored.'); },
  async 'hub-save'() {
    const urlIn = $('[data-hub="hubUrl"]'), keyIn = $('[data-hub="hubKey"]');
    const rawUrl = urlIn ? urlIn.value.trim() : '', rawKey = keyIn ? keyIn.value.trim() : '';
    if (rawUrl) {
      const u = desk && desk.cleanHubUrl ? desk.cleanHubUrl(rawUrl) : (/^https:\/\/\S+$/i.test(rawUrl) ? (rawUrl.endsWith('/') ? rawUrl : `${rawUrl}/`) : '');
      if (!u) { toast('The hub URL must start with https://'); return; }
      db.settings.hubUrl = u;
    }
    if (rawKey) db.settings.hubKey = rawKey;
    await saveKV('settings'); recompute(); render(); setTimeout(showHubStatus, 0);
    toast(hubConfigured() ? 'Hub link on.' : 'Saved. The hub link stays off until both fields are set.');
  },
  async 'hub-clear'(el) {
    delete db.settings[el.dataset.k];
    await saveKV('settings'); recompute(); render();
    toast(el.dataset.k === 'hubUrl' ? 'Hub URL cleared. Hub link off.' : 'App key cleared. Hub link off.');
  },
  account() { if (cloud) cloudCall('openSheet'); else toast('Sign-in didn\'t load. Check your connection and reopen the app.'); },
  export() { exportBackup(); },
  import() { $('#import-file').click(); },
  async persist() { db.meta.persist = await store.requestPersist(); await saveKV('meta'); render(); toast(db.meta.persist === 'persistent' ? 'Storage is now persistent.' : 'The browser kept best-effort storage. Install to the home screen and back up regularly.'); },
  async erase() {
    if (!(await confirmSheet('Erase everything?', `All sessions, settings, and your routine numbers on this device will be deleted. ${signedIn() ? 'You are signed out first, and your account keeps its copy.' : 'Export a backup first if you might want them.'}`, 'Erase', true))) return;
    if (!(await confirmSheet('Are you sure?', signedIn() ? 'You can sign in again to get your history back.' : 'This cannot be undone.', 'Erase all data', true))) return;
    await cloudCall('unlink');
    db.draft = null; clearTimeout(draftTimer);
    await inLine(() => store.replaceAll({}));
    location.reload();
  },
};
function toggleIn(arr, v, max) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else if (arr.length < max) arr.push(v); else toast(`Up to ${max}`); }
function moveIn(arr, i, d) { const j = i + d; if (i < 0 || j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; }
function reopenFinish() { const sh = $('#sheet'); const top = sh.scrollTop; const note = $('[data-fin-note]'); if (note) ui.fin.note = note.value; openSheet(finishHTML(), 'finish'); sh.scrollTop = top; }
function refreshCurrent() { if (ui.sheet === 'review') { const sh = $('#sheet'); const top = sh.scrollTop; openSheet(reviewHTML(true), 'review'); sh.scrollTop = top; } render(); }
async function markReviewed(close) {
  db.meta.lastReviewAt = todayStr(); await saveKV('meta');
  if (close) { if (ui.sheet === 'review') closeSheet(); if (ui.tab === 'review') ui.tab = 'today'; render(); toast('Review done. Next one in 2 weeks.'); }
}

// ---------------------------------------------------------------- edit a past session
/** What you typed is already in ui.edit (onInput), so drawing the form again loses nothing. */
function reopenEdit() { const sh = $('#sheet'), top = sh.scrollTop; openSheet(editSessionHTML(), 'edit'); sh.scrollTop = top; }
function editSessionHTML() {
  const s = ui.edit;
  const lifts = s.lifts.map((e, li) => `<div class="card tight"><div class="lift-h"><div class="lift-title">${esc(liftName(e.liftId))}</div>
      <button class="btn sm" data-act="es-status" data-li="${li}">${e.status === 'done' ? 'Mark skipped' : 'Mark done'}</button></div>
      <div class="lift-meta">Target was ${esc(fs(e.target))}${e.held ? ' (held)' : ''}</div>
      ${e.status === 'done' ? e.work.map((w, i) => `<div class="su-row" style="display:flex;gap:6px;align-items:center;margin-top:6px"><span class="muted small" style="width:40px">Set ${i + 1}</span>
        <input class="input small" inputmode="decimal" data-es="${li}" data-i="${i}" data-k="w" value="${esc(w.w ?? '')}" aria-label="Weight"> ×
        <input class="input small" inputmode="numeric" data-es="${li}" data-i="${i}" data-k="r" value="${esc(w.r ?? '')}" aria-label="Reps">
        <button class="btn sm ${w.done ? 'primary' : ''}" data-act="es-done" data-li="${li}" data-i="${i}" aria-pressed="${!!w.done}">${w.done ? '✓ done' : 'not done'}</button></div>`).join('') : '<p class="hint small">Skipped</p>'}</div>`).join('');
  const chk = (k, t) => `<button class="check ${s.effort[k] ? 'on' : ''}" data-act="es-check" data-k="${k}"><span class="box">✓</span><span>${t}</span><span class="yn">${s.effort[k] ? 'Yes' : 'No'}</span></button>`;
  return `<div class="sheet-h"><h2>Edit session</h2><button class="btn sm" data-act="close-sheet">Cancel</button></div>
    <div class="field"><label for="es-date">Date</label><input id="es-date" class="input" type="date" data-es-date value="${esc(s.date)}"></div>
    ${lifts}
    <h3>Effort</h3>${chk('clean', 'Clean reps, full ROM')}${chk('nearFailure', 'Last set within 2 reps of failure')}${chk('attempted', 'Attempted every target')}
    <h3>Context</h3><div class="chips">${L.TAGS.map((t) => `<button class="chip ${s.tags.includes(t) ? 'on' : ''}" data-act="es-tag" data-t="${t}">${esc(L.TAG_LABEL[t])}</button>`).join('')}</div>
    <div class="field"><textarea class="input" data-es-note aria-label="Note">${esc(s.note || '')}</textarea></div>
    <button class="btn primary big" data-act="es-save">Save changes</button>`;
}
let savingEdit = false;
async function saveEditedSession() {
  if (savingEdit || !ui.edit) return;
  const s = deep(ui.edit);
  for (const e of s.lifts) {
    e.work = e.work.map((w) => ({ w: num(w.w), r: num(w.r), done: !!w.done }));
    const i = e.status === 'done' ? e.work.findIndex((w) => w.done && (w.w === null || !(w.r > 0))) : -1;
    if (i >= 0) { toast(`${liftName(e.liftId)}, set ${i + 1}: enter weight and reps, or tap "done" to untick it.`, { ms: 5000 }); return; }
    e.work = e.work.map((w) => ({ ...w, done: w.done && w.r > 0 && w.w !== null }));
    if (e.status === 'done' && !e.work.some((w) => w.done)) e.status = 'skipped';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) s.date = ui.editBase.date;
  s.note = String(s.note || '').trim();
  if (!s.note && !ui.editBase.note) s.note = ui.editBase.note;
  savingEdit = true;
  let saved, both = false;
  try { saved = await inLine(() => store.editSession(ui.editBase, s)); both = saved.clash; saved = saved.saved; }
  catch (err) { toast(`Not saved: ${err.message || err}. Your changes are still here.`, { ms: 6000, plain: true }); return; }
  finally { savingEdit = false; }
  keepSession(saved); recompute(); deskCall('refreshEvent', db, A, saved);
  closeSheet(); render(); toast(both ? 'Session updated. Another device had changed the same thing: yours was kept.' : equal(saved, s) ? 'Session updated. Everything after it recalculated.' : 'Session updated. A correction from another device was kept too.');
}

// ================================================================ input + change handlers
function onInput(e) {
  const t = e.target;
  if (t.matches('.set input.num')) {
    const c = rowCtx(t);
    setField(c.s, t.dataset.f, t.value); db.draft.auto = false;
    saveDraftSoon();
    return;
  }
  if (t.dataset.su) {
    const v = ui.setup.v[t.dataset.su];
    if (t.dataset.f === 'ramp') v.ramp[+t.dataset.i] = t.value; else v[t.dataset.f] = t.value;
    saveSetupSoon();
    return;
  }
  if (t.hasAttribute('data-su-bw')) { ui.setup.bw = t.value; saveSetupSoon(); return; }
  if (t.hasAttribute('data-su-name')) { ui.setup.name = t.value; saveSetupSoon(); return; }
  if (t.dataset.ef && ui.form) { ui.form[t.dataset.ef] = t.value; return; }
  if (t.dataset.fw !== undefined && ui.form) { ui.form.work[+t.dataset.fw][t.dataset.k] = t.value; return; }
  if (t.dataset.fr !== undefined && ui.form) { ui.form.ramp[+t.dataset.fr][t.dataset.k] = t.value; return; }
  if (t.hasAttribute('data-fin-note') && ui.fin) { ui.fin.note = t.value; return; }
  if (ui.edit && t.dataset.es !== undefined) { ui.edit.lifts[+t.dataset.es].work[+t.dataset.i][t.dataset.k] = t.value; return; }
  if (ui.edit && t.hasAttribute('data-es-note')) { ui.edit.note = t.value; return; }
  if (ui.edit && t.hasAttribute('data-es-date')) { ui.edit.date = t.value; return; }
}
async function onChange(e) {
  const t = e.target;
  if (t.matches('.set input.num')) { const c = rowCtx(t); if (c.s.done && num(t.value) !== c.s[t.dataset.f]) t.value = c.s[t.dataset.f] ?? ''; saveDraftNow(); patchCard(c.id); return; }
  if (t.id === 'import-file' && t.files && t.files[0]) { const f = t.files[0]; t.value = ''; importBackup(f); return; }
  if (t.dataset.ef === 'equipment' && ui.form) {
    const d = L.equipmentDefaults(t.value);
    Object.assign(ui.form, { equipment: t.value, repMin: d.repMin, repMax: d.repMax, increment: d.increment });
    render(); return;
  }
  if (t.dataset.setting === 'restSec') {
    const v = parseInt(t.value, 10);
    db.settings.restSec = REST_CHOICES.includes(v) ? v : 90;
    await saveKV('settings'); if (!db.settings.restSec) stopRest();
    toast(db.settings.restSec ? `Rest timer: ${clock(db.settings.restSec * 1000)}` : 'Rest timer off'); return;
  }
  if (t.dataset.setting === 'stack') {
    const eq = t.dataset.eq, v = t.value.trim();
    if (v && !L.parseStack(v)) { toast('Stack: list weights (5, 7.5, 10) or start+step (11+5.5).'); return; }
    db.settings.stacks = { ...(db.settings.stacks || {}), [eq]: v };
    await saveKV('settings'); recompute(); render();
    toast(v ? `${L.EQUIPMENT_LABEL[eq]} stack: ${L.parseStack(v).slice(0, 4).map(fw).join(', ')}…` : `${L.EQUIPMENT_LABEL[eq]} stack cleared`); return;
  }
  if (t.dataset.setting === 'barWeight') { const v = parseInt(t.value, 10); db.settings.barWeight = v > 0 ? v : 45; await saveKV('settings'); render(); toast(`Bar: ${db.settings.barWeight} lb`); return; }
  if (t.dataset.setting === 'bodyweight') {
    const v = num(t.value);
    db.settings.bodyweight = v !== null && v > 0 ? v : null;
    await saveKV('settings'); recompute(); toast('Bodyweight saved.'); return;
  }
  if (t.dataset.suDay) { const d = dayById(t.dataset.suDay); if (d) { d.name = t.value.replace(/\s+/g, ' ').trim().slice(0, 24) || d.name; await saveKV('routine'); } return; }
  if (t.dataset.dayname) { const d = dayById(t.dataset.dayname); d.name = t.value.trim() || d.name; await saveKV('routine'); recompute(); return; }
  if (t.dataset.addExisting && t.value) {
    const d = dayById(t.dataset.addExisting); const lf = lift(t.value);
    lf.archived = false; if (!d.liftIds.includes(lf.id)) d.liftIds.push(lf.id);
    await saveKV('routine'); recompute(); render(); toast(`${lf.name} added to ${d.name}.`); return;
  }
}

// ================================================================ launch checks, SW, boot
/** Launch sequence: unseen season results first, then the two-week review if it's due. */
function launchChecks({ review = true } = {}) {
  if (!db.meta.setupDone || ui.sheet) return;
  const i = unseenSeasonEnd();
  if (i >= 0) { ui.nextFocus = null; openSheet(seasonEndHTML(i), 'season'); return; }
  if (review && L.reviewDue(db.meta, A.firstDate, todayStr(), A.settings.reviewDays)) {
    openSheet(`<div class="sheet-h"><div><div class="eyebrow">Every two weeks</div><h2>Team review</h2></div><button class="btn sm" data-act="close-sheet">Close</button></div>${reviewHTML(true)}`, 'review');
  }
}
async function loadState() {
  const data = await store.loadAll();
  [...SHARED, 'draft'].forEach((k) => { known[k] = data[k] ? deep(data[k]) : null; });
  db.settings = data.settings || {};
  db.routine = data.routine || defaultRoutine();
  db.sessions = data.sessions || [];
  db.events = data.events || [];
  db.meta = data.meta || {};
  db.draft = data.draft || null;
  db.meta.focus = db.meta.focus || {};
  db.meta.seasons = db.meta.seasons || [];
  db.meta.seasonsSeen = db.meta.seasonsSeen || [];
  sortSessions();
  if (!data.routine) saveKV('routine');
}
// Service worker: listen first (before any await) so an update that activates early isn't missed.
let reloading = false;
const swState = { hadController: 'serviceWorker' in navigator && !!navigator.serviceWorker.controller, notified: false };
function onNewVersion() {
  if (!swState.hadController || reloading || swState.notified) return;
  const a = document.activeElement;
  if (handsFull() || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) { swState.waiting = true; return; } // after the edit, see lateUpdate()
  swState.waiting = false;
  if (performance.now() < 15000 && !draftHasDone() && db.meta && db.meta.setupDone) { reloading = true; location.reload(); return; }
  swState.notified = true;
  toast('A new version is ready.', { action: 'Reload', fn: () => location.reload(), sticky: true });
}
/** What came in during an edit, from another tab or a new version of the app: taken up once the edit is over. */
function lateUpdate() { if (redrawLater && !handsFull()) { redrawLater = false; redrawSoon(); } if (swState.waiting) onNewVersion(); }
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'sw-activated') onNewVersion(); });
  navigator.serviceWorker.addEventListener('controllerchange', onNewVersion);
  navigator.serviceWorker.startMessages();
}
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
async function showVersion() {
  const el = document.getElementById('ver');
  if (!el || !self.caches) return;
  try { const k = (await caches.keys()).find((x) => x.startsWith('cbe-')); el.textContent = k ? k.replace('cbe-', '') : 'not cached yet'; } catch { el.textContent = 'unknown'; }
}
async function boot() {
  try { await loadState(); }
  catch (err) {
    $('#main').innerHTML = `<div class="card"><h2>Storage unavailable</h2><p class="hint">${esc(err.message || err)}</p><p class="hint">Private browsing can block storage. Open the app normally or from your home screen.</p></div>`;
    return;
  }
  recompute();
  // home-screen shortcuts open a tab (manifest "shortcuts")
  try { const t = new URLSearchParams(location.search).get('tab'); if (t && ['today', 'history', 'career', 'review', 'settings'].includes(t)) ui.tab = t; } catch { /* ignore */ }
  render();
  if (db.draft && db.draft.rest) showRest();
  launchChecks();
  registerSW();
  startCloud();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve(fn(el, e)).catch((err) => toast(`Something went wrong: ${err.message || err}`));
  if (el.dataset.act === 'set-page' && el.dataset.p === 'about') setTimeout(showVersion, 0);
  if (el.dataset.act === 'set-page' && el.dataset.p === 'hub') setTimeout(showHubStatus, 0);
});
document.addEventListener('input', onInput);
document.addEventListener('change', (e) => { onChange(e).catch((err) => toast(`Something went wrong: ${err.message || err}`)); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input.num, .input')) { e.target.blur(); return; }
  const confirmOpen = !$('#confirm').hidden;
  if (e.key === 'Escape') {
    if (confirmOpen) { e.preventDefault(); settleConfirm(false); return; }
    if (ui.sheet) { e.preventDefault(); ACT['close-sheet'](); }
    return;
  }
  if (e.key === 'Tab' && (confirmOpen || ui.sheet)) {
    const box = confirmOpen ? $('#confirm') : $('#sheet');
    const f = [...box.querySelectorAll('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.chart-wrap')) return;
  document.querySelectorAll('.chart-wrap .tip').forEach((t) => { t.hidden = true; });
  document.querySelectorAll('.chart-wrap .cross').forEach((c) => c.setAttribute('visibility', 'hidden'));
});

// ================================================================ SWIPE BETWEEN TABS (v2.0.1)
// Same rules as Comp Kit swipe.js: a horizontal swipe = next / previous tab in tab-bar order. Never on inputs,
// the sheet, charts, the tab bar, sideways scrollers (day chips, tables) or the outer 24 px (iOS Back).
// 60 px, mostly horizontal (|dx| >= 2|dy|), within 800 ms, one finger. Your session draft stays saved.
let tabSw = null;
function tabSwipeIgnored(el) {
  if (el.closest('input, select, textarea, [contenteditable="true"], #sheet, .chart-wrap, #nav, [data-noswipe]')) return true;
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 1) { const ox = getComputedStyle(n).overflowX; if (ox === 'auto' || ox === 'scroll') return true; }
  }
  return false;
}
document.addEventListener('touchstart', (e) => {
  tabSw = null;
  if (ui.sheet || !e.touches || e.touches.length !== 1) return;
  const t = e.touches[0], el = e.target.nodeType === 1 ? e.target : e.target.parentElement;
  if (!el || t.clientX < 24 || t.clientX > innerWidth - 24 || tabSwipeIgnored(el)) return;
  tabSw = { x: t.clientX, y: t.clientY, at: Date.now() };
}, { passive: true });
document.addEventListener('touchend', (e) => {
  const s0 = tabSw; tabSw = null;
  const t = s0 && e.changedTouches && e.changedTouches[0];
  if (!t || ui.sheet) return;
  const dx = t.clientX - s0.x, dy = t.clientY - s0.y;
  if (Date.now() - s0.at > 800 || Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return;
  const tabs = [...document.querySelectorAll('#nav .tab')], i = tabs.findIndex((b) => b.classList.contains('on'));
  if (i < 0 || $('#nav').hidden) return;
  const next = tabs[i + (dx < 0 ? 1 : -1)];
  if (next) next.click();
}, { passive: true });

boot();
