# Weekly T3 upgrades

## December 21, 2026 · v0.1.13 → v0.1.17

**First Monday run confirmed. Fetched only for v0.1.17.** The published
[stable release](https://github.com/pingdotgg/t3code/releases/tag/v0.1.17)
matches upstream tag `7d83e0cad934e53da313b1e4e410695d9706669d` and descends
from v0.1.16. Live and origin/slub at `cc6b925e43` contain v0.1.13 and
neither newer target. The installed Mac stamp matches that commit. The other
web stamp `8121fe83fb` has a different compatibility key and the same old pin.
No upgrade merged into slub, no install or distribution, no changed hashes.

The previous owner finished its turn. Resumed the locked worktree
`tmp/weekly-20261216` with its staged and unstaged work intact. Its pending
merge remains v0.1.16 at `64fe9a63cd58`. The December 17 list below covers
v0.1.14–16 in that candidate. The v0.1.17 changes are outside it.

- v0.1.17 lets a model hear a voice note. Keep sending audio an explicit
  choice separate from Slub's editable dictation, local retries and Groq.
  Check consent, a draft reset mid-recording, recovery after five minutes,
  and exactly one insertion after concurrent edits on desktop and phone.
- Keep Slub pairing and private relay. T3 now remembers the last route per
  environment. Test reconnect, account switching and offline attachment retries
  without exposing one account's data to another. Keep hosted analytics and
  database sizing out of the personal relay.
- T3 adds terminal links in the thread browser, repository-specific GitHub
  accounts, broadcast masking, grouped pasted-key review, moving threads
  without projects to another machine and `/fork`. Keep Slub's existing
  browser and thread routing. Check which machine and account receive each
  action, and preserve history and files during moves.

### Verification and next check

- The live preview covers 7,126 commits and 207 Git conflicts, with 74 of
  84 flagged feature areas at risk of breakage or lost changes. Duplicate
  review was manual. See `tmp/dec21-v17-audit.md` inside the candidate.
- Initial v0.1.16 resume had zero unresolved Git paths and 38 of 298
  failing overrides. Slub typecheck passed. 578 of 593 tests passed.
  Failures include iPhone sign-in, relay, paste, Markdown and thread cards.
  The build reported 19 errors, including the sidebar and command palette.
  No viable build for isolated smoke. Logs are in candidate `tmp/dec21-*.log`.

### December 21 repair pass

- Resumed v0.1.16 in place. All 38 exact-edit failures cleared. The updated
  recorder keeps recovery alongside PCM16 and partial text. Private relay
  code omits the hosted database health job. Added the compact shell policy
  for settlement history and both Polish catalogs. Updated the iPhone card
  test to check the draft icon and the configurable thread icon separately.
- Final check found zero unresolved Git paths and zero missing matches in
  301 overrides. All 298 earlier hashes and the v0.1.13 pin are unchanged.
  Slub typecheck, desktop build, branding and isolated Electron smoke passed.
  The launcher, shortcut labels and alpha window ran with disposable data.
  See candidate `tmp/dec21-final-*.log`. Nine compact shell tests passed in
  an isolated source mirror including omitted, empty and populated history.
- **583 of 593 tests passed.** The other ten stop on changed source hashes
  before mobile, relay or sign-in behavior can run. The separate source
  mirror also reported web, mobile and relay type errors. Some missing
  imports come from files excluded from the mirror. No phone or relay
  runtime sign-off. The Antigravity service rejected quota verification,
  so the lead handled repairs locally.
- **Next check** — preserve both the index and unstaged edits in this locked
  checkout. Review the 266 changed inputs, especially the 32 marked loud.
  The acceptance command requires the newest release, while MERGE_HEAD is
  v0.1.16. Preserve the resolutions when carrying them forward to current
  Slub and v0.1.17. The newer release touches 235 of the 301 inputs and
  later Slub commits touch 79. Repeat the overlap audit against that exact
  pair, review conflicts and replacements, then run the acceptance and
  verification steps in the weekly procedure. No live integration or install.

## December 17, 2026 · What changed since v0.1.13

**None of the three newer T3 releases is live in Slub.** The Mac's installed
web bundle advanced to `3a20c2dc9d`, which includes the weekly upgrade checks.
Both that build and `origin/slub` at `986f7364f6` still use T3 v0.1.13. The
0.1.14 on Slub's own package is a separate version number.

### What's waiting in the upgrade

- [T3 v0.1.14](https://github.com/pingdotgg/t3code/releases/tag/v0.1.14)
  adds handoff of a conversation to another machine, project moves with
  missing-folder recovery, saved searches, image annotation and controls
  for which tools and skills each thread can use.
- [T3 v0.1.15](https://github.com/pingdotgg/t3code/releases/tag/v0.1.15)
  adds optional read-aloud, bulk actions on iPhone, sending a message and
  advancing to the next thread with Command-Enter, and easier sign-in and
  approval of another machine.
- [T3 v0.1.16](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16)
  adds beta groups across projects and machines, separate desktop windows
  per thread, a panel for following subagents, terminal search, quoting lines
  from a file, and attachments up to 2 GiB locally or over direct Tailscale.
  It removes the five-minute recording limit, lets you reorder queued messages
  and adds Escape to stop a running turn when the shortcut is available.

The source for these releases is in the isolated merge. I checked the new
group dialog, pop-out host, subagent panel, machine handoff dialog and file
selection toolbar against v0.1.16. Their contents match the release. None
exists in the installed source revision. This is a source check. The build
still fails, so these features have not passed an app smoke test.

### Where Slub already does something similar

- **Voice.** Slub already saves audio and retries failed recordings. Keep
  Groq, recovery and the speaker's wording. Take T3's faster mic preparation
  and longer recordings. Test an interrupted recording longer than five minutes.
- **Read-aloud.** Slub already plays Speechify. The desktop candidate selects
  one reader. On iPhone the current merge can show both controls if T3's reader
  is enabled. Keep Speechify for existing users and show one playback control.
- **Moving threads.** Slub already has a project picker, agent moves and Undo.
  Add T3's drag-and-drop to the same action. Verify one move preserves history,
  drafts and project routing, and that Undo reverses it.
- **Keyboard and sidebar.** Slub confirms before stopping work, uses Escape
  to dismiss a prediction and keeps active threads first. Keep those behaviors.
  Give dismissal priority over Stop and offer T3's groups and windows as options.
- **iPhone.** Keep Slub sign-in, private relay, offline queue and app identity.
  Verify pairing and reconnect with isolated data before enabling new connection
  behavior. Do not switch the installed app to T3's separate mobile client.

No product decision is required to continue. The outstanding work is to make
these behaviors coexist and verify them. The December 16 entry below records
the failed checks and the checkout to resume.

## December 16, 2026 · v0.1.13 → v0.1.16

**Blocked before integration.** The published stable release [v0.1.16](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16)
resolves to `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff`. The previous pin
`v0.1.13` resolves to `bc0f04da94f64b5e487c598761a43b4cf06b2ac9` and is the
common ancestor. The release was fetched. The live and remote pin are still
v0.1.13. No v0.1.16 installation or external release.

The isolated worktree is `tmp/weekly-20261216` on `upgrade/weekly-20261216`.
Resume there after checking for an active owner. Its latest full report is
available with `git rev-parse --git-path slub-upgrade.md` in that worktree.

The first merge preview at `f06aef9a91` covered 4,564 upstream commits.
Both branches changed 177 of the 250 paths Slub edited outside its overlay.
Git reported 94 conflicts. Of 298 override inputs, 263 need review. The
preview flagged 245 distinct exact edits and 10 whole-file replacements,
affecting 58 of 70 features. Review the resolved tree again before accepting
hashes. Conflict markers can change the preview counts.

### Overlap decisions

- Upstream removed the five-minute cap (#52526) and added PCM16 streaming
  (#53101) and model preparation (#53103). Keep Slub's bounded background
  segments, recoverable recordings, verbatim cleanup and Groq support alongside
  the new protocol. A larger capture buffer alone loses the recovery guarantee.
- Upstream read-aloud (#35910) adds a second button and shared playback state.
  Reconcile the controls and preserve existing voice preferences, local playback,
  automatic reading and snooze behavior. Test old settings and one playback per turn.
- Upstream thread moves (#47234, #53170) now cover project changes. Resolve the
  two implementations against both persisted thread identity and Slub's
  project routing. A moved thread must retain its history and draft.
- The existing iOS app and private relay remain the targets. Preserve pairing,
  account isolation, outbox retries, keyboard and paste behavior. Upstream's
  additional mobile client is not a replacement for the installed Slub app.
- The translation format changed with General Translation v12 (#46460).
  Remap Slub messages and interpolation values in both clients before shipping.

One project task is enabled for Mondays at 08:00 ABT (14:00 UTC). The first
scheduled execution is December 21, 2026. This catch-up is a manual run.

### Candidate and verification

- Fetched v0.1.16. Started a real, uncommitted merge into `cf2aec5755`
  (then `origin/slub`) in the locked linked worktree above. Its second preview
  covered 71 features, with 59 flagged as breaking, 10 for review and 2 safe.
  The automated duplicate pass was off. The decisions above are manual.
- All 94 Git conflicts have resolutions in the index. The working tree also
  contains subsequent **unstaged** porting work. Keep both. Do not recreate
  the worktree, reset it or run a second merge. No override hashes changed.
- The latest read-only check applies 260 of 298 override inputs. The other
  38 still fail. They include the chat composer, assistant selection toolbar,
  sidebar, project moves, iPhone thread list, settings, and mobile Markdown.
  A match alone is insufficient for accepting a changed source or replacement.
- Ported the voice capture and recovery changes, adjusted mobile app identity,
  kept host and activity rate limits while dropping telemetry in the private
  relay, and kept the stricter upstream failure on unavailable tool discovery.
  Static checks cover these choices. Native and end-to-end behavior is unverified.
- On the existing v0.1.13 base, frozen installation, Slub typecheck, build and
  isolated Electron smoke passed. The full suite passed 579 of 590 initially.
  The three suites with timeouts passed 38 of 38 with a 60-second limit.
  The final upgrade and audit regression run passed 13 of 13 on the live branch.
- On the v0.1.16 candidate, frozen installation and Slub typecheck passed.
  Web, mobile and server source typechecks also passed. They do not validate
  every overlay. Focused checks passed for speech and recovery (36), mobile
  capture and outbox (45), web components (204), search (27) and branding (4).
- The latest full candidate suite passed 578 of 593 tests (83 of 91 files).
  The 15 failures cover mobile and sign-in source guards, thread cards,
  timeline and translation coverage. The build stopped with 19 errors,
  including CommandPalette, Sidebar, showThreadUndoNotice and WelcomePage.
  The new candidate could not be smoke-tested or installed.
- The weekly tooling and tests reached `origin/slub` in `e09bcc7e5e` and
  `2181ce0213`. Both the remote and the installed web bundle (`fb27cd5695`)
  still have the v0.1.13 pin and merge base. Slub's version remains 0.1.14.
  No active session was restarted. The scheduled task has yet to run.

### Resume the pending merge

1. After checking for an active owner, run this in the existing checkout.

   ```sh
   cd /Users/matt/projects/slub-code/tmp/weekly-20261216
   bun apps/slub/scripts/upgrade.ts --check-merge
   ```

   Exit 2 currently lists the 38 paths. Local evidence is in `tmp/resume.log`,
   `tmp/final-suite.log`, `tmp/final-build.log` and `tmp/candidate-ts.log` inside
   that worktree. The merge target must still be `64fe9a63cd58`.

2. Start with the composer, retry controls and iPhone thread list. Keep
   prewarming and retry from saved audio working together. Compare all 10
   changed replacements and check the translation keys and new Polish locale.
   Review the staged and working diffs before accepting any hashes.
3. Follow the remaining [weekly checks](../README.md#weekly-stable-upgrade).
   Account for later origin commits including predictions, paired quotes
   and Working order. Recheck the latest stable tag and repeat the full gates
   on the reconciled tree before advancing the live branch. Only then verify
   the remote pin, installed stamp and first scheduled run.
