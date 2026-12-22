// Comp Kit backup panel: Export / Import / Reset buttons bound to a store.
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

  root.querySelector('[data-act=export]').addEventListener('click', function () {
    const name = store.download(opts.filename);
    say('Saved ' + name + (store.demo ? ' (demo data)' : ''));
  });
  root.querySelector('input[type=file]').addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    f.text().then(function (t) {
      const r = store.importJSON(t);
      say(r.ok ? 'Imported ' + f.name : 'Import failed: ' + r.error, !r.ok);
      if (r.ok && opts.onImport) opts.onImport();
      e.target.value = '';
    });
  });
  root.querySelector('[data-act=reset]').addEventListener('click', function () {
    const word = store.demo ? 'demo data' : 'ALL saved progress on this device';
    if (!confirm('Reset ' + word + '? Export a backup first if you want it.')) return;
    store.reset();
    say('Reset done.');
    if (opts.onImport) opts.onImport();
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

// Short message that survives a re-render of the panel.
export function toast(text, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(function () { t.remove(); }, 3000);
}
