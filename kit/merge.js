// Comp Kit record rules (v1.0), shared by store.js and sync.js. Pure functions plus the "not saved" notice.
//
// Saved data is seen as records ("log/abc" -> { ... }). Next to the data lives its history, one entry a record:
//   u  edit stamp (ms, or the app's own value)     h  hash of the value      d  1 = the account doesn't have it yet
//   x  1 = deleted, by an action                   o  hashes it had before   p  1 = the server refused it
//   a  1 = edited while signed in                  b  1 = made on top of a starting value before the account was seen: the account's wins
//   s  1 = this copy looks old, ask the account again
//   n  1 = a kind of record this app version doesn't know: keep it in the account, never touch it
// The one rule everything rests on: a record that is missing is a record to ask for again. Only x is a delete.

export const CORE = 'k2';                 // travels in app_ver, so a device can tell an old app's deletes from a new one's

export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
    .map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
}
export function hashText(str) {   // cyrb53
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export function hash(v) { return hashText(canonical(v)); }
// Postgres refuses lone surrogates, \u0000 and non-finite numbers inside JSON.
export function clean(v) {
  if (typeof v === 'string') return v.replace(/\u0000/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, function (m, p) { return (p || '') + '\ufffd'; });
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(function (k) { if (v[k] !== undefined) o[k] = clean(v[k]); }); return o; }
  return v;
}
export function sig(v) { return hash(clean(v)); }
export function clone(o) { return JSON.parse(JSON.stringify(o)); }

export function keyOf(r) { return r.store + '/' + r.id; }
export function split(k) { const i = k.indexOf('/'); return { store: k.slice(0, i), id: k.slice(i + 1) }; }
export function ownU(r) { return r && r.u != null && isFinite(r.u) ? Math.floor(r.u) : null; }
export function stamp(prev) { return Math.max(Date.now(), (Number(prev) || 0) + 1); }
export function index(recs) { const m = new Map(); (recs || []).forEach(function (r) { m.set(keyOf(r), r); }); return m; }

export function freshHist() {
  return { v: 2, epoch: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), uid: '', linked: false, cursor: null, recs: {} };
}
function before(m, h) {           // the last few values this record had, newest first
  const o = (m && m.o || []).filter(function (x) { return x !== h; });
  if (h) o.unshift(h);
  return o.slice(0, 40);
}
// One of your actions changed (or made) this record. prev = the value it had, when there is no history for it yet.
// starting = that value was only the app's starting value, so an edit to it says little about the rest of the record.
export function markEdit(hist, k, r, prev, signedIn, starting) {
  const m = hist.recs[k], h = sig(r.data);
  if (m && !m.x && !m.s && m.h === h) return null;
  const own = ownU(r), n = { u: own != null ? Math.max(own, m ? m.u + 1 : 0) : stamp(m && m.u), h: h, d: 1 };
  const o = before(m, m && m.h ? m.h : prev !== undefined ? sig(prev) : ''); if (o.length) n.o = o.filter(function (x) { return x !== h; });
  if (!hist.linked && (m ? m.b : starting)) n.b = 1; else if (signedIn) n.a = 1;
  return (hist.recs[k] = n);
}
// One of your actions deleted this record.
export function markDelete(hist, k, prev, signedIn) {
  const m = hist.recs[k];
  const n = { u: stamp(m && m.u), h: '', d: 1, x: 1 }, o = before(m, m && m.h ? m.h : prev !== undefined ? sig(prev) : '');
  if (o.length) n.o = o;
  if (signedIn) n.a = 1;
  return (hist.recs[k] = n);
}
// A value that came from somewhere else (the account): remember what it replaced.
export function took(hist, k, u, h, gone) {
  const m = hist.recs[k], n = { u: u, h: h }, o = before(m, m && m.h);
  if (gone) n.x = 1;
  if (o.length) n.o = o.filter(function (x) { return x !== h; });
  return (hist.recs[k] = n);
}
export function wasBefore(m, h) { return !!(m && m.o && m.o.indexOf(h) >= 0); }

