// Comp Kit account card (v1.0): sign in with an email code, sync status, sign out.
// Uses kit classes only, so each app's theme.css styles it. Wording can be overridden per app (opts.words).
import { toast } from './backup.js';

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function ago(ms) {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

export function mountAccount(el, acct, sync, opts) {
  opts = opts || {};
  const W = Object.assign({
    title: 'Account & sync',
    off: 'Sync is off in this build.',
    demo: 'Demo mode never signs in or syncs.',
    pitch: 'Sign in to keep this app the same on your phone, the Echo and your computers. One sign-in covers every Comp app in this browser.',
    homeScreen: 'Installed to the Home Screen? It keeps its own storage, so sign in there once too.'
  }, opts.words || {});
  let step = 'email', email = '', busy = false, offerBackup = false;

  function statusLine(s) {
    if (s.saveProblem) return 'Not synced: this device could not save your last change.';
    if (s.state === 'syncing') return 'Syncing…';
    if (s.state === 'offline') return 'Offline' + (s.waiting ? ' · ' + s.waiting + ' change' + (s.waiting === 1 ? '' : 's') + ' waiting' : '');
    if (s.state === 'error') return 'Sync problem: ' + s.error + ' (retrying)';
    if (s.state === 'held') return 'Sync is off on this device since you reset it. Sync now brings your account back.' + (s.waiting ? ' ' + s.waiting + ' new here.' : '');
    if (s.state === 'blocked') return 'Not syncing: this is an older copy of the app.';
    let t = (s.setAside || s.waiting ? 'Last sync ' : 'Synced ') + ago(s.lastSyncAt);
    if (s.waiting) t += ' · ' + s.waiting + ' change' + (s.waiting === 1 ? '' : 's') + ' waiting';
    if (s.setAside) t += ' · ' + s.setAside + ' item' + (s.setAside === 1 ? '' : 's') + " couldn't sync";
    return t;
  }

  function render() {
    if (!acct.configured || !sync.enabled) {
      el.innerHTML = '<p class="small muted">' + esc(opts.demo ? W.demo : W.off) + '</p>';
      return;
    }
    const st = acct.state(), s = sync.status();
    if (st.signedIn && s.state === 'other-account') {
      el.innerHTML = '<p class="small">This device last synced with a different account. Its data stays here until you choose.</p>' +
        '<div class="row wrap gap"><button class="btn" data-a="adopt">Use ' + esc(st.email) + "'s data (replaces this device)</button>" +
        '<button class="btn ghost" data-a="out">Sign out</button></div>';
      return;
    }
    if (st.signedIn) {
      el.innerHTML = '<p class="small">Signed in as <b>' + esc(st.email) + '</b></p>' +
        '<p class="small muted" data-k="status">' + esc(statusLine(s)) + '</p>' +
        '<div class="row wrap gap"><button class="btn" data-a="now">Sync now</button><button class="btn ghost" data-a="out">Sign out</button></div>' +
        '<p class="small muted" data-k="gone"></p>' +
        '<p class="small muted">' + esc(W.homeScreen) + (sync.version ? ' Version ' + esc(sync.version) + '.' : '') + '</p>' +
        (opts.store && opts.store.swap && sync.clearAccount ? '<p class="small muted"><a href="#" data-a="clear">Delete this app\'s data from my account</a></p>' : '');
      paintGone(s);
      return;
    }
    if (step === 'code') {
      el.innerHTML = '<p class="small">Code sent to <b>' + esc(email) + '</b>. It can take a minute.</p>' +
        '<form class="row wrap gap" data-f="code"><label class="small">6-digit code <input data-k="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" style="width:8rem" required></label>' +
        '<button class="btn" type="submit"' + (busy ? ' disabled' : '') + '>Sign in</button>' +
        '<button class="btn ghost" type="button" data-a="back">Change email</button></form>' +
        (offerBackup ? '<p class="small muted">This device already has data. It merges into your account by item (the account wins where both have the same item). <a href="#" data-a="backup">Download a backup first</a>.</p>' : '') +
        '<p class="small muted" data-k="err"></p>';
      return;
    }
    el.innerHTML = '<p class="small muted">' + esc(W.pitch) + '</p>' +
      '<form class="row wrap gap" data-f="email"><label class="small">Email <input data-k="email" type="email" autocomplete="email" value="' + esc(email) + '" required style="min-width:14rem"></label>' +
      '<button class="btn" type="submit"' + (busy ? ' disabled' : '') + '>Send code</button></form>' +
      '<p class="small muted" data-k="err"></p>';
  }
  // Removed lately: what another device (or an import) took off this one. Quiet, unless an older app version did it.
  function paintGone(s) {
    const g = el.querySelector('[data-k=gone]'); if (!g || !sync.removed) return;
    const l = sync.removed(), text = l.length + '|' + s.oldDeletes; if (g.dataset.t === text) return; g.dataset.t = text;
    g.innerHTML = !l.length ? '' : (s.oldDeletes ? '<b>An older version of this app on another device removed ' + s.oldDeletes + ' item' + (s.oldDeletes === 1 ? '' : 's') + '.</b> Update it there too. ' : 'Removed or replaced here in the last 30 days: ' + l.length + '. ') + '<a href="#" data-a="restore">Put back what is missing</a> · <a href="#" data-a="kept">Save these copies as a file</a>';
  }
  function err(m) { const e = el.querySelector('[data-k=err]'); if (e) e.textContent = m; else toast(m, true); }

  el.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (busy) return;
    const f = e.target.getAttribute('data-f');
    busy = true;
    try {
      if (f === 'email') {
        email = el.querySelector('[data-k=email]').value.trim();
        await acct.sendCode(email);
        offerBackup = !!(opts.hasData && opts.hasData());
        step = 'code';
      } else if (f === 'code') {
        await acct.verify(email, el.querySelector('[data-k=code]').value);
        step = 'email'; toast('Signed in');
      }
    } catch (x) { busy = false; render(); err(x.message); return; }
    busy = false; render();
    const c = el.querySelector('[data-k=code]'); if (c) c.focus();
  });
  el.addEventListener('click', function (e) {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const act = a.getAttribute('data-a');
    if (act === 'back') { step = 'email'; render(); }
    else if (act === 'backup') { e.preventDefault(); if (opts.store) opts.store.download(); }
    else if (act === 'now') { sync.run('manual'); }
    else if (act === 'restore') { e.preventDefault(); sync.restore().then(function (n) { toast(n ? n + ' item' + (n === 1 ? '' : 's') + ' put back' : 'Nothing was missing. Older values are in the file next to this link.'); render(); }, function (x) { toast(x.message, true); }); }
    else if (act === 'kept') {
      e.preventDefault(); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(sync.removed(), null, 2)], { type: 'application/json' })); a.download = 'removed-lately.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }
    else if (act === 'clear') {
      e.preventDefault();
      sync.accountSize().then(function (n) {
        if (!confirm('Delete all ' + n + ' items this app has in your account? They go from your account and from EVERY device that is signed in. This is not the same as Reset. A backup downloads first.')) return;
        if (opts.store) opts.store.download();
        if (!confirm('Last check: delete ' + n + ' items from your account and every device?')) return;
        return sync.clearAccount().then(function () { toast('Your account is empty for this app'); });
      }).catch(function (x) { toast(x.message, true); });
    }
    else if (act === 'out') {
      if (!confirm('Sign out on this device? Your data stays here and in your account.')) return;
      acct.signOut().then(render);
    }
    else if (act === 'adopt') {
      if (!confirm("Replace this device's data with this account's? Download a backup first if you need it.")) return;
      sync.adoptAccount().then(render);
    }
  });
  let mode = '';
  function modeOf(s) { return (acct.state().signedIn ? 'in' : 'out') + (s.state === 'other-account' ? '-other' : ''); }
  // Views that re-render drop this card: stop listening once it is gone from the page.
  let offA = null, offS = null, iv = null, seen = false;
  function gone() {
    if (el.isConnected) { seen = true; return false; }
    if (!seen) return false;                      // not attached yet
    if (offA) offA(); if (offS) offS(); clearInterval(iv); return true;
  }
  offA = acct.on(function () { if (gone()) return; mode = modeOf(sync.status()); render(); });
  offS = sync.on(function (s) {
    if (gone()) return;
    const m = modeOf(s);
    if (m !== mode) { mode = m; render(); return; }       // never re-render while you type an email or code
    const line = el.querySelector('[data-k=status]');
    if (line) line.textContent = statusLine(s);
    paintGone(s);
  });
  iv = setInterval(function () { if (gone()) return; const line = el.querySelector('[data-k=status]'); if (line) line.textContent = statusLine(sync.status()); }, 30000);
  mode = modeOf(sync.status());
  render();
}

