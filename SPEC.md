# CBE: SPEC

Draft 1, 31 Dec 2026, changed 1 Jan 2027 (see Decision log), from VP's interview answers (Tech & Web chat "Reddit post on coding process", 12:14 to 12:35 PM ET). Starting point: cbe-v2.6.0, live 30 Dec. This file is the only copy; the Drive one points here. It holds no personal numbers.

How to use it: a build implements one numbered build below and nothing else. If a product rule here has to change mid-build, the build stops until VP re-approves the line. Changes are appended under "Decision log" with a date, never edited in silently.

## 1. What CBE is for
In VP's order:
1. Show long-run progress.
2. Get him to the gym.
3. Tell him today's targets.

## 2. Who and where
- Audience: VP, friends, and viewers. A stranger who opens the public link must be able to set up and lift with no hub, no account and no help.
- Phone at the gym is the main screen. The desk screen is looked at now and then. Keep layouts working on a tablet-size landscape screen: a tablet project may follow.

## 3. Fixed rules (VP confirmed all four, 31 Dec)
- No XP inside CBE. Habits does XP; CBE rewards are earned only.
- Works the same with the hub off and offline.
- No personal numbers shared: no bodyweight, name or weights in the repo or sent to the desk.
- Never lose a logged set: nothing saved is lost or changed silently (the 40 checks in the 2.6.0 results stay green).
Earlier rules that still stand: seasons are 8 weeks and the season bar never drops; context tags never exclude a session; a clean-reps "No" scores but moves no best; move-ups land only on weights the stack has.

## 4. Problems to fix (VP's words, cleaned up)
- P1. Progression is not smart. It kept pushing a high weight on a back lift after repeated misses, and it sometimes moves a weight up to a wrong amount.
- P2. The rest timer does not ping the phone, so he keeps looking at the screen.
- P3. Warm-ups and working sets are treated inconsistently: a warm-up set equal to the working set that doesn't score, and a working set that is deliberately lower. Drop sets are fine. He wants one consistent rule, or research that justifies treating lifts differently.
- P4. The app doesn't feel like being in the lift. He wants a now-lifting screen in the way a music player takes over the phone, ideally with his music on it.

## 5. Rules decided in the interview
- R1. Back-off: after 2 missed sessions in a row on a lift's target, CBE backs off by itself: the sets that missed drop 5 to 10%, at least one real step, reps rebuilt. It says so on the lift, with the reason, and "Keep" undoes it. (Replaces: a missed target repeats without limit.) [changed 1 Jan: Y1, Y2, Y7, Y8, Y9, Y10, Y11, Y12]
- R2. Weekly goal: 4 sessions, Monday to Sunday.
- R3. Rest timer: both routes. Everyone gets screen-kept-on during a workout plus a sound at zero. VP also gets a push from the Pi when the phone is locked; that part is opt-in and off without a hub.
- R4. Music: VP uses Apple Music. A web app on iPhone cannot see or control the Music app, so music control inside CBE is out of scope. The now-lifting screen must leave the phone's own music controls one swipe away and must not stop the music when its timer sound plays.

## 6. Builds, in order (each is one build, one judge pass, one ship yes)
Before build 1: a research note with sources on (a) when to drop weight after failed sets, (b) weight-jump size by lift type, (c) how warm-up sets and back-off sets should be planned and scored. Every progression rule in build 1 cites that note or is marked "VP's choice". Also pull the real case behind P1 from VP's own history (which lift, which jumps) so the fix is tested on it.

