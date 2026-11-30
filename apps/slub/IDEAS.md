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

## 2026-11-29 · `#project` sends part of a message to another project

**Idea (Matt):** Without breaking your train of thought, mark part of a message as "not for this agent". Typing `#` opens a menu of projects, most recent first, with their icons (plus `#triage` for "just deal with it"). Picking one turns `#project` into a chip with the project's icon, tinted with its colour. On send, the tagged part starts a **new thread** in that project (never piling into one overseer thread): the tagged text is the main message, with the rest of your message and a summary of this thread as context. The current agent gets the whole message with the tagged part marked "sent to X, not for you". You can also send just the tagged part right away and keep writing.

**Take:** Strong; it is the "anything not about this thread" box from slub-hq IDEAS (2026-11-28), done inline. `#` beats `/` (the slash menu is full, and `#` already reads as a tag). Watch for `#123` issue refs and Markdown headings: only open the menu for `#` + a letter at a word start. `#triage` should start a thread in a fixed triage project whose agent files a note, reminder or queued task, or routes it on. The old Claude-app `#overseer` hook (ai-os `coord_tag_hook.py`) is the precedent; this replaces it inside Slub Code. Size: medium (web composer first, then iPhone).

## 2026-11-29 · Every project has its own colour and texture

**Idea (Matt):** Each project gets a distinct colour plus a subtle pattern, derived from its icon, used for the thread's background, text and accents, so you feel which project you're in without reading. Slub Code's own teal accent goes away; the app chrome (Settings too) turns neutral, and all colour comes from the project.

**Take:** Strong for someone with dozens of projects, but it's a theme-system change across web, desktop and iPhone, so it needs its own design pass (X-or-Y decisions), not a side job. Pick each project's colour from the master palette, nearest to the icon's main hue and kept distinct from other projects (with a manual override), instead of using raw icon colours, which clash and repeat. Patterns must be static (no animation) and very low contrast, or they hurt reading. Size: large.

## 2026-11-29 · Chains: one thread for you, fresh sessions behind it

**Idea (Matt):** A thread you see (a **chain**) should be separate from the agent sessions behind it. You can keep talking in one chain for two years; Slub quietly compacts, hands off to a fresh session, or switches model and thinking level whenever that's better for the agent. Waking a cold thread is the moment to do it, since the prompt cache is already gone and switching models costs nothing extra. Also: right-click a no-project thread → "Move to project" or "Make into project", without waking it. Rarely, for a very long chain, offer a short "we recommend X, Y or Z, or keep going" prompt.

**Take:** Strong, and the right split. The cache point is correct: after about an hour idle the cache has expired, so a cold resume pays full price whatever you do, and that's the free moment to pick a new model or start a fresh session. For a finished, cold thread, a fresh session seeded with a short summary (written by a cheap model) plus the project's files beats auto-compacting the whole transcript. Show it, don't ask: a small "new session · summary" divider in the chain, which you can open, and undo. Ask only when it's genuinely unclear. Today there is no way to move a thread into a project (the transfer tool only forks or merges within one project), so "Move / Make into project" is the small first step. Size: the move action is small; the chain/session split is large (server orchestration + every client).

**Matt's words (verbatim, nothing cut):**

> I want to:
>
> 1. make this into a project (things should be very quick to turn into projects themselves)
> 2. ask for some changes
>
> How do I do that? And how do I do that efficiently?
> The thread is super cold.
> Basically I thought: I could resume it, which will compact it automatically, but is that really necessary/ideal?
> I really think the actual context of the thread is never all that important, and shouldn't be all that important, because there's better ways of storing information than relying on it being in the thread. idk, I guess I should trust the experts because I don't REALLY know how these things work. I get that context is important for finishing a task; but this finished its task, I just want it to continue.
> Really, I know what is the right thing: I need to make a project for this, and start a new thread in that project.
>
> But I'm just wondering how we can improve this UI.
> Something, I'm thinking about right now is it does feel natural to think about a thread as like a person that you can just go back to and talk to without consequence. So I almost like the idea that what- what I should do here, well, I guess- I guess what I want is flexibility. So if I- if I- it's natural for me, once I have a project going, to start a new thread, or sometimes it makes more sense to me to choose an existing thread because there's context there that I don't have to repeat. So I think from- from my point of view, I should be able to basically separate out a thread from my perspective and the back-end Claude threads. Basically, when it's a good idea to start a new thread purely for the focuses or purely for the purpose of making it so Claude is better. but it has nothing to do with me as a person wanting to start a new thread. **** I wish I was- I wish I had a better vocabulary. that's a new app that I need to make. But it's hard because it is the same word. I think it's just, I don't know, there's got to be a better way of saying it, but I think you maybe get what I'm saying. It's something I've talked about a lot, actually, the idea of having so-called chains of threads, which was a useful bit of terminology, I suppose. So we'll call the user-facing threads, chains. And basically what I, what I'm saying is we do stuff behind the scenes. So the way that we would solve this problem here is, first of all, I think there should be a button that I should be able to right-click a thread that's not in a project and assign it to a project. I assume I can do that already, but I should also be able to transform it into a project without necessarily waking the thread. and then I should be able to, in this case, I should be able to talk into this thread and, it should basically just be handled behind the scenes. And I guess part of that is already being taken place with the auto compaction, and maybe auto compaction is the right thing. I guess maybe I'm thinking, as a hunch, I would imagine Most threads only last so long, so I think it's probably pretty- it might be ideal in this ca- whatever, we'll do- it doesn't matter what's ideal. The point is, we'll do what's ideal, whether it's auto compaction or doing a handoff or switching the, model, thinking level based on the prompt... or changing even to another model. If it's- if it's a case like this where we're literally handing off the thread or we're doing- or we're waking up a cold thread and doing an auto compaction anyway, I think the- the whole penalty for switching a model goes out the window, right? normally... We would be hesitant to switch the model because of the token cache, but there is no token cache. So, ..(let me know, did any of that get repeated?)
> So yeah, the point of what I'm saying is we do what's ideal under the surface, and if the user wants to have one thread that they continue to talk in for 2 years, it should have absolutely no consequence on what's going on behind the scenes in terms of, it being- the threads being of optimal sizes and doing a handoff, et cetera. And we also should introduce something where it's like, we can try to guess, but every once in a while it's okay if we just ask the user. We could say, we literally have a dialogue come up when you try to submit a message to a long *** thread. I mean, ideally, we just solve the problem so it doesn't matter, but I- I don't know, I could imagine there's a situation where it's like we could make it work if somebody had one long thread, but we could- but that's probably not optimal. So, basically, we should just try to help the user, and if there's a super duper long thread, we can maybe say to the user, "Hey, so you've got this super long thread, we recommend you do X, Y, or Z, depending on what you want, or you can just keep doing what you're doing." Something like that, I don't know.

