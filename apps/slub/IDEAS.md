# Slub Code ideas

## 2026-11-29 · Self-update, with the backend split from the frontend (like Muzak)

**Idea (Matt):** Slub Code should update itself whenever it safely can, and the backend should be separate from the frontend so we can ship more often, the way Muzak's player keeps running while its app updates.

**Take:** Strong, and cheaper than it sounds, because upstream already built half of it. T3 Code can run its server as a launchd service with a launcher that stages, trial-boots and rolls back server updates (docs/internals/07_server-updates.md), and the desktop app can connect to a server it doesn't own. So the plan is:

- Run Slub's server as that background service; the Electron app becomes a thin window onto it.
- Frontend-only changes (most Slub overrides, like the sidebar cards) ship by swapping the web bundle the server serves, no restart, agents keep working.
- Backend changes go through the launcher's staged update, held while any thread is mid-turn (like Muzak's "music playing" check).
- A launchd tick reuses hud-kit `selfupdate/selfupdate.sh`: build origin/slub, then swap when idle.

Risks: the server serving a swappable web folder is an upstream change (needs an override); the launcher protocol must stay compatible across upstream upgrades. Size: a few sessions.

**Update (2026-11-29, after reading the code):** the launchd-service split is dropped for now. The desktop app refuses to start while a service owns its data folder, so using upstream's launcher would mean pairing the Mac with itself as a remote environment, a large change in upstream's most complex area. Two lanes instead:

- **Web lane, done:** `bun run ship-web` swaps the web bundle in `~/.slub/web/current`; windows reload, agents keep running. A compatibility key keeps web bundles on the app they were built for. See README "Ship web changes without a restart".
- **Next:** a launchd tick that runs the web lane from origin/slub by itself.
- **Then, app lane:** hud-kit `selfupdate.sh` builds and swaps the whole app, only while no thread is mid-turn (`su_busy`), and rolls back if the new app doesn't come up.

## 2026-11-29 · Every code snippet is runnable, including inline code and Python/JS

**Idea (Matt):** All code snippets should be runnable (his screenshot: inline `mc play --id 787464206` had no Run button). If a snippet is plain Python or JavaScript, Run should run it with `python3` / `bun` automatically.

**Take:** Strong and small. Today the "Run in terminal" button only shows on fenced blocks tagged sh/bash/zsh/etc. (`apps/web/src/components/chat/MarkdownCodeBlock.tsx` `canRun`), so inline code never gets one. Plan: a small hover Run on inline code that looks like a command (first word is on PATH or a known CLI, no spaces-only prose), plus `python`/`py` fences → `python3 -c`/temp file and `js`/`ts` fences → `bun run` temp file. Risk: one click runs code an agent wrote; keep it a visible terminal run, never silent. Size: small.

## 2026-11-29 · Asana integration (on hold)

**Idea (Matt):** Probably want Asana integration, but hold off until we're sure we like Asana and are sticking with it.

**Take:** Right call to wait. A claude.ai Asana connector already exists (needs sign-in), so agents can read and write tasks without Slub code; a native integration only makes sense once Asana is where tasks actually live, and it would compete with the queue below. Size: big, parked.

## 2026-11-29 · Quick queue for tiny changes, with agents batch-building the approved ones

**Idea (Matt):** A way to very quickly jot tiny changes or small feature ideas without deciding on them or having Claude act right away, like `/queue`. Each item can be marked "OK for Claude to just build" (most things), and agents periodically look at those and build similar ones together to be efficient.

**Take:** Strong; it's `/queue` promoted to a real app feature. The `/queue` skill already writes IDEAS.md entries with a small/big size; the new parts are (1) a capture box that takes one line and returns instantly, (2) a per-item "auto-build OK" flag, (3) a scheduled task that groups OK'd items by project/area and hands each group to one grunt-tier agent, then reports what shipped. Risk: an agent building something you'd have vetoed; keep auto-build items to small, reversible ones and show a daily "built for you" list with one-tap revert. Size: big (capture is small; the batching agent is the real work).

## 2026-11-29 · ⌘N = "New task": ask for anything, it gets routed and the right model picked

**Idea (Matt):** ⌘N should be "new task": hit it, ask for anything, and it's handled properly, including choosing the best model. Reuse the "New task" thing already built for the Claude sidebar.

**Take:** Strong, and it's the same "one inbox for every ask" idea from ai-os IDEAS.md (2026-11-11), now landing in Slub Code. A cheap model classifies the ask (queue it / answer / build / route to an existing thread) and picks the model via `grunt_tier.py`; always show "sent to X with model Y" with one-tap change, because a silent misroute loses the task. ⌘N currently means new thread, so the plain new-thread action needs another shortcut. Size: big.

## 2026-11-29 · Better screen capture: mark up, screen recording, and it opens New task

**Idea (Matt):** The hold-both-Shift-keys capture has great polish (animation, sound), but it shouldn't just drop the shot into whatever thread is open. You should be able to mark it up, there should be screen recording too, and finishing a capture should open the ⌘N New task box with it attached.

**Take:** Strong; fixes a real misfire (shots landing in the wrong thread). Keep the existing Hammerspoon trigger, animation and sound; after capture open a markup step (macOS's built-in Markup via Quick Look is free to reuse before building our own) and then the New task box. Recording can use `screencapture -v` or ScreenCaptureKit. Depends on ⌘N New task existing first. Size: big.

## 2026-11-29 · Settle with a note ("Settlement")

**Idea (Matt):** Clicking Settle on a thread should let you add a note. Often a thread ends with "try it and let me know", it works, and replying wastes tokens on a message the agent won't act on. But sometimes you reply anyway, only so that later, reviewing old threads, you know it wasn't left hanging: it worked, or it didn't and it's on hold for some reason. Also, while typing a reply, you should be able to turn it into a "Settlement": the composer text becomes the settle note instead of a message to the agent. Keep the word "Settlement": unique, familiar, self-explanatory.

**Take:** Strong and cheap; it saves a whole agent turn each time and leaves a clear record. Threads already store `settledOverride` / `settledAt`, so this adds an optional note next to them and shows it as a small end-of-thread row (like the existing lifecycle rows), never sent to the agent. A quick outcome pick (Worked / Didn't work / On hold) would make old threads filterable without reading notes. Composer: a "Settle with this note" option next to Send (shortcut shown in the button hint). "Settlement" is good; just keep the button label "Settle" and call the saved note a Settlement. Unsettling should keep the note visible as history. Size: small to medium.

## 2026-11-29 · Generated icons for "No project" threads

**Idea (Matt):** The "No project" icon draws attention while saying nothing. Generate a simple icon per thread from our big symbol collection (hud-kit). Even a random splash of colour and shape would help tell threads apart; ideally it shows what the thread is about.

**Take:** Strong and fairly small, because the pieces exist: hud-kit `tools/project-icons` already maps each project to a Tabler icon name (`map.json`, generated by `gen.mjs`), and that set has thousands of symbols. Plan: when a no-project thread gets its title, pick one icon from the title (the same cheap title-generation call can return an icon name from the allowed list; fall back to a stable hash of the thread id for icon and colour), store it on the thread, render it in the big icon slot. Colours must come from the master palette by role (no invented colours). Risk: a weak guess is a wrong hint; a quiet tint keeps it from shouting the way the current icon does. Size: small to medium.
