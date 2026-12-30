// Comp Kit account (v1.0): one sign-in for every slate app on this origin.
// Supabase Auth over plain fetch (no SDK, no CDN), 6-digit email code, sign-ups off.
//
// - The session lives in localStorage `comp-acct` on thecomp-card-admin.github.io, so one sign-in in a
//   browser (Safari, Silk on the Echo, a desktop browser) covers every slate app there.
//   iOS Home Screen installs keep their own storage: sign in once per installed app.
// - Access tokens refresh a minute before they expire, under a Web Lock, so two open apps never spend
//   the same rotating refresh token. Other tabs/apps pick up the new session via the storage event.
// - Only the project URL and the publishable key are used here (public by design; RLS is the lock).
//   A secret key is refused.

const SKEY = 'comp-acct';
const DKEY = 'comp-acct-device';
const LOCK = 'comp-acct-refresh';

function ls() { try { return window.localStorage; } catch (e) { return null; } }
function readJSON(k) { const s = ls(); if (!s) return null; try { return JSON.parse(s.getItem(k) || 'null'); } catch (e) { return null; } }
function writeJSON(k, v) { const s = ls(); if (!s) return; try { if (v == null) s.removeItem(k); else s.setItem(k, JSON.stringify(v)); } catch (e) {} }

export function checkConfig(cfg) {
  const url = String(cfg && cfg.url || '').replace(/\/+$/, '');
  const key = String(cfg && cfg.key || '');
  if (!url || !key) return { ok: false, why: 'off' };
  if (/^sb_secret_/.test(key) || /service_role/.test(atobSafe(key.split('.')[1] || ''))) return { ok: false, why: 'secret-key' };
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) return { ok: false, why: 'bad-url' };
  return { ok: true, url: url, key: key };
}
function atobSafe(s) { try { return atob(s.replace(/-/g, '+').replace(/_/g, '/')); } catch (e) { return ''; } }

export class AcctError extends Error {
  constructor(kind, msg, status) { super(msg); this.kind = kind; this.status = status || 0; }
}

function fetchT(url, init, ms) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctl ? setTimeout(function () { ctl.abort(); }, ms || 30000) : null;
  return fetch(url, Object.assign({ cache: 'no-store' }, init, ctl ? { signal: ctl.signal } : {}))
    .catch(function (e) { throw new AcctError('offline', 'Offline or the server did not answer', 0); })
    .finally(function () { if (t) clearTimeout(t); });
}

export function deviceId() {
  let d = null; const s = ls();
  try { d = s && s.getItem(DKEY); } catch (e) {}
  if (!d) {
    d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { s && s.setItem(DKEY, d); } catch (e) {}
  }
  return d;
}

