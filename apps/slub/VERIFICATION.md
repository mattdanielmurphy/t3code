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

## Groq follow-up

The Groq provider, batch-only path, first-run preference, HTTP 429 fallback,
and fallback toast were already present in the committed overlay. No physical
upstream edit was needed: server and contracts are successfully transformed by
the same build plugin. The existing manifest flags all four Groq integration
points for prominent review during upgrades.

| Upstream source                                           | Build-time patch | Physical changes |
| --------------------------------------------------------- | ---------------- | ---------------- |
| `packages/contracts/src/speech.ts`                        | +6 / -1          | 0                |
| `packages/contracts/src/settings.ts`                      | +4 / -2          | 0                |
| `apps/server/src/speech/CloudSpeech.ts`                   | +5 / -3          | 0                |
| `apps/web/src/components/settings/VoiceSettingsPanel.tsx` | +6 / -0          | 0                |

The key importer now uses a read-only SQLite connection rather than the CLI
database initializer. With a fake key in an isolated existing home, import and
repeat import passed, and a SHA-256 check confirmed unchanged database bytes.
The real key was then imported once from your specified environment file through
`CloudSpeech.setKey`, without printing it, copying it to a test home, or starting
another backend. Presence checks afterward reported both Groq and OpenRouter
configured in your normal install's settings.

The full relevant existing suites passed: contracts speech/settings (44 tests),
server cloud speech/HTTP (12), browser Voice settings/voice input (33), and the
Slub overlay suite (17). That is 106 tests across 11 files. The existing upstream
suites run against upstream source; the Slub suite exercises the transformed
Groq contracts and server requests, first-run preference, and fallback. Slub
typecheck, formatting, and lint also pass.

The running installed app was not replaced or restarted. Saving the key alone
does not make that app dictate through Groq; the fork must be launched and its
actual microphone flow verified. The prior no-cloud-key fresh-home smoke test
used Apple Speech, while Groq selection with a saved key is covered by the
overlay tests.
