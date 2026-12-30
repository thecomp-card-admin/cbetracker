// Comp Kit backup panel: Export / Import / Reset buttons bound to a store.
import { saveProblem } from './merge.js';

function n(x, one, many) { return x + ' ' + (x === 1 ? one : many || one + 's'); }

export function mountBackup(root, store, opts) {
  opts = opts || {};
  root.innerHTML =
    '<div class="row wrap gap">' +
      '<button class="btn" data-act="export">Export backup</button>' +
      '<label class="btn ghost">Import backup<input type="file" accept="application/json,.json" hidden></label>' +
      '<button class="btn danger ghost" data-act="reset">Reset</button>' +
    '</div>' +
    '<p class="muted small" data-msg></p>';
  const msg = root.querySelector('[data-msg]');
  const say = function (t, bad) { msg.textContent = t; msg.classList.toggle('bad', !!bad); toast(t, bad); };
  const linked = function () { return !!(store.sync && store.sync.enabled && store.sync.signedIn && store.sync.signedIn()); };

  root.querySelector('[data-act=export]').addEventListener('click', function () {
    const name = store.download(opts.filename);
    say('Saved ' + name + (store.demo ? ' (demo data)' : ''));
  });
  root.querySelector('input[type=file]').addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    f.text().then(async function (t) {
      e.target.value = '';
      const c = store.checkImport(t);
      if (!c.ok) { say('Import failed: ' + c.error, true); return; }
      let mode = 'add';
      if (c.gone || c.change) {
        mode = await ask('This backup is not the same as what you have now',
          [c.gone ? n(c.gone, 'record') + ' you have now ' + (c.gone === 1 ? 'is' : 'are') + ' not in the file.' : '', c.change ? n(c.change, 'record') + ' ' + (c.change === 1 ? 'has' : 'have') + ' another value in the file.' : '', c.add ? 'The file brings ' + n(c.add, 'record') + ' you don\'t have.' : 'The file brings nothing you don\'t have.'].filter(Boolean).join(' '),
          [['add', 'Keep everything, add what is missing', 'btn'],
            ['replace', (c.gone ? 'Replace: delete ' + n(c.gone, 'record') : 'Replace: change ' + n(c.change, 'record')) + (linked() ? ', in the account too' : ''), 'btn danger ghost'],
            ['', 'Cancel', 'btn ghost']]);
        if (!mode) { say('Nothing was imported.'); return; }
      }
      const r = store.importJSON(t, mode);
      if (!r.ok) { say('Import failed: ' + r.error, true); return; }
      say('Imported ' + f.name + ': ' + r.added + ' added' + (r.changed ? ', ' + r.changed + ' changed' : '') + (r.removed ? ', ' + r.removed + ' deleted' : '') + (r.kept ? ', ' + r.kept + ' of yours kept' : ''));
      if (opts.onImport) opts.onImport();
    });
  });
  root.querySelector('[data-act=reset]').addEventListener('click', function () {
    const text = store.demo ? 'Reset demo data?'
      : 'Clear this device? Everything this app saved on this device goes. ' + (linked()
        ? 'Your account and your other devices keep everything, and sync stays off here until you turn it on again.'
        : 'This device isn\'t signed in, so there may be no other copy.') + ' Export a backup first if you want one.';
    if (!confirm(text)) return;
    say(store.reset() ? 'Reset done.' : 'Reset failed.', !!saveProblem(1500));
    if (opts.onImport) opts.onImport();
  });
}

// A question with named answers. Resolves with the picked id, or '' for cancel.
export function ask(title, text, choices) {
  return new Promise(function (done) {
    const sh = document.createElement('div'), back = document.activeElement;
    sh.className = 'acct-sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('data-noswipe', ''); sh.setAttribute('data-ask', '');
    const box = document.createElement('div'); box.className = 'acct-box card stack';
    const h = document.createElement('h2'); h.textContent = title; const p = document.createElement('p'); p.textContent = text;
    box.append(h, p);
    choices.forEach(function (c) { const b = document.createElement('button'); b.type = 'button'; b.className = c[2] || 'btn'; b.dataset.pick = c[0]; b.textContent = c[1]; box.append(b); });
    sh.append(box); document.body.appendChild(sh);
    const end = function (v) { document.removeEventListener('keydown', esc); sh.remove(); if (back && back.focus) back.focus(); done(v); };
    const esc = function (e) { if (e.key === 'Escape') end(''); };
    sh.addEventListener('click', function (e) { const b = e.target.closest('[data-pick]'); if (b) end(b.dataset.pick); else if (e.target === sh) end(''); });
    document.addEventListener('keydown', esc);
    box.querySelector('button').focus();
  });
}

// Small banner shown in demo mode so demo data is never mistaken for real data.
export function demoBanner(store) {
  if (!store.demo) return;
  const b = document.createElement('div');
  b.className = 'demo-banner';
  b.textContent = 'DEMO DATA. Nothing here touches your real progress.';
  document.body.prepend(b);
}

// Short message that survives a re-render of the panel. Right after a save that failed it says that instead,
// so "Filed" or "Saved" is never shown for something that was not kept.
export function toast(text, bad) {
  const p = saveProblem(1500); if (p && !bad) { text = p; bad = true; }
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(function () { t.remove(); }, bad ? 6000 : 3000);
}
