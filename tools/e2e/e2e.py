"""End-to-end checks for the CBE desk hub link in headless Chrome.
Usage: python3 e2e.py REPO_DIR OUT_DIR
Starts a static server for the app (http://127.0.0.1:8080) and the HTTPS mock hub (https://127.0.0.1:9443).
"""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

REPO, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
APP = "http://127.0.0.1:8080/"
SECRET, KEY = "s3cr3tPATHtoken", "app-key-XYZ987"
HUB = f"https://127.0.0.1:9443/{SECRET}/"
LOG = os.path.join(OUT, "hub.log")
results = []


def check(name, cond, detail=""):
    results.append({"name": name, "ok": bool(cond), "detail": detail})
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)


def hub_log():
    if not os.path.exists(LOG):
        return []
    return [json.loads(l) for l in open(LOG) if l.strip()]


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

LOG_SESSION_JS = """async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const b of [...document.querySelectorAll('.set.work [data-act="toggle-done"]')]) {
    const sel = `#${b.closest('.card').id} .set.work[data-i="${b.closest('.set').dataset.i}"] [data-act="toggle-done"]`;
    document.querySelector(sel).click(); await sleep(5);
  }
  document.querySelector('[data-act="finish"]').click(); await sleep(50);
  document.querySelector('[data-act="save-session"]').click(); await sleep(400);
  return !!document.querySelector('#sheet:not([hidden])');
}"""


