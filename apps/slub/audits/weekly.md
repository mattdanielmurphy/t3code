# Weekly T3 upgrades

## December 16, 2026 · v0.1.13 → v0.1.16

**In progress.** The published stable release [v0.1.16](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16)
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
