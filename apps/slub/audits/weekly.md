# Weekly T3 upgrades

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
