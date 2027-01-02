# CBE: RESUME

Guard: this file is for the repo thecomp-card-admin/cbetracker only. If you are working in any other repo or folder, stop and say so.
The single state file for CBE. Anyone can read this repo, so usage readings and what VP's own history showed stay in the Drive copy (brain handoffs 2026-12-31_tech-web_cbe-RESUME.md).

## What this is
CBE is VP's lifting tracker, a static web app on GitHub Pages from main. Product rules: SPEC.md. Working rules: AGENTS.md.

## Current state (1 Jan 2027, evening)
- Live: cbe-v2.6.0, commit 3d49130 on main. Undo branch for the next release: backup/v2.6.0.
- Build 1 (smarter progression, Y1 to Y12) is built and tested on feat/smarter-progression. Not shipped: VERSION is still 2.6.0.
- Fable reviewed Y1 to Y8 and sent it back with four points. VP agreed (Y9 to Y12). All four rules are built.
- Waiting for: Fable's look at Y9 to Y12 only (brain handoffs 2027-01-01_tech-web_cbe-build1-FABLE-RECHECK.md, VP starts it), then his ship yes.

## Session log
- 2026-12-31: process agreed, SPEC draft 1, build order approved, research note and plan written and judged.
- 2027-01-01, morning: VP said yes to Y1 to Y6. Build 1 written, tested on made-up data and on VP's own history (kept out of the repo). Judged by ChatGPT (2 rounds) and Gemini (1): both said fix first. Seven points fixed.
- 2027-01-01, afternoon: VP said yes to Q1 and Q2 (Y7, Y8) and asked for a Fable review before shipping. Both built. The first version of Y8 trapped a stalled lift at one weight; fixed before review (SPEC decision log). ChatGPT, one round on Y7 and Y8 only: fix first, two of five points fixed. Those last fixes were tested, not judged again.
- 2027-01-01, 3:43 PM ET: Fable review, send back, four points. Spec lines Y9 to Y12 first, then a failing test for each, then the code. No outside judge this round (VP): Fable looks at the four points next.
- 2027-01-01, 5:02 PM ET: VP restated the finish line: the example lifters as tests, Y7 once per weight, check-all green.
- 2027-01-01, 5:03 PM ET: VP changed Y9: at the lightest weight the lowered target is hit three times before it asks for one rep more. Built, test first. He also called out that skipping costs nothing; measured and written under Open in SPEC.md.
- 2027-01-01, 8:35 PM ET: VP agreed to the skipping rule (Y13). Written into SPEC.md only; the code Fable rechecks is still 7f5b2e9.

## Test results, build 1
- `bash tools/check-all.sh` on a fresh clone: all green. npm test 117 + 7 + 13 + 13, histories 60 (5,400 sessions, 0 differences in the past), rules.cjs 25, faults.cjs 40, core.cjs 12, cloud.cjs 18, e2e.py 52, swipe 11, look 260.
- Breaking any of six key lines of Y7 and Y8 makes at least one test fail. Same for 25 breaks of the Y9 to Y12 lines.
- Each send-back input is a test that fails on 2e2da23 and passes now:

  | Input | Before | Now | Asked for |
  | --- | --- | --- | --- |
  | Pull-up 8/5/3, 30 sessions | 26 missed, 8 in a row | 12 missed, 2 in a row | 12 or fewer, 2 in a row |
  | 5 lb dumbbell 7/5, 21 sessions | 16 missed, 8 in a row | 9, 2 in a row | |
  | First cable pin, 4 reps, 18 sessions | 16 missed, 12 in a row | 8, 2 in a row | |
  | Machine, third set never done, 24 sessions | third set 40 | third set 100, no back-off on the card | 100 |
  | Barbell, two rushed sessions | third set 10 lb behind | all three together | |
  | 302.5 x 9, then 287.5 x 10/10, twice | 285 on set 1 | 287.5 x 10/10/10 | the same |
  | 205 x 5/5/5, then 202.5 x 6, twice | 192.5 on sets 1 to 3 | 202.5 x 6/6/6/6 | 202.5 x 6 |
  | Lowers it himself at 102.5, 60 sessions | 40 missed | 26 missed | 30 or fewer |
- 200,000 random pairs of missed sessions: the top set never went below a lighter weight done after it for the reps (95,454 times before).
- Six older expectations in tests.js changed because Y9 and Y10 replace them (a set left out was lowered; 10% fewer reps at the lightest weight).
- v2.6.0 keeps the rules mark when it opens, edits and saves a new session.
- Not tested: a real iPhone, the live account.

## Open loops
- Y13 (skipping costs score) is agreed, not built. One detail is open: 80% over all sets, or for each lift too (SPEC section 8).
- Y11 and Y1 meet at the same weight: 9 reps, then 10 on a later set at the same weight, twice, still backs off. Read as Y7 was built (lighter weights only); the other reading stops back-offs Y1 asks for.
- The card writes "0 x 7" for a bodyweight back-off where the target says BW. Not one of the four points, not changed.
- For VP later (Fable's notes): Behind can fire on the climb back after a back-off; a counted warm-up is averaged into the score.
- Y8's cost: a stalled made-up lifter misses 23 of 60 sessions, 16 without it.
- e2e.py crashed once on 31 Dec on a cold start, then passed every time. Cause not found.
- 2.6.0 was never tested on a real iPhone. Matters most in build 2.
- After release: count faults found within 7 days.
- Sub-agent model on the laptops is not yet set to Opus.

## Next up (a default, not pre-approved)
1. Fable looks at Y9 to Y12 only. Accept: go to 2. Send back: Opus fixes the named points on this branch, check-all again.
2. VP's ship yes: bump VERSION in sw.js to cbe-v2.7.0, merge to main, check the live site, look again after his next two workouts.
3. Build 1b, skipping (Y13), on its own branch. Then build 2 from SPEC section 6.

## Limits
- Work on a branch. Nothing goes to main and no VERSION bump without VP's ship yes.
- Every suite above stays green.
- No personal numbers in the repo, tests or judge messages.
- A product rule that has to change stops the build until VP re-approves the SPEC line; append it to the SPEC decision log.

## To resume
Model: Opus 5.6 | Thinking: high
"Continue CBE from RESUME.md on branch feat/smarter-progression. Repo: thecomp-card-admin/cbetracker."
