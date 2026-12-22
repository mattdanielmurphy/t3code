# Ideas

## One way to comment on a reply, plus comment markers in the composer (2026-12-18)

Matt: > When you leave a comment with the comment button vs when you select text and hit _that_ comment button... They're different. I prefer the one we made, where the comment remains under the text in reference in the thread itself. Although, it might be nice to have a little spot in the text area as well indicating the comments left with little icons that you can hover to see in the thread perhaps.

So both comment buttons should make the same kind of comment: the one that stays under the quoted text in the thread. The composer could also show a small row of comment icons (one per comment you left on this reply), each showing the comment on hover and jumping to it in the thread on click.

Honest take: strong on making the two buttons the same; two comment kinds that look alike but behave differently is a real trap. The icon row is a nice extra but small: it only helps when you leave several comments before sending. Build the unification first.

Size: small (one kind of comment), small to medium (icon row)

## Screenshot blocks in the composer (2026-12-18)

Matt: > The way that `#project` gives a dedicated part of the textarea that's clearly like, in reference to the project (although I'd like it redesigned)... I want the same thing for when you drag screenshots in. Then one doesn't feel like they necessarily have to insert like, a colon or think that there's any kind of possible ambiguity.

So a dropped or pasted screenshot starts its own block, the way `#project` does: the thumbnail sits at the head, what you type next belongs to it, Enter continues the block, Enter on an empty line leaves it. The agent gets the same grouping, so text outside the block is clearly about something else. The `#project` block's look gets redesigned at the same time, so both blocks share one design.

Honest take: strong. Today a screenshot sits inline as a small token and nothing marks where its comment ends; this thread's first message showed exactly that ambiguity. The project-tag block code (continuation lines, left rule, Enter rules) already does most of the work, and Claude already receives images at their place in the text. Open questions: the order when one line carries both a screenshot and a `#project`, and whether a block can hold several screenshots.

Size: medium

## One shortcut: screenshot straight into Slub Code (2026-12-18)

Matt: a dedicated, easy, one-hand shortcut (not ⌘⇧4, not double Shift) that takes an area screenshot meant for Slub Code: it lands in the composer right away, ready to send, and the agent says what looks wrong without being asked.

Matt, later: > what I'm doing right now is I paste a screenshot, and then I spend, like, one or two minutes explaining everything. And sometimes you can just intuit it and save me the time. But, obviously, we need to have, like, the confirmation that you really do understand everything I want you to fix.

So a shortcut screenshot arrives as a "what's wrong here?" turn: the agent first replies with its read of the problem as a short numbered list and a "Fix these" approval in the reply box, and fixes nothing until you confirm or add what it missed.

Matt, later still: > maybe it's best I just make it so I can really quickly take a screenshot and then talk... it's basically, like, a live voice mode thread starts. Talking should always be able to interrupt the agent, and if he screenshots and starts talking right away, nothing should ever talk over him.