// What a new version leaves where the old one kept its sync history. The old code pauses its sync when that history
// belongs to another account, so an old tab or an old offline copy can't push anything any more.
export const MOVED = JSON.stringify({ uid: 'moved-to-new-version', linked: false, cursor: null, recs: {} });
// The older version's sync history, once. Its waiting deletes can't be trusted (that was the fault), so none is taken
// over: those records are asked for again. What you deleted and it already sent stays deleted.
// Returns records to put under Removed lately.
export function oldHist(old, hist, data, toRecords) {
  const bin = []; let ask = false;
  if (!old || !old.recs) return bin;
  hist.uid = old.uid || ''; hist.linked = !!old.linked; hist.cursor = old.cursor || null;
  const now = index(toRecords(data));
  Object.keys(old.recs).forEach(function (k) {
    const o = old.recs[k], r = now.get(k), u = Number(o.u) || 0;
    if (o.x) { if (o.d) ask = true; else hist.recs[k] = { u: u, h: '', x: 1 }; if (r && !o.d) markEdit(hist, k, r); return; }
    if (!r) { ask = true; return; }
    const h = sig(r.data);
    if (o.h === h) { hist.recs[k] = { u: u, h: h }; if (o.d || o.p) hist.recs[k].d = 1; }
    else if (o.d) hist.recs[k] = { u: stamp(u), h: h, d: 1 };
    else { hist.recs[k] = { u: u, h: h, s: 1 }; ask = true; bin.push({ k: k, data: r.data, why: 'update' }); }  // likely an old tab's copy: the account's wins, this one is kept
  });
  if (ask) hist.cursor = null;
  return bin;
}

// Make data and history agree again. Never makes a delete. Returns what changed.
export function reconcile(data, hist, toRecords, appVer) {
  let edits = 0, ask = false;
  const now = index(toRecords(data));
  now.forEach(function (r, k) {
    const m = hist.recs[k];
    if (m && m.s) return;
    const h = sig(r.data);
    if (m && !m.x && m.h === h) { if (m.n) { delete m.n; edits++; } return; }
    if (m && !m.d && wasBefore(m, h)) { m.s = 1; ask = true; return; }     // an older value came back by itself: not an edit
    if (markEdit(hist, k, r)) edits++;
  });
  Object.keys(hist.recs).forEach(function (k) {
    const m = hist.recs[k];
    if (m.x || now.has(k)) return;
    if (m.n && hist.ver === appVer) return;
    delete hist.recs[k]; ask = true;                                      // lost here: the account sends it again
  });
  if (hist.ver !== appVer) { hist.ver = appVer; edits++; }
  if (ask) { hist.cursor = null; delete hist.q; }
  return edits || ask ? (ask ? 'ask' : 'edits') : '';
}

// ---- Removed lately: what sync took off this device, kept 30 days so it can be put back ----
function ls() { try { return window.localStorage; } catch (e) { return null; } }
const BIN_MAX = 5000, BIN_MS = 30 * 864e5;
export function binList(app) {
  try { return (JSON.parse(ls().getItem(app + ':bin') || '[]') || []).filter(function (x) { return x && x.k && Date.now() - x.at < BIN_MS; }); } catch (e) { return []; }
}
export function binAdd(app, items) {
  if (!items.length) return true;
  const at = Date.now(), list = items.map(function (x) { return Object.assign({ at: at }, x); }).concat(binList(app)).slice(0, BIN_MAX);
  try { ls().setItem(app + ':bin', JSON.stringify(list)); return true; } catch (e) { return false; }
}
export function binDrop(app, keys) {
  try { const l = binList(app).filter(function (x) { return !keys || keys.indexOf(x.k) < 0; }); if (l.length && keys) ls().setItem(app + ':bin', JSON.stringify(l)); else ls().removeItem(app + ':bin'); } catch (e) {}
}

// ---- "Not saved" ----
// One bar at the top of the page, from the moment a save fails until one works. toast() reads saveProblem(), so a
// "Filed" or "Saved" message that comes right after a failed save says the truth instead.
let trouble = null;
export const FULL = 'NOT SAVED. Storage on this device is full, so your last change was not kept.';
export const NOSTORE = 'NOT SAVED. This browser blocks storage, so nothing here is kept after you close it.';
export const OLDCOPY = 'This is an older copy of the app and your saved data is newer. Nothing is changed or saved here. Close it and open the app again while online.';
export const DAMAGED = 'The saved copy on this device was damaged. A copy of it is kept, and anything in your account comes back at the next sync.';
export function saveFailed(text, stay) { trouble = { text: text, at: Date.now(), stay: !!stay }; bar(); }
export function saveWorked() { if (trouble && !trouble.stay) { trouble = null; bar(); } }
export function saveProblem(within) { return trouble && (!within || Date.now() - trouble.at < within) ? trouble.text : ''; }
function bar() {
  if (typeof document === 'undefined' || !document.createElement || !document.body) { if (trouble && typeof document !== 'undefined' && document.addEventListener) document.addEventListener('DOMContentLoaded', function () { if (document.body) bar(); }, { once: true }); return; }
  let b = document.getElementById('save-problem');
  if (!trouble) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.id = 'save-problem'; b.setAttribute('role', 'alert');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#8c1010;color:#fff;font:600 15px/1.35 system-ui,sans-serif;padding:10px 14px;text-align:center';
    document.body.prepend(b);
  }
  b.textContent = trouble.text;
}