## 2026-11-29 · Areas and sub-projects

**Idea (Matt):** Big projects need structure. Slub Code also holds rules and behind-the-scenes logic, not just UI, and has parts like Settings, iOS, and Slub accounts (shared across all of Slub). Related projects overlap: Slub Code and Slub Chat; trackpad mixer, vol keys, multi-audio and Muzak (some already merged into bg-audio); App Shack and its apps. A big enough project could become its own **area** you switch to, with sub-projects inside. Open questions: is it just grouping projects? Do grouped projects share an icon?

**Take:** Strong, and one model covers both: **a project can have a parent.** A top-level parent is an area (Slub, bg-audio, App Shack); a child is a sub-project. Sub-projects can share a repo with their parent and differ by focus folder and their own rules (Slub Code → Settings, iOS, Behind the scenes). Each project keeps its own icon, and children inherit the parent's colour so the family reads as one ([[project colours]] idea above). Switching to an area filters the sidebar to it; "All" stays one click away. Keep it a tree, not a Venn diagram: a project lives in one place, and overlaps become "related" links, or the idea gets confusing fast. Slub accounts belongs at the Slub level since every Slub app uses it. Once chains exist, a long-lived chain covers an ongoing _topic_; a sub-project is for an _area with its own files and rules_. Size: medium (server model + sidebar on web, desktop and iPhone).

**Matt's words (verbatim, nothing cut; the dictation idea below comes from the same message):**

> I- I was specifically referring to, did anything get repeated verbatim, as a result of the dictation not working? Because I went past 5 minutes, and, I just wasn't sure if it actually worked properly or not when you go past 5 minutes, but it seemed to. we- we definitely gotta improve the dictation, by the way. We need it to do the, cleanup, and it also should appear and clean up as it goes, like, Claude's does. So that needs to be... I mean, that's- Here's the thing with projects is I- I feel like there's almost room for a project, when it- when a project gets big enough- ...there almost should be, like- ...it almost should be its own area that you switch to. Does that make sense? And then there's, like sub-projects within it.
> Like, for Slub Code, I can already imagine it being valuable to separate out the main parts... first of all, there's the biggest thing: Slub Code and Slub Chat. They're both the same project really in many ways. And we have other stuff like that too, the trackpad mixer and vol keys utility and multiaudio and Muzak are all deeply intertwined, and the first few are especially connected; I combined the first few into bg-audio or I think... and then there's app shack and the apps within it... idk if there's something wrong with me where everything has to be this complicated interconnected web of concentric overlapping venn diagram regions but it seems to be a common pattern lol.
>
> Anyway, I guess an obvious solution is just: you can group projects?
> But idk, it's worth discussing I think.
> And how does grouping work exactly? Do they all share the same icon?
>
> And here's another thought: a large app like Slub Code has separate areas and features and stuff... I guess this is where I'd have some threads that I keep alive indefinitely potentially; either than or this is where you'd have the subprojects...
> So Slub Code has within it: Slub Code Settings, Slub Code iOS, Slub accounts (which is shared across the whole Slub ecosystem).
>
> (Follow-up message:) Yeah, my idea for sub-projects is actually definitely needed; because Slub Code ALSO contains rules and non-UI related stuff as well just about the behind the scenes stuff, the logic of how stuff should work etc.
> And we're just getting started.

## 2026-11-29 · Dictation cleans up as you speak

**Idea (Matt):** Slub Code's dictation should clean up the text (fillers, false starts) and show it cleaned live as you talk, like Claude's does, not only at the end.

**Take:** Strong and expected now. Note the 2026-11-27 TypeWhisper lesson in ai-os IDEAS: the live preview must already be clean, not just the pasted result. A cheap model can tidy each finished sentence while the next one is being spoken, then do one whole-message pass at the end (dictation often corrects itself a sentence later). Never lose raw audio or raw text if cleanup fails. Size: medium.

**Matt's words (verbatim):** see "Areas and sub-projects" above: "we definitely gotta improve the dictation, by the way. We need it to do the, cleanup, and it also should appear and clean up as it goes, like, Claude's does."
