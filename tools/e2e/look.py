"""Look checks (2.3.0): contrast, sideways overflow, Clank only on a new heaviest, Light/Dark switch, data untouched.
Usage: python3 look.py REPO_DIR [SHOTS_DIR]"""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = sys.argv[1]; SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
APP = 'http://127.0.0.1:8081/'
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8081', '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.7)
fails = 0
def check(n, ok, d=''):
    global fails
    fails += not ok; print(('PASS ' if ok else 'FAIL ') + n + (f'  [{d}]' if d and not ok else ''), flush=True)
CONTRAST = r"""() => {
  const px = c => { const cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d', { willReadFrequently: true }); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const back = e => { const st = []; for (; e; e = e.parentElement) { if (e.classList && e.classList.contains('pcard')) { st.push([23, 23, 24, 1]); break; } const c = px(getComputedStyle(e).backgroundColor); if (c[3] > 0) { st.push(c); if (c[3] === 1) break; } } return st.reverse().reduce((b, c) => over(c, b), [255, 255, 255, 1]); };
  const out = new Set(), test = (t, e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); if (!r.width || s.visibility === 'hidden') return;
    const bg = back(e), a = lum(over(px(s.color), bg)), z = lum(bg), k = (Math.max(a, z) + .05) / (Math.min(a, z) + .05), size = parseFloat(s.fontSize), big = size >= 24 || (size >= 18.6 && +s.fontWeight >= 700);
    if (k < (big ? 3 : 4.5)) out.add(t.slice(0, 24) + ' ' + k.toFixed(2) + ' .' + e.className); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { const t = n.textContent.trim(), e = n.parentElement; if (!t || !e || !/[A-Za-z0-9−+]/.test(t) || /SCRIPT|STYLE|OPTION|NOSCRIPT/.test(e.tagName) || e.closest('svg, [hidden], [disabled], .m-ico')) continue; test(t, e); }
  document.querySelectorAll('input.num, .input').forEach(e => { if (!e.closest('[hidden]')) test(e.value || 'field', e); });
  return [...out]; }"""
WIDE = """() => [...document.querySelectorAll('#main *, #sheet:not([hidden]) *, #rest *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && !e.closest('svg, .t-wrap, .day-chips, .pc-foil') && !e.classList.contains('pc-foil') && (r.right > innerWidth + 1 || r.left < -1); }).map(e => (e.className.baseVal ?? e.className) || e.tagName).slice(0, 5)"""
SEED = """async (name) => {
  const store = await import('./store.js'), R = await import('./routine.js'), L = await import('./logic.js');
  const routine = R.defaultRoutine(), w0 = lf => lf.showBase ? 0 : lf.equipment === 'plate' ? 50 : lf.equipment === 'machine' ? 80 : 20;
  for (const lf of Object.values(routine.lifts)) { const w = w0(lf); lf.seed = { sets: Array.from({ length: lf.sets }, () => ({ w, r: lf.reps })), bw: null, date: '2026-12-01' }; lf.ramp = lf.ramp.map(r => ({ w: w / 2, r: r.r })); if (lf.drop.length) lf.drop = [{ w: w / 2, r: 10 }]; }
  if (name) routine.days[0].name = name;
  await store.replaceAll({ settings: { bodyweight: 188.5, name: 'Sample Lifter' }, routine, events: [], meta: { setupDone: true, focus: { 0: ['leg-press'] } }, draft: null, sessions: [] });
}"""
SAVE = """async () => { const z = ms => new Promise(r => setTimeout(r, ms));
  for (const b of [...document.querySelectorAll('.set.work [data-act="toggle-done"]')]) { const c = b.closest('.card').id, i = b.closest('.set').dataset.i; const e = document.querySelector(`#${c} .set.work[data-i="${i}"] [data-act="toggle-done"]`); if (e) { e.click(); await z(5); } }
  document.querySelector('[data-act="finish"]').click(); await z(80); const cl = document.querySelector('[data-act="fin-check"][data-k="clean"]'); if (cl && cl.getAttribute('aria-pressed') !== 'true') { cl.click(); await z(60); } document.querySelector('[data-act="save-session"]').click(); await z(500); }"""
