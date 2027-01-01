# Working rules: CBE Tracker

For any AI or person who changes this repo. Read this, then README.md and IDENTITY.md.

- **What it is for:** VP lifts a little more than last time, and never loses his history.
- **Who uses it:** VP, friends and viewers: in the gym, one hand, often offline. SPEC.md has the product rules, RESUME.md the current state.
- **Tests that must pass before a push:** `npm test`
- **Every suite in one go:** `bash tools/check-all.sh` (made-up data, about 5 minutes; top of the file says what it needs)
- **Also, when sync or stored data changes:** see tools/e2e/README.md
- **Also, when scoring or progression changes:** `tools/histories.mjs` and `tools/e2e/rules.cjs` (how to run: top of each file)

## This app
- Every deploy: bump `VERSION` in `sw.js`, and add each new file to `ASSETS`.
- Lift history cannot be replaced. Any change to `store.js`, `cloud.js` or the import needs a test that starts from old data, and a backup branch first.
- `kit/` holds copies from Comp Kit. Change them there, not here.
- Gold and Clank are for a new heaviest only.
- A change to how a session is read needs a mark on new sessions (`RULES` in `logic.js`). Sessions without it keep the rules they were lifted under.

## How work is done here (VP, 28-29 Dec 2026)
1. **Goal first.** Before changing anything, write one line: what should be different for the person using the app. If there is a clearly better route to it, do what was asked and name the other route in one line.
2. **Finish line first.** For anything bigger than a small fix, write "done when" before starting: a test, a number or a state that someone else can check.
3. **The maker does not sign off.** First check: the tests listed above, then a look at the changed screen at phone size (390x844), light and dark where the app has both.
4. **Outside judge.** It gives a second opinion, not proof. Run it once, at the end, for a new feature, a redesign, a change to scoring, money, sync or stored data, and anything the public will see. In a Comp chat use the `comp-outside-judge` skill (ChatGPT and Gemini through Chrome). Without it, use one fresh session that did not build the change. Skip it for typos, version bumps and small fixes a test already covers.
   - Tell the judge: the goal, the finish line, who uses it, where the data lives, what was tested, what was not.
   - Never send: keys, tokens, private addresses or links, people's names, places, prices paid, unreleased video titles.
   - Check a judge's fact before acting on it. Sort each point: fix, disagree and why, or can't check.
   - A judge that did not run is not a pass. Write "not judged" and the reason.
   - Save what each judge said and what was done about it, one line a point, where the work is logged.
5. **Taste is shown, not guessed.** Look for something VP already approved or rejected (this repo's notes, his approved mockups). A new look needs his yes on a mockup before the build.
6. **Say what was not tested.** A headless browser is not an iPhone and not the Echo.
   - A change to sign-in, permissions or who can read what also needs a test that a signed-out visitor, another account and an expired link or session are all refused.
7. **Stuck twice the same way?** Stop, and name the tool, file or access that is missing.
8. **Prompts and task notes:** goal, finish line, real examples. No "you are an expert", no "double-check", no all-caps.

## Always
- Never invent or stretch a price, a fact or a test result. No dated source = leave it out.
- Never ask VP to log something by hand. Automate it or drop it.
- This file and every other file here can be read by strangers unless stated below: no secrets, no private links, no personal details.
- Ask VP first before spending money, deleting for good, changing an account or security setting, or putting a new public feature live.
- If this file and a file in the brain's `rules/` folder disagree, the brain wins. Correct this file in the same session, so the two do not drift.
