# Alpha window: Hootie and tasks

Design for discussion, 2026-12-18. Nothing here is built yet. It sits beside [Hootie routes everything you send](hootie-router.md), which covers how a message gets routed. This file covers what you see and touch.

**The idea in one line: you talk to Hootie; the work shows up as tasks.** You stop managing threads. Hootie is the only coordinator. Each task is one item that keeps its own sessions out of sight.

**If you read only this:**

- **The alpha window only.** The daily window doesn't change. Anything added on the server is additive, so the daily window ignores it.
- **One level.** You → Hootie → task. A task never starts another task. It can only suggest one, and the suggestion waits for you.
- **Day one shows your open threads as tasks.** Nothing is moved or renamed. It is a new view of what you already have.
- **The first slice changes no behaviour:** it is only the new view. Routing comes second, so you can live in the view before it starts deciding anything.
- **Three decisions for you** are in [section 6](#6-decisions-for-you).

## 1. What's already decided

| Decision           | Your pick                                                       | Date   |
| ------------------ | --------------------------------------------------------------- | ------ |
| Where new asks go  | Always the home chat (now Hootie's chat)                        | Dec 17 |
| Where tasks live   | Slub's own task list                                            | Dec 17 |
| Chat, Code, Design | One engine, each chat picks its mode                            | Dec 17 |
| Duet ideas to copy | Statuses with Needs you on top; Catch me up; Suggested tasks    | Dec 17 |
| Coordinator        | Hootie only, no per-project home agent                          | Dec 18 |
| Finished tasks     | Leave once you've read them                                     | Dec 18 |
| Day one            | Your current open threads, as tasks                             | Dec 18 |
| Pins               | Yours only. Agents never pin. Auto intake stopped pinning today | Dec 18 |
| Where it's built   | Alpha window only                                               | Dec 17 |

## 2. What you see

```
┌───────────────────────┬──────────────────────────────────────────┐
│ 🦉 Hootie             │  Slub Code                    Catch me up │
│                       │                                           │
│ NEEDS YOU · 3         │  Needs you                                │
│  Folio: approve push  │   ! Approve the push to main       Code   │
│  Muzak: which icon?   │                                           │
│  AI OS: question      │  Working                                  │
│                       │   ● Alpha task view                Code   │
│ PROJECTS              │   ● Router spot checks             Code   │
│  Slub Code     2 ● 1! │                                           │
│  Folio           1 !  │  Waiting                                  │
│  Muzak         1 ●    │   ◌ Mobile chip menu, after the view      │
│  AI OS         3 ●    │                                           │
│  Scratch              │  Suggested                                │
│                       │   + Acronym italics: confirm the fix      │
│ Done · 2 unread       │   + Google TV HDMI volume                 │
│                       │                                           │
│                       │  ┌───────────────────────────────────┐    │
│                       │  │ Tell Hootie…            #Slub Code │    │
│                       │  └───────────────────────────────────┘    │
└───────────────────────┴──────────────────────────────────────────┘
```

- **Hootie is at the top.** Its page is the one place to type anything new. It shows your messages, where each part went, and Catch me up briefs. Hootie never does the work, so it has no long answers of its own.
- **Needs you comes next, across every project.** A task is here when it waits on an approval or a question. This is the Bottom Bar's "needs you" signal. A finished reply you haven't read goes to Done instead, so Needs you only holds things that are blocked on you.
- **Projects are below.** A project page shows its tasks by status, with the same composer pre-tagged to that project. It's still Hootie you're talking to.
- **Done holds finished tasks you haven't read.** Once you open one it moves to Archived, which you only see if you search or open the archive.
- **No threads in sight.** A task is a chain: one item, with its sessions rotating behind it. "Show sessions" on a task reveals them, as in Duet.

### Inside a task

The task page is today's thread view, with three changes:

1. **A status line at the top**: Working, Waiting on a named task, or Needs you with the one thing it needs.
2. **A mode chip next to the title**: Chat, Code or Design. It sets the default model, tools and whether a worktree is made. You can change it.
3. **Typing here goes to this task directly.** The fast lane in the router doc applies. If part of your message looks like it belongs elsewhere, you get the fenced split suggestion, never a silent move.

## 3. Statuses

Every status except Suggested is read from data that already exists, so day one needs no new storage.

| Status        | Shown when                                                     | Comes from                                            |
| ------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| **Needs you** | An approval or question waits on you                           | The Bottom Bar's "needs you" signal                   |
| **Working**   | A session is running                                           | Thread run state                                      |
| **Waiting**   | Queued behind another task, or waiting on CI or a pull request | Router "after", watched pull requests                 |
| **Scheduled** | It has a scheduled run                                         | Scheduled tasks                                       |
| **Suggested** | Hootie or a task suggested it and you haven't started it       | New: the task list                                    |
| **Done**      | It finished and you haven't opened it since                    | The Bottom Bar's unread-reply signal plus a read mark |
| **Archived**  | You read it after it finished, or archived it                  | Archived and settled threads                          |

A suggestion becomes a real task with one tap on **Start**. Dismissing it archives it. Suggestions older than 14 days fold into "Older suggestions" so the list stays short.

## 4. Catch me up and What's left for you

- **Catch me up** is a button on Hootie's page and on each project page. It writes one short brief since you last asked: what finished, what's waiting on you, what's stuck. It uses the rolling catch-up design from December 17 (your three picks stand) and the stored thread summaries, so it reads summaries, not whole threads.
- **What's left for you** is the Needs you list with one line each on what the task needs, in the order to do them.
- **Suggested next tasks** come from two places: a task that finishes can suggest a follow-up, and Hootie's File action creates one. Neither starts anything on its own.

## 5. Build order

Each step ships to the alpha window on its own and is usable before the next.

1. **The task view, read-only.** Sidebar, Needs you, project pages, statuses, Done-until-read, Show sessions. Built from existing threads. No server change except a read mark. Nothing routes differently. About 2–3 days.
2. **The task list.** A small additive server table for Suggested tasks, modes and the read mark. Hootie's File action and a finishing task can add suggestions. About 2 days.
3. **One composer.** Typing on Hootie's page goes through the local router from the router doc: Start makes a task, Deliver sends to one, File makes a suggestion, Plan makes a planning task. A router mistake costs a misplaced task, never lost text. About 3–4 days, mostly the router's tests.
4. **Catch me up and What's left for you.** About 2 days.
5. **Hootie takes over from the local router**, first in shadow mode (it decides, the local router acts, the two are compared), then leading. This needs a live route to the Dot. The MCP Events route found today may work without the OpenAI Tunnels step; that is unverified until one live round trip passes.

Rough total: two weeks of build time for steps 1–4, done by cheaper models under review, as usual.

**Not doing:** a kanban board (a status list is enough), Duet's full feature set, per-project agents, tasks that start tasks, and any change to the daily window.

## 6. Decisions for you

### Sidebar: projects as a list, or as a tree?

- **A. Project list (recommended).** The sidebar lists projects with counts. Clicking one opens its page with tasks grouped by status. The sidebar stays short no matter how many tasks you have.
- **B. Tree.** Each project expands in the sidebar to show its tasks. Faster to jump to a task, but long when a project is busy, which is the clutter you have now.

### Suggested tasks: also write them to IDEAS.md?

- **A. Yes, a one-line copy (recommended).** Your standing rule is that ideas live in project files, because chats and apps get lost. The task list links to the IDEAS.md line, and starting the task ticks it.
- **B. No, the task list only.** One place, no copy to keep in step, but ideas then live only inside Slub Code.

### First build: the read-only view alone, or with the task list?

- **A. The view alone first (recommended).** You use the alpha view for a few days on real work before anything routes. Cheaper to change course.
- **B. Steps 1 and 2 together.** Suggestions show up from day one, but the first build takes longer and the server table is decided before you've used the view.