1. Smarter progression (P1, P3, R1). Done when: the P1 case replayed from history backs off after the second miss; no generated target ever uses a weight the stack lacks, and a jump over 10% waits until the reps predict it or the set is 5 reps past the top of its range [changed 1 Jan: Y3]; warm-up, working and drop sets each have one written rule that holds for every lift; 60 made-up histories still lose nothing.
1b. Skipping costs something (Y13). After build 1 ships, before build 2. Done when: a skipped lift counts as 0 in that day's session rating; a season with fewer than 80% of the planned sets done is no CBE; the made-up lifter who skips one lift in all 16 sessions no longer earns the overall season CBE; no target or weight changes because of a skip; every session saved before it reads exactly as before (new mark, 0 differences in the histories).
2. Now-lifting screen and rest timer (P2, P4, R3, R4). Done when: one full-screen view shows the lift, the set, the target and the timer; the phone stays awake through a workout; a sound plays at zero without pausing music; with the hub set, a locked phone gets a push at zero; with the hub off, nothing errors.
3. In-app set: warm-up builder, deload toggle, clean-reps on/off switch, weekly view against the goal of 4. Done when each works offline and each has a test.
4. Links: a saved session credits the lift habit in Habits once, on every device; the desk "done today" card is deployed (it rides with DeskHub, not before 6 Jan); gym nudges with Going now, Commit time and Rest day (16 Dec gym hub plan, Pi side). All opt-in.
5. Viewers and the Brain: first-run setup a stranger can finish; nothing of VP's shows in the public build or its demo mode; ask the Brain app about lifts by voice (after 5 Jan, read-only).

## 7. Not doing
- Music playback or control inside CBE (see R4). Reopen only if VP wants an Apple developer account for in-app playback.
- XP, streak points or made-up praise.
- Logging by hand beyond the sets themselves.
- Anything that makes the hub or an account required.

## 8. Open
- Read from VP's history on 1 Jan: the "wrong amounts" were cable targets on weights his stack doesn't have, from before the stack was set (fixed in 2.6.0). The back lift kept asking for the same weight through three and more misses (fixed by Y1).
- Whether iPhone keeps the screen awake and plays the timer sound in the installed app on his iOS version: test on the real phone in build 2, since 2.6.0 was never tested on a real iPhone.
- Pi reachable from the gym for the timer push: needs his phone on the tailnet there.

- Skipping (VP, 1 Jan, 5:03 PM: "there is no punishment for skipping steps", read as sets and lifts). Measured on made-up lifters, before Y13:
  - A skipped set costs something, but it fades: it scores 0 and the target is missed. Left out every time, the session rating is back to normal after about six sessions, because the number drops with it. The season bar doesn't drop, so that season is no CBE.
  - A skipped lift costs nothing: no score, no miss, no Behind, and the lift is left out of the season. Skipped in all 16 sessions, the overall season CBE was still earned.
  - Rule: Y13 in the decision log, build 1b in section 6. Y10 stays: skipping never lowers the weight.
  - To settle when build 1b starts: is the 80% counted over all sets together, or for each lift too? Over all sets, someone with five lifts of three sets who always skips the same lift does exactly 80% and keeps the CBE. Tech & Web's pick: each lift too.

## Decision log
- 2026-12-31: draft 1 from the interview. Rules R1 to R4 and the build order are VP's answers and Tech & Web's ordering; VP approved the order at 12:31 PM ET.
- 2027-01-01, VP, "Yes to Y1 to Y6" (plan: brain handoffs 2026-12-31_tech-web_cbe-build1-PLAN.md):
  - Y1. Back off after 2 missed sessions in a row, by itself.
  - Y2. R1 changed from "one weight step down" to 5 to 10%, at least one real step.
  - Y3. Build 1's "done when" changed: a jump over 10% waits for the reps (or 5 past the top), because one pin can be a 50% jump.
  - Y4. Every working set keeps its own weight. A heavier first set never raises the others.
  - Y5. A warm-up done at the working weight and reps, or more, counts as a full working set. Other warm-ups and all drop sets never score.
  - Y6. A session on a target CBE lowered never flags Behind.
- 2027-01-01, Tech & Web, settled while building: after a drop of more than 10% the reps asked for stop at 5 past the top of the range (the plan had no limit; real data gave 28). After one miss the same target repeats.
- 2027-01-01, Tech & Web, after the outside review of build 1 (readings of Y1 to Y6, no new rule):
  - A lowered target repeats until it is hit, or until two more misses lower it again. "Keep" after a second drop goes back to the first lowered target, which "Keep" can undo too.
  - Each try is compared with the target at its own weight first. A target set that was done is never lowered.
  - A jump over 10% needs 6 predicted reps also when the lift's range starts lower. Bodyweight lifts and lifts with a base weight are left out: their true load is a guess.
  - If no real weight is 5 to 10% lighter, the drop is one step, smaller or bigger.
