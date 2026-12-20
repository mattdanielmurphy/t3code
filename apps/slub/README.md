# Slub Code

An unofficial personal fork based on T3 Code, with the current pin in [overrides.json](overrides.json).
It is not affiliated with or maintained by T3 Tools. The green Slub icon, the small
Slub mark in the sidebar and the built-in Slub theme distinguish it from the
official app. `bun run icon` redraws the icon files (it needs Chrome and the
shared stamp drawing in `~/projects/pages/site/muzak-icon-stamp`).

The fork includes both this overlay and direct edits in the web, server, desktop,
mobile and shared packages. Review both kinds of changes during upgrades.
The build imports upstream's Vite and desktop bundler configurations, redirects
the few replaced modules, and applies checked, exact source edits to the rest.
It does not copy the web application into this package.

The build renames displayed T3 Code text to Slub Code across web and desktop
translations, server messages, MCP descriptions, and injected agent context.
It also renames standalone T3 product text and connector display-name parameters.
Most functional names (environment variables, packages, paths, MCP IDs and
tools) stay upstream. Slub has its own app identities, slubcode scheme and relay;
see [MOBILE_AND_RELAY.md](MOBILE_AND_RELAY.md) for iOS and relay setup. T3 Connect and T3 Chat remain the
names of external services. `scripts/branding.ts` holds the checked functional
exceptions and output allowlist: three legacy Chromium directory lookups and
two invisible translation lookup contexts. New matches in functional contexts
fail the build. Translation catalogs get matching hashes for renamed messages.
Source maps exclude embedded upstream sources and rename compiler snippet names.
The copied web manifest and every fallback favicon also use Slub branding.
Both `build` and `smoke` scan all generated client/server/desktop text for
unreviewed T3 Code occurrences. Builds delete the old app output first so
obsolete hashed chunks cannot enter a package.

## Build, verify, and run

Use the repository's Node version, `vp`, Bun, and Xcode 26 or later on macOS 26.
Install workspace dependencies from the repository root:

```sh
vp i
cd apps/slub
bun run typecheck
bun run test
bun run build
bun run smoke
bun run start
```

