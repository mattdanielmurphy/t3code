# Slub verification — 2026-11-28

The current fork builds and runs with a separate test home. The previously
committed Groq integration was preserved when finishing this verification.

- **Focused tests:** 17 pass across five files. These cover the ported segmented
  transcription, quiet boundaries, PCM ordering, backlog/cancellation, default
  shortcuts, first-run engine selection, mocked Groq and fallback requests,
  upgrade reporting, and all locale warnings.
- **Typecheck:** passes for the Slub package; the repository change gate also
  reports passing typechecks for 44 affected packages. Existing Effect schema
  suggestions are informational.
- **Build:** web, server, desktop bundles, and the Apple Speech helper compile.
- **Desktop:** an invisible Electron run with a fresh isolated home selects
  Apple Speech without a Settings visit, reports 45 supported locales, reaches
  the main app, and shows `⌘D` for dictation and `⇧⌘D` for diff. The app closes
  its owned backend when the check finishes.
- **Packaging:** the local macOS app packages successfully and passes ad-hoc
  code-signature verification. It was not installed or opened against real data.
- **Upgrade inspection:** the live read-only fetch reports `v0.1.13` as the
  newest stable tag, ignores the newer nightly tag, and reports all 27 recorded
  override bases matching. No upgrade merge or rebase was applied.
- **File boundary:** the complete diff from `v0.1.13` contains only `apps/slub`
  files and the workspace lockfile. No upstream source file was edited.

The final `vp run check:changed v0.1.13` gate passes formatting, lint, unused
patch checks, both unused-code checks, and typecheck. Its test step fails because
root Vitest also discovers an unrelated copied checkout under
`tmp/wt-question-dictation`. That copy's Effect tests fail during suite loading.
The separate Slub suite passes; the unrelated checkout and upstream test
configuration were left alone.

The final cleanup removes duplicate locale override entries and unrelated
translations copied from later upstream work. Each of the ten locales at the
stable pin now receives exactly the four long-dictation warnings. A regression
test checks both unique override paths and preservation of existing translations.
The build also moves old native staging directories to Trash.

A real microphone, actual OS permission interaction, actual Groq dictation
through the app, and paid-cloud fallback were not exercised here. The source
desktop launch passed; the packaged app's runtime remains untested. The weekly
audit was exercised without applying a future stable upgrade.

See [README.md](README.md) for build/run/package commands and the complete
shadowed-file inventory, and [overrides.json](overrides.json) for audited blobs.
