# Ideas

## From thread: Optimize Lag on M5 Pro (queued 2026-12-03)

Matt: > From thread: Optimize Lag on M5 Pro

> > It may have started at Auto effort instead of high. The thread's settings showed "auto" even though I asked for high. If its effort picker doesn't say high, switch it there.

Honest take: real bug, now fixed (2026-12-03, commit 54e86cf5ad). An agent's launch effort was a one-message pick, so the thread showed Auto and later messages ran on Auto. Now t3_thread_launch and delegated children lock the thread at the agent's level.

Size: small

## `/new` in a thread = new thread with a context handoff, in the chain (2026-12-03)

Matt: > also I want a way to go `/new` in a thread and have that do a context handoff (in the chain).

Plan: add `/new` next to `/clear` in the composer menu. `/clear` keeps the same thread and starts a blank provider session; `/new` instead (1) has the current agent write a short handoff brief (the `_handoff` skill's format: what we're doing, what's done, what's next, what to keep in mind), (2) opens a new thread nested under this one with that brief as its first context, (3) titles it with the chain number (`slub-code 4 · topic`), and (4) leaves a link card in both threads so you can walk the chain either way. Text after `/new` (e.g. `/new just the mod spike`) becomes the focus hint.

Honest take: strong and cheap to build. Most of the machinery already exists: forks already make a linked new thread (`fork` timeline item), and provider handoff already renders a thread's history into a new session within a token budget (`ContextHandoffService`). Having the old agent write the brief costs one short turn, but its cache is warm at that moment, so it's the best time to do it; the fallback when the agent can't answer (provider down, thread busy) is the existing mechanical history handoff. Risk: Codex's own `/new` gets shadowed by ours, which is fine since ours is a superset. Needs a decision on brief style (agent-written vs instant mechanical).

Size: medium
