# CBE identity

> **2.3.0 (approved by VP 22 Dec 2026):** black and white with huge type replaces the dark purple look, light joins dark, and Clank joins the app. Where this section and the older text differ, this section wins. Name, mark, voice, ranks, numbers and rules are unchanged.

## Look (2.3.0)
- Black, white and two greys. The set you are on is the one inverted row. Purple is gone: actions are ink. Green, amber and red still mean hit, miss and behind.
- **Gold is still earned.** As a fill it carries black text (`--gold`); gold words on white use `--gold-ink`.
- Settings > Look: Auto (follows the phone), Light, Dark. Kept on the phone (localStorage `cbe:look`); not in backups or the hub.
- The day name fills the width (`--len` sizes it), then the target. No boxes around an open lift.
- The player card stays black in both looks: it is a card, and the shared image is drawn to match.
- The strip behind the iPhone clock stays black in both looks, because iOS draws the clock in white there.
- **Clank**, a grinning weight plate (`clankSVG`), turns up for one thing only: a new heaviest. He rolls in on a gold band with the number and what it beat, stays on the folded lift, and shows on the Final. Not for rep records, not for ordinary hits. If the session is marked not clean, he is not on the Final, because nothing counted.
- The feel (scale, black and white, pill buttons) was studied from awesome-design-md's nike file. No logos, slogans, names or fonts from it; the type is still Barlow Condensed (OFL).

**Name:** CBE: Career Best Effort. Home screen: **CBE**.
The acronym was already the home-screen name and the program's name; "Tracker" said nothing. The full name says the promise.

**Mark (v2):** three steps up. The two grey steps are where you've been, the gold step is your career best, and the purple bracket floating above it is the next step: today's target. The mark is the whole program in one picture, and it uses the colour rules below (gold = earned, purple = the effort you're about to make). The app icon sets the mark over the CBE wordmark on a near-black field with a faint purple glow. Source: the `markSVG()` helper in `app.js` and the PNG icons.

**Type:** Barlow Condensed (SIL OFL, self-hosted in `fonts/`, no CDN) for numbers, names, titles and stamps: box-score type, tall and tight, so a target like `65 × 10/10` reads from arm's length. Body copy stays on the system font.

## Palette and what each colour means

| Token | Hex | Used for |
|---|---|---|
| `--bg` ink | #0d0d0d | background; dark-only, gym lighting |
| `--accent` effort purple | #6a5cdf (lines #9085e9) | actions, focus ring, focus-lift ★, rest timer |
| `--gold` career best | #e8b43a | **earned moments only**: a new heaviest set, a season CBE |
| `--good` | #0ca30c / #4cd64c | target hit, on pace |
| `--bad` | #d03b3b / #ff7070 | Behind, under the bar |
| `--muted` | #9c9a93 | secondary text (4.5:1 on every surface) |

Rule: **gold is earned.** If it shows up for something routine, it stops meaning anything. So the focus star moved from gold to purple (focus is a choice, not an achievement), and the gold "Career bests" tile, the card sweep and the haptic burst fire only for a new heaviest set. Rep records still get the 🏆 and a gold row outline, because they are real, but they happen on most hit days.

## Career: who you are as a lifter

The Career tab is the lifter's identity, built only from logged numbers (`career.js`, pure and tested).

- **Player card:** name, rank, signature lift (biggest number growth since the seed), sessions, career bests, targets hit, season CBEs. The frame is grey for a Rookie, purple for a Starter, and **gold foil only once a season CBE is won**. Share it as an image (drawn on a canvas on the phone; nothing is uploaded).
- **Rank ladder:** Rookie → Starter (finish a season) → All-Star (1 season CBE) → MVP (3) → Hall of Fame (6). Ranks follow the CBE program's own yardstick, so they can't be farmed.
- **Badges:** 14, each with the date it was earned; locked ones show exactly what earns them. No XP, no streak-for-opening-the-app.
- **Career line:** one row per season, like the back of a card: sessions, hit rate, career bests, change vs the bar, CBE.

## Voice

Riley's ethos, without quoting him: effort you can see in the numbers, no excuses, no hype.

- Lead with the number, then what it means. "25 × 11: the heaviest you've ever moved it."
- Short sentences. Periods, not exclamation marks.
- Earned praise only, generated from data. Nothing says "great job" on a missed day.
- Misses are stated plainly with the rule: "A miss holds your best: same target next time."
- Context explains, never excuses: "Context only. Everything still counts."
- Words: **career best** (not "career high": it is the B in CBE), **number**, **target**, **Behind**, **season**.

## Feedback moments

| Moment | What happens |
|---|---|
| Set ticked | light tap haptic; rest timer starts (if on) |
| Set beats a rep record | 🏆 on the button, gold outline pulses twice, short haptic, gold toast |
| Set is a new heaviest | all of the above plus a gold sweep across the card and a longer haptic |
| Lift finished | the card folds to one line with a stamp: TARGET HIT (green), BEST HOLDS (amber), plus 🏆 CAREER BEST in gold; the next lift scrolls up |
| Every lift finished | the Finish button pulses |
| Session saved | "Final" sheet: the rating counts up, stamps for targets / career bests / effort, the verdict, then anything earned today (badges, rank-up). Confetti only when something was earned |
| Season CBE | season-end sheet adds a gold banner with the rank and a Share button |

Motion respects "Reduce motion".