// Full-screen sign-in sheet over any page (the Echo pages have no Data tab and do not scroll).
// The sheet itself scrolls, so the code field stays reachable with the on-screen keyboard up.
export function openAccountSheet(acct, sync, opts) {
  if (document.querySelector('.acct-sheet')) return;
  const sh = document.createElement('div');
  sh.className = 'acct-sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true');
  sh.setAttribute('data-noswipe', '');
  sh.innerHTML = '<div class="acct-box card"><div class="row between"><h2>' + esc((opts && opts.words && opts.words.title) || 'Account & sync') + '</h2>' +
    '<button class="btn ghost" type="button" data-close>Close</button></div><div data-acct></div></div>';
  document.body.appendChild(sh);
  mountAccount(sh.querySelector('[data-acct]'), acct, sync, opts);
  function close() { document.removeEventListener('keydown', onKey); sh.remove(); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  sh.addEventListener('click', function (e) { if (e.target === sh || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  // Keep a focused field above the keyboard (Silk and iOS do not always scroll a fixed layer).
  sh.addEventListener('focusin', function (e) { if (e.target.matches('input')) setTimeout(function () { e.target.scrollIntoView({ block: 'center' }); }, 300); });
  const f = sh.querySelector('input'); if (f) f.focus();
}

// Small status chip for a header: "synced", "3 waiting", "offline", "sign in".
// el: an element, or a CSS selector looked up on every paint (for views that re-render).
// Tapping the chip opens the sign-in sheet (opts are passed to mountAccount).
// Returns paint() so a re-rendered view can repaint the chip right away.
export function mountSyncChip(el, acct, sync, opts) {
  function find() { return typeof el === 'string' ? document.querySelector(el) : el; }
  function paint(s) {
    const c = find(); if (!c) return;
    s = s || sync.status();
    if (!sync.enabled || !acct.configured) { c.hidden = true; return; }
    c.hidden = false;
    const st = acct.state();
    const t = !st.signedIn ? 'sign in' : s.saveProblem ? 'not saved' : s.state === 'held' ? 'sync off' : s.state === 'blocked' ? 'old version' : s.state === 'syncing' ? 'syncing' : s.state === 'offline' ? 'offline' + (s.waiting ? ' · ' + s.waiting : '')
      : s.state === 'error' ? 'sync problem' : s.state === 'other-account' ? 'choose account' : s.waiting ? s.waiting + ' waiting' : s.setAside ? s.setAside + ' not synced' : s.state === 'ok' ? 'synced' : 'not synced yet';
    c.textContent = t;
    c.dataset.sync = !st.signedIn ? 'out' : s.saveProblem || s.setAside ? 'error' : s.state;
    if (!c.dataset.tap) {
      c.dataset.tap = '1'; c.classList.add('chip-tap'); c.setAttribute('role', 'button'); c.tabIndex = 0;
      const open = function (e) { e.preventDefault(); e.stopPropagation(); openAccountSheet(acct, sync, opts); };
      c.addEventListener('click', open);
      c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') open(e); });
    }
  }
  if (!el) return paint;
  sync.on(paint); acct.on(function () { paint(); });
  return paint;
}
