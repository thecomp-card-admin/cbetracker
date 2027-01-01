# CBE Tracker

A lifting tracker built on Pat Riley's **Career Best Effort** program.

- **Every session:** each lift's target is one small step past your best at your current weight.
- **Every 8-week season:** a lift earns a CBE when its average lift score is at least 1% above its best before.
- **Always:** a lift is flagged **Behind** when it falls below its own number two sessions in a row.
- **Your career:** a player card, rank and badges earned from the numbers, with a shareable card image.

New lifters pick a starter split at setup and edit its lifts before entering their numbers.

The app is plain HTML, CSS, and JavaScript with no build step, framework, or CDN. It works offline as an installable web app. All data stays on your phone in IndexedDB. This repo has no accounts, no backend, and no personal data; you enter your working weights on first launch.

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app (UI) |
| `logic.js` | Every progression and CBE rule. Pure functions with no DOM access. |
| `career.js` | Career: rank, badges, career line, signature lift. Pure functions, built from `logic.js` output. |
| `routine.js` | Starter splits (body-part, upper/lower, push/pull/legs, full body, blank): lifts, sets, rep ranges, increments, no weights |
| `fonts/` | Barlow Condensed (SIL OFL), self-hosted |
| `store.js` | IndexedDB storage. Every save reads what is stored and merges, in one transaction |
| `merge3.js` | Puts two tabs' (or a form's and a sync's) changes together |
| `backup.js` | Checks a backup file and counts what a restore would delete |
| `desk.js` | Optional desk-hub link (off by default; see below) |
| `sw.js`, `manifest.webmanifest`, `*.png` | Offline cache, install metadata, and icons |
| `tests.js`, `tests.html` | Rule tests |
| `tests-desk.js`, `tests-cloud.js`, `tests-save.js` | Desk hub, account, and saving and backup tests (Node only) |

## Tests

Nothing needs to be installed.

- **In a browser:** open `tests.html` on the deployed site. The app links to it from **Settings → About → Run self-tests**, and it works offline.
- **With Node 18+:** run `npm test`.

## Deploy (GitHub Pages)

1. Create a **public** repo and upload every file in this folder to the root of `main`.
2. Go to **Settings → Pages → Build and deployment**, set **Source** to *Deploy from a branch*, choose **main** and **/ (root)**, then click **Save**.
3. The site goes live at `https://<username>.github.io/<repo>/`.

All paths are relative, so the site works from any repo name.

## Shipping an update

Change `VERSION` in `sw.js` (for example `cbe-v1.0.1`) and upload the changed files. On the next launch, phones install the new version in the background and reload once. If you skip the version bump, phones keep serving the old cached files.

## Desk hub (optional)

**Settings → Desk hub** takes a Hub URL and an app key. With both set, the app sends two small JSON payloads to your own hub:

- `api/in/cbe`: the next day's lifts (name, best → target, focus flag, step type), the last session's date and day, and the split. Sent 1.5 s after a change, only when it changed.
- `api/in/cbe_event`: one line per saved session: id, date, day, targets hit, targets, new heaviest sets.

Nothing else goes to the hub: no bodyweight, notes, effort answers, or context tags. The URL and key stay on the device and are left out of backups. Leave either field blank and the app makes no network requests. If the hub is down or you're offline, the app works as normal and retries on the next change or launch.

## Your data

- Your phone holds the working copy. Sign in (**Settings → Account**, a 6-digit email code) and your account holds the full history too, so a lost phone or a deleted icon doesn't lose it. Until you sign in, data lives only on the device you use. A file from **Settings → Backup** is a spare copy either way.
- **iPhone:** add the app to your Home Screen *before* setting up. The Home Screen app and Safari keep separate storage. Removing the Home Screen icon deletes the app's data.
- **Android:** clearing Chrome's site data for this site deletes the app's data.
- To move to a new phone, import your latest backup from **Settings → Backup**.

## Account (v2.4.0)

`cloud.js` syncs through the shared Comp Kit files in `kit/` (copies, don't edit them here) to the same Supabase project as the other apps. No server changes were needed: rows are app `cbe` in `slate_records`, readable only by the signed-in owner.

- Sent: sessions, lifts, day order, events, settings, season flags. Never sent: the desk hub URL and key, an unfinished session, device flags
- Deletes come only from something you delete in the app. Records that are only missing (another tab's newer save, cleared storage, an old backup) count as lost and are fetched again
- Erase signs out first, so the account keeps its copy. Importing a backup while signed in asks first, with the count: keep the account, or make it match
- `cloud.js` is loaded after boot. If it is missing or broken the app runs without it
- Tests: `node tests-cloud.js`; end to end against real Postgres: `KIT=../guess-the-comp CHROME=/usr/bin/google-chrome node tools/e2e/cloud.cjs`
- Before v2.4.0: branch `backup/v2.3.0`
- v2.4.1 (29 Dec 2026): the signed-in card counts the sessions it holds. Before, it said "your account now holds your full history" on an empty account
- v2.5.0 (30 Dec 2026): Comp Kit 1.0 core. The sync history moved from localStorage into IndexedDB next to the data, so both are saved or neither. A second tab can no longer delete a session another tab saved. `cloudPut` tells the sync when the phone couldn't save. Test: `KIT=../guess-the-comp CHROME=/usr/bin/google-chrome node tools/e2e/core.cjs [older version's folder]`. Undo: branch `backup/before-sync-core`
- v2.6.0 (30 Dec 2026): CBE's own faults. One check for each in `tools/e2e/faults.cjs`: `KIT=../guess-the-comp CHROME=/usr/bin/google-chrome node tools/e2e/faults.cjs [folder of the version to test]`. Undo: branch `backup/v2.5.0`

## Rules that changed in v2.6.0

- A target you hit is your new best, also when the heavier weight scores a little lower. Before, that target came back forever. A miss, a held lift and a session marked not clean still change nothing.
- An old target at a weight your stack doesn't have counts at the real weight below it, so it no longer causes misses.
- The two-week review covers 14 days, today included (it was 15).
- Season lengths are part of your account, so every device counts the same seasons.
- A bodyweight lift on a day with no bodyweight saved is scored with the last one known. With none at all it gets no season verdict.

### v2.7.0 (on branch `feat/smarter-progression`, not released)
- Two missed sessions in a row and a lift backs off by itself: the sets that missed go 5 to 10% lighter (at least one real step) and that target repeats until you hit it or miss it two more times. "Keep" on the lift brings the old target back.
- The first back-off at a weight never goes below a lighter one you just did for all the reps, on that set or on a set after it. If you get back to that weight and miss twice again, it is the normal 5 to 10%.
- Where the next weight down is more than 10% lighter, the reps go down first, once, then the weight.
- At the lightest weight there is (bodyweight only, the first pin, the lightest dumbbell) the target goes to the reps you did. Hit it three times, or beat it once, and it asks for one rep more on one set.
- A set you didn't try is never lowered. If that leaves nothing to lower, the target repeats and the card shows no back-off.
- A jump of more than 10% (light dumbbells, low cable pins) waits until your reps predict 6 at the new weight, or until you are 5 reps past the top of the range.
- Every working set keeps its own weight. A heavier first set never pulls the others up.
- A warm-up done at your working weight and reps counts as a working set. Other warm-ups and drop sets never score.
- New sessions carry a mark (`rules: 27`). Older ones are read exactly as before: no past score, best, season or rank changes.
- Checks: `node tools/histories.mjs <folder of v2.6.0>` and `tools/e2e/rules.cjs`. Undo: branch `backup/v2.6.0` with a higher `VERSION` in `sw.js`.