click = lambda pg, sel: pg.evaluate("s => document.querySelector(s).click()", sel)
def look(pg, tag, name):
    b = pg.evaluate(CONTRAST); check(f'{tag} {name}: contrast', not b, b[:6]); w = pg.evaluate(WIDE); check(f'{tag} {name}: fits', not w, w)
    if SHOTS: pg.screenshot(path=f'{SHOTS}/c_{tag.replace(" ", "_")}_{name.replace(" ", "-")}.png')
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        for w, h in ((390, 844), (360, 640), (1280, 900)):
            for lk in ('light', 'dark'):
                tag = f'{w} {lk}'; ctx = b.new_context(viewport={'width': w, 'height': h}, reduced_motion='reduce', service_workers='block'); pg = ctx.new_page(); errs = []
                pg.on('pageerror', lambda e: errs.append(str(e))); pg.goto(APP); pg.wait_for_selector('.welcome'); pg.evaluate("v => CompLook.set(v)", lk); look(pg, tag, 'welcome')
                pg.evaluate(SEED, None); pg.reload(); pg.wait_for_selector('.card.lift'); look(pg, tag, 'today')
                check(f'{tag}: no Clank before anything is lifted', pg.locator('.clank').count() == 0)
                click(pg, '.set.work [data-act="toggle-done"]'); pg.wait_for_timeout(120); look(pg, tag, 'first set'); check(f'{tag}: no Clank on an ordinary set', pg.locator('.clank').count() == 0)
                pg.evaluate("""() => { const r = document.querySelector('.set.work.next'); const i = r.querySelector('input[data-f=w]'); i.value = '25'; i.dispatchEvent(new Event('input', { bubbles: true })); r.querySelector('[data-act="toggle-done"]').click(); }"""); pg.wait_for_timeout(150)
                t = pg.locator('.clank-band').first.inner_text() if pg.locator('.clank-band').count() else ''
                check(f'{tag}: Clank on a new heaviest, with the number', 'heaviest yet' in t.lower() and '25 for' in t and '5 lb more' in t, t); look(pg, tag, 'heaviest')
                pg.wait_for_timeout(100); click(pg, '.set.work.next [data-act="toggle-done"]'); pg.wait_for_timeout(200); check(f'{tag}: he stays on the folded lift', pg.locator('.folded.is-best .clank').count() == 1); look(pg, tag, 'folded')
                pg.evaluate(SAVE); look(pg, tag, 'final'); check(f'{tag}: Clank on the final', pg.locator('#sheet .clank-band').count() == 1)
                pg.evaluate("() => { const s = document.querySelector('[data-act=close-sheet]'); if (s) s.click(); }")
                for t in ('today', 'history', 'career', 'trends', 'review', 'settings'):
                    pg.evaluate("t => { const b = document.querySelector(`[data-act=tab][data-tab=${t}]`) || null; b && b.click(); }", t); pg.wait_for_timeout(120); look(pg, tag, t)
                for s in ('days', 'lifts', 'focus', 'rules', 'hub', 'about'):
                    pg.evaluate("() => document.querySelector('[data-act=tab][data-tab=settings]').click()"); pg.wait_for_timeout(40)
                    pg.evaluate("s => { const e = document.querySelector(`[data-act=set-page][data-p=\"${s}\"]`); e && e.click(); }", s); pg.wait_for_timeout(80); look(pg, tag, 'set ' + s)
                check(f'{tag}: no page errors', not errs, errs[:3]); ctx.close()
        for nm in ('Shoulders', 'Upper body, heavy day A', 'Arms'):
            ctx = b.new_context(viewport={'width': 360, 'height': 640}, service_workers='block'); pg = ctx.new_page(); pg.goto(APP); pg.wait_for_selector('.welcome'); pg.evaluate(SEED, nm); pg.reload(); pg.wait_for_selector('.dh-name')
            d = pg.evaluate("() => { const e = document.querySelector('.dh-name'), r = document.createRange(); r.selectNodeContents(e); return [r.getBoundingClientRect().right, innerWidth, r.getClientRects().length]; }"); check(f'day name fits: {nm}', d[0] <= d[1] - 8, d)
            if SHOTS: pg.screenshot(path=f'{SHOTS}/c_name_{nm[:4]}.png')
            ctx.close()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark'); pg = ctx.new_page(); pg.goto(APP); pg.wait_for_selector('.welcome'); pg.evaluate(SEED, None); pg.reload(); pg.wait_for_selector('.card.lift')
        lk = lambda: pg.evaluate("document.documentElement.dataset.look"); check('Auto follows a dark phone', lk() == 'dark'); pg.emulate_media(color_scheme='light'); pg.wait_for_timeout(60); check('Auto follows a light phone', lk() == 'light')
        st = "async () => JSON.stringify(await (await import('./store.js')).loadAll())"; has = pg.evaluate("async () => typeof (await import('./store.js')).loadAll === 'function'")
        a = pg.evaluate(st) if has else ''
        click(pg, '[data-tab=settings]'); pg.wait_for_selector('#look button'); pg.click('#look [data-v=dark]'); check('Settings > Dark', lk() == 'dark'); check('the look changes no app data', (pg.evaluate(st) if has else '') == a)
        pg.reload(); pg.wait_for_selector('.appbar'); check('Dark is kept', lk() == 'dark'); b.close()
finally: srv.terminate()
print('all checks passed' if not fails else f'{fails} failed'); sys.exit(1 if fails else 0)