def new_ctx(browser, route_desk=None):
    # with desk.js faked, block the service worker so it can't serve the real file from its cache
    ctx = browser.new_context(ignore_https_errors=True, accept_downloads=True, service_workers="block" if route_desk else "allow")
    page = ctx.new_page()
    errs, cons, reqs = [], [], []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: cons.append(f"{m.type}: {m.text}"))
    page.on("request", lambda r: reqs.append((r.method, r.url)))
    if route_desk == "missing":
        ctx.route("**/desk.js", lambda r: r.fulfill(status=404, body="not found"))
    elif route_desk == "broken":
        ctx.route("**/desk.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body="export const x = ;\nthrow new Error('boom')"))
    return ctx, page, errs, cons, reqs


def boot(page, hub):
    page.goto(APP)
    page.wait_for_selector("#main .wrap, #main h1, .finish-bar, .boot", timeout=10000)
    page.evaluate(SEED_JS, hub)
    page.reload()
    page.wait_for_selector(".finish-bar", timeout=10000)


def secrets_in(texts):
    return [t for t in texts if SECRET in t or KEY in t or "127.0.0.1:9443" in t]


hub_proc = subprocess.Popen([sys.executable, "mockhub.py", "9443", "http://127.0.0.1:8080", SECRET, KEY, LOG], cwd=os.path.dirname(os.path.abspath(__file__)))
web_proc = subprocess.Popen([sys.executable, "-m", "http.server", "8080", "--bind", "127.0.0.1", "--directory", REPO], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--no-proxy-server"])

        # ---------------------------------------------------------- 1. hub on: launch publish, burst, session, export
        open(LOG, "w").close()
        ctx, page, errs, cons, reqs = new_ctx(browser)
        boot(page, {"url": HUB, "key": KEY})
        page.wait_for_timeout(2600)
        L1 = hub_log()
        pre = [e for e in L1 if e["m"] == "OPTIONS"]
        cbe = [e for e in L1 if e["m"] == "POST" and e["path"].endswith("/api/in/cbe")]
        check("hub on: preflight sent for the custom header", pre and "x-desk-key" in (pre[0]["reqHeaders"] or "").lower(), pre[0]["reqHeaders"] if pre else "none")
        check("hub on: one summary POST on launch", len(cbe) == 1, f"{len(cbe)} POSTs")
        if cbe:
            c = cbe[0]
            check("hub on: headers (Content-Type json, X-Desk-Key right)", c["ctype"] == "application/json" and c["keyOk"])
            check("hub on: body under 3 KB", c["bytes"] < 3000, f"{c['bytes']} bytes")
            json.dump(json.loads(c["body"]), open(os.path.join(OUT, "sample_summary_launch.json"), "w"), indent=1, ensure_ascii=False)
        # burst: 3 holds on, 3 holds off, quickly
        n0 = len(cbe)
        page.evaluate("""async () => { const s = (ms) => new Promise((r) => setTimeout(r, ms));
          for (let k = 0; k < 2; k++) for (const b of [...document.querySelectorAll('[data-act="hold"]')].slice(0, 3)) {
            document.querySelector(`#${b.closest('.card').id} [data-act="hold"]`).click(); await s(60); } }""")
        page.wait_for_timeout(2600)
        cbe2 = [e for e in hub_log() if e["m"] == "POST" and e["path"].endswith("/api/in/cbe")]
        check("burst of 12 recomputes (6 hold toggles): at most one POST, none if summary ends unchanged", len(cbe2) - n0 <= 1, f"+{len(cbe2) - n0}")
        page.evaluate("""async () => { const s = (ms) => new Promise((r) => setTimeout(r, ms));
          const b = document.querySelector('[data-act="hold"]'); b.click(); await s(80);
          document.querySelector(`#${b.closest('.card') ? b.closest('.card').id : ''} [data-act="hold"]`); }""")
        page.wait_for_timeout(2600)
        cbe3 = [e for e in hub_log() if e["m"] == "POST" and e["path"].endswith("/api/in/cbe")]
        check("hold on one lift (summary changed): exactly one more POST", len(cbe3) - len(cbe2) == 1, f"+{len(cbe3) - len(cbe2)}")
        if len(cbe3) > len(cbe2):
            check("held lift shows step 'hold'", any(l["step"] == "hold" for l in json.loads(cbe3[-1]["body"])["next"]["lifts"]))
        page.evaluate("document.querySelector('[data-act=\"hold\"]').click()")  # hold off again
        page.wait_for_timeout(300)
        # log a session
        ok_sheet = page.evaluate(LOG_SESSION_JS)
        check("hub on: session saved, report opened", ok_sheet)
        page.wait_for_timeout(2600)
        L2 = hub_log()
        ev = [e for e in L2 if e["m"] == "POST" and e["path"].endswith("/api/in/cbe_event")]
        check("hub on: one cbe_event POST after save", len(ev) == 1, f"{len(ev)}")
        if ev:
            b = json.loads(ev[0]["body"])
            check("event keys exactly v,kind,sessionId,date,day,hits,targets,newCbes,rating", list(b.keys()) == ["v", "kind", "sessionId", "date", "day", "hits", "targets", "newCbes", "rating"], str(list(b.keys())))
            json.dump(b, open(os.path.join(OUT, "sample_event.json"), "w"), indent=1, ensure_ascii=False)
        cbe4 = [e for e in L2 if e["m"] == "POST" and e["path"].endswith("/api/in/cbe")]
        if cbe4:
            last = json.loads(cbe4[-1]["body"])
            check("after the session: summary shows last day Chest, next day Back", last.get("last", {}).get("day") == "Chest" and last["next"]["day"] == "Back")
            json.dump(last, open(os.path.join(OUT, "sample_summary_after.json"), "w"), indent=1, ensure_ascii=False)
        bodies = " ".join(e.get("body", "") for e in L2)
        for bad in ["188.5", "bodyweight", "effort", "nearFailure", "tags", "note", SECRET, KEY]:
            check(f"no '{bad}' in any payload", bad not in bodies)
        # full device state, for the before/after sample
        before = page.evaluate("async () => { const s = await import('./store.js'); const d = await s.loadAll(); d.settings = { ...d.settings, hubUrl: '<redacted>', hubKey: '<redacted>' }; d.sessions = d.sessions.slice(-1); return d; }")
        json.dump({"settings": before["settings"], "meta": before["meta"], "lastSession": before["sessions"]}, open(os.path.join(OUT, "sample_device_state_before.json"), "w"), indent=1, ensure_ascii=False)
        # export
        page.evaluate("document.querySelector('[data-act=\"close-sheet\"]') && document.querySelector('[data-act=\"close-sheet\"]').click()")
        page.wait_for_timeout(200)
        with page.expect_download() as dl:
            page.evaluate("document.querySelector('[data-act=\"tab\"][data-tab=\"settings\"]').click()")
            page.wait_for_timeout(200)
            page.evaluate("document.querySelector('[data-act=\"export\"]').click()")
        exp = open(dl.value.path()).read()
        check("export: no hub URL, key, or secret in the backup file", SECRET not in exp and KEY not in exp and "hubUrl" not in exp and "hubKey" not in exp)
        # settings hub page never shows the saved URL or key
        page.evaluate("document.querySelector('[data-act=\"set-page\"][data-p=\"hub\"]').click()")
        page.wait_for_timeout(500)
        html = page.content()
        check("hub settings page: saved URL and key are not in the page", SECRET not in html and KEY not in html)
        check("hub settings page: status line shows last sent", "last sent" in page.inner_text("#hub-status"), page.inner_text("#hub-status"))
        page.screenshot(path=os.path.join(OUT, "hub_settings.png"), full_page=True)
        check("hub on: no page errors", not errs, "; ".join(errs))
        check("hub on: secret never in console output", not secrets_in(cons), "; ".join(secrets_in(cons)))
        ctx.close()

        # ---------------------------------------------------------- 2. airplane mode
        open(LOG, "w").close()
        ctx, page, errs, cons, reqs = new_ctx(browser)
        boot(page, {"url": HUB, "key": KEY})
        page.evaluate("navigator.serviceWorker.ready.then(() => true)")
        page.reload(); page.wait_for_selector(".finish-bar")
        controlled = page.evaluate("!!navigator.serviceWorker.controller")
        page.wait_for_timeout(2000)
        ctx.set_offline(True)
        page.reload(); page.wait_for_selector(".finish-bar", timeout=10000)
        check("airplane: app loads offline from the service worker", controlled)
        ok_sheet = page.evaluate(LOG_SESSION_JS)
        page.wait_for_timeout(2600)
        check("airplane: session still saves", ok_sheet)
        hubst = page.evaluate("async () => (await (await import('./store.js')).kvGet('hub'))")
        check("airplane: event queued on device", hubst and len(hubst.get("outbox", [])) == 1, json.dumps(hubst)[:200])
        check("airplane: queued state holds no URL or key", SECRET not in json.dumps(hubst) and KEY not in json.dumps(hubst))
        check("airplane: no page errors", not errs, "; ".join(errs))
        sid = hubst["outbox"][0]["sessionId"] if hubst and hubst.get("outbox") else None
        ctx.set_offline(False)
        page.reload(); page.wait_for_selector(".finish-bar")
        page.wait_for_timeout(2800)
        ev = [json.loads(e["body"]) for e in hub_log() if e["m"] == "POST" and e["path"].endswith("cbe_event")]
        check("back online: queued event delivered on next launch", any(e["sessionId"] == sid for e in ev), f"{len(ev)} events")
        hubst2 = page.evaluate("async () => (await (await import('./store.js')).kvGet('hub'))")
        check("back online: outbox emptied", hubst2 and not hubst2.get("outbox"))
        ctx.close()

        # ---------------------------------------------------------- 3. blank URL: zero requests; then turn on from Settings
        open(LOG, "w").close()
        ctx, page, errs, cons, reqs = new_ctx(browser)
        boot(page, None)
        page.evaluate(LOG_SESSION_JS)
        page.wait_for_timeout(2600)
        hubreqs = [r for r in reqs if "9443" in r[1]]
        check("blank Hub URL: zero requests to the hub", not hubreqs and not hub_log(), f"{len(hubreqs)} requests")
        page.evaluate("document.querySelector('[data-act=\"close-sheet\"]') && document.querySelector('[data-act=\"close-sheet\"]').click()")
        page.evaluate("document.querySelector('[data-act=\"tab\"][data-tab=\"settings\"]').click()")
        page.evaluate("document.querySelector('[data-act=\"set-page\"][data-p=\"hub\"]').click()")
        page.fill('[data-hub="hubUrl"]', "http://not-https.example/")
        page.fill('[data-hub="hubKey"]', KEY)
        page.click('[data-act="hub-save"]')
        page.wait_for_timeout(300)
        st = page.evaluate("async () => (await (await import('./store.js')).kvGet('settings'))")
        check("settings: http URL refused", not st.get("hubUrl"))
        page.fill('[data-hub="hubUrl"]', HUB.rstrip("/"))
        page.click('[data-act="hub-save"]')
        page.wait_for_timeout(2800)
        st = page.evaluate("async () => (await (await import('./store.js')).kvGet('settings'))")
        check("settings: https URL saved with trailing slash", st.get("hubUrl") == HUB)
        toast = page.inner_text("#toast")
        check("settings: toast does not echo the URL or key", SECRET not in toast and KEY not in toast, toast)
        check("settings: turning it on publishes the summary", any(e["m"] == "POST" and e["path"].endswith("/cbe") for e in hub_log()))
        page.click('[data-act="hub-clear"][data-k="hubUrl"]')
        page.wait_for_timeout(200)
        n = len(hub_log())
        page.evaluate("document.querySelector('[data-act=\"tab\"][data-tab=\"today\"]').click()")
        page.evaluate("document.querySelector('[data-act=\"hold\"]').click()")
        page.wait_for_timeout(2600)
        check("settings: clearing the URL turns it off (no more requests)", len(hub_log()) == n)
        check("blank/settings: no page errors", not errs, "; ".join(errs))
        ctx.close()

        # ---------------------------------------------------------- 4/5. desk.js missing or broken: app still boots and logs
        for mode in ["missing", "broken"]:
            open(LOG, "w").close()
            ctx, page, errs, cons, reqs = new_ctx(browser, route_desk=mode)
            try:
                boot(page, {"url": HUB, "key": KEY})
                booted = True
            except Exception as e:
                booted = False
            check(f"desk.js {mode}: app boots to Today", booted)
            if booted:
                ok_sheet = page.evaluate(LOG_SESSION_JS)
                check(f"desk.js {mode}: session still saves", ok_sheet)
                sess = page.evaluate("async () => (await (await import('./store.js')).loadAll()).sessions.length")
                check(f"desk.js {mode}: session in storage", sess == 1)
                page.evaluate("document.querySelector('[data-act=\"close-sheet\"]') && document.querySelector('[data-act=\"close-sheet\"]').click()")
                with page.expect_download() as dl:
                    page.evaluate("document.querySelector('[data-act=\"tab\"][data-tab=\"settings\"]').click()")
                    page.wait_for_timeout(100)
                    page.evaluate("document.querySelector('[data-act=\"export\"]').click()")
                exp = open(dl.value.path()).read()
                check(f"desk.js {mode}: export still redacts", SECRET not in exp and KEY not in exp)
            check(f"desk.js {mode}: no hub requests", not hub_log(), json.dumps(hub_log())[:300])
            check(f"desk.js {mode}: desk.js really was {mode} (fake served)", any(r[1].endswith("/desk.js") for r in reqs))
            app_errs = [e for e in errs if "boom" not in e and "Unexpected token" not in e]
            check(f"desk.js {mode}: no app errors (the module's own error is contained)", not app_errs, "; ".join(errs))
            ctx.close()
        browser.close()
finally:
    hub_proc.terminate(); web_proc.terminate()

passed = sum(r["ok"] for r in results)
print(f"\n{passed}/{len(results)} passed")
json.dump(results, open(os.path.join(OUT, "e2e_results.json"), "w"), indent=1)
sys.exit(0 if passed == len(results) else 1)
