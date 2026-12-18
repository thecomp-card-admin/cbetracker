"""Swipe between tabs (v2.0.1), headless Chrome with touch. Dev only.
Usage: python3 swipe.py REPO_DIR"""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright

REPO = sys.argv[1]
SEED_JS = """async (hub) => {
  const store = await import('./store.js');
  const R = await import('./routine.js');
  const routine = R.defaultRoutine();
  for (const lf of Object.values(routine.lifts)) {
    const w = lf.showBase ? 0 : lf.equipment === 'plate' ? 50 : lf.equipment === 'machine' ? 80 : 20;
    lf.seed = { sets: Array.from({ length: lf.sets }, () => ({ w, r: lf.reps })), bw: null, date: '2026-12-01' };
    lf.ramp = lf.ramp.map((r) => ({ w: w / 2, r: r.r }));
    if (lf.drop.length) lf.drop = [{ w: w / 2, r: 10 }];
  }
  const settings = { bodyweight: 188.5 };
  if (hub) { settings.hubUrl = hub.url; settings.hubKey = hub.key; }
  await store.replaceAll({ settings, routine, events: [], meta: { setupDone: true, focus: { 0: ['leg-press'] } }, draft: null, sessions: [] });
}"""

SWIPE = """([sel, dx, dy, x0]) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect();
  const x = x0 != null ? x0 : r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 80);
  const ev = (t, cx, cy) => { const tt = new Touch({ identifier: 1, target: el, clientX: cx, clientY: cy });
    el.dispatchEvent(new TouchEvent(t, { bubbles: true, cancelable: true, touches: t === 'touchend' ? [] : [tt], changedTouches: [tt] })); };
  ev('touchstart', x, y); ev('touchend', x + dx, y + dy); }"""
fails = 0
def check(name, ok, d=''):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name + (' (%s)' % d if d else ''))
    if not ok: fails += 1
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8081', '--bind', '127.0.0.1'], cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.7)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'))
        pg = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:8081/'); pg.wait_for_timeout(800)
        pg.evaluate(SEED_JS, None); pg.reload(); pg.wait_for_selector('#nav .tab.on')
        cur = lambda: pg.eval_on_selector('#nav .tab.on', 'e => e.dataset.tab')
        def sw(sel, dx, dy=0, x0=None):
            pg.evaluate(SWIPE, [sel, dx, dy, x0]); pg.wait_for_timeout(250); return cur()
        check('starts on Today', cur() == 'today', cur())
        check('swipe left -> History', sw('#main', -150) == 'history')
        check('swipe left -> Career', sw('#main', -150) == 'career')
        check('swipe right -> History', sw('#main', 150) == 'history')
        check('short swipe ignored', sw('#main', -40) == 'history')
        check('vertical swipe ignored', sw('#main', -80, 90) == 'history')
        check('edge swipe ignored (iOS back)', sw('#main', -150, 0, 10) == 'history')
        check('swipe on the tab bar ignored', sw('#nav', -150) == 'history')
        pg.evaluate("document.querySelector('[data-act=\"tab\"][data-tab=\"today\"]').click()"); pg.wait_for_timeout(300)
        inp = pg.query_selector('#main input')
        if inp:
            sel = '#main input'
            check('swipe on a weight/rep input ignored', sw(sel, -150) == 'today')
        check('swipe right on Today (first tab) stays', sw('#main', 150) == 'today')
        check('no page errors', not errs, ' | '.join(errs))
        b.close()
finally:
    srv.terminate()
print('all checks passed' if not fails else '%d failed' % fails)
sys.exit(1 if fails else 0)
