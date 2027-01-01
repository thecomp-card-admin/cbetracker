# CBE: RESUME

Guard: this file is for the repo thecomp-card-admin/cbetracker only. If you are working in any other repo or folder, stop and say so.
The single state file for CBE. Anyone can read this repo, so usage readings and what VP's own history showed stay in the Drive copy (brain handoffs 2026-12-31_tech-web_cbe-RESUME.md).

## What this is
CBE is VP's lifting tracker, a static web app on GitHub Pages from main. Product rules: SPEC.md. Working rules: AGENTS.md.

## Current state (1 Jan 2027, afternoon)
- Live: cbe-v2.6.0, commit 3d49130 on main. Undo branch for the next release: backup/v2.6.0.
- Build 1 (smarter progression, Y1 to Y8) is built, tested and judged on feat/smarter-progression. Not shipped: VERSION is still 2.6.0.
- Waiting for: a Fable acceptance review that VP starts himself, then his ship yes.

## Session log
- 2026-12-31: process agreed, SPEC draft 1, build order approved, research note and plan written and judged.
- 2027-01-01, morning: VP said yes to Y1 to Y6. Build 1 written, tested on made-up data and on VP's own history (kept out of the repo). Judged by ChatGPT (2 rounds) and Gemini (1): both said fix first. Seven points fixed.
- 2027-01-01, afternoon: VP said yes to Q1 and Q2 (Y7, Y8) and asked for a Fable review before shipping. Both built. The first version of Y8 trapped a stalled lift at one weight; fixed before review (SPEC decision log). ChatGPT, one round on Y7 and Y8 only: fix first, two of five points fixed. Those last fixes were tested, not judged again.

## Test results, build 1
- `bash tools/check-all.sh` on a fresh clone: all green. npm test 113 + 7 + 13 + 13, histories 60 (5,400 sessions, 0 differences in the past), rules.cjs 23, faults.cjs 40, core.cjs 12, cloud.cjs 18, e2e.py 52, swipe 11, look 260.
- Breaking any of six key lines of Y7 and Y8 makes at least one test fail.
- v2.6.0 keeps the rules mark when it opens, edits and saves a new session.
- Not tested: a real iPhone, the live account.

## Open loops
- Y7 has a cost VP should know: a made-up lifter who never gets stronger and lowers the weight himself misses 40 of 60 sessions, 24 without Y7. Y8: 23 of 60, 16 without.
- e2e.py crashed once on 31 Dec on a cold start, then passed every time. Cause not found.
- 2.6.0 was never tested on a real iPhone. Matters most in build 2.
- After release: count faults found within 7 days.
- Sub-agent model on the laptops is not yet set to Opus.

## Next up (a default, not pre-approved)
1. Fable review. Accept: go to 2. Send back: Opus fixes the named points on this branch, check-all again.
2. VP's ship yes: bump VERSION in sw.js to cbe-v2.7.0, merge to main, check the live site, look again after his next two workouts.
3. Build 2 from SPEC section 6.

## Limits
- Work on a branch. Nothing goes to main and no VERSION bump without VP's ship yes.
- Every suite above stays green.
- No personal numbers in the repo, tests or judge messages.
- A product rule that has to change stops the build until VP re-approves the SPEC line; append it to the SPEC decision log.

## To resume
Model: Opus 5.6 | Thinking: high
"Continue CBE from RESUME.md on branch feat/smarter-progression. Repo: thecomp-card-admin/cbetracker."