`build` puts the web client, server, desktop bundles, and Apple Speech helper
inside `dist/app`. It builds the native helper from a small temporary staging
directory here and deletes the previous one. The source launch uses
`apps/slub/tmp/home`, and every smoke run gets a new `tmp/smoke-home-*` directory,
deleted when the run passes (a failed run's home is kept for a day).

Nothing in apps/slub moves output to the Trash: rebuildable output is deleted
outright, and `tests/noTrashOutput.test.ts` fails if a script, stage or test
fixture names `~/.Trash` (on 2026-12-17 such leftovers had filled 311 GB).
Both the backend and Chromium profile stay in that selected home. Source launches
never attach to your installed app's database.

`smoke` runs Electron with an invisible window, checks automatic dictation
configuration before visiting Settings, checks the displayed shortcuts, saves
`tmp/smoke.png`, and closes its own app. It does not record the microphone.
Source artifacts use links to installed workspace dependencies, so keep the
checkout and its dependencies in place when running them.

## Package

After a successful build, run this from `apps/slub`:

```sh
bun run package
```

This creates an ad-hoc-signed macOS `.app` in `release/<timestamp>/`, including
its runtime dependency graph and Apple Speech helper. The exact path is written
to `dist/package-path.txt`. Packaging does not install or open it. The app is
for local use; it is not notarized for distribution. Windows and Linux packaging
are not implemented here.

**A packaged launch keeps its server data in `~/.slub` unless `T3CODE_HOME` is set.**
Only one backend may own a home. The Slub Chromium profile lives under
`<T3CODE_HOME>/slub-electron` (default `~/.slub/slub-electron`).
`scripts/switch-over.sh` (run from Terminal.app) quits the app, moves an old
`~/.t3` to `~/.slub` once, leaving a `~/.t3` link, and installs the newest package.
The app also opens `slubcode://` links, treated like `t3code://`. For packaged tests, keep the Mac
login `HOME` and leave `CFFIXED_USER_HOME` unset. Redirecting `HOME` to an empty folder can make
macOS ask to reset the keychain on every launch. Isolate each profile with `T3CODE_HOME`.
Automated launchers can use `smokeEnvironment(profilePath)` from `scripts/smokeEnvironment.ts`
to check for a default keychain before starting Electron. Use a test VM for full account isolation.

```sh
T3CODE_HOME="$PWD/tmp/package-home" "$(cat dist/package-path.txt)/Contents/MacOS/Slub"
```

Do not use `~/.slub/userdata` (or `~/.t3/userdata`) for development or tests. Upstream automatic app
updates are disabled by default so they cannot replace this fork.

**Update Slub Code Now:** choose **Slub Code → Update Slub Code Now** on macOS to
install the newest prebuilt update and reopen the app (building it first if it is
not ready yet). It starts right away, without a confirmation, using the checkout in
`~/.slub/owner.json` (or `~/projects/slub-code`), and leaves the installed app
running if the build or install fails. Logs are in `~/.slub/self-update.log`; only one
update runs at a time. For development, `~/projects/slub-code/apps/slub/scripts/rebuild.sh --foreground`
still builds your checked-out working tree with the output on screen.

## Release a notarized download

With the Developer ID Application certificate in the login keychain, `bun run package`
signs every binary with the hardened runtime (entitlements in `assets/entitlements.mac.plist`).
Then:

```bash
bun run release
```

makes `Slub-Code-<version>.dmg` next to the package, signs it, notarizes it with the
`slub-notary` notarytool keychain profile (`SLUB_NOTARY_PROFILE` to change), staples it and
checks Gatekeeper accepts it. The path goes to `dist/release-path.txt`. Share it as a GitHub
prerelease on the fork, for example
`gh release create slub-code-<version>-test.N "$(cat dist/release-path.txt)" --repo mattdanielmurphy/t3code --target slub --prerelease`.

## Ship web changes without a restart

When a change only touches the web client (most Slub overrides do), ship it to the
installed app while it runs, so agents keep working:

```sh
bun run ship-web             # build the web client and ship it to ~/.slub/web
bun run ship-web --rollback  # go back to the previous shipped bundle
```

Open windows check within a minute. Hidden windows reload automatically. Visible
windows offer **Reload interface** in the sidebar, or in a notification if the sidebar
is closed. Reloading leaves the server and its running threads alone. Drafts survive
the reload. Browsers connected to this Mac get the same bundle.

Every build records the full native build key and a separate hash of the shared
packages, IPC, RPC, auth, static routes and associated overlays. If only backend
implementation changed alongside the web client, the updater copies the audited
renderer from the full build and targets the installed key. Both desktop and HTTP
require a matching target and matching interfaces. When the app changes, it stops
using that targeted copy. Older apps without an interface hash accept only an exact
native key match. A changed interface waits for the full app. Add new client-facing
surfaces to `webInterfaceKey` before shipping a client that depends on them.
Use `--home` and `--app` to select a test profile and package.

## Alpha window

A second desktop window for trying web changes before every window gets them. It runs
its own web lane, `~/.slub/web/alpha`, against the same local backend, on its own origin
(`t3code://alpha`), so its local storage is separate from the main window's.

- **Open it:** app menu → **Open Alpha Window** (brings an open one forward), or
  `open -g slubcode://alpha` (opens it behind your current app and leaves an open one
  alone). It opens once per launch by default. Toggle **Open Alpha Window on Startup**
  in the app menu to change that. Closing it leaves the daily window alone.
- **Tasks** shows existing threads and scheduled tasks. **Show full controls** brings back
  the full workspace on the same conversation. This preference stays in the alpha window.
- **Ship to it:** `bun run ship-web --alpha` builds the checkout you run it in and flips
  only the alpha link. The alpha window reloads by itself within a few seconds, even
  when visible. Stable windows keep their bundle.
- **Roll back:** `bun run ship-web --rollback --alpha` goes back to the previous alpha
  bundle; with none left it removes the alpha link.

With no compatible alpha bundle (none shipped, or its compatibility key differs from the
app's), the window shows whatever stable shows, and its sidebar tag says
"Alpha · same as stable"; otherwise the tag shows the alpha build time. The same
compatibility-key refusal, `--home` and `--app` apply. Pruning keeps three bundles per
lane and never deletes one either link points to.

Not in the alpha window: previews (they attach to the main window), file drag-in, paste
as text, saving or copying media, and menu actions such as Settings and zoom, which act
on the main window.

## Find a thread from the conversation

In the sidebar search or command palette, try “the project where we discussed
vehicle engines and acceleration, but not airplane tests”. The words can be in
different messages. Use “without”, “excluding” or a minus sign before a word
to leave out a topic. A matching title, project or user request rules out the
thread. An assistant aside is skipped on its own. Double quotes around the
whole query still ask for an exact phrase.

Descriptions use up to eight searchable clues and four exclusions. At least one
positive clue needs to occur in a visible message. On the packaged Mac server,
[Apple’s English sentence embedding](<https://developer.apple.com/documentation/naturallanguage/nlembedding/sentenceembedding(for:)>)
compares the request with up to twelve short excerpts. This runs locally, with
no API key, network model call or stored embeddings. Clue matching still works
if the model is unavailable. Ordinary keyword searches skip it.

## Local document search

Slub Code checks for QMD in the background when the desktop host starts. The
`t3_qmd_search` agent tool requires Node.js and Bun on the host for automatic setup and returns paths and titles from its own `slub-code`
index. Only folders explicitly added to that index are searchable. It uses
keyword search and refreshes the index at startup and during later searches.

From `apps/slub`, add a Markdown folder with
`bun run setup-search collection-name /path/to/docs`. For an installed app without the source checkout, use `qmd --index slub-code collection add /path/to/docs --name collection-name` on the host. Run `bun run setup-search`
to see the local index status. Each host has its own collections.

## Automatic updates from your local branch

From `apps/slub`, opt in with `bun run self-update --install`. The launch agent runs
when the local `slub` branch changes (and every five minutes as a backstop) for the
checkout in `~/.slub/owner.json` (`repo`, falling back to `~/projects/slub-code`).
It never pulls or builds your working tree: it uses the sibling `slub-code-update`
detached worktree. Once the branch has been still for a minute, every new commit is
prebuilt; a pending package for an older commit is replaced, and a package the
installed app already contains is never installed (the web stamp records the full
`commit`). Compatible web changes ship without a restart. Other changes build once,
then wait until no runs are active and either you have been idle for ten minutes or
Slub Code is in the background. The app reopens without taking focus. If its new
server does not answer within 90 seconds, the exact previous app is restored from
`~/.slub/rollback`, which keeps only the app replaced most recently. `package`
keeps only the newest `release/<timestamp>` package. After each build the updater
logs its output size (release, dist, tmp, rollback), deletes anything beyond one
package and one rollback app, clears its own build stages above a 4 GB cap
(`SLUB_DISK_CAP_MB`), and warns in the log if Slub build output still reaches the
Trash. Failed commits are skipped until the branch advances.

The sidebar shows how long the current app package has been ready and why it is
waiting. **Reload interface** applies a compatible web update independently.
**Restart app** is available when the local server is idle. Starting a new thread
while idle offers **Restart** or **Start anyway** before opening an empty draft.
A returning window can also offer a restart. If a turn starts while the prompt is
open, the updater leaves the package waiting.

The menu and build progress button request `--install-now`, which can queue an
install during a build. That skips the foreground delay only. The idle prompt uses
`--install-if-idle` for an already prepared package and never queues a later
restart. Both paths check for active turns again just before quitting. A failed
activity check leaves the update waiting.

`bun run self-update --now` runs a tick, `--status` prints the bar status, and
`--uninstall` removes the launch agent. Logs are in `~/.slub/self-update.log`;
the bar reads `~/.local/state/selfupdate/slub-code.json`. Build and pending state
live in `~/.slub/self-update`. Manual rebuilds and automatic updates share a lock.
For isolated checks, `--home <data-dir>` selects a test Slub home (with an
`owner.json` and `userdata/statev2.sqlite`), and `--app <path>` selects a test app.
The status folder is placed beside that data directory, and the rollback copy inside it. The optional
`--health-timeout <seconds>` shortens the 90-second probe window for tests.

## Setting defaults, change log and votes

`defaults.json` holds Slub's own defaults; it is applied over the compiled ones (the snooze presets are the first entry). On the owner's machine (`~/.slub/owner.json` names a checkout that contains `apps/slub/defaults.json`) a changed settings row shows **Make this the default**, which edits `defaults.json`, appends to `DEFAULTS_LOG.md`, commits just those two files and tries to push. Promote the old value again to undo it. Everyone else sees a muted dot on a changed row, "Default: …" on its reset arrow, and **I think this should be the default**, an anonymous vote sent to `feedback/` (see its README; nothing is deployed until you run `bun run feedback:deploy`). The vote carries the key, the value only when it holds no free text, the app version and a random install id; if the backend is unreachable the vote is queued and retried. Server settings changes are appended to `<logsDir>/settings-changes.jsonl`; device settings changes go to a capped list in the browser's local storage (`slub.settingsChanges.v1`). Credentials are never logged, voted on or promoted. Rows are matched by `settingKeys` or by the id table in `settingRowKeys.json`; a row with neither shows the dot only. Web and desktop only, English copy only.

## Sentence completion

Desktop and web leave inline completions to tools such as Cotypist. Typing corrections,
including emphasis and spelling, stay active. The older predictor below is available
for comparison in tests with `VITE_TEST_COMPLETIONS=1` in test mode.

Tab accepts the next word, including trailing punctuation and space. Shift-Tab,
Option-Tab or a tap takes the whole suggestion. Escape dismisses it. Mac and
iPhone check spelling locally as you finish each word. Backspace immediately
restores your spelling and skips that correction for the session. A letter
after a period restores the original file name.

Slub Correct tracks the letters you typed while you fix a typo. Type
`MAXMIU`, erase the last three letters, then type `IMUM` and a space.
The composer italicizes the finished word. Press Backspace immediately
to return to `MAXIMUM` without the space. Another Backspace deletes the
last letter. Pasted text and manual italics stay outside this shortcut.

When all caps turn into italics, an exclamation point or repeated question
and exclamation marks go inside the emphasis. A lone question mark goes
inside for a one-word reaction like _Really?_ and outside for a question
like “Did you mean _today_?” Periods and commas stay outside.

The composer uses the
open thread and can also run a local model. On Apple silicon, run
`bash apps/slub/scripts/installSentenceModel.sh` once to download the runtime and
[1.7B model](https://huggingface.co/johnlakness/Qwen3-1.7B-Base-mlx-4Bit). After setup, completion works offline. Existing 0.6B installations work until upgraded.

To let this Mac reuse common phrasing, create an empty file named
`~/.slub/sentence-completion/learn-from-sent`. Move it to the Trash to turn
learning off and clear the in-memory matches on the next request. This is off
by default. The desktop helper uses read-only access to the local Slub history.
It checks up to 5,000 recent user messages, keeps only common English phrases
seen in at least two projects, and refreshes after ten minutes of use. Those phrases also provide examples to the local model. It
doesn't train the model, save an extra copy of messages or sync a profile.

## Dictation and shortcuts

- `Cmd-D` starts or finishes dictation. `Cmd-Shift-D` toggles the diff.
  Both apply outside terminal focus; terminal split shortcuts are preserved.
  Explicit custom keybindings continue to take precedence.
- Long recordings use ordered background transcription requests, with a quiet
  frame preferred between 3:58 and 4:00 and a hard four-minute chunk ceiling.
  Capture continues across requests. If two chunks remain unfinished, the app
  warns; a third unfinished chunk stops capture while transcription catches up.
- First run selects a saved Groq key first, then a saved OpenRouter key whose
  catalog contains the configured transcription model, then Apple Speech,
  another saved cloud key, or an installed environment engine. An explicit
  previous choice or opt-out is preserved. Microphone permission is requested
  when you start dictation, not during startup.
- On macOS 26, Apple Speech works without a cloud key and downloads its language
  model through Apple's preparation flow if needed. An older system with no
  saved key and no installed environment engine still needs an engine configured.
- Groq rate-limit fallback uses the existing OpenRouter key when available;
  OpenRouter requests may be billed. Existing cleanup instructions remain in
  effect. The inherited Groq changes also keep profanity in the default cleanup
  prompt and remove Apple's etiquette replacement option in the staged helper.
  Groq and OpenRouter Whisper requests also send a short uncensored `prompt`
  (spelled-out swear words, then your custom words) because Whisper otherwise masks
  coarse language; `whisperPrompt.ts` keeps it under Groq's 224-token limit.

To import an existing Groq key, the optional `seed-groq-key` script takes the
path to its environment file and `--base-dir <isolated-home>` for testing.
It writes through the app's speech settings store and prints presence flags,
never the key. The existing database is opened read-only, without migrations;
start the app once before importing into a new home. Importing a key does not
change the running app's selected dictation destination or enable a provider
its installed build does not support. An older upstream build can discard the
unknown Groq setting when it later saves settings, so switch to Slub after import.

## Weekly stable upgrade

The Slub Code project task **Upgrade Slub Code to the latest stable T3 Code**
runs Mondays at 08:00 Alberta Time (14:00 UTC), starting December 21, 2026.
Use this one task. Record each attempt in [the upgrade log](audits/weekly.md)
and the existing Weekly stable upgrade entry in the local ai-os request ledger.

When a new release is available, give Matt a short product update, even if
installation is blocked. Read the release notes for every intervening stable
tag. Explain what T3 added, what actually reached the installed app, what
is only in the candidate and which features Slub already had. For each
meaningful overlap, describe the effect on the user and recommend what to
keep. Ask only about choices that need Matt's judgment. Keep test counts and
technical repair steps in the log. An already-current check stays quiet.

1. Start in `/Users/matt/projects/slub-code`, even if the scheduler supplied another
   checkout. Inspect active threads, the log, `git status -sb`, `git worktree list`
   and `git branch --list 'upgrade/*'`. Coordinate with the owner of an active
   candidate. Resume unfinished work in its existing worktree. Never reset,
   clean, stash or interrupt another session. If the candidate has a pending
   merge, run `bun apps/slub/scripts/upgrade.ts --check-merge` there. It lists
   unresolved paths and overrides that still fail against the working files.
   Exit 2 means work remains. Check the live pin and latest stable release
   separately. Do not start a second merge or silently change the target.
2. Verify the live branch is `slub` and fetch `git fetch --no-tags origin slub`.
   Compare live and origin commits and pins. Run `bun apps/slub/scripts/upgrade.ts`
   from the root. It verifies the remote pin and release ancestry, using only
   stable vX.Y.Z tags advertised by pingdotgg/t3code. Check the corresponding
   GitHub release is published and stable. When both trees already contain the
   current pin and release commit, log the date and both tags and stop quietly.
3. Create a clean linked worktree on a new `upgrade/` branch at current
   `origin/slub`. Do not use the self-updater's checkout. Rerun the same
   command there. Exit 2 means review is required. Read the printed report
   under the worktree's Git directory. It checks a merge preview including
   Slub-only files and direct edits. Review the release notes, overlapping
   features and changed sources manually, including Groq, long recordings,
   the iOS composer, authentication, storage and the private relay. A skipped
   duplicate check leaves that decision open.
4. Set `release` to the full upstream commit printed by that audit. Run
   `bun apps/slub/scripts/upgrade.ts --apply "$release"` in the candidate.
   This starts a merge without committing or updating the pin. Resolve and
   stage conflicts and port broken overrides. Repeat `--check-merge` as needed.
   This check leaves the pin and hashes untouched. A clean list only verifies
   file presence and exact matches. Preserve Slub behavior and data.
   Inspect replacements and exact edits against the actual merged inputs.
   Link the owner's ignored relay settings as in `scripts/self-update.sh`
   without printing or copying secrets.
5. After review, run `bun apps/slub/scripts/upgrade.ts --accept-overrides "$release"`.
   This validates staged sources before changing the candidate pin and hashes.
   Slub's package version stays independent. The command runs `vp i` at the
   root, then these checks from `apps/slub`. If a check fails, repair the
   candidate and rerun the checks directly, starting with `bun run features`,
   `bun run typecheck`, `bun run test --testTimeout=60000`, `bun run build` and `bun run smoke`.
   Exercise changed features, including staged mobile sources and isolated
   app data. Inspect the diff, scan for secrets and commit the verified merge.
   If origin advanced, integrate the new work and repeat verification first.
6. Fast-forward the live branch only when safe and push only to `origin/slub`.
   Fetch it back, verify `git merge-base --is-ancestor "$release" origin/slub`
   and inspect `git show origin/slub:apps/slub/overrides.json` for the new pin.
   Use the [personal updater](#automatic-updates-from-your-local-branch) and
   check the installed commit stamp. Never force a restart, interrupt a turn
   or publish a release. Log fetched, merged, remote and installed states
   separately. If blocked, keep the candidate, record its path, checks and
   next step, and leave the working version intact.

## Feature list and upstream overlap audit

[`SLUB_FEATURES.md`](SLUB_FEATURES.md) lists every Slub feature: what it does, the
overlay files and upstream overrides it uses, the upstream area it overlaps, and the
upstream modules its own code imports. It is generated; edit `features.json` and run:

```sh
bun run features
```

`bun run test` fails when an entry in `overrides.json` or an overlay source file
belongs to no feature, or when `SLUB_FEATURES.md` is stale. A new override therefore
needs a feature in `features.json` (or a new feature) before the tests pass.

Before the weekly upgrade, run the overlap audit from `apps/slub`:

```sh
bun run audit                      # pin → newest stable upstream tag
bun run audit -- --target v0.1.16  # a published stable tag at or after the pin
bun run audit -- --no-ai           # git checks only, no Claude call
```

It fetches the selected upstream refs, reads stable release notes (`gh release view`) and commits between
the pin and the target, then reports each feature as one of:

- **duplicate**: T3 now ships the same capability. The report gives a
  "keep ours / take T3's" decision line with a suggestion.
- **conflict**: an exact source edit no longer applies, T3 changed a file Slub replaces
  wholesale, a deleted file or a missing export breaks Slub's imports (all "must fix"),
  or T3 changed files the feature depends on while the edits still apply ("review").
- **safe**: nothing the feature depends on changed.

The conflict checks are plain git. Only the duplicate (and "same behaviour, different
direction") judgement asks Claude (`claude -p`, Sonnet, no tools), from the commit list,
release notes and the commits that touch each feature. The report is saved in
`audits/<date>-<pin>-to-<target>.md`; the command exits 2 for Git conflicts, duplicates or
must-fix changes. With no arguments, the upgrade command runs the Git checks
without an AI call. Only `--apply` starts a merge. Only `--accept-overrides`
updates the candidate pin and hashes.
[First report](audits/2026-11-28-v0.1.13-to-v0.1.14-nightly.20261128.5413.md).

## Override inventory

The table below lists every upstream file shadowed by this build. `overrides.json`
is authoritative and records each source blob, replacement path, exact edit,
and upgrade-review flag. New Slub modules such as the segment coordinator and
first-run bootstrap have no upstream file to shadow.

| Upstream file                                                   | Why it is shadowed                                                                                  |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `apps/web/src/speech/browserPcmCapture.ts`                      | Bounded background transcription without a five-minute capture stop                                 |
| `apps/web/src/speech/browserVoiceInput.ts`                      | Bounded background transcription without a five-minute capture stop                                 |
| `apps/web/src/speech/pcmWorklet.ts`                             | Bounded background transcription without a five-minute capture stop                                 |
| `apps/web/src/speech/voiceInputSession.ts`                      | Bounded background transcription without a five-minute capture stop                                 |
| `packages/shared/src/keybindings.ts`                            | Dictation on mod+d, diff on mod+shift+d; terminal shortcuts preserved                               |
| `apps/web/src/branding.ts`                                      | Prominent unofficial app name                                                                       |
| `apps/web/src/components/T3Wordmark.tsx`                        | Replace the protected upstream wordmark                                                             |
| `apps/desktop/src/app/DesktopEnvironment.ts`                    | Unofficial identity and own app ID                                                                  |
| `apps/desktop/src/app/DesktopConfig.ts`                         | Weekly audited upgrades replace the upstream auto-update feed                                       |
| `apps/desktop/src/app/DesktopUserData.ts`                       | Own Chromium profile under the selected T3 home, isolated from the official running app             |
| `apps/web/src/routes/__root.tsx`                                | Mount automatic dictation configuration once after local authentication, including the welcome page |
| `packages/contracts/src/speech.ts`                              | Groq cloud speech provider; cleanup prompt keeps profanity verbatim                                 |
| `packages/contracts/src/settings.ts`                            | Groq cloud speech credential and dictation destination                                              |
| `apps/server/src/speech/CloudSpeech.ts`                         | Groq Whisper endpoint on the OpenAI-style multipart path; verbatim `prompt` for Groq and OpenRouter |
| `apps/web/src/components/settings/VoiceSettingsPanel.tsx`       | Groq logo in the Settings → Voice provider picker (otherwise it shows Grok's)                       |
| `apps/server/src/textGeneration/TranscriptionPostProcessing.ts` | Dictation cleanup keeps profanity verbatim                                                          |
| `native/apple-speech/AppleSpeechEngine.swift`                   | Apple speech keeps profanity: no etiquette replacements (applied to a staged copy at build time)    |
| `apps/web/src/i18n/translations/de.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/en.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/es.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/fr.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/ja.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/ko.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/pt-BR.json`                     | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/ru.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/sv.json`                        | Four long-dictation backlog warnings                                                                |
| `apps/web/src/i18n/translations/zh.json`                        | Four long-dictation backlog warnings                                                                |

## Verification limits

The focused tests cover chunk ordering and PCM preservation, quiet boundaries,
backlog and cancellation behavior, keybinding defaults, first-run selection,
Groq request and fallback behavior with mocked transport, translation additions,
and upgrade reporting. The desktop smoke check exercises the built app with a
separate home. A real microphone, actual macOS microphone permission interaction,
paid-cloud fallback, and a complete future upstream upgrade still need a real
end-to-end check. Slub iOS configuration and relay provisioning use audited staged
overlays; account setup, deployment, archive/signing and real push delivery still
need the credentialed checks in [MOBILE_AND_RELAY.md](MOBILE_AND_RELAY.md).

## Install and stay updated (no build)

Anyone can install the newest release and get an hourly update check with one line:

```sh
curl -fsSL https://raw.githubusercontent.com/mattdanielmurphy/t3code/slub/apps/slub/scripts/update.sh | zsh -s -- --setup
```

It installs `~/.slub/bin/slub-update`. The hourly check first refreshes that script from GitHub,
then installs a new release while Slub Code is closed, or while it is open but idle (no agent
running, and either 10 minutes without input or another app in front); it reopens it in the menu
bar. Otherwise it notifies once per release. **Slub Code › Update Slub Code Now** (or
`~/.slub/bin/slub-update`) updates at once: it quits, replaces and reopens the app. Releases are
tagged `slub-code-*` on the fork; the owner publishes one with **Send Mac Build to Tyler…** in the
app menu (`apps/slub/scripts/share-mac.sh`).
