// Comp Kit light / dark (v0.5). Classic script: load it in <head> BEFORE the stylesheets so the page never flashes.
//   <script src="look.js" data-app="card-desk"></script>
// Sets <html data-look="light|dark">. theme.css styles `:root` for light and `:root[data-look=dark]` for dark.
// Auto: follows the device. On /echo/ pages (html.echo) Auto is dark from 9 PM to 6 AM too, like DeskHub.
// The choice is kept per app on this device. <html data-look-only="dark"> locks an app to one look.
(function () {
  var root = document.documentElement, me = document.currentScript;
  var KEY = ((me && me.dataset.app) || 'comp') + ':look', only = root.getAttribute('data-look-only');
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null, subs = [];
  function pref() { var v = null; try { v = localStorage.getItem(KEY); } catch (e) {} return v === 'light' || v === 'dark' ? v : 'auto'; }
  function auto() {
    if (mq && mq.matches) return 'dark';
    if (root.classList.contains('echo')) { var h = new Date().getHours(); if (h >= 21 || h < 6) return 'dark'; }
    return 'light';
  }
  function now() { var p = pref(); return only || (p === 'auto' ? auto() : p); }
  function bar() {   // the browser's own bar follows the app's top bar
    var m = document.querySelector('meta[name="theme-color"]'), c = getComputedStyle(root).getPropertyValue('--strip').trim();
    if (m && c) m.setAttribute('content', c);
  }
  function apply() {
    var l = now(); if (root.getAttribute('data-look') !== l) root.setAttribute('data-look', l);
    if (document.readyState !== 'loading') bar();
    subs.forEach(function (f) { try { f(pref(), l); } catch (e) {} });
  }
  function set(v) { try { if (v === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) {} apply(); }
  var NAMES = { auto: 'Auto', light: 'Light', dark: 'Dark' }, ORDER = ['auto', 'light', 'dark'];
  var ICON = {
    auto: '<path d="M12 3a9 9 0 1 0 0 18z" fill="currentColor"/><circle cx="12" cy="12" r="9"/>',
    light: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3 7 7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7"/>',
    dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'
  };
  function svg(v) { return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[v] + '</svg>'; }
  function keep(el, f) {   // screens redraw often, so forget controls that are gone
    subs = subs.filter(function (x) { return !x.el || x.el.isConnected; });
    var g = function (p, l) { f(p, l); }; g.el = el; subs.push(g); f(pref(), now());
  }

  // Three buttons for a settings screen.
  function mount(el) {
    el.classList.add('look-seg'); el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Light or dark');
    el.innerHTML = ORDER.map(function (v) { return '<button type="button" data-v="' + v + '">' + svg(v) + NAMES[v] + '</button>'; }).join('');
    el.addEventListener('click', function (e) { var b = e.target.closest('[data-v]'); if (b) set(b.dataset.v); });
    keep(el, function (p) { [].forEach.call(el.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === p)); }); });
  }
  // One small button that steps Auto > Light > Dark (Echo pages have no settings screen).
  function button(el) {
    el.classList.add('look-btn'); el.type = 'button';
    el.addEventListener('click', function (e) { e.stopPropagation(); set(ORDER[(ORDER.indexOf(pref()) + 1) % 3]); });
    keep(el, function (p) { el.innerHTML = svg(p); el.setAttribute('aria-label', 'Colors: ' + NAMES[p] + '. Tap to change.'); el.title = 'Colors: ' + NAMES[p]; });
  }
  window.CompLook = { pref: pref, now: now, set: set, mount: mount, button: button, on: function (f) { subs.push(f); }, locked: !!only };
  apply();
  document.addEventListener('DOMContentLoaded', bar); window.addEventListener('load', bar);
  if (mq) { if (mq.addEventListener) mq.addEventListener('change', apply); else if (mq.addListener) mq.addListener(apply); }
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(); });
  setInterval(function () { if (root.classList.contains('echo') && pref() === 'auto') apply(); }, 60000);
})();