- 2027-01-01, VP, yes to Q1 and Q2 (now Y7 and Y8). Both change R1:
  - Y7. A set never backs off below a weight it was just lifted at for the full reps asked, in either of the two missed sessions. It goes to that weight and those reps, even if that is less than 5% lighter.
  - Y8. Where the next real weight down is more than 10% lighter, the reps go down first and the weight stays. Two more misses on the lowered reps, and the weight goes down one step.
- 2027-01-01, Tech & Web, readings of Y7 and Y8 (details VP did not spell out):
  - Y7 looks at each set on its own: a second set that failed can still go lower than the first set's weight. It asks for no more reps than the top of the range. If the stack doesn't have that weight, the nearest real one is used.
  - Y8 asks for the best reps logged at that weight in the two missed sessions (never an estimate), at least one less than was asked, never under 6 (or the bottom of the range if that is lower). If that isn't possible, the weight goes down right away.
  - Y8 takes reps off once per weight. If the lift misses twice again before it is back at the reps first asked, the weight goes down. Without this a stalled made-up lifter missed 40 of 60 sessions and never got lighter (16 of 60 before Y8, 23 with this).
- 2027-01-01, VP, 3:43 PM ET, agreed after the Fable review (verdict: send back, four points). All four change R1:
  - Y9. At the lightest weight there is, the first back-off goes to the best reps logged in the two missed sessions, per set, as Y8 does. After a hit on lowered reps the next target is one rep more on one set, never a return to 6. [changed 1 Jan, 5:03 PM: three hits, see below]
  - Y10. A set that was not tried is not a miss that lowers the weight. A set with nothing logged in either missed session keeps its weight and reps. If no set is left to lower, the target repeats and the card shows no back-off. A set that was tried and fell short is lowered as before.
  - Y11. Y7 also counts a weight done on a later set: a missed set never goes below a weight that it, or any set done after it in those two sessions, was lifted at for the reps asked of the missed set. A later set may still go lower than an earlier one.
  - Y12. Y7 applies once per weight, like Y8. The first back-off at a weight follows Y7. If the lift is back at that weight and misses twice again, the back-off is the normal 5 to 10%. It resets the way the Y8 cuts reset.
- 2027-01-01, Tech & Web, readings of Y9 to Y12 (no new rule):
  - Y9 holds from the first lowered reps until every set is back at the reps asked before the back-off. A lift that never backed off still starts at 6 (or the bottom of its range). Every back-off there goes to the reps logged, at least one less than asked.
  - Y9 and the pull-up number in the send-back (12 misses of 30 or fewer) don't fit together. Someone who does exactly 8/5/3 every time misses 8/5/4 twice, hits 8/5/3, and is asked 8/5/4 again: 20 of 30, never more than 2 in a row. Fewer needs a change to "after a hit, one rep more". [answered 1 Jan, 5:03 PM: Y9 changed]
  - Y10: left out in one session and short in the other counts as tried. When nothing is lowered, the last miss still counts, so a real miss next time makes two in a row.
  - Y11: "after" goes by the order of the sets in the workout. It is about lighter weights, as Y7 was built: 9 reps and then 10 at the same weight, twice, still backs off (Y1).
  - Y12 resets when as many sets as before are back at that weight and the reps asked then, and with "Keep" or new starting weights. Just being off that weight doesn't reset it, unlike Y8: a Y7 back-off always leaves the weight, so it would never count.
- 2027-01-01, VP, 5:03 PM ET, "Change y9" (the choice put to him: three hits before one more rep, 12 of 30 missed):
  - Y9, changed. At the lightest weight a lowered target has to be hit three times before it asks for one rep more on one set. The rest of Y9 stands.
- 2027-01-01, Tech & Web, readings of the changed Y9:
  - The three hits don't have to be in a row. Two misses in a row lower the target again, and the count starts over.
  - Doing more than the lowered target asks ends the wait: the extra rep was there.
  - Only the lowered target waits. From there each hit asks for one rep more, as everywhere else.
- 2027-01-01, VP, 8:35 PM ET, "Agree" (to the penalty put to him):
  - Y13. Skipping costs score, never weight. A skipped lift counts as 0 in that day's session rating. A season CBE needs at least 80% of the planned sets done; the 80% is a starting guess. It is its own build, after build 1 ships.