export function createAccount(rawCfg) {
  const cfg = checkConfig(rawCfg);
  const listeners = new Set();
  let refreshing = null;

  function emit(ev) { listeners.forEach(function (fn) { try { fn(ev); } catch (e) {} }); }
  function session() {
    if (!cfg.ok) return null;
    const s = readJSON(SKEY);
    return s && s.url === cfg.url && s.access_token && s.refresh_token && s.user && s.user.id ? s : null;
  }
  function save(body) {
    const s = {
      url: cfg.url,
      access_token: body.access_token, refresh_token: body.refresh_token,
      expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (Number(body.expires_in) || 3600),
      user: { id: body.user && body.user.id, email: body.user && body.user.email }
    };
    writeJSON(SKEY, s);
    return s;
  }
  function headers(tok) {
    const h = { apikey: cfg.key, 'Content-Type': 'application/json' };
    if (tok) h.Authorization = 'Bearer ' + tok;
    return h;
  }
  async function auth(path, body, tok) {
    const r = await fetchT(cfg.url + '/auth/v1/' + path, { method: 'POST', headers: headers(tok), body: JSON.stringify(body || {}) }, 20000);
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, ok: r.ok, body: j || {} };
  }
  function errText(b) { return String((b && (b.msg || b.error_description || b.message || b.error || b.code)) || ''); }

  // Another app or tab on this origin signed in, refreshed or signed out.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', function (e) { if (e.key === SKEY) emit({ type: session() ? 'session' : 'signed-out' }); });
  }

  const acct = {
    configured: cfg.ok,
    configProblem: cfg.ok ? '' : cfg.why,
    url: cfg.ok ? cfg.url : '',
    device: deviceId(),
    state: function () { const s = session(); return { configured: cfg.ok, signedIn: !!s, email: s ? s.user.email : '', userId: s ? s.user.id : '' }; },
    on: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },

    sendCode: async function (email) {
      if (!cfg.ok) throw new AcctError('config', 'Sync is not set up in config.js');
      email = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AcctError('input', 'Type a full email address');
      const r = await auth('otp', { email: email, create_user: false });
      if (r.ok) return true;
      const t = errText(r.body);
      if (r.status === 429 || /rate limit/i.test(t)) throw new AcctError('rate', 'Too many codes sent. Wait a few minutes (the free email sender allows about 2 an hour), or use the last code you got.', r.status);
      if (/signups? not allowed|not found|not authorized/i.test(t)) throw new AcctError('no-account', 'No account for that email.', r.status);
      throw new AcctError('server', 'Could not send a code (' + (t || r.status) + ')', r.status);
    },
    verify: async function (email, code) {
      email = String(email || '').trim().toLowerCase();
      code = String(code || '').replace(/\D/g, '');
      if (code.length < 6) throw new AcctError('input', 'Type the 6-digit code from the email');
      const r = await auth('verify', { type: 'email', email: email, token: code });
      if (!r.ok || !r.body.access_token) {
        const t = errText(r.body);
        if (r.status === 429) throw new AcctError('rate', 'Too many tries. Wait a minute.', r.status);
        throw new AcctError('bad-code', /expired/i.test(t) ? 'That code expired. Send a new one.' : 'That code did not work. Check it or send a new one.', r.status);
      }
      save(r.body); emit({ type: 'signed-in' });
      return acct.state();
    },
    // A valid access token, refreshed when it is within a minute of expiring.
    token: async function (force) {
      const s = session();
      if (!s) throw new AcctError('signed-out', 'Not signed in');
      if (!force && s.expires_at * 1000 - 60000 > Date.now()) return s.access_token;
      if (!refreshing) {
        const run = async function () {
          const cur = session();   // another app may have refreshed while we waited for the lock
          if (!cur) throw new AcctError('signed-out', 'Not signed in');
          if (cur.refresh_token !== s.refresh_token && cur.expires_at * 1000 - 60000 > Date.now()) return cur.access_token;
          const r = await auth('token?grant_type=refresh_token', { refresh_token: cur.refresh_token });
          if (r.ok && r.body.access_token) { const n = save(r.body); emit({ type: 'session' }); return n.access_token; }
          const t = errText(r.body);
          if ((r.status === 400 || r.status === 401 || r.status === 403) && /refresh|invalid|not found|revoked|session/i.test(t)) {
            writeJSON(SKEY, null); emit({ type: 'lost' });
            throw new AcctError('signed-out', 'Session ended. Sign in again.', r.status);
          }
          throw new AcctError('server', 'Could not refresh the session (' + (t || r.status) + ')', r.status);
        };
        refreshing = (navigator.locks && navigator.locks.request ? navigator.locks.request(LOCK, run) : run())
          .finally(function () { refreshing = null; });
      }
      return refreshing;
    },
    // REST call with the signed-in user's token. One retry after a 401 with a forced refresh.
    // Error kinds: 'refused' = the server looked at this data and said no (only then is a record set aside);
    // 'server' = try again later (busy, down, too many requests, an answer that can't be read); 'offline'; 'signed-out'.
    // opts.uid: the account this call is for. If someone else is signed in by now, nothing is sent.
    rest: async function (method, path, body, opts) {
      opts = opts || {};
      for (let attempt = 0; attempt < 2; attempt++) {
        const tok = await acct.token(attempt > 0), now = session();
        if (opts.uid && (!now || now.user.id !== opts.uid)) throw new AcctError(now ? 'other-account' : 'signed-out', 'Signed in with another account', 0);
        const r = await fetchT(cfg.url + '/rest/v1/' + path, {
          method: method, headers: headers(tok), body: body == null ? undefined : JSON.stringify(body), keepalive: !!opts.keepalive
        }, opts.timeout || 30000);
        if (r.status === 401 && attempt === 0) continue;
        let j = null, unread = false; try { j = await r.json(); } catch (e) { unread = true; }
        if (!r.ok) {
          const data = [400, 409, 413, 422].indexOf(r.status) >= 0;
          const err = new AcctError(r.status === 401 ? 'signed-out' : data ? 'refused' : 'server', r.status === 429 ? 'The server is busy' : errText(j) || ('HTTP ' + r.status), r.status);
          const wait = Number(r.headers && r.headers.get && r.headers.get('Retry-After')); if (wait > 0) err.wait = wait * 1000;
          throw err;
        }
        if (unread && r.status !== 204) throw new AcctError('server', 'The server\'s answer was cut off', r.status);
        return j;
      }
    },
    signOut: async function () {
      const s = session();
      writeJSON(SKEY, null);
      emit({ type: 'signed-out' });
      if (s) { try { await fetchT(cfg.url + '/auth/v1/logout?scope=local', { method: 'POST', headers: headers(s.access_token) }, 8000); } catch (e) {} }
    }
  };
  return acct;
}