Honest take: strong and cheap. The capture part exists (`stealth_shot.lua` runs `screencapture -i`); what's missing is a way to hand the file to Slub Code's composer (a deep link or IPC call that attaches it to the current thread's draft) and the "bare screenshot = say what's wrong" rule already applies once it arrives. Which thread it lands in (front thread vs. a picker) is the main decision. The voice version is better than a typed one: the screenshot plus his first sentence is the whole brief, and the existing Mac thread voice call (`ThreadVoiceButton`) is the piece to start, so this waits on that working for him first.

Size: small-medium

## Talk to Hootie from any thread with @Hootie (2026-12-18)

Matt: > even though I have you as an embedded web view in Slabcode, it's not really a proper integration. I wish I could talk to you in a Slabcode thread.

Typing "@Hootie …" in a normal thread wakes the real Hootie Dot through MCP Events (webhook into the Dot's own chat). Hootie answers into the same thread once, using `t3_thread_send` with `clientRequestId = hootie-reply-<messageId>`. The event is staged on the local branch `staging/hootie-addressed` (`thread.hootie_addressed`, only the addressed message, tested, not on slub).

Leftovers, in order:

1. Live check on today's build: Hootie watches `thread.run_settled` for one test thread and answers one @Hootie ping exactly once. This also shows whether the live plugin lets the Dot subscribe and whether workspace controls allow event-triggered tasks.
2. Ship the staged `thread.hootie_addressed` event once the check passes.
3. Keep webhook subscriptions across restarts. Today they live in memory, so an app update drops them until ChatGPT's refresh (up to 60 minutes) and loses events in between.
4. Make Hootie's reply land as a "Hootie said" item that doesn't start a turn, and send @Hootie messages without starting the thread's agent.
5. Reply identity: every ChatGPT chat in the workspace shares one Slub sign-in, so Slub can't prove a reply came from Hootie. Consider a per-event reply token.

Honest take: strong, and smaller than it looked. Both directions use supported routes, with no tunnel and no browser automation. The live check costs nothing. Items 3 and 4 decide whether it feels native or just works. Notes: ai-os `docs/details/2026-12-18-hootie-in-native-threads.md`.

Size: small for 1–2, medium for 3–4

## Hootie routes every request (2026-12-17)

Matt: Hootie (the ChatGPT Dot) becomes the coordinator for all projects. Every request goes to Hootie first under the hood, including messages typed straight into a thread. Hootie decides: start a new thread, hand the request to an existing one, or file it away if now isn't the time. It also picks the model and thinking level, and what to hold back or split off. It follows strict routing rules, never does the work itself, and always acts through Slub Code threads. His answers: the Dot itself routes every message, with a fallback when ChatGPT is unavailable. Direct messages get a setting; by default Hootie may adjust the model but asks before splitting text off.

Honest take: strong as a single front door, and it absorbs today's Claude coordinators. The real risks are a remote ChatGPT call in front of every send and the Mac bridge, which still waits on Matt to confirm the OpenAI organization for its tunnel. The fallback has to be good enough to use every day. Design done (`docs/hootie-router.md`, 85a5647bd4); five X-or-Y decisions wait on Matt, then phase 1 (local-router split suggestions in threads) starts. Design thread: [Hootie routes every request: design](t3-thread://v2/d682971c-b70f-4199-b034-62aa67ffab4f/thread:delegated-task:command%3Amcp%3A0557c499-1ec3-4358-8e13-058c89b52a26%3Adelegate-task%3A3ee4a601-4186-4c78-8f31-f185bc7dbe0a) → `docs/hootie-router.md`.

Size: large

## #tag chip: open in a new thread now (2026-12-17)

Matt: clicking a #project chip offers "open this in a new thread right now". The default moves the chip's block out of the current draft and leaves nothing behind. The other option keeps a copy for the current thread. The new thread opens with the block as an unsent draft, so he keeps typing there, and the rest of the draft travels along as context. What Send does with #tag blocks today stays unchanged.

Honest take: strong and small. It catches the moment a side thought outgrows the message. The design question is showing the carried context without cluttering the draft.

Size: small-medium

**Status (2026-12-18):** Built for desktop and web in f3161682b1. Clicking the chip opens a menu: Move to a new thread (first), Open in a new thread, keep a copy here, and Change project. The new draft keeps the model and effort. The rest of the message rides along as a folded Context banner you can remove, and the first send appends it as context. Screenshots inside the block move with it. A failed open leaves the message untouched and shows an error.

Left:

- iPhone: the composer has #project tags but no chip menu, so neither action exists there, and a kept copy made on the Mac shows as an ordinary tag.
- Undo in the original message does not bring a moved block back.
- Screenshots in the rest of the message travel only as their names in the context.
- In the empty new-thread layout the Context banner sits below the composer, where that layout puts every banner.
- No keyboard shortcut for the chip menu.
- Tested in the browser test harness in light and dark; not yet tried in the installed app.

## Acronyms the composer italicized

The composer turns an ALL-CAPS word into lowercase italics unless it's in `protectedWords` (`apps/slub/composerProse.ts`). Add each miss here with the date, or add it to the list and the test directly when working in slub-code.

- 2026-12-17 · HDMI → _hdmi_. Fixed in 5d75891acf, along with about 300 other acronyms in the prediction vocabulary.

## Check the first real install keeps one rollback copy (queued 2026-12-17)

Left over from the Trash fix (commit 641575c10d): switch-over.sh now keeps the replaced app in `~/.slub/rollback` and deletes older copies, but only the test fixtures have run it. The pending update is the first real install. After it, check `~/.slub/rollback` holds exactly one app, `~/.slub/self-update/last-previous-app` points at it, and nothing new is in the Trash. Also check that the main checkout's next `bun run package` deletes its stale `release/1796998223337`.

Honest take: low risk, a look-and-confirm. The fixture covers the same commands; the real difference is that /Applications and ~/.slub sit on one volume, so the move stays a rename.

Size: small

## Turn on Slub's built-in worktree cleanup (queued 2026-12-17, closed 2026-12-17)

Closed: Matt chose to delete now and turn it on. 96 settled, fully-pushed worktrees were removed (free space 148 → 243 GB), Settings → Storage cleanup is on (settled 2 days, PR merged, thread deleted; uncommitted changes keep a worktree), and fast cloned worktree checkouts are on.

~/.slub/worktrees holds 112 worktrees, about 290 GB by du (APFS clones may overcount). 98 have a settled thread and are merged or pushed (about 221 GB). Slub's Settings → Storage already has worktree cleanup, which is off. Proposed rules: remove after a thread has been settled for 2 days, when its pull request is merged, or when the thread is deleted; keep any worktree with uncommitted changes. 5 settled branches have unpushed commits (28 GB: prebuild-self-updates, fast-mode-effort-picker, add-alpha-window-lane, preserve-delegated-results, icloud-device-pairing); push them first if they should go.

Honest take: strong, and cheap because the feature exists with careful safety checks (unpushed commits and detached HEADs block removal; branches survive). It deletes for good, so Matt decides.

Size: small

## Older worktrees still trash build output until they rebase (queued 2026-12-17)

Worktrees branched before 641575c10d still have the old build, package and mobile scripts, so builds there keep moving output to the Trash (seen 2026-12-17 20:46: `slub-mobile-*`). The updater cannot read the Trash under launchd, so it can't flag them.

Honest take: fades on its own as threads rebase or their worktrees are cleaned up; the worktree cleanup above removes most of them. Not worth a migration.

Size: small

## Answer field @ / $ menus: check dark mode and the real app (queued 2026-12-17, closed 2026-12-17)

Closed: checked in a real built desktop app (hidden window, throwaway data, a real question card from one Codex Luna run). @ and $ menus, Escape, Enter-picks-not-sends, Shift+Tab, a sent answer, light and dark (system dark and the app's own dark setting), windows down to 360 px tall: all pass. The menu matches the main composer's menu colours exactly. Observation, not a bug here: in the black theme with the blue accent, the highlighted row is white at 4% opacity, which is faint; it is the main composer's own menu style, so any fix belongs there.

Left over from the answer-field menus build (commit d865efeace): the popup was checked by screenshot only in light mode and only in the browser test harness. Still to do: open a thread with a reply-box question in the installed app, type `@` and `$` in the Other answer, and look at the popup in light and dark mode.

Honest take: low risk. The popup is the main composer's own menu surface with existing tokens, so dark mode should match the composer; this is a look-and-confirm, not a build.

Size: small

## Feedback box speech goes through Slub Dictation too (queued 2026-12-17, closed 2026-12-17)

Closed: Slub Code's Feedback box has no speech path of its own (no `/api/stt`, no recorder; its text box uses normal dictation, which already goes through Slub Dictation). The `/api/stt` that called Groq directly was Mattinee's Feedback box; it moved to Slub Dictation in mattinee e0c39be. Still unchecked: dictating into the real microphone after the update installs.

Left over: the server's old cloud speech engines (Groq, OpenAI, xAI, OpenRouter in `CloudSpeech.ts` and the Groq override) are still in the code but no longer offered or used as fallbacks. Removing them is a separate clean-up.

Size: small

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

## Composer: enter guard, wrap-selection, controls, height (2026-12-04)

Matt: > we gotta bring in our accidental enter-press saver. ... if the user presses another key WITH the enter key, that's almost a guarantee that it was a mistake. ... tie it in with the auto-thinking level picker

Honest take: strong. Port the Hammerspoon enter guard (`~/.hammerspoon/modules/enter_guard`, rules in ai-os `docs/details/2026-11-08-enter-guard-quiet-hold.md`) into the composer itself so it works on web, desktop and phone: swallow the Enter, small pill "Held back, Enter again to send", second Enter always sends. The chord signal (another key down within ~60 ms of Enter) is the best new idea here: near-zero false positives and free to check. Tying it to the auto-thinking picker is fine only if the picker's "looks unfinished" read is local and instant; a model call before send would make every real send slower, so local heuristics first.

Size: small (chord + port), medium with the picker tie-in

Matt: > quotes, asterisks, etc.... anything that's used as delimiters should wrap the selection by default on pressed rather than replacing the selection.

Honest take: strong and tiny, the VS Code behaviour. Only when text is selected; covers `" ' * _ ~ \` ( [ {`. Apostrophe needs care so typing "don't" over a selected word still feels sane (wrap only if the selection doesn't end mid-word, or just accept it like VS Code does).

Size: small

Matt: > the mic icon seems out of place here. I think Settle belong with Save and Send. ... settle button should like grow out of the side of the send button when you start typing ... and then on the other side, is the save button ... send button should be a round rectangle ... swap Settle and mic icon? Also Auto isn't the same color as Opus 5.5 as Settle.

Honest take: good direction: one elongated Send with Settle and Save as offshoots reads as "three ways to finish", and mic moves left with the model/effort pickers. One catch: if Settle only appears once you type, you can't settle a thread without writing something, so it needs to show on an empty composer too (or stay reachable another way). Colour mismatch is a real bug: the model, effort and Settle chips should share one style. Design as X-or-Y decisions before building.

Size: medium

Matt: > Move the attachments bar to the side instead of the top of the input bar ... If the thread view is narrow enough, we can return to the way it is now. / I wish the input bar was shorter when there's nothing typed into it.

Honest take: both good, cheap vertical space. Side attachments need a width breakpoint (container query, not window width, since the thread pane resizes). Empty composer: one line tall, grows as you type.

Size: small each

## Quota out of the composer, into the bottom bar (2026-12-04)

Matt: > move this to the bottom right of the screen ... Slub Code be the first app that has the bottom menu bar built in ... very basic weekly quota; show session quota only when I'm anywhere near to being on pace or over pace ... When you mouse over, it should expand to show the whole thing. ... What happens if I shrink Slub Code's window or move it away from the bottom?

Honest take: the goal (one bar, not two) is right, but making Slub Code reach under the global bar is the hard way: Hammerspoon would have to stop pushing it out of the band, hide the global bar while Slub is in front, and you'd lose your NEEDS-you threads and now-playing whenever Slub is front. Simpler: the global bar already has a "front app's own items" slot. Slub Code publishes its quota item there when it's in front. Without the global bar installed (everyone else), Slub draws the same item in a thin strip at the bottom of its own window. That also answers the shrink/move question: there's nothing to decide, it lives in the window, so any size or position works.

Item: weekly % only; session appears only when it's near or over pace; hover expands to the full panel (session, weekly, weekly per model). The bar already has a usage-pace gauge (hud-kit `UsageGauge`), so check it isn't showing the same numbers twice.

Size: medium (Slub strip + publish to the bar)

## Agent offers "Settle" at the end of its reply (2026-12-04)

Matt: > When an agent believes it's actually time to settle the thread, in its response should be a notable button at the bottom of the agent's response that the user can click to settle it (and optionally leave a note... they click settle, and a textbox opens to leave a note). So, save draft should only appear when you're typing, and the settle button should only ever appear next to the submit button when you've typed something.

Honest take: strong. It moves the "is this done?" call to the agent, who knows, and keeps the composer clean. Build it as an agent-facing MCP tool or reply marker ("suggest settle") that renders a button under that reply; clicking opens a one-line note box, then settles. The composer part (Settle and Save only while typing) is in the composer build now.

Size: medium

## Nudge toward dictation: a little friction before typing (2026-12-04)

Matt: > add just a tiny bit of friction to clicking to activate the keyboard. To discourage typing, because typing is so much worse. And the only reason that I do it, and that other people do it, is they don't trust the dictation.

Honest take: half right. The real fix is trust (see the next idea); friction on typing alone just annoys, and blocks quick edits of a transcript. Softer version: an empty composer shows the mic as the big primary target and the text field as secondary, and a first click into an empty composer offers "Talk instead?" once per session. Never add friction to editing text that's already there. Make it a setting, off for people who never dictate.

Size: small

## Dictation types straight into the box, and cleans itself up (2026-12-18)

Matt: > I would love for it not to be in some special area. I'd love for it to just immediately go into the text area, and I wish that the text insertion caret would move along with it so that if I ever wanna type in some punctuation manually, I can do so. Or if I want to make a correction, I can do so.

Also: thinking-aloud phrases like "but yep" should be stripped the same way "um" and "uh" are, and punctuation should be smart enough to put quotes around a word he's naming ("um", "uh"), even one that would normally be dropped. He had to stop dictating and type those quotes by hand.

Honest take: strong; it's what makes dictation feel like typing. The live-text-at-the-caret part is a medium editor job (interim words are a soft span at the caret that hardens per sentence, and your own keystrokes during it must win). Today's filler removal is a fixed word list (`fillerWords.ts`: um, ah, eh...), so "but yep" and the "quote a word I'm naming" case need a small model pass per finished sentence, not more words in the list. That pass fits with the per-sentence idea below.

Size: medium

## Dictation shows text per sentence, not per 30 s chunk (2026-12-04)

Matt: > instead of a 30 second chunk... do it based on the sentence itself. When you're fairly certain that somebody has finished a sentence fragment, you can move on and immediately print that sentence fragment.

Honest take: strong, and it's the thing that actually builds trust in dictation. Two ways: (a) a streaming speech-to-text model with interim results (text appears word by word, settles when the sentence ends), or (b) keep the current model but cut chunks at pauses (voice activity detection, ~0.6 s silence) instead of a fixed 30 s. (b) is cheap and works with the existing pipeline; (a) is the polished version. Check which engine the voice setup uses first; some already stream.

Size: small (b) / medium (a)

## A "talk" model separate from the "build" model (2026-12-04)

Matt: > there should be a distinction between the model you talk to and the model that is actually going to respond... that back-and-forth exchange should be separate from the thread where the thing gets built.

Honest take: good instinct, but the split isn't really about model size: a dumb talk model is frustrating (you said so). Sonnet is the sweet spot for the talk side: near-Opus understanding, faster replies, cheaper. Haiku is fine for quick acks and summaries, not for real feedback on ideas. Better shape: one fast conversation thread (Sonnet), and a "build this" action that hands the settled conversation to a build thread (Opus/Codex) with the summary as its brief. That's close to side chats plus handoff, which already exist.

Size: medium

## Voice mode: ship in a week, read ahead, fast talk + slow think (2026-12-12)

From a voice call on Dec 12. Updated Dec 20. Builds on the hands-free voice turns (commit 2e79ca9ca8) and the "talk model vs build model" idea above.

1. **Ship within a week.** Matt: > if this would ever work, it's only going to work if we ship something like now, like in the next week. Being first to win people over matters more than being 10% better. The smallest version is "something that removes all of the friction points", e.g. no dumb responses.

2. **Read ahead while he talks.** Matt: > the AI can ... look at my rambling paragraph as it's coming, and ... get where I'm going ... there's a bunch of little mini points within it. And so all you have to do is respond to one of those in a reasonable way. Stream the transcript in, draft a reply to the mini points as they land, and speak the moment he pauses.

3. **Immediate acknowledgment and a substantive reply in parallel (clarified Dec 19).** Both agents get the same current conversation and start from the same turn. The short agent acknowledges receipt as soon as Matt pauses. It can briefly reflect what he said and must make zero factual claims, guesses, or promises. The long agent starts immediately and adds the substantive answer to the same conversation when ready, building on what Matt actually heard. If Matt speaks again, stop playback from either agent so he can continue. Measure end of speech to the acknowledgment and end of speech to the first substantive audio independently.

   Matt: > To be clear, I've talked about this before. We need to have, like, parallel stuff going on here. We need a short agent and a long agent so that we can always immediately respond but not say anything that, like, overpromises or says anything incorrect. Like, don't make any claims, basically, with the short model. And then the long model will, add on to what the short model said. Do you get what I'm saying?

4. **Interrupting shouldn't make the conversation linear (added later Dec 12).** Matt: > a UI that supports me interrupting you, but in a way that doesn't keep this conversation a linear thing. Like after I interrupt you, I'm assuming I have to scroll up, find the point at which I interrupted you ... by reading your past thing. And then I'll have to manually read after that without you reading it aloud to me. So when he interrupts, mark the exact spot in the assistant's reply where the voice stopped, give him a one-tap way to jump back to that mark, and offer to resume reading aloud from there (or skip it). The unheard part stays visibly marked as "not heard yet" until he resumes or dismisses it.

5. **Wait for the full context and continue without repetition (Dec 12, clarified Dec 19).** An attachment sent mid-conversation waits for the spoken context that explains it before anything replies. Both agents read the same current context and the longer reply starts where the acknowledgment left off. The original idea was that agreement stays silent. Since the short agent now makes zero claims, the long agent supplies the actual answer whenever there is one.

   Matt on Dec 12: > let's say thread A starts and it begins to immediately answer my question just based on its memory or whatever, or a guess. And then thread two also starts at the same time and it does a little bit more research first. If thread two comes back with basically the same conclusion as thread A, it doesn't need to actually say anything, because it's just in agreement.

Dec 20 correction. On Mac, the conversational agent can answer directly or route a complete request to the current agent or an independent one. The short acknowledgment is reserved for accepted work whose reply is still pending. Read ahead during pauses without taking action. Stop playback when you speak and discard late audio. The interruption marker and attachment coordination below are still ideas.

For the interruption marker, store the position where playback stopped with the message so the user can resume or dismiss that part.

**Update 2026-12-20 (Matt — fold Conversation Mode into Live Call; fast brain / slow brain + dedicated live-call composer):**
Summary & take: strong unification — live call mode today runs on a single thread, so any slow tool call or thinking turn stalls spoken follow-ups and causes reply-form questions to collide with the live conversation. Encouraging (and offering an auto-enable setting for) live call mode, switching the reply box into a live-call-first input that always accepts speech immediately, and splitting a fast-brain conversation loop from parallel slow-brain threads (building directly on the Dec 12 Conversation Mode design above instead of reinventing it) eliminates both queuing lag and the reply-box collision at the root.

> Actually yeah that makes me thing: the reasonable thing to do is: when Live call mode is enabled (which should be highly encouraged to the user), and there should be a way to auto enable it, the reply box should change, and it must always take in the user's...
> Yeah, I'm realizing, we need to run several thread in parallel; that's what I said for the original conversation mode thing we made; which we need to fold into this, so we don't miss any of the good work and ideas we had there.
> Everything must build on everything else. To do otherwise is silly.
>
> That way, when I say something, you can immediately respond and take action for it if need be, or you can just queue it for the model with higher thinking to take a look at it where it'll take longer...
> Slow brain and fast brain kind of thing.
> And then the reply box issue would never come up really

Size: medium (v1 on existing pieces) / large (polished turn-taking)

## Mail: only the important stuff, with help writing but not ghostwriting (2026-12-16)

Matt, after missing an email from his dad for six hours: > I _hate_ dealing with email, and so I want you to do it for me. If I can't trust you'll get me the important stuff then I can't use you. ... maybe I need a simplified email interface? (where I see ONLY the important stuff, where I can compose with _help_ from AI but not in a way that writes _for_ me. Although I'd be also interested in just training AI on my "voice" so it can write in my style convincingly for the many occasions I'll _not_ be taking the time to write myself. Maybe we build it as a feature in Slub Code?

Honest take: good fit, as long as it stays a view and not a mail client. The hard and trust-critical part is the sorter that decides what's important (real people, family, school, money), and that belongs on the always-on VPS next to the existing mail relay, not inside Slub Code. Build that first. Slub Code then becomes the place the important mail lands: one "Mail" inbox showing only sorter-approved messages, with the composer reusing the no-ghostwriting skills that already exist (`_assemble-without-ghostwriting`, `_critique-without-ghostwriting`) for help mode, and a separate, clearly labelled "write it for me" mode that uses a voice profile built from your sent mail. Voice training is cheap and works well with a few dozen of your real sent emails as examples; the risk is agents sending in your voice without you seeing it, so it should always draft and wait for one tap. Rejected: building a full IMAP client in Slub Code (huge, and Apple Mail already does the long tail).

Size: small (alert), medium (Slub Code mail view), small (voice profile)

## Linked threads: show (and pass through) a waiting approval (2026-12-17)

Matt: > It's been stuck for like 11 hours. Can you tell me what I can do here to fix this? Try to catch stuff like this in the future too.

What happened: "Folio: Look up any word (LookupKit)" on the MacBook Pro sat on "Allow Computer Use to use Simulator?" from 08:10 to about 18:59 UTC. You saw it from the M5 as "Read-only · On MacBook Pro via M5 Pro" with a "MacBook Pro needs a pairing code" banner (`apps/web/src/components/chat/LinkedThreadPane.tsx`). That view can't answer the approval, so nothing could unblock it.

Ideas, smallest first:

1. The read-only linked pane shows a loud "Waiting on your approval: <prompt> · open it on <Mac>" bar whenever the thread's `pendingRequestCount` > 0, instead of only the pairing banner.
2. Approvals pass through the environment link, so you can approve from any paired Mac or the phone, with the same per-request scope as a local approval.
3. Bug: a run that ends keeps its unanswered approval as `waiting`. Folio's run completed at 19:02 UTC and the thread still reports `pendingRequestCount: 1` with the Simulator approval item `waiting`. Cancel open runtime requests when their run ends (the stopped test thread cancelled its approval correctly, so it's the completion path).

Honest take: 1 is small and would have saved the 11 hours on its own; do it first. 2 is the real fix but touches auth across the link, so design the scope check before building. 3 is a small, real bug that also confuses any watcher. Meanwhile ai-os `scripts/stuck_threads.py` (launchd, every 5 minutes on the M5) tells Claude Duet about stuck threads on both Macs; Hootie gets them once its bridge is paired.

Size: small (1, 3), medium (2)

Update 2026-12-18: on hold. Matt: > maybe the simpler thing is just for you to start deleting and archiving emails like crazy. And whatever's left in my inbox, I will read myself. The mail watcher (ai-os services/mail-watch) now archives everything except what he must read.

## Live call sends mid-thought fragments too aggressively (2026-12-20)

The Mac call now checks completeness before it acts. A held thought stays visible for more speech or Your Turn. The hardware microphone and speaker check remains open.

Matt: "By the way, just record this. I'm in a live call, and, clearly, I'm not done my thought, and it's sending it to the agent constantly."

Observed in thread `4d709da3-b118-4583-90a0-3a563ffae8d8` (screenshot: `/Users/matt/.slub/userdata/attachments/4d709da3-b118-4583-90a0-3a563ffae8d8-8590d682-2edd-42a7-a647-3a157ea4d27a.png`): live call repeatedly flushed mid-sentence fragments ("When somebody", "…return to the profile selection screen. And", "…it should maybe make it clear and say,") before Matt finished speaking.

Honest take: high-friction bug—the silence timeout is firing too early without checking whether the sentence is actually finished. Fix by extending the pause window when the transcript ends on a dangling word/clause (conjunctions, prepositions, trailing commas like "And", "before", "say,") or pairing VAD with a lightweight semantic end-of-turn detector.

Size: small

## 2026-12-22 · Slub Design v1 leftovers (branch t3/slub-design-mode)

**Queued (Claude):** before merging the Code / Design switch: (1) check Design mode in dark mode; (2) check it in the packaged Mac app with the Slub overlay applied; (3) run `vp run i18n:generate` in apps/web for the new labels ("Switch thread between Code and Design", "Thread view", "No designs in this thread yet", "Back to Code"); (4) run the pre-commit hook, which the commit skipped.
**Take:** small and mechanical, about 30 minutes. Do (1) and (2) before merge, because the board only uses theme tokens but hasn't been looked at in either. The base already has many missing translation keys, so (3) belongs in a shared catalog pass.
