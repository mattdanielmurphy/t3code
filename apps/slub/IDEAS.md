# Slub Code ideas

## 2026-12-23 · Designs, the home for everything made in Design

Matt, by voice: "it seems like the code and design, um, the uh, the toggle between them seems to be thread specific, and that's not actually what I had in mind. I mean, I like the idea that you can switch in the same thread between the two modes, but I also want to be able to switch between. We kind of need like a dashboard for the design."

Built: a Code / Design switch at the top of the sidebar, and a Designs page with every design and preview from every thread. "Designs" is a working name until Matt picks one. Never call it "artifacts".

**Next, not built:** merge in the private shelf prototype from the Hootie conversation thread, which keeps one current version per named output (a site, a logo). Pin or rename a design. Designs on the phone.

Honest take: strong. Designs were getting lost in threads, and this reuses what threads already store. The page lists what agents showed, so it can't tell an approved design from a rejected one. The shelf's "current version" idea is the best next step.

Size: small for pin and rename, medium for current versions.

## Finish the T3 Code upgrade to v0.1.17 (queued 2026-12-22)

From the Dec 22 backlog sweep, not a quote: the v0.1.16 merge is committed on the local branch `upgrade/weekly-20261216` (`24c299d92a`), not pushed or installed. First clear its 10 source-hash test failures, then check iPhone paste and Markdown, relay pairing and phone sign-in. Port v0.1.17 after that.

Honest take: needed, and it gets harder every week it waits. v0.1.17 alone has 75 conflicts plus 54 broken overrides, so do it as its own job. Landing v0.1.16 first is the safer half.

Size: big

## 2026-12-21 · Contextual emphasis in Slub Correct

Use an on-device model to read the surrounding sentence as you type. “Get some REST” and “a REST API” need different formatting. A word list alone cannot distinguish them. Keep Undo immediate and leave uncertain text alone.

## 2026-12-20 · A quieter workspace and one phone button

Matt wants the features he uses within reach. Keep the [enhancements over T3](SLUB_FEATURES.md) current. Hide pull requests and issues from everyday navigation, keep Dictate, and make the handset beside it the only visible way to start a conversation. Retain the separate ChatGPT page through the Mac app menu.

**Next native step** — Let a call follow Matt across apps. The current [phone button](ThreadVoiceButton.tsx) hangs up on blur and checks window focus before recording. The Mac [floating preview](../desktop/src/preview/Manager.ts) is tied to a browser tab. Reuse its panel behavior for a small, visible call control tied to the originating thread. Keep one microphone session. Prove that switching apps preserves the call, that Hang up and closing the panel release the microphone, and that losing consent or changing threads still stops capture. Keep the current safeguard until the panel is ready.

**Saved for later**

- **Terminal drawer.** Matt wants to “get rid of my reliance on warp” and dislikes the drawer’s look and feel. First try one comfortable Claude workflow inside a project, from opening the drawer to picking up the same session again. The other dictated name was unclear.
- **Full-screen presentations.** Matt wants slides to “populate on their own” with the animation of early Study Party and Mind Dojo. Try one full-page view that reads existing project data and draws varied procedural art. Scripts should populate each slide without inference or ongoing generation costs. A single useful view will show whether a larger presentation system is worthwhile.

## 2026-12-18 · Replace the Mac's dictionary with one that isn't stupid

**Idea (you):** "I'd also love if we could replace the system wide macos dictionary with one that isn't stupid." It flags textarea, and it left macos alone and underlined it.

**Take:** Not possible as asked, and worth knowing why. macOS lets you add learned words, text replacements and extra spell-check dictionaries (Hunspell files in `~/Library/Spelling`), but nothing can swap out Apple's autocorrect engine: every app asks the same system service. A real replacement is an input-level utility that watches what you type and fixes it itself, which is what Key Layers (`~/projects/key-layers`, in slub-hq NOW.md as building) and the 2026-11-13 "sloppy-typing autocorrect" idea in ai-os IDEAS.md already aim at; it could reuse Slub Keyboard's engine. So: medium to large, and it belongs there, not in Slub Code.

**The cheap part is done (2026-12-18):** Slub Code now teaches the Mac's own dictionary the words you keep using (see "Spelling that learns your words" in [SLUB_FEATURES.md](SLUB_FEATURES.md)), so textarea and friends stop being underlined in every Mac app, not only here. A one-time seeding of the Mac's dictionary with the whole tech word list would be a 10-minute follow-up, but about 2,900 words you may never type is noise in a file you can't easily review; learning on the third use is the careful version.

**Not built yet:** a Settings list of the words Slub has kept or taught, with remove (the memory already supports it; no screen yet). iPhone is untouched: its editor still forgets a put back when the app restarts.

## 2026-12-18 · Shared text area: migrate the remaining fields, then Cmd+D in code mode

**Idea (builder, from the shared comment editor):** Answers and both Comment entry points now use one Slub text area with HUD Kit's text rules. [TEXT_AREA_PLAN.md](TEXT_AREA_PLAN.md) lists every other multiline field, in order: Slub's own four (side agent instructions, settlement, help, feedback), the Design Studio comment, then upstream writing fields; data fields stay plain. Also port the symbols to the iPhone editor, and try CodeMirror 6 for code mode (native multicursor and Cmd+D) before any WYSIWYG work.

**Take:** Worth doing in that order; each field is a small swap now that the component exists. CodeMirror only for code mode is the low-risk first step; rebuilding prose editing on it is a big job and should wait for proof that the feel is right. Separate small bug found: quoted paragraphs in "## Reactions" get a stray space before punctuation after inline code (`MAX_WIDTH) , so`); the inline-replies browser test already fails on it.

**Also check by hand once installed:** a paragraph comment and a selection comment in the real app and on a real iPhone, including real dictation into a paragraph comment (only tested with fake connections so far).

## 2026-12-18 · Check the silent-microphone picker with a real microphone

**Idea (builder, from the dictation mic check 91bccf9083):** The early "no sound" check and the microphone list were tested only with a simulated silent input in Chromium. Check them in the installed app with real hardware: mute the input (Sound settings → Input volume to zero, or pick a virtual input like BlackHole as System default), start dictation, and confirm that within about 6 s the pill shows "No sound" with the list open; then pick the real microphone, talk, and confirm the words land and the pick stays first in Settings → Voice. Also stop a recording after saying nothing and confirm the "No speech" list opens with "Record again" readable.

**Take:** Worth doing once, since only real hardware proves the cutoff never fires in a quiet room. It needs you at the Mac talking into the mic, about 3 minutes. Your Dec 15–18 recordings already put real audio about 10× above the cutoff, so the quiet-room risk is low; if it ever trips, lower `FLAT_PEAK_TO_PEAK` in `apps/slub/microphoneCheck.ts`.

## 2026-12-18 · Inline replies on iPhone: what's left

**Idea (builder, from inline replies on iPhone, f030d8b383):** Questions and paragraph reactions now live inside agent messages on iPhone too, and the composer's Send carries them. Still open:

- **Approval and native input cards inside the thread.** `PendingUserInputCard` and `PendingApprovalCard` still sit in the bottom overlay, tied into its animation and keyboard handling.
- **Typed fields in the feed can sit behind the keyboard** (the feed sets `scrollsChildToFocus={false}`). The Slub build now passes the feed's scroll handles to the question fields, which may cover this; check on a device.
- **Restore-on-failure is only unit-tested.** Add a device check that drops the connection mid-send and confirms answers and reactions come back.
- **The "questions open" pill tracks whole message rows**, so a tall message with its questions just off screen counts as visible.
- **Reactions on folded earlier messages stay pending but hidden** when the fold closes; they still send.
- **Free-text questions show "Other" as the placeholder**, kept so a Slub overlay edit still matches.

**Take:** The approval and input cards are the one that matters: they're the last thing on iPhone still outside the thread, but also the riskiest (keyboard and animation coupling), and it must never auto-approve. The keyboard check and the folded-reactions chips are small and worth doing together. The pill and placeholder are polish; leave them unless they bother you.

## 2026-12-18 · Inline replies: native questions' typed answer moves into the thread

**Idea (builder, from inline replies on `feat/inline-replies`, 1f62fe6c73):** Claude's and Codex's own questions now sit at the end of the thread instead of the box over it, but a typed custom answer to them still goes in the bottom composer, because that's how their answer path reads it. Give each native question its own answer field in the thread, like `t3_ask_questions` questions have, and keep the composer for ordinary messages.

**Take:** Right next step and the last piece of "no reply box for answers". Medium: the native answer draft lives in the composer's pending-input state, so the field must write to that same draft and keep the provider's respond path untouched (no auto-answer, no replay). Do it after the iPhone slice lands so both get it together.

## 2026-12-17 · iPhone answer polish (4 small fixes) (done 2026-12-18)

**Idea (builder, from 9246028346):** Four rough edges found while fixing scrolling and the two-tap Send on the simulator:

1. The scroll-to-end button is hidden while the questions card is open (it used to cover Send answers). In a long thread you then scroll back down by hand. Better: keep the button but place it where it can't cover Send.
2. With a question unanswered, the first Send shows the "send again to skip" hint, which may sit behind the keyboard.
3. During very fast typing the answer field's height jumped between one line and full height on each keystroke, probably predictions appearing and disappearing. The feed followed and settled. Unchecked at normal speed.
4. Send answers doesn't flush pending autocorrect before sending, unlike the composer's Send, so the last word could go out uncorrected.

**Take:** All small and worth doing; 3 and 4 are the ones you'd actually notice. Not caused by this work and not a build: dragging the feed with an answer focused closed the keyboard on the simulator (normal iOS behaviour; check with a real finger).

**Size:** small

**Done** 2026-12-18: (1) the scroll-to-end button shows again while questions are open, and a focused answer now scrolls clear of the button's row as well as the keyboard; the composer's Send was never under it. (2) The held Send's "send again to skip" note scrolls above the keyboard after the scroll to the questions. (3) Cause: each keystroke clears the inline prediction, whose wrapped ghost lines count toward the field's height, before the next one shows; a focused field now waits 350 ms before shrinking, so the gap between two predictions no longer collapses it. (4) Send lands a pending autocorrection in every answer before reading them, like the composer's own text. Simulator-checked on iPhone 18 Pro.

## 2026-12-17 · iPhone thread list follows the answer you're typing in (done 2026-12-17)

**Idea (builder, from the iPhone answer-field work c7e591939f):** When the on-screen keyboard opens, the thread list only lifts if you're already at the bottom; it never scrolls to the answer that has focus. On the simulator, an answer tapped after scrolling up stayed behind the keyboard. With a tall questions card, the first answer slid under the header. Make the list scroll the focused answer (and its caret, as it grows) into the space between the header and the composer.

**Done** in 9246028346: the focused answer scrolls between the header and the keyboard on focus, on switching answers and as it grows; Send answers works on the first tap (the scroll-to-end button covered it). Simulator-checked.

**Take:** Worth doing; it's the one rough edge left in typing answers on iPhone. By code reading the old text input had the same gap (the list's keyboard handling ignores focus), so this isn't a regression. Likely fix: on answer focus and growth, measure the field and scroll the feed by the overlap. Keep it to the questions card so chat scrolling doesn't change. Check by scrolling up, tapping each answer and typing four lines.

**Size:** small

## 2026-12-17 · Check iPhone answer fields on a real phone

**Idea (builder, from c7e591939f):** The simulator check passed for growth, pairing, typing fixes, italics, predictions and sending. Still unchecked: a real iPhone; Tab to accept and Return to send on a hardware keyboard; dictation audio (the test build showed no mic); and the installed app after the next self-update. Once on the simulator, the first tap on Send answers did nothing and the second sent; watch for that.

**Take:** Needs you and a phone, about 5 minutes: answer a reply-box question by typing, by tapping a prediction and by dictating, then send. If Send needs two taps, file it with the steps.

**Size:** small

## 2026-12-17 · Check the microphone reopen on real AirPods

**Idea (builder, from the dictation fix c9127c8d5f):** The watchdog that reopens a microphone after AirPods switch to headset mode was only tested in Chromium, with a simulated stall. Check it on real AirPods: play music through them, start dictation, talk for about 10 s, and confirm the words arrive (or that the clear "microphone stopped sending audio" message shows within about 6 s).

**Take:** Worth doing once, since a real-hardware check is the only proof. It needs you wearing the AirPods and talking, so an agent can't do it alone; it takes about 2 minutes. If the reopen fails on hardware, the fallback is to record from the Mac's built-in microphone while AirPods are only playing music.

## 2026-12-09 · Follow new threads and send longer work to the background on demand

**Idea (Matt)** Open the conversation when sending the first message. For larger requests, sometimes start the thread and move on.

**Take** Keep Send predictable. Slub Code already supports the second path through the Composer: Start in Background shortcut. The feature to consider is making that action easier to discover beside Send.

**Matt's words (verbatim)**

> When you start a thread, it immediately disappears in Slub Code. Like, from the new thread screen, you press send, and it just clears it. You don't actually see the thread from that point on. Which, I guess maybe I kind of see the, it's almost kind of a happy accident. Because I see there being a little bit of wisdom in it in terms of, Sometimes you just want to send something off and not look at it, like when it's a big ask. But then again, it's like sometimes I ask a question or it just makes more sense to show the thread, to not, yeah, to follow the thread wherever it goes, basically, after you start it.

## 2026-12-01 · Click any UI element in any app to leave feedback on it

**Idea (Matt):** A special click (a long hold, or a click with a modifier) on any element, in any app, instantly opens a small text box for feedback on that exact element in that app. It saves as a draft, and the smart queue (2026-11-29 quick queue) later picks it up and groups it with similar tasks.

**Take:** Strong, and it is the capture end the quick queue was missing: one gesture gives the agent the app, the element and a picture, so the note can be three words. On a Mac this is doable system-wide: Hammerspoon (or a small Swift helper) catches the click, the Accessibility API names the element under the pointer (role, label, window, app, bounds; the same thing Accessibility Inspector shows), and a cropped screenshot of the element goes with the note. Use a modifier click (e.g. ⌃⌥-click), not a long hold: long holds already mean drag, press-and-hold menus and accent pickers in many apps. Slub's own web, desktop and iPhone apps can do better than the Accessibility API (exact component and file), like the open-source [react-grab](https://github.com/aidenybai/react-grab) does for web pages. Each note carries the app's bundle ID, so the queue can route it to the right project. Overlaps slub-hq IDEAS (2026-11-05, Tyler + Matt "feedback mic inside beta apps", tagged with the front app) and the 2026-11-29 "tiny feedback everywhere" module: build one capture module that all three use. Size: medium (Mac capture + draft is small; routing into the queue depends on the queue existing).

**Status (2026-12-01):** Mac version live: ⌃⌥-click in any app opens the bottom bar's Feedback box beside the element, with its name and a cropped screenshot; notes about Slub Code land at the end of this file. Next: an in-app version for web and iPhone that knows the React component, built as a plain-JS hud-kit piece wrapped for React (hud-kit IDEAS 2026-11-29 React layer; that layer is still only an idea).

**Matt's words (verbatim):**

> I want a way to click an element in a special way (super long hold or click with some modifier), and immediately have a text box open up where I can give feedback on THAT UI element in THAT app. It should get saved as a draft, which will then be taken care of eventually with our smart queueing system that groups like tasks.

## 2026-12-03 · Project guess at Send, with a play-chooser and an agent that double-checks

**Idea (Matt):** Stop guessing while typing (distracting). When you send a draft with no project, run a smarter model then, and show a chooser like the trackpad mixer's play chooser: the pick, a couple of likely alternatives, No project, and it goes with the pick after ~3 s if you do nothing. If the agent then sees it was put in the wrong project, it stops, asks you, moves its own thread and cleans up what it changed.

> honestly, this auto-project chooser thing is so bad that it's more annoying than it's worth atm. But surely we can use a SLIGHTLY smarter model for this … I think what it should be is, if you don't pick a project, when you submit the prompt, it should run the model to guess the project, and it'll work like the vol key mixer's play/pause button … AND I like the idea that, if it chooses the project automatically, and then realizes it could be wrong, it stops and asks the user clarification, and switches the project itself and cleans up any mess it made.

**Take:** Strong, and it is step one of the Send preview idea below (same countdown card, one decision instead of many). The bigger accuracy lever is context, not the model: the guesser sees only names, folders and 3 thread titles, so "vol key mixer" had nothing tying it to trackpad-mixer. Send each project's README opening lines and ~10 recent titles, and remember your corrections as examples. "Every time" is out of reach for vague drafts ("fix this"); that is what the chooser and the agent's double-check cover. The agent half mostly exists (`t3_thread_move`); it needs a note on the first message saying the project was auto-picked, with the alternatives. Size: medium.

**Update 2026-12-03 (Matt):** use the Claude API credits ($200 a month, lost if unused), never OpenRouter, and Opus 5.5 at low effort; merge this with Auto thinking into one triage call at send; "We should essentially NEVER have to override the agent's choices." **Take:** one call is right (same moment, same context). Cost check from your own Slub data (Nov 28 to Dec 3): about 30 new threads and 230 sent messages a day. Opus low on every message would be about $105 a month for you and about $210 with Tyler, over the credits. Opus low on new threads (project and level) plus Sonnet 5.5 for later messages' level is about $140 for both. Needs an Anthropic API key in Slub (none saved yet).

**Update 2026-12-03, later (Matt):** Opus low only for the first message of a new thread; later messages keep Auto thinking on a cheaper model ("def not Opus there"). Keep one triage agent alive across sends so it knows every ongoing thread and can coordinate ("we need coordinators again"; they failed in Claude.app only because of wasted tokens and lack of UI control). The per-message thinking check should also be a continuous thread with the whole thread's context, handed off when cheaper. **Take:** Opus on new threads only is about $70 a month for both of you; with Sonnet for later levels about $140, with Haiku about $95. Cross-thread awareness is the strong part. Keeping a session alive is not needed to get it: Slub already holds every open thread, so each triage call can get a fresh board (each open thread's title, project and one-line status, about 1.5 cents more per call), never stale and with nothing to hand off; a live session's prompt cache expires after 5 idle minutes, so it would pay full price between bursts anyway. Whole-thread context for every message's level is too costly (re-reading a 50–100k-token thread per message is roughly $300–2,000 a month). Cheaper and nearly as good: the thread's own agent already has the whole thread, so it ends each turn with a hidden "next step looks heavy/light" hint, and the cheap picker reads that hint, the last exchange and your new message. A live coordinator you can talk to (ask why it routed something, have it act between sends) is a bigger, separate feature worth doing later on top of the same board.

**Dropped 2026-12-03 (Matt): no paid triage at send.** "the idea that I'm going to keep starting new threads and paying JUST to be able to, in the laziest way ever avoid just hitting a key and typing the first few letters of a project seems a little nuts. It's a UI problem." Instead: ⌘N opens a spatial grid of project icons you arrange yourself (positions stick), and each project gets one home thread that acts as its coordinator, kept fresh by chains and background handoffs. **Take:** right call, and it removes the API key need. See "⌘N project grid + one home thread per project" below.

**Update 2026-12-10 (Matt):** Prefer a user's connected subscription for triage, including Auto thinking. Use Slub Business for your own account. The overlap with Conversation Mode is deciding when to give a quick reply and when to hand a request to a stronger model.

**Take:** Both can reuse a fast decision about the work a message needs. Keep the user's explicit model and effort choices ahead of that decision, and measure the time the classification adds to Send.

> speaking of which we gotta switch from Claude API for this, just use one of the users' own subscriptions. For me, I want you to use Slub Business of course. That should be the model that does the auto thinking level (which honestly, it's a dead simple job at the moment especially since we've got an insane amount of tokens to burn through, so I'm just using xhigh for everything right now; but still, we DO want a great triage experience so I can get a quick reply when I want but also get a detailed answer from a smarter model—it's basically a big overlap with Conversation Mode really now that I think about it) etc.

## 2026-12-01 · ⌘N starts projectless and guesses the project as you type

**Idea (Matt):** ⌘N should open what ⌘⌥N opens (a new thread with no project). As you write, even when you only paste a screenshot and before you send, a cheap model guesses the project from the content. The send button then says "Send to X", with a way to pick another project, create a new one, or keep it projectless.

**Take:** Strong, and most parts exist: ⌘⌥N's scratch thread, the Groq/OpenRouter quick classifier from Auto thinking level (2026-12-01), and the `#triage` router idea (2026-11-30) is the same guess applied to a tagged line, so build one "which project?" service both use. Watch-outs: guess on a pause (~700 ms idle) or a paste, not every keystroke; screenshots need a vision model (Groq's gpt-oss-20b is text-only, so images go to Gemini Flash-Lite via OpenRouter); once you pick a project by hand the guess never overrides it; the guess only labels the button, it never sends by itself. ⌘N today means "new thread in this project", so that needs a new home (⌘⇧O already does it). Size: medium.

**Built 2026-12-01.** ⌘N now starts a No project draft (⌘⇧O is the normal new thread, ⌘⌥N still works). Guess runs after 700 ms idle or at once on a paste/attachment (`projectGuess*.ts`), Send reads "Send to X" with a menu (any project, New project…, No project), a manual pick always wins, and Send moves the draft into the chosen project first. Server method `server.slubProjectGuess` is ready for `#triage`; no MCP tool yet; mobile not supported yet. Not retargeted: the dictation send-after-leaving path.

**Matt's words (verbatim):**

> Also, when I hit cmd-N, I think it should take you what cmd-opt-n takes you to. defaults to no project, but AS you write (even when you merely paste a screenshot), before you even send it, a cheap model will determine the project based on the content. Then the send button should say: Send to X Project, and have an option to override that, and send it to another project or to create a new project or leave it projectless I guess.

## 2026-12-01 · Reply form: a second Enter sends; dictation in "Other answer"

**Idea (Matt):** When one question is unanswered and you type a reply and press Enter, the form says the question is unanswered. Pressing Enter again should send: you either answered it in your message or chose not to. Later, maybe a local model guesses from context whether you answered. And the "Other answer" field needs dictation, using the app's proper text input that already has the mic button.

**Take:** Both right, and the second-Enter fix needs no model: the agent already reads your message and sees the question as skipped, so it can tell for itself whether you answered. A local model judging that would add a wrong-guess risk for little gain; skip it unless the agent side gets it wrong in practice. Being built now (Sonnet builder, thread "Reply form: Enter again sends, Other gets dictation"); required questions keep blocking. Saved as two global rules in ai-os `.rules/ui_web.md`. Size: small.

**Matt's words (verbatim):**

> also, I know this isn't for you necessarily but I hate this. if it asks me one question, and I type in a response, and I hit enter, and it says: you didn't answer the question, and I hit enter again, it should assume I either don't want to answer the question, or I did in fact answer the question. eventually we'll have some local model that can actually be way better at guessing correctly based on the context (maybe, that actually sounds tough potentially)
>
> and, I want to be able to use dictation in that field.
> there's other areas in the app where you have the dictation button etc, so make sure you're using the proper text input field for the app that has that stuff.

## 2026-12-01 · Issues panel: only your own repos by default

**Idea (Matt, "Slub Code: to do" note):** The Issues panel lists every GitHub issue across all 48 projects.

**Take:** Fair and small. Upstream already has a Projects filter that can hide projects, but nothing scopes it by default. Default to repos you own or were assigned in, with "All projects" one click away. No thread had picked this up before the 2026-12-01 audit.

**Matt's words (verbatim):**

> why would I want to see all these issues?

## 2026-12-01 · Share an image into Slub Code from the iPhone

**Idea (Matt, "Slub Code: to do" note):** Sharing an image from the iPhone into a Slub Code thread should be easy, and the iOS companion should come right away.

**Take:** Probably mostly there. Upstream's mobile app already ships a share extension that takes any file type, and the Slub iPhone app is built from it, so first check it on your phone once TestFlight shows the app. The iOS app is open source (it lives in this repo's `apps/mobile`). No thread had picked this up before the 2026-12-01 audit.

**Matt's words (verbatim):**

> can't share an image easily to T3 code from iphone (and need a Slub Code ios companion right away—I really hope the ios app is open source too!)

## 2026-12-01 · Start several drafts at once; drafts collapse per project

**Idea (Matt):** Unsent drafts take up a lot of sidebar space. Drafts with no thread yet, in the same project, should collapse into one row. ⌘-click to select several and act on them at once: start them together, with the app picking how many threads, splitting the work and choosing models, and quickly asking whether you agree (or "nah, one thread for all"). Some people (Matt) will want to never be asked, but that has to be built and tested first.

**Take:** Strong, and it's the first real user of the planner that ⌘N New task and the quick queue also need, so the planner is one server service (reachable by MCP tools), not sidebar code. Sidebar ⌘/⇧-click selection already exists for threads; drafts just need to join it. Drafts are client-only (localStorage, `composerDraftStore.ts`, ~5,000 lines shared with upstream), so phones can't see them; moving them server-side is a separate, bigger job. Proposed logic and open decisions were sent to Matt for a 👍 on 2026-12-01 (thread "Start several drafts at once"). Size: medium-big (collapse is small; selection bar small; planner + plan card medium).

**Decided (Matt, 2026-12-01): build it.** Order: (1) sync drafts through the server first, so the phone sees them too; (2) collapse per project; (3) ⌘/⇧-click selection with Start, Discard and Move to project in both a bar at the bottom of the sidebar and the right-click menu; (4) the planner as one server service reachable by MCP, its plan card opening in the main pane like a thread (Start, Edit, One thread for all; never mixes projects); (5) "Just start" stays off and hidden until tested. Full logic: ai-os `docs/details/2026-12-01-slub-drafts-multi-start.md`. · take: draft sync is the big, risky part (the draft store is ~5,000 lines shared with upstream T3, so every upstream update can conflict); keep the server store separate and have the client store only mirror it.

**Matt's words (verbatim):**

> I've got a number of little drafts I've made for Slub Code; and I realize, it'd be nice if I could quickly start several like tasks at once.
> They're also taking up a lot of space in the sidebar; I think they should collapse into one thing when they're drafts (no thread yet) and are for the same project.
> I also think I should be able to cmd-click and select several of them at once to take action on them... like, start them at once, starting the ideal number of threads for it and distributing the work properly and choosing the right models etc. perhaps we quickly ask the user if they're cool with the decisions we're making; some users will be happy to never have to think about this (me frankly, but this has to be made and tested first of course)... sometimes you might want to say: nah, I'd rather just have one thread take care of this.

## 2026-12-01 · Slub's own Chrome extension: talk to a real Code thread from any tab

**Idea (Matt):** Claude in Chrome has limits that upset him, e.g. it can't read a tab it didn't open itself. Start a Slub Code sub-project for our own, better extension. ChatGPT's extension shows it can be done well: talking to it is talking to a Code thread, not just a chat.

**Take:** Strong direction, big build. The pieces fit what Slub already has: the Chrome side panel can host Slub's web client (it's already a remote-ready web app talking to the Slub server), and the extension can hand the thread tab tools (read, screenshot, click) through a local bridge. "Can't read a tab it didn't open" is Anthropic's safety choice, not a technical limit; ours can read the active tab on a click or all tabs with permission. The real risk is prompt injection: a web page talking to an agent with full access to the Mac, so page text must stay untrusted and actions on sensitive sites need approval. Before building, try what exists for a week: Google's open-source chrome-devtools-mcp and Browser MCP both let an agent drive your real Chrome, and would show what's actually missing. Connections: slub-hq IDEAS "Slub Utils Companion" (one Chrome extension for all Slub Utils browser needs; make this the same extension) and the "Reduce Desktop App Resource Use" thread (running Slub Code in Chrome instead of Electron). Size: big; its own sub-project.

**Matt's words (verbatim):**

> `Claude in Chrome can't read a tab it didn't open itself` There's a lot of limitations with Claude in Chrome that upset me. We have to start a Slub Code sub-project to create out own improved Slub Code extension. I know that it can be done way better because ChatGPT's extension is fantastic; when you talk to it, you're talking to a Code thread, NOT merely a Chat thread which is the case with Claude annoyingly.

## 2026-12-01 · Slub Chat now: Slub Code minus the developer stuff, models as one slider

**Idea (Matt):** Start the Slub Chat project right away: take out all the developer/advanced parts. Model choice is a single slider, like ChatGPT had; later you can customize which models the slider's stops are.

**Take:** Right, and already planned (slub-hq IDEAS 2026-11-28: Slub Chat = the Basic edition, Dad first, built from this repo). The slider fits the model picker overhaul above: each stop is a preset of model + effort, and "customize the stops" is the expanded picker, so build them together. Build it as a mode of the same web app that hides advanced UI, not a second app, or every feature has to be built twice. Start with X-or-Y design decisions, not code. Asked Matt on 2026-12-01 whether to start its design thread now. Size: big.

**Matt's words (verbatim):**

> We also should start a Slub Chat project right away, and basically just take out all the developer/advanced stuff. Model selection should just be a single slider, like chatgpt had, but if you want you can customize what the slider value models actually are (that can wait).

### Design decisions (started 2026-12-01)

Design runs as about 5 X-or-Y steps: layout first, look last. Picks are added here as they land.

**Settled by Claude (no clear fork, veto any):**

- Each project is one ongoing conversation; fresh sessions sit hidden behind it (the Chains idea).
- Every reply is read aloud on its own, with a visible Stop.
- No code, files, model names, token counts or tool steps. Work shows as one plain-words status line ("Checking frost dates near you…").
- Setup is one Sign in button, with dictation on from the start.
- Built as a mode of Slub Code's web app, not a second app.

- **Step 1, overall layout → both (Matt, 2026-12-01).** Keep Slub Code's current sidebar, threads and settling as they are; add the "just talk, it files itself" ask box as a home page. Like search and folders: both, because threads are too useful a concept to abstract away.

**Reframe (Matt, 2026-12-01): Slub Chat is a front end, not a product rebuild.** A Chat thread is a Slub Code thread: one system, no context ever lost, and a Chat agent can do anything a Code agent can. Only the front end and the defaults differ, and you can switch between them instantly. For Matt it's the place for everything that isn't a coding project (life, school); for Dad it's the whole app. The real work is: the triage box, auto model choice, auto thinking level mid-thread, telemetry, and taking out or rewording everything only a developer would know.

**Take:** right, and it shrinks the job. Both are already one web app on one server, so Chat is a view mode over the same threads, not new data. Two cautions:

- **Same powers, different guardrails.** Equal abilities is fine for you, but guardrails were on Dad's list. Keep the abilities equal and give Dad's build stricter default permissions (it asks before deleting, sending or paying), set by the defaults pack, not by removing tools.
- **Auto model switches only at a fresh session.** Changing the model mid-session throws away the prompt cache, so the whole thread gets re-read at full price. Auto thinking level per prompt keeps the cache and is already merged (`ThinkingLock`, the per-prompt thinking work). So Auto changes thinking level on every prompt, and changes the model only when a fresh session starts (the Chains rule).

**Planned steps (revised):** 2 how Chat and Code share the sidebar · 3 saying something unrelated mid-thread (second box or one smart box) · 4 how visible Auto model and thinking are. Look: Chat keeps Slub Code's look, so switching feels like the same place (veto if you want Chat to look different). The developer-only parts get a hide / reword / keep list, decided by Claude with only the contested rows shown to Matt.

**Developer-only parts, decided by Claude 2026-12-01 (veto any).** From a full inventory of the web UI (Sonnet 5.5 read of `apps/web/src` and `apps/slub`). In the Chat face only; the same thread in the Code face still shows everything, so nothing is lost.

- **Hide:** git, branches, worktrees, PRs, issues, CI; terminal, diff, file browser, browser and device panels; workflows and usage pages; environments, pairing and MCP screens; project scripts and "Open in editor"; model, provider and effort pickers; the plan mode toggle (Auto thinking covers it); token and context meters; slash commands and file @-mentions; subagent rows; Force stop; the developer settings sections (Providers, Source control, Worktrees, Keybindings, Environments, Labs, Diagnostics and the rest); the GitHub star prompt.
- **Reword:** the tool-call work log becomes one plain status line; approvals become plain questions ("Change a file on your Mac?") without the raw command; errors become "Something went wrong. Try again." with details tucked away; usage limits become "Taking a break until 3:40, then I'll carry on"; compaction and fresh sessions become "Starting fresh, I kept the gist"; the plan card becomes "Here's what I'll do" with Approve or Change; Snooze becomes "Remind me later"; steer and queue become "Send now" and "Send after this answer"; scheduled tasks become "Reminders and repeating tasks".
- **Keep:** drafts, find, rename, question cards, attachments, the mic, images, tables and diagrams, notifications, light and dark with text size, the thread summary ("What we did so far"), settling.
- **New pieces this needs (the hard part):** (1) projects never show a path; a new Chat project gets its own folder made for it. (2) A summarizing status row, because hiding tool rows alone leaves dead air. (3) Plain-language approval summaries. (4) Files the assistant makes show as attachments in the reply that open in the normal app (Preview, Pages), since the only viewer today is the developer file panel.
- **Open:** whether "Settle" keeps its name in the Chat face or reads "Done".

**Matt's words (verbatim):**

> I actually think the right answer for now, and possibly for ever is what is currently the case in code in terms of the sidebar.
>
> However… I do really like Y as kind of home page. And I also like the simplicity of it. However I think it's actually not always better to abstract too much. The idea of threads is too useful a concept to let go of I think and I like t3's settling thing.
>
> But I could see a hybrid approach working nicely; it's kind of the right answer to all this.
>
> As an analogy, it's like, do you want search or folders? Why not both?
>
> Anyway I actually think there's not a ton of work to be done for Slub Chat necessarily. I do want the triage, auto-model selection, auto-thinking level selection (mid thread), telemetry, and for stuff only a dev would know about should be taken out or abstracted away so a normie doesn't ever see or notice it.
>
> I also realized, for me, Slub Chat will be a valuable way to chat about everything that isn't my coding projects… like my life and school etc.
> But what's great about controlling the apps now is I can make it so a slub chat thread is the same as a slub code thread really, and it's all one system so no context is ever lost, and there's nothing a slub code agent can do that a slub chat agent can't. It's basically just a different front end with different defaults and meant for very different tasks. But you can switch from one to the other instantly.

## 2026-11-30 · Model picker overhaul: cost per task, easy 2D comparisons, and measured Claude quota per task

**Idea (Matt):** The model picker should be minimal at first but expand to dive deep, tied in with the Artificial Analysis 3D chart work (model-charts). Always show cost per task. The expanded view skips the 3D chart (a gimmick for now) and does what Artificial Analysis makes painful: hide the ~30 models far from the Pareto frontier, filter to one provider (only Claude, only OpenAI), and show clear, configurable 2D charts. Big part: measure how much each Fable run moves the weekly Claude quota (simplest: only count threads running solo), so the picker can show **Claude quota per task** instead of API cost. Fable low beats Opus high on intelligence per dollar but costs far more quota, and nobody knows whether API prices for Sonnet and Opus match quota cost.

**Take:** Strong, and the quota data is the genuinely new part; nobody publishes it.

- **Slub already reads the quota.** The Claude adapter gets weekly used % from `get_usage` and streamed `rate_limit_event`s (`apps/server/src/provider/claudeUsageLimits.ts`), including per-model weekly windows. So the first step is just logging: each turn's tokens by model (input, output, cache) plus a quota reading before and after.
- **"Solo" is weaker than it looks.** Claude runs outside Slub (terminal, Claude desktop, phone) spend the same weekly quota and Slub can't see them, so a solo Slub thread isn't truly solo. Better: fit quota-per-token per model across every logged window (a simple regression), and use clean solo windows to check the fit. More data, fewer bad samples.
- **Precision is the unknown.** If the quota only moves in whole percents, one small task moves 0%; we'd have to average over many tasks. Log raw values for a week before designing the display.
- **Publishing risk.** Artificial Analysis' cost/time-per-task numbers are scraped and can't be republished (model-charts README), so a shippable Slub can't bundle them. Slub's own measured cost per task (from users' token logs) avoids that, and is better data anyway.
- **Picker shape:** collapsed = model, effort, one "per task" number (quota % on a subscription, $ on an API key). Expanded = 2D score vs cost-per-task chart with the frontier line, far-off models hidden by default, provider chips, fuzzy search to add one back. Leave 3D out, agreed.
  Size: logging is small; the picker is medium-large (web + mobile, every provider needs a "no data" state).

## 2026-11-30 · Drafts vs stash, decided; stash per project and to other projects

**Decided (Matt):**

- **⌘S saves a draft**, exactly like navigating away does. It never stashes. On an existing thread it keeps the current behaviour: the sidebar card is labelled as a draft (don't undo that).
- **Stash is per project**, not global. You only see a project's stash in that project.
- **Stash shortcut:** Matt asked for ⌘⇧S, but that's Settle. Proposed instead: ⌥⌘S (free).
- **Later:** a stashed item can be assigned to another project or to #triage, then either sent there right away (starts a thread) or kept stashed for that project.

**Take:** Clean split: a draft is "this message, not yet", a stash is "an idea for this project, someday". Assigning a stash to another project and keeping it there _is_ the quick queue (2026-11-29 entry), so build one feature, not two: the project's stash is its queue, and "send now" reuses the #project tag path. No conflict with the in-thread message queue (⌘⇧Enter, ⌥↑), which is a different thing: messages waiting for a running turn. The earlier proposal (one "Drafts · N" sidebar row mixing both) is dropped; a per-project stash count on the project row in the sidebar would fix "stash is invisible". Size: ⌘S + per-project stash is small; assign/send is medium.

**Matt's words (verbatim):**

> What I really don't like about Stashing right now is, you don't see it JUST for the project you stashed it in, which is how it should work in my opinion.
> honestly, I think cmd-S should make it a draft in the exact same way, it should NOT stash it.
> If you want to Stash it, you can do that with cmd-shift-S (let me know if something else is using that already), and it'll be stashed to the PROJECT, not this thread specifically.
> And I suppose if you stash something, it would be nice to be able to actually assign it to another project or to triage, and to send it to them right away or just keep it stashed, but for them. That seems like a smart thing to do. And I guess it would make sense to integrate with the idea of queueing things too...

## 2026-11-30 · Reply-as-a-form v2: the thread IS the form

**Idea (Matt):** The v1 reply form works and is good, but it grew out of the text box ("extend the text box into a form"), so it feels like a bottom text area. The thread itself should be the form: keep everything the thread body has, with the form fields built into it.

**Take:** Right, and it's the natural v2. Each question renders as a field inside the agent's message, at the spot where it's asked; your answer stays there in the transcript; the composer at the bottom just shows "2 answered, 1 left · Send". v1's question tool, soft/hard gate and sent-answer clearing all carry over; mostly a rendering move from the composer into the message timeline. Watch timeline performance with many live inputs. Size: medium.

**Matt's words (verbatim):**

> I think it was made from the approach of: let's extend the text box to be a form with more text in it. which is fair enough... but it's too bottom-text-area and not enough the-thread-IS-a-form; you get me?
> Like, we want all the bells and whistles of the thread body area, but the form elements are INTEGRATED into it.

## 2026-11-30 · "Save as draft" means draft threads; stash should show in the sidebar

**Idea (Matt):** The save button next to Send was meant to keep the text as a _draft thread_ (the pencil-icon cards in the sidebar), not stash it. Maybe stash and draft threads should be one thing, visible both in the stash menu and the sidebar. Worry: the sidebar fills up fast. Main complaint: stashed prompts never show in the sidebar, so it's easy to stash something and forget it.

**Take:** Right diagnosis; the button I built (83a44ea593) misread the ask. Proposal:

- **The button saves a draft thread** when you're in a new-thread composer: the text stays as a draft card, you get a fresh empty composer. Inside an existing thread it stashes, since a half-written reply isn't a new thread.
- **One "Drafts · N" row per project in the sidebar**, collapsed by default, holding both draft threads and stashed prompts. That fixes the invisibility without the clutter.
- **The stash menu lists the same items**, so it's one store seen in two places, not two features.
  Risk: draft threads live server-side-ish per project while stash is a global localStorage list with no project field; merging means giving stash entries a project (default: the one you stashed from). Size: medium.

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

**Follow-up (2026-12-08):**

> I hate that I can't do an update when threads are ongoing though. Is't there an easy enough way to do that, since we're just controlling like codex and claude via command line anyway

**Take:** For backend updates, add an install request that temporarily holds new turn starts, keeps accepting messages into the durable queue, and updates when the currently executing turns finish. Keep Stop and replies to pending prompts available during the wait. Resume the queue after the new backend is ready or after a rollback. The current updater waits for all running and queued work to disappear on its own. The existing restart continuation can recover eligible interrupted turns, but it starts another turn and cannot preserve a tool call mid-execution. Keeping the backend alive independently is still the path for native desktop updates while a turn streams. Keeping turns alive through changes to the backend itself would also require the worker that owns each provider conversation and its tool calls to survive the backend restart.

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

**Decided (Matt, 2026-11-30):** A tag covers only its own line by default. Pressing Enter inside a tagged block extends it to the new line (its border grows); pressing Enter again on the empty line ends the block (the border snaps back). Putting the cursor back inside lets you edit or extend it. Tagging a line between existing lines tags just that line. `#triage` goes to a triage model that assigns the thread to the right project, or leaves it as an independent thread when none fits.

**Status (2026-12-02):** Built for the web composer: `#` + a letter opens the fuzzy project menu; picking makes a chip; the tag covers its line and Enter extends or ends it; on send each tagged block starts a new thread in its project and the current thread gets the whole message with the tagged part marked "sent to X, not for you". The routing is a pure planner (`planSend`) plus a separate dispatcher, ready for the send preview. Left out: `#triage` (the project guess answers once per draft, not per block, and needs a server call and a "no project fits" path at send time) and iPhone (needs the chip node in the mobile composer and the same planner on the mobile send path). A tag is stored in the draft as a `⟦slub-project:…⟧` marker, so anything that shows the raw draft text (not checked) would show the marker.

## 2026-11-29 · Every project has its own colour and texture

**Idea (Matt):** Each project gets a distinct colour plus a subtle pattern, derived from its icon, used for the thread's background, text and accents, so you feel which project you're in without reading. Slub Code's own teal accent goes away; the app chrome (Settings too) turns neutral, and all colour comes from the project.

**Take:** Strong for someone with dozens of projects, but it's a theme-system change across web, desktop and iPhone, so it needs its own design pass (X-or-Y decisions), not a side job. Pick each project's colour from the master palette, nearest to the icon's main hue and kept distinct from other projects (with a manual override), instead of using raw icon colours, which clash and repeat. Patterns must be static (no animation) and very low contrast, or they hurt reading. Size: large.

## 2026-11-29 · Chains: one thread for you, fresh sessions behind it

**Idea (Matt):** A thread you see (a **chain**) should be separate from the agent sessions behind it. You can keep talking in one chain for two years; Slub quietly compacts, hands off to a fresh session, or switches model and thinking level whenever that's better for the agent. Waking a cold thread is the moment to do it, since the prompt cache is already gone and switching models costs nothing extra. Also: right-click a no-project thread → "Move to project" or "Make into project", without waking it. Rarely, for a very long chain, offer a short "we recommend X, Y or Z, or keep going" prompt.

**Take:** Strong, and the right split. The cache point is correct: after about an hour idle the cache has expired, so a cold resume pays full price whatever you do, and that's the free moment to pick a new model or start a fresh session. For a finished, cold thread, a fresh session seeded with a short summary (written by a cheap model) plus the project's files beats auto-compacting the whole transcript. Show it, don't ask: a small "new session · summary" divider in the chain, which you can open, and undo. Ask only when it's genuinely unclear. Today there is no way to move a thread into a project (the transfer tool only forks or merges within one project), so "Move / Make into project" is the small first step. Size: the move action is small; the chain/session split is large (server orchestration + every client).

**Update (Matt, 2026-12-01): move a thread to another project, by hand or by the agent.** You can move any thread to another project yourself (right-click → Move to project), and when an agent can tell a thread was started in the wrong place (no project, but it's clearly Slub Code work), it moves it for you. · take: right, and today it's impossible: no server command changes a thread's project, so even the agent in the thread that prompted this couldn't move itself. Build order: (1) one server command `thread.move` (new project id; the thread keeps its history), reachable by the right-click menu, the sidebar multi-select bar already planned above, and an MCP tool so agents can call it; (2) agents call it on their own only when they're confident, then show a small "Moved to Slub Code · Undo" notice instead of asking. Catch: the agent's working folder is fixed for its running session, so the move takes effect on the next turn (the session restarts in the new project's folder, the same moment a chain hands off). A thread in a git worktree of one repo can't move to a different repo's project; offer "copy into new thread there" instead. Size: small to medium (server command + 3 clients + MCP tool).

**Built (2026-12-01):** right-click a thread → Move to project… (fuzzy picker), a corner "Moved to <project> · Undo" notice, and the `t3_thread_move` MCP tool. The project changes at once; the folder changes on the next turn (a running turn finishes in the old folder). Worktree threads move only within their repository. Not built: the multi-select bar (it doesn't exist yet) and "copy into a new thread there". Feature `thread-move` in `features.json`.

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

### Update 2026-12-01 · Censoring, slowness, and typing while talking

**Matt (verbatim):** "Also, dictation sucks. It's censoring my words, and we need a cleanup layer; it's just, when I had it going before, it was CRAZY slow. I want the words to appear as I say them, and I want to be able to type or delete stuff, and talk, and it just work."

**Take:**

- **Censoring: most of the fix is already live.** Slub's build overlay (`overrides.json`) keeps profanity in the cleanup prompt and turns off Apple Speech's etiquette replacements. The gap: the Groq Whisper request sends no `prompt`, and Whisper can mask or soften swear words on its own. A builder is adding a verbatim-style prompt (plus your custom words) on 2026-12-01.
- **Slow because cleanup ran on the whole message at the end.** Show raw words the moment they're recognized, tidy each finished sentence in the background and swap it in place, then one light whole-message pass.
- **Words as you speak needs a streaming engine.** Groq is fast but batch. Apple Speech (on-device, streams partial words) or Deepgram (already paid for) can stream.
- **Typing and talking together is the hard part.** Dictated text has to land at its own anchor and never overwrite what you typed meanwhile. Needs its own careful design. Size: big. No owner thread yet; start one once the censoring fix lands.

## 2026-11-30 · Split threads, live summaries, reply-as-a-form, asides

One message, several ideas. Takes per idea, then Matt's full words.

- **Split a thread into columns.** When you've given it a lot, the chain splits into two side-by-side threads you bounce between; behind the scenes it's a fork or a handoff. Each side knows the other through live summaries, with an easy way to share things across. **Take:** strong, but as you said, dramatic. Start with a manual "Split" action (pick the messages or topics that go right), auto-suggest later. Columns on desktop; tabs on iPhone. Size: large.
- **Live thread summary, kept by scripts.** Each thread keeps a rolling summary, re-summarized when it gets long, so a handoff, fork or split is instant. **Take:** strongest of the batch, cheap, and it's the base for chains, splits and instant handoffs. A cheap model updates it when a turn settles, stored on the thread. Risk: a small cost on every turn; skip threads under a few turns. Size: small to medium.
- **The reply box is a form (fixes "leapfrogging").** The agent's reply arrives in short pieces you can answer in place; its questions become fields; sending is held until each question is answered or skipped. Nothing has to be asked twice. **Take:** very strong, and it fixes the pain you hit every day. Make it a soft gate ("2 questions unanswered: answer, skip, or send anyway"), not a hard block. Agents ask through a question tool (AskUserQuestion-style) so the UI knows what's a question. Size: large.
- **Bracket-pair highlighting while typing.** **Take:** small and easy; colour matching ( ) [ ] { } pairs in the composer, and show the pair for the bracket by the cursor. Size: small.
- **`/aside` and a triage step that tidies prompts.** Mark a context-independent aside, or have a triage step that groups asides and cleans up a messy message before the agent reads it, so you can "vomit onto the keyboard". **Take:** worth an experiment; it matches the slub-hq 2026-11-01 "triage step reads the whole prompt" refinement. Always send your original alongside the tidy version so nothing is lost in a rewrite. Size: medium.
- **Hybrid typing + dictation as a thinking aid.** **Take:** interesting, explore later; big to do well.
- **Mac autocorrect that fixes sloppy typing as you go.** Already filed: ai-os IDEAS 2026-11-13 "Sloppy-typing autocorrect + dictation HUD".

**Matt's words (verbatim, nothing cut):**

> oh; that reminds me of another ui idea I think is pretty sweet; it's natural when having a conversation... and that's what all these threads are, really... to have multiple things at once. but the thread being one linear thing is unideal. I think we should try a thing where the thread splits sometimes, if I've given you a ton of stuff. And that could be handled in the background a number of ways (like, it's really a chain splitting), it could be a true fork of the original thread or, it's basically a handoff.
> And on the handoff point: I think we want to make it so, ideally just done by scripts, we have a thread summary that's automatically created, and that gets re-summarized if it gets super long, and so when we want to do a handoff, we can do it basically instantly, because the summary of the thread is already there.
>
> And here's another thing, and I'm encountering it right now...
> I guess the splitting would handle this better... and re- the splitting, it's basically like the page is split into two columns, and you can kind of bounce back and forth between each thread, and then things don't get lost; because right now, I'm responding to what you wrote before your reply came in, but it's easy to forget that not now I have to read the reply that's sitting above the textbox... it's a game of leapfrog and it's easy to just drop it and miss one of your replies, you know what I mean?
> And I think it really hurts the brain of the user AND is potentially confusing and more overhead for the AI too.
>
> I wonder if this might be a good pattern... because you can only split a thread so much, and it's kind of a dramatic act, and there IS a consequence to doing it: the split doesn't know about the other's context. Now, since we're doing live summaries, it's actually totally possible for them to be aware of each other on a high level, and we could easily make it so we can explicitly share whatever between them and make it easy to do in the UI... but still, I think a split is a dramatic act, so to speak.
> Basically, I realized, what I am going to do is, I'm not going to send this reply, because there's the leapfrogging issue... I'm going to exercise the discipline of actually forcing myself to read your replies from above and address them all at once to help us all out.
>
> And it dawned on me: what the UI just basically didn't LET me send this until I answer all the questions I was asked?
> I actually really like the idea that my textarea is by default almost structured like a form.
> In fact, that's where you should the majority of your response too, because I should read a sentence or two, and then be able to respond (or not), and if you have a question, I should immediately be able to answer it right there, and by making it incredibly easy to respond right then and there, it helps the user to comply fully and answer things as soon as they're asked, and nothing has to get re-asked (that's the biggest problem with the leapfrogging.. .agents have to remember to re-ask me, and sometimes they gotta ask me like a dozen times and it's so wasteful and stupid... this is where having control over the UI actually helps enormously. I actually think llms are probably good enough to do insane shit but the shitty UI is holding us back more than anything. that and harnesses and rule systems.)
>
> (I'm just reminded, I'm a huge fan of parenthetical and nested parentheticals... we need to make the UI make it easier on me to track where I am etc. we won't spend TOO long on that because I think dictation is where it's at, but I actually think a hybrid typing and dictation system would be cool, where you kind of delineate things with the keyboard and help you arrange things visually in your mind as a thinking aid... something to explore for sure, has potential but it'd probably be a lot of work to get something good—for now, all I want is just like simple syntax highlighting for when I'm typing that shows bracket pairs, I guess)
>
> And you know what, that aside really does no benefit being in the middle of this message, right? I think it'd be smart to have like `/aside` or something, but it must be clear that what you're saying is: this doesn't depend on the context of this message. idk, maybe that's a bit too much optimizing. I just was thinking, maybe you could just group all the context-independent asides and put them at the start or end to make it more reasonable for the llm... and I guess that does make sense but, maybe we just always have a triage step that structures, organizes, and rewrites our prompts for us? I want to experiment with that at least.
>
> Wow, you know what's funny, is I went SO deep on the nesting and asiding there that it took me a while to get back to the initial sentence. Sometimes, the answer isn't: make the app conform to your deranged way of writing, it's: don't write like this.
> Then again, I'm just doing what's natural, and I think if you look at podcast transcripts of people having real conversations, it's similar to this.
> And you know, I'm not writing something that I'm trying to put any real effort into, this is a one-time deal and not being read by a human, it's entirely utilitarian.
> however, what really gives me pause is the amount of time I spend typing to Claude. I wonder sometimes if it's super inefficient or wasteful. But you know what, I think that thought might just be missing what's really going on here.
> The typing IS the thinking. This is where the thoughts come from.
> Still, I would imagine that having a live voice call with Claude would be far better in the end, and so... Jesus christ, I think I started by saying, we don't have to do much here BECAUSE I know that in the end, typing isn't the way to go, and dictation is far superior; and part of that is because I'm this optimizing weirdo, and I WILL dutifully nest all my parentheticals properly, even switching to square brackets... and it's basically all for naught.
> That's actually why we need a triage cleanup step, so that I can just vomit onto the keyboard without worrying at all. If I stop capitalizing stuff, if I get real lax with the punctuation, I can type way faster, but then I think: Claude IS going to be worse.
>
> I also really gotta get the super nice autocorrect going on my mac for typing, so that not only can I just vomit onto the keyboard, it'll get fixed before my eyes so if I have to read back anything, I won't be distracted from the mistakes and tempted to fix them.
>
> Holy fuck, so I told you I was going to now read and reply to your questions and make sure I read everything... I can't do that anymore lol I'm too tired.
>
> Your next response to me should have a list of questions that I'm to answer interactively, please.

## 2026-11-30 · Decisions from the question card

- **Build first: the reply box as a form.** Design step next (logic confirmed before any code).
- **Make into project:** creates a new folder in the projects folder named after the thread; you can rename it before confirming.
- **Cold threads:** messaging a thread idle for over an hour starts a fresh session from the live summary, with a small "new session" marker. Needs live thread summaries first.
- **Areas: pinned.** Areas are life domains, separate from the parent-project idea (which stays as sub-projects). **Take:** agreed they're different things; sub-projects can go ahead without areas. Areas could later be a per-person tag set on projects rather than a fixed list.

  **Matt's words (verbatim):**

  > so, that's distinct from [the reply: "Grouping and sub-projects can be one feature: a project can have a parent. A top-level parent is an area you switch to, like Slub or bg-audio. Its children are sub-projects, like Slub Code's Settings or iOS. Each one keeps its own icon and takes on the parent's colour."] right?
  > Honestly, the real "areas" are like Health, Projects, School, Music, Slub (big overlap with projects obviously, but this also includes like business stuff and co. logistics stuff)... something like that.
  > But it'd be diff for each person, so it's a little hard to say what would be the right way to make it work for everyone. Let's put a pin in this for now

## 2026-11-30 · Reply-as-a-form: v1 decisions

- **Gate:** soft by default (send anyway, unanswered ones go as skipped); hard only for questions the agent marks required.
- **Reply spots:** fields for questions only; other blocks use the existing quote-to-reply.
- **Process:** build a first version straight away (in progress on branch `slub/form-replies`).

**Matt's words on the gate (verbatim):**

> Soft is the strong default; Hard should be used when it makes sense. There ARE times when it makes sense to say: "it doesn't make sense to move on until you give me SOME decision on this." to the user (not in those exact words necessarily)

## 2026-11-30 · "Rebuild and restart" in the menu

A menu item in Slub Code that does a full rebuild: build and package in the background while the app keeps working, then quit, install and reopen. This is the manual first step toward Mattinee-Beta-style auto-updates.

**Take:** strong and small. The scripts already exist (`build` → `package` → `scripts/switch-over.sh`, which detaches itself so it survives the quit). The menu item only needs to start them and show progress. It must warn before quitting when an agent is mid-turn. It goes first in the auto-update thread.

**Matt's words (verbatim):**

> but how do I do a rebuild? Is it so much to ask for a menu bar option that does the equivalent of running the command that quits, rebuilds, and opens?

## 2026-11-30 · One board for all your stuff (Asana), then in Slub Code

**Idea (Matt):** An Asana board that tracks all of your stuff, then a simple integration in Slub Code so you can start keeping track of everything.

**Take:** Good. The problem is real: today the open work lives across many projects' `IDEAS.md`, slub-hq `TASKS.md`, Apple Reminders and threads. Asana is a fine home for it, with an API, a phone app and sharing with Tyler and Kristy. The risk is a second list that drifts away from the IDEAS files. Keep IDEAS.md as the place for your words and the board for status, with one card per idea linking back. In Slub Code, start small: a "Board" panel showing your open cards, and a way to link a thread to a card. Size: the board is small; the Slub panel is small to medium. Blocked first on the Asana connector sign-in.

**Matt's words (verbatim):**

> Can you make an asana board for all my stuff?
> And then I want to integrate that into Slub Code. I know that's another thing, but we don't have to do anything crazy. I just need to start being able to keep track of this stuff.

## 2026-11-30 · Ask before releasing to Tyler

**Idea (Matt):** Every so often, when there are meaningful updates Tyler hasn't been given, you get a prompt asking whether to send them to him. You decide based on whether you've vetted them enough yourself.

**Take:** Strong, and the right amount of control. Your Mac already runs every commit first through the self-updater, so it is the test machine. A small check (daily, in the self-updater) would:

- compare the last release with what's on your Mac;
- skip it unless something user-visible changed and that version has run on your Mac for a day or two without being rolled back;
- ask you through a notification, listing what changed in plain words;
- if you say yes, package, notarize and publish the release.

Pair it with making Tyler's daily check install in the background when he's idle, instead of asking him to quit. Size: small to medium. Term: "release" (or "promote to Tyler"). "Upstream" already means T3 Code here.

**Matt's words (verbatim):**

> yeah I think maybe we do this: every so often, if there's some meaningful updates that Tyler hasn't been given, I get a prompt asking if I want to send them downstream (upstream? or is that the wrong term entirely?), and I consider whether I've personally vetted it enough and deicde.

### Update 2026-11-30 · A release badge instead of a prompt

**Matt's words (verbatim):**

> wait you're saying I wouldn't even be alerted until 2 days after the update has been added? That's insane, I work way too quickly for that, and there's no need to be so cautious

> literally I'm picturing like, when we have a meaningful update (things that he'd notice) that I've been using for 6 hours... idk, now that I think of it, I don't really want to be bothered... maybe we add a little button next to Slub Code threads? Or even, it'd be better if we could roll things out piecemeal, on a thread by thread basis.
> Then again, that's not what I'm testing, I'm testing the whole shebang. So I could think something's fine, roll out just 1 of several of the beta things I've got going, and that 1 thing could be broken on its own without those other things running you know?
> But still, a button/badge combo somewhere, even next to every thread for that app (all the btns do the same thing) to roll out updates, which doesn't even appear until you've for sure actually had it running on your mac under the conditions in which you could properly test it... and that badge shows how long and how vetted it is, AND how risky it is... I like that idea a lot actaully.
> So the main thing that badge should show I guess is: How risky at this point is it (roughly and according to the AI, so it's not perfect) to deploy right now?
> But the thing is, I'm constantly working on this, so if we waited until I stopped and tested it for 2 days we would not ship an update for a while; could easily be weeks. and we want to be delivering like 2 or 3+ updates a day probably. I mean, maybe just to make my life easier, I'll just make it a rule: I only update apps once a day, unless there's an emergency fix that's needed.

**Take:** Much better than a prompt, and you're right that 2 days was far too cautious.

- **Vetted means hours of real use.** Count the hours the exact build ran on your Mac while you were active, with no rollback and no new errors in the logs. A few hours is plenty for daily releases.
- **Drop the per-thread rollout.** Your own reason is right: you test the whole build, so releasing one piece alone sends Tyler a combination nobody has run.
- **One badge, not one per thread.** The same button on every row is noise (and goes against "hide labels that are the same on every row"). Put it once, on the Slub Code project row in the sidebar or in the app's top bar.
- **What the badge shows:** a rough AI risk level (low/medium/high, from how big the change is, whether server or database code changed, and errors seen), hours vetted, and what Tyler would notice. One click releases. Emergencies can go out any time.
- **The once-a-day rule fits.** The badge can stay quiet until a set time each day, so it never interrupts.
- Size: small to medium. It reuses the self-updater's state (installed commit, rollback marks) and `release.ts`.

## 2026-11-30 · Guided test walkthroughs

**Matt's words (verbatim):**

> hey, I wouldn't mind doing automated tests where I'm walked through stuff, just to be more thourough... like, it goes through several scenarios automatically and asks me to comment on any irregularities and/or to interact etc

**Take:** Strong. The parts already exist: agents can drive the app (`test-t3-app`, the free Replay provider) and ask questions with the reply form. A walkthrough would be a list of scenarios per feature. The agent sets each one up, takes you there, and asks "anything look off?" or "now try X". It also pairs well with the release badge: "walked through today" could lower the risk level. Size: medium. Start with one walkthrough for the newest feature.

- 2026-11-30 · Matt · **Show self-update status in Slub Code's own sidebar update button** (building / ready, installs when idle / restarting / failed), with "Restart now to update" on click, instead of relying on the owner's Hammerspoon bar. Take: right call; others won't have that bar, and the sidebar pill already has all the states. Medium build in the apps/slub overlay (server reads `~/.local/state/selfupdate/slub-code.json`, web maps it onto SidebarUpdatePill). Queued 2026-11-30: builder couldn't start because the Mac was at 100% CPU.

- 2026-11-30 · Matt · **Clear version and "what's new" after Rebuild and Update**: show which version is running and what changed since the last one. Take: worth doing, after the menu update is reliable (fixed 2026-11-30). Cheapest version: stamp the git commit into the build and show the commit titles since the previous install in a toast or the About panel. Pairs with the sidebar update status idea above.

- 2026-11-30 · Matt · **Run Slub Code in Chrome when the user has it**: install checks for Chrome; if present, the server runs as a background service and Slub opens as an installed Chrome app (own Dock icon and window), else the current Electron app. Take: good, mostly cheap. The server can already run as a launch agent and the web app has a manifest. Limits: Chrome won't install the app silently (one click in its dialog), Chrome keeps Cmd+T/W/N/Q (remap those in Chrome mode), the preview pane needs a small companion extension to embed sites. Offer it as a first-run choice with a way back in Settings, not a silent switch. Download stays ~650 MB unless Electron becomes an optional download. Correction: installed Chrome app windows do get Cmd+T/W/N (only tabs reserve them); untested here. Priority (Matt, 2026-11-30): do eventually, super low priority now.

## 2026-12-01 · Updates that never break agent work

**Matt's words (verbatim):**

> Oh, here's another thing: updating in Slub Code currently sucks. you'll see one of the threads is about how we should be able to update constantly without needing all the threads to be stopped etc, because this is just a wrapper for claude code etc anyway (right?).
> I mean, I guess I could see how things are a little more complicated than that, and we're increasingly getting more complicated with our UI doing more and more stuff that the agents will depend on in a way...
> But I think now is a good time to establish a system in which agents etc operate where, if something happens to be restarting or whatever, it doesn't break anything; things just wait until the restart is done, and resumes gracefully. And maybe we can architect things in a way where a restart is less likely to affect anything at all.
> Another thing is this: often all the threads are stopped, and I'll just start a new thread because I forget there's a bunch of updates to be installed.
> Also, when I trigger an update, it has to build the whole thing? Why don't we build as we go and if things really need to shut down or whatever, it just restarts and switches to the new build instead of building it WHEN I press it? Like, Mattinee's updating is great for that. Although it probably just builds way faster too.

**Take:** Strong, and half of it already exists. Agents are child processes of Slub's server, which lives inside the app, so a restart does cut their turns; but upstream T3 Code already records running turns at shutdown and sends them "continue where you left off" after the restart (setting "Continue threads after server update", on by default; it fired 10 times on 2026-11-29, 8 of those runs then finished). So the plan is policy and plumbing, not new machinery:

- Build every `slub` commit right after it lands; a newer commit replaces an older ready build (it didn't: a stale build blocked all newer ones for a day and would have downgraded the app).
- Every Update/Restart button installs the ready build, never builds on press; if none is ready, it installs the moment one is.
- When an update is ready and nothing is running, offer "Restart now" in one tap when you come back to the app or start a thread.
- Then (needs Matt's OK): install while threads run, when Matt is away or Slub is in the background, after waiting up to ~10 minutes for a quiet moment; harden what must survive (steers, queued messages, delegated tasks, the 5-second shutdown window).
- Later: run the server apart from the app window (upstream supports a background server), so window-only changes never touch agents. A few sessions.

Mattinee feels instant because it's a small Swift app; Slub's full build is several minutes, so building in the background is what hides that.

## 2026-12-01 · Chains aren't threads, an Asana board per chain, thinking level per prompt

**Idea (Matt):** What you see (a **chain**) and the agent sessions behind it are different things; a chain can look like one thread while it is really several. A basic Asana link gives a kanban view of each task/chain: creating a thread creates or attaches a card, and from a card you open or start its thread. And thinking level should be picked per prompt, automatically, with a manual pick that applies to that prompt and a lock button to keep it for the thread, the project, or every project.

**Take (chains):** The smallest model needs no new entity. A chain is the Slub thread you see; **sessions** rotate inside it. Upstream already starts fresh sessions and context handoffs inside one thread and marks them with a divider, so the missing piece is only a rule: when you message a thread that has been idle over an hour, has a summary, and has a big context, start a fresh session seeded with the summary and the last exchange instead of re-reading everything. The divider reads "New session · from summary", opens the summary, and offers Undo (re-run that prompt on the old session). Vocabulary: **thread** = what you see, **session** = the agent's memory behind it. That avoids renaming "thread" across the app and its translations.

**Take (Asana):** Push back on a board view inside Slub. Asana's own board already is the kanban on web, desktop and phone. Slub's job is the link: a card chip in the thread header, an "Open in Slub Code" link on each card, and MCP tools so agents can link threads to cards. Don't create a card for every thread; subagents and quick questions would flood the board. Attach once a thread passes 3 turns, matched to an open card when one fits. Sign-in is per user (a personal Asana token in Settings first, OAuth later if Tyler or Kristy need it). Waits on the board from the "Slub Code audit: settle threads + Asana board" thread.

**Take (thinking per prompt):** Verified, it's safe. Claude: a per-turn effort change keeps the prompt cache ([Anthropic effort docs](https://platform.claude.com/docs/en/build-with-claude/effort), "A per-message effort change keeps the prompt cache"), and a test with Claude Code 2.1.326 on Sonnet 5.5 showed full cache reads after high→low and low→max. Codex: OpenAI says GPT-6 and later keep the cache only when effort changes through a `configuration_update` item ([OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)); Codex 0.172 ships that item, but it wasn't measured. Changing the _model_ still loses the cache, so Auto changes effort mid-session and the model only at a fresh session. Design: effort gains an **Auto** value; a manual pick applies to the next prompt only; the lock pins it at thread, project or all projects, which are the existing setting layers. It overlaps the model-picker redesign ("Model Selector Cost and Quota Insights"), which must keep room for Auto and the lock. Size: medium.

**Matt's words (verbatim):**

> Also we need to remember, that threads and user-facing chains are not the same thing. user-facing chains are one or more threads that share some common thing. like, most of the time, you start a thread, and then you leave it for a while; when you come back, it makes sense as a human to continue that, but it's not optimal; but from the user's perspective it can LOOK like it's the same thread.
> [...] That's why the chains idea is so important.
> And I also realize, basic Asana integration would be SO useful in order to see a kanban view of each task/chain (they're linked; creating a thread automatically assigns or creates a corresponding task, and you can spawn or navigate to the corresponding thread from the task view). really nothing fancy, just a way to keep track of all the features and stuff.

> MATT: SEND THIS AFTER YOU GET THE _THREADS AS THE USER KNOWS THEM ARE SHOWN AS CHAINS OF THREADS_ TASK DONE FIRST, there's overlap
> I also think we should incorporate dynamic per-prompt thinking levels; it's my understanding that you can switch the thinking level on the fly without losing the token cache? Make sure that's true.
> Should be pretty safe and easy to do; and obviously we could always make it so whenever you manually specify the thinking level, for that prompt, it'll use that explicit one you set, and you can click a little lock button to lock that thinking level for that thread, or all threads in that project, or all threads in all projects.

### Update 2026-12-01 · Long threads rotate in place too

> can I not worry about old threads anymore? Just talk into them like normal and they'll do a handoff or whenever when necessary but keep me in the same thread?
> I mean, I guess not because I'm literally looking at a button asking about a handoff to a new thread lol

**Take:** Half there. What shipped covers coming back to an old thread: after an hour idle (with a big context), your next message starts a fresh session from the summary, in the same thread. A long thread you're actively in still compacts, and the ai-os length hook still tells agents to offer a handoff to a new thread, which is the button you saw. Once chains pass the live test, change that hook to rotate in place instead (fresh session seeded from the summary plus a handoff note, same thread), so you're never asked to move. Size: small.

- 2026-12-01 · Matt · **Package QMD with Slub Code.** On first run, Slub Code installs QMD (`bun install -g @tobilu/qmd`), sets up default collections (Obsidian vault, thread exports, school/docs folders the user picks) and exposes search to every agent as a built-in tool, so a new Mac never silently loses search again. Take: strong idea; this Mac ran 4 days with no index and nobody noticed. Ship it as an install-and-check step plus a health check ("index is N hours stale"), not by bundling QMD inside the app: QMD is a CLI with a ~300 MB model download and native build steps, so bundling bloats the app and breaks on updates. Medium build: first-run step, settings page for collections, refresh job, an agent tool.
- 2026-12-01 · Claude (live test) · **Effort shows twice in the composer.** The model chip says "Haiku 5.5 Auto" and the lock chip next to it says "Auto · low". Take: merge them so the model chip shows "Auto · low" and the lock is a plain icon. Small.
- 2026-12-01 · Claude (live test) · **Asana settings are hard to find.** The token sits under Settings → Threads → Advanced, and the board URL is under Settings → Projects. Take: give Asana its own Settings section with both, plus a "Set up Asana" link from the Board button when nothing is set. Small.
- 2026-12-01 · Matt · Mobile dictation recovery: a recordings list on iPhone, and keep a failed recording's file when its error is dismissed (today the file is deleted on mobile; desktop keeps it in Settings → Voice → Recent recordings). Take: needed for the "never lose dictation" rule to hold on the phone; small, reuse the desktop store's statuses.

## Design rounds inside the thread (Matt, 2026-12-01)

> I actually think embedding it in the thread is really fucking cool, so we now have to transition to this; but we need to make sure we didn't lose all the work we put into the XY design studio... it has zooming, markups, lots of really useful stuff actually. Although I realized using this version, that it could be made a little more minimalist and be helped for that.

**Take (Claude):** strong. The Slub Chat design thread showed its X-or-Y step with Slub Code's built-in inline HTML render plus reply-box questions instead of the pages kit (`~/projects/pages/site/_kit/decide.js`, untouched). Inline wins on context: picks sit next to the conversation, no tab to hunt for. The kit wins on tools: zoom, point/box marks, a comment per option, Choose & Next, live options, phone mirror, saved state. The inline frame is sandboxed and loads one HTML file, so the kit can't just be dropped in; the honest path is an inline "lite" round (both options, true size, pick + comment through the reply box) with a one-click "Open in studio" for zoom and markup, then port the most-used studio pieces (zoom, marks) into the inline frame one at a time. Risk: two systems drifting; the kit should stay the single source and the inline view a thin skin over it. Medium build.

**Matt's answer (2026-12-01):** rebuild the studio tools inline, keep all the functionality. "Fewer buttons is the main thing... especially for a new user I'd want to just make my version feel more simple." **Take:** right call for Slub Chat's audience; the simplicity win is progressive disclosure (tools show on hover or one click), not cutting features.

**Round 1 picks (pages `inline-studio`, 2026-12-01; full answers in `~/projects/pages/decisions/inline-studio.md`):**

- **Flow → one message per step, but never blocking.** Plain X/Y picks stay local until the round ends (no agent wake). A comment, "both" or "neither" sends to the agent in the background; you move on at once, and the agent may edit later steps or insert a new one, which you see after the current step.
- **Picking → on the cards, with reply-box answers too (hybrid).** Cut the whitespace under the options.
- **Tools → icons on hover.** "I hate this" must not be a ✕ (reads as close). Left click = choose; right click = choose + open comment (Enter or a big button submits or skips). The cursor shows this on hover. Click-and-hold = zoom and mark.
- **Skips → one shared actions bar for the pair** (Like both, Like neither, Not sure), not a menu on a single option's button.

**Take (Claude):** the background-agent flow is the best idea here: zero cost for plain picks, and the round can still adapt. Right-click-to-comment is fast but hidden (and replaces the browser menu); the hover cursor plus a one-line hint under the pair is what keeps it discoverable. Make it a setting-free default only if the hint is always there.

## 2026-12-01 · Send preview: split, route and auto-accept with a countdown

**Idea (Matt):** On send, a long message that should go to several agents (especially with `#project` tags like `#mattinee`) is shown split into components: one small block per resulting prompt, showing its first words. Each block shows, in big text with an icon, the thinking level Auto chose, plus the model, the project and the existing thread (if any) it will go to. A ~3 s countdown then auto-accepts everything. Hovering or pressing a key stops the countdown instantly, and then every choice (split, model, level, project, thread) can be changed.

> When I send a message, I want to see it broken into components if it's long and should be split and sent to multiple agents (especially if I explicitly do `#mattinee` style project assignments)… it'll basically have like a 3 second… countdown thing that just auto accepts the model's choices. you can mouse over or hit a key to stop that countdown instantly and you can change anything you want.

**Take:** Strong, and it is the one screen the earlier pieces were missing: project guess (built), Auto thinking level (built), `#project` tags and prompt triage (2026-11-30) and the drafts batch-start "quickly ask whether you agree" (above) all become this one confirm step. Watch-outs: show the preview only when there is something to confirm (a split, a tag, a different project or model); a plain message to the current thread should send at once, or every send gets 3 s slower. Splitting is the hard, costly-when-wrong part: use a strong model for it (speed is fine per Matt), and keep "send as one" one tap away. The countdown must pause on hover/focus and on any key, and never count down while the window is in the background. Size: large; build in steps (preview for tagged messages first, then automatic splitting).

## I’d like the buttons to be improved upon… (queued 2026-12-02)

Matt: I’d like the buttons to be improved upon…
each button should have primary function, which is most of the button, which is send this as the entire response. And then the secondary option is just select this and include this in the response, but then let me type and include another message if I want to, and then I'll hit send on my own. So the primary function is enter and send, and the other one doesn't send it. And then another thing I want is sometimes it's not in this case. In this case it's a clear binary, but sometimes it's not a binary and I would like to be able to select multiple choices.

Element: toggle button “👍 Make it” in Slub Code, window “Conversation Mode / Conversation Mode · changes”
Details: app ca.mattmurphy.slub
Screenshot: /Users/matt/Library/Application Support/Slub Feedback/shots/20261202-125717.png

Source: Feedback button, while Slub Code was in front (2026-12-02 12:59)

Priority: normal

Honest take: not written yet (filed from the Feedback button); add one when triaging.

Size: small

- 2026-12-02 · Matt · **Conversation mode as a voice control panel for Slub Code**: ask "what's happening in Slub Code?" and hear "one thread active…", then "for this, do X" and it routes and handles it, all in one continuous conversation, while walking · take: strong, the natural endgame of conversation mode; needs a thread-status summary tool and a "this" pointer to the last-mentioned thread. Start read-only (status), then add actions
- 2026-12-02 · Matt · **Cotypist-style autocomplete in Slub Code's reply box on mobile** (inline sentence completion while typing to Claude; for when dictating in public feels wrong) · take: very doable since it's our own text field, no iOS keyboard extension needed. Use a small fast model with the thread as context, ghost text, tap or swipe to accept

## 2026-12-02 · Sidebar grouped by how much attention a thread needs

**Idea (Matt):** Group threads by the review they need: ones you can settle after a quick once-over because the agent almost certainly did it well; ones that need in-depth testing (and on which platforms); and ones that settle themselves as a one-line "done" note, moving to Settled (own section) after 24 hours.

**Fleshed out (Claude, first draft for Matt to react to):**

- **Lanes:** Needs you (a decision or question is open) · Test it (chips for Mac / iPhone / web / device, plus the one command or link that opens it) · Quick look (a 2-line summary of what changed; one tap settles) · Auto-settling (one line of text, a 24h countdown, then Settled → "Auto-settled" section).
- **Who picks the lane:** the agent, at the end of its turn, with a one-line reason ("pure docs edit", "UI change, untested on iPhone"). Matt can drag a thread to another lane; each override is logged so agents learn where they over-trust themselves.
- **Auto-settle only for safe work:** no UI changes, nothing deployed, sent or published, nothing failed or untested. Anything else is at least Quick look.
- **Open questions:** does Auto-settling ever ping you? (Proposed: never.) Does reopening an auto-settled thread drop it into Quick look?

**Take:** strong; it directly cuts the load of judging every thread equally, and it builds on Settle/Settlement. The risk is agents over-rating their own work, so start strict: only docs/ideas/rule edits may auto-settle.

## 2026-12-02 · Reply box on iPhone is broken; replies should be interactive

**Bug (Matt):** on iPhone, agent questions show as a clunky read-only web view above the text area; scrolling up, its text draws over the thread with no background, which looks broken. Wants real separate text fields per question.

**Idea (Matt, repeated):** the reply body itself is interactive: comment on any part of it fast (tap a line → dictate or type), plus obvious quick-reaction buttons. Mac and iPhone.

**Take:** the bug is a must-fix; native fields per question on mobile. The interactive body is the bigger, better version and should replace the reply-box form, not sit beside it.

## 2026-12-02 · Native Swift front end, starting with Slub Chat

**Idea (Matt):** move off Electron to SwiftUI so Mac, iPhone and iPad share one native codebase; start with Slub Chat (minimal by design), maybe later Slub Code. Thought the iOS app was already native and could just be built for Mac.

**Take:** the iOS app is React Native (Expo) with a few Swift modules, not SwiftUI, so it can't simply be compiled as a native Mac app. Cheapest test: run the existing iPhone app on the Mac ("Designed for iPad" on Apple Silicon) to feel a remote-view Mac client for free. The real path: build Slub Chat fresh in SwiftUI as a thin client of the existing server; keep Slub Code on Electron until Slub Chat proves the native client. Don't rewrite Slub Code's front end now.

### Native app design decisions (thread: Slub Chat · native Swift, built from hud-kit)

Chat pieces are built as hud-kit components first (Mac + iPhone + iPad), the `~/projects/slub-chat` app is a thin shell plus the server client. Pairing reuses the phone app's QR (`host#token=…`) flow, so the server needs no changes. The 12-01 web picks carry over except "a mode of the web app".

- **Step 1, one tap on a reply → picks the whole paragraph (Matt, 2026-12-02).** It outlines and the reaction bar opens right under it. Picking exact words can come later as a long-press inside the paragraph.
- **Step 2, reactions collect, you send once (Matt, 2026-12-02).** Each reaction pins to its paragraph and shows in a tray above the composer; one Send delivers them as one message, each paragraph quoted. The tray is saved like a draft so nothing gets lost.
- **Step 3, the reaction bar has both, in two columns (Matt, 2026-12-02).** Left: the same buttons every time (👍 👎 Why? Shorter More Skip, mic, keyboard). Right: phrases suggested for that paragraph by a quick model. Big is fine, since you're tapping it anyway. Take: right; write the suggestions while the reply streams in so they're ready on tap, and show skeleton chips if they aren't.

## 2026-12-02 · Side chats in the sidebar, searchable, detachable

**Idea (Matt):** side chats show by default as a thin strip attached under their parent thread's sidebar row, with a button to open each; thread search finds them; one action detaches a side chat into its own proper thread.

**Today:** a side chat is a fork flagged `lineage.sideChat`; it's hidden from every thread list and from search (`isListedThreadLineage`, `ThreadSearch.ts`), lives only as a tab in the parent's right panel, and has no detach.

**Take:** strong and small-ish. The strip is a sidebar render change; search is dropping one SQL filter and labelling results "side chat of X"; detach is clearing the flag (keep `parentThreadId` for history), which needs a reverse (re-attach) per the one-way-door rule. Risk: sidebar clutter on threads with many side chats, so collapse to a "3 side chats" count past two.

## 2026-12-02 · New-thread model slider along the frontier, a separate Fable slider, Haiku for builders, and a coordinator chain

**Idea (Matt):** when starting a thread (no cache to lose), pick the model with one slider that walks the Pareto frontier of Claude models × thinking levels (Matt read it as Sonnet medium → Opus low → …), able to go down to Haiku low but clearly marking that you shouldn't _talk_ to anything below ~35 intelligence. Fable gets its own slider, with a plain note on what it's for and a warning that it costs far more quota than Opus for little gain. Convey each trade-off intuitively. Separately: builders are one-shots, so they should use Haiku much more. And a cheap coordinator: project-agnostic, one long chain that handles requests while Matt works, hands off when stale or full, and gets finished threads' final replies piped straight in by scripts instead of an agent relaying them.

**Take:**

- **The frontier isn't Sonnet medium → Opus low.** In Matt's chart and in model-charts' AA scrape (2026-10-20), Haiku at high effort beats both: Haiku xhigh scores 41.2 at $0.12/task vs Sonnet medium 40.8 at $0.48 and Opus low 42.3 at $0.55. The scrape's frontier is Haiku low → medium → high → xhigh → Opus low → Sonnet high (46.8, $0.88) → Opus medium (51.2, $1.34) → Opus high (53.6, $1.82) → Opus xhigh (56.0, $3.46). Sonnet low/medium/xhigh are all off it. So the slider's lower half is Haiku at rising effort, not Sonnet.
- **Chat costs tilt further toward cheap model + high effort.** In a long thread most tokens are cached context re-reads, priced by the model, not the effort. So Haiku xhigh is even cheaper relative to Opus in chat than on one-shot benchmarks. The real costs are latency (xhigh thinks longer) and benchmark-vs-conversation gaps (following long instructions). Worth a one-week trial before trusting it as a daily driver.
- **Fable is off the frontier everywhere we have data.** Fable 5.1 max scores 53.4 at $7.63/task; Opus 5.5 high scores 53.6 at $1.82. Per token Fable costs 2× Opus ($10/$50 vs $5/$25). No Fable 5.2 numbers in the scrape yet. Honest pitch for its slider: "the most expensive Claude; reach for it only for a hard call Opus already got wrong, never for chatting." Matt's belief (much worse for quota, barely smarter) matches the data.
- **Slider shape:** one track, frontier stops only; a shaded "fine for one-shot jobs, not for talking to" zone below ~40 (scale TBD with the index used); each stop shows intelligence, relative quota per task, and speed in words ("quick", "thinks a while"). Model is fixed once a session starts (cache); effort can still move per prompt within that model, so mid-thread the slider only offers that model's stops, and a model change shows "starts a fresh session". Fits the 2026-11-30 picker overhaul and the Slub Chat one-slider entry; build as one thing.
- **Haiku for builders: yes for Claude-tier one-shots.** Most builds already go to Codex (grunt tiers). Where a Claude builder or reader runs, Haiku xhigh ≈ Opus low at about a quarter of the cost; make it the default for read/mechanical and simple builds, Opus for hard ones.
- **Coordinator: strong, and it's the Slub Chat home-page ask box under another name.** The server can append each finished child's final reply to the coordinator chain as an event (no agent turn, no tokens). Tokens are spent only when the coordinator must decide or answer. Keep appended events to a one-line digest + link, or the chain bloats its own context. Handoff on stale/full is the existing Chains rotation. Risk: one global chain mixing every project gets noisy; group events by project in the view. Size: event piping is small; the coordinator persona and routing are medium.

## Slub Chat folds into Slub Code (Matt, 2026-12-03)

- **One app, two modes** — Slub Code and Slub Chat become the same app. You start in chat mode; a thread switches to code mode when it becomes real coding work. Chat/code is only a label/appearance; every thread lives in one pool and is searchable from anywhere. Take: right call. The native Swift rewrite (`~/projects/slub-chat`) is shelved; it would have cost a week just to get back to today's Slub Code. Keep its design decisions as the spec for polishing this app.
- **Inline reply box (the big fix)** — replace the reply box stuck above the keyboard with replies woven into the agent's message: each question/approval answered right where it's asked. Take: highest-value fix; reuse Slub Chat's question/approval card decisions (`~/projects/slub-chat/docs`).
  - **Clarified (Matt, 2026-12-03):** "I don't want a reply box. I want the thread itself to have text inputs and the ability to quick react... that's where all of the questions that an agent ever asks us will go." No reply box anywhere, on any surface. Every kind of agent question (`t3_ask_questions`, Claude/Codex native questions) lives inside the agent's message, with its own text field and options; paragraphs get quick reactions. Take: the 2026-12-03 iPhone card (end of the feed, separate from the message) was a stopgap and not this; replace it, don't build on it.
- **iCloud Keychain pairing** — once a device is paired, share the pairing through iCloud Keychain so your other Apple devices sign in with no QR. Proven in the Slub Chat prototype (shared access group + synchronizable item). Take: cheap on the iPhone app (small Expo native module); the Mac desktop app runs the server itself, so it never needs pairing. Note T3 Connect (Clerk + relay) already does account-based pairing and away-from-home tunnels, but needs hosted infra; keychain is the lighter Apple-only path.
- **One-button first run on Mac** — open the app, see one button: "Sign in to Claude". Everything else (server, projects) just starts. Take: fixes the rough first launch Tyler hit; don't pop the sign-in window unasked.
- **iCloud = your pairing account (Matt, 2026-12-03)** — keep T3 Connect; if you're on iCloud, each of your Apple devices signs into the same Connect account by itself. Take: yes, and the standard way is Sign in with Apple through Clerk (one tap per device, no password, same account everywhere); a fully silent version can store a Connect credential in iCloud Keychain. Needs Slub's own relay + Clerk running first. Matt wants the silent keychain version eventually (2026-12-03). Found: Slub builds ship with Connect off (no `.env`); turning it on means T3's public relay/Clerk (Slub's bundle IDs likely not on their redirect allowlist) or hosting our own.

## 2026-12-03 · ⌘N project grid + one home thread per project

**Idea (Matt):** "when you press Command-N, I should see a grid of all the project icons. And I should be able to move them around and they should stay where I put them. Like it should be a spatial finder." And: "I think it might be smarter just to have basically one thread per project, and that's the project coordinator for that thread", now that background handoffs and chains exist. Almost every thread is for an existing project; the few non-project ones are of a few kinds and belong in an existing thread too.

**Take:** Strong, and the smallest version is mostly UI on pieces that exist.

- **Grid:** ⌘N shows the project icons in a grid you drag to arrange (saved per device). Typing filters it with fuzzy match, so you can pick by place or by the first letters. Enter or click opens that project's home thread. Replaces the guess-as-you-type ⌘N from 2026-12-01.
- **Home thread:** each project has one pinned thread you talk to. It's a chain: fresh sessions rotate behind it (cold-thread rotation, `/new` handoff), so it never gets too big or stale.
- **Work:** the home thread does small things itself and starts worker threads for real builds. Workers appear nested under it, so you can open any of them and talk directly. Their final replies are added to the home thread by the server as one-line digests with links: no agent relaying, no tokens.
- **Why coordinators failed before, and why this differs:** in Claude.app they burned tokens relaying and re-reading, and you couldn't see or grab workers. Here the server pipes digests for free and the UI shows every worker.
- **Risk:** a busy home thread queues your second message. Fix: the home thread starts a worker for anything that takes more than a few minutes, so it stays free to listen.
- **Non-project threads:** one home thread for each kind (Life, School…), shown in the same grid.
  Size: grid small to medium; pinned home thread small; digest piping small; nesting workers under a home thread medium.

## 2026-12-03 · Send a queued message to a side chat instead of waiting

**Idea (Matt):** when a message or steer is queued because the thread is busy, offer to hand it to a side chat that answers right away, at the cost of extra tokens. "it's not something we're going to do right now, but save it". Came up from the one-home-thread-per-project idea, where a busy home thread makes you wait (Matt is fine with that wait).

**Take:** Strong and small, because side chats already exist: a side chat is a fork of the thread (`lineage.sideChat`), shown as a tab in the parent's right panel. The new part is one action on a queued message, "Ask in a side chat now", that forks and sends it there. Cost is low while the parent is busy, because its cache is warm, so the fork re-reads the history at the cached price. Watch-outs: the fork sees only finished turns, not what the busy turn is doing right now, so tell the side chat a turn is running; and it could edit the same files at the same time, so side chats from a queued message should default to answering, not editing. Pairs with "Side chats in the sidebar" (2026-12-02). Size: small.

## i dont like this. I already gave my message, after `/new`… t… (queued 2026-12-04)

Matt: i dont like this. I already gave my message, after `/new`… that should have been sent to this new thread.

Element: button “Handoff brief · your next mess…” in Assistant message in Slub Code, window “World Music Quiz / World Music video essay: 3-min structure”
Says: “Handoff brief · your next message starts a fresh session from it”
Details: app ca.mattmurphy.slub
Screenshot: /Users/matt/Library/Application Support/Slub Feedback/shots/20261204-224327.png

Source: Feedback button, while Slub Code was in front (2026-12-04 22:44)

Priority: low

Honest take: not written yet (filed from the Feedback button); add one when triaging.

Size: small

## 2026-12-06 · Threads that need you, or have a new reply, wait in the bottom bar

**Idea (Matt):** "threads that need input pile up in the bottom menu bar (that's always how it's supposed to have worked), or threads that have a new response for me too." The sidebar lets things pile up until it feels like a chore.

**Why it never worked (found 2026-12-06):** the bottom bar's "! NEEDS you" and "✓ replies" items (Hammerspoon `agent_replies.lua`, fed by ai-os `needs_you.py` / `agent_replies.py`) only accept Claude desktop Code-tab threads. Every Slub Code thread is dropped: their logs say "skipped: not a Code-tab thread" and "no thread Matt can open". Clicking an item also opens Claude, not Slub Code.

**Take:** strong and medium-sized; this is the fix that makes the rest work. Slub Code's server already knows which threads wait on you (open questions, approvals) and which have an unread reply, so it should write that list itself (one small file the bar reads, like the heartbeat lease in `bottomBarPresence.ts`), and a click should open the thread in Slub Code by deep link. Replace the transcript-guessing hooks for Slub threads rather than patching them.

## 2026-12-06 · One thing at a time: "Next up" instead of a pile

**Idea (Matt):** simplify and make you go through things one at a time; maybe build in limits on purpose, without making you feel you can't do what you want.

**Take:** good instinct, but hard limits will feel like a cage and get bypassed. Better: a "Next up" view that shows one thread at a time (needs-you first, then new replies, oldest first) with three exits only: reply, settle, or snooze until a time. The sidebar stays, but the default way through the day is Next. One soft limit is worth trying: past about 8 unsettled threads, starting a new one asks "settle one first?" with a plain "start anyway". Builds on Settle and the 2026-12-02 attention lanes. Size: medium, after the bottom-bar fix.

## 2026-12-06 · Feedback box: queue it or do it now, in Slub Code's own look

**Idea (Matt):** the ⌃⌥-click box should make two paths obvious: put it in the queue with a priority, or do it right now with a chosen agent, project and thinking level. On the Mac it's a Slub Code thing, so it should look like Slub Code and reuse the main composer's pieces and icons. Also: the element's name sometimes doesn't give confidence it picked the right thing.

**Take:** strong; fast "this is wrong" capture is the highest-leverage tool for the app's many small edge cases. For confidence, show the cropped element picture in the box itself (it's already taken); a name alone will never be reliable. The "do it now" path needs Slub Code's model/effort/project pickers, so the box should become a small Slub Code window (or a page served by Slub Code) instead of Hammerspoon HTML. Needs UI options first. Size: medium.

**Shipped 2026-12-06:** every ⌃⌥-click now also attaches a shot of the whole window, always on. The whole screen is captured in the same instant; "Whole screen instead" (⌘⇧S) in the box swaps it in and the unused one is deleted.

**Shipped 2026-12-06 (later):** the box opens at once (the ~3 s pause was PNG writes before it opened; now only the sent picture is written, at Send). The window or screen shot has the element outlined in blue. The element's picture shows in the box at real size (scaled down only if wider than the box); click it or ⌘M to mark it up with the hud-kit annotator, and the marked-up copy plus the mark notes go with the note.

## 2026-12-07 · Shirt redesign: the Banana Republic jacket carried through Mac and iPhone

Matt: redesign Slub Code for macOS and iOS so the Slub cotton shirt runs through both apps. The purple lining should live somewhere hidden, something you reveal, or failing that an accent.

**Take:** strong, and cheap if it stays a look (colour roles, a texture or drawn seams, type) and not a layout change; layout overrides cost hand review on every weekly upgrade. The hidden lining is the best part. Risks: small text on real cloth reads worse than on flat dye, and the olive sidebar reverses the grey one chosen 2026-11-29. Palette sampled from the photos: olive `#4b4433`, sage `#8a816e`, cream `#d8cdb6`, rose `#b8857a`, navy `#1f2933`, lining mauve `#957b89`.

**Status:** round 1 of X-or-Y picks shown 2026-12-07 (material vs tailoring, lining underneath vs inside). Nothing built.

**Round 1 picks (2026-12-07):** tailoring over real cloth, but the stitching was "way too busy"; lining goes inside menus, palettes and sheets. Round 2 shown: one-dye weave (herringbone vs slub) and how far it reaches.

**Also from Matt (2026-12-07):** the composer covers the content behind it. Take: fair; it floats see-through over the timeline. Fold into the redesign as a solid composer the content stops above.

## 2026-12-08 · Alpha window: a second window that shows an experimental build

Matt: mockups are hard to judge (wrong zoom, wrong window size). He wants a second Slub Code window running an alpha version, with his normal window untouched, that agents can change and reload freely.

**Take:** strong, and cheap because the web lane already exists. A second lane (`~/.slub/web/alpha`) served to one extra window gives real threads at real size with no second server. Its own storage keeps alpha bugs out of the stable window. Risk: alpha code talks to the live server, so a bad alpha build could still send a wrong action on real threads; keep alpha work to looks and layout unless told otherwise. Needs one full app update to install. Desktop only.

**Status:** being built 2026-12-08. Redesign rounds so far (2026-12-07/08): slub then heather picked from browser-drawn textures, then rejected as unlike the icons; real Blender cloth at icon detail shown as a full-screen render. The redesign continues in the alpha window.

## 2026-12-11 · iPhone composer: hide Markdown markers, and make `#project` blocks look like their own field

Matt (dictated on iPhone): "markdown bolding and italics need to hide their asterisks in the editor. Should be WYSIWYG where if you move the cursor into a word wrapped with asterisks etc the asterisks appear. Also I really don't like the '#project' implementation. It's really simple and cheap. It should be really clear when I'm typing in one of the special "fields" that will go to another agent than the current thread, differentiate clear[ly] in the UI like we do on desktop."

**Take (markers):** right, and it became visible on 2026-12-10 when the Slub keyboard's Bold and Italic buttons started wrapping text in asterisks. The composer already draws the bold and italic; it just leaves the markers showing. Hiding them unless the cursor touches the span is the standard live-preview pattern (Obsidian, Bear) and stays inside the native editor. Risk: the cursor and backspace must still behave sensibly around hidden characters.

**Take (`#project`):** fair. The iPhone version is a plain `#name` text chip with a "↳" on continuation lines, so nothing says "this part leaves the thread". Desktop has the project icon in a pill and a rule down the side of the block. The iPhone should go further than desktop because the screen is small: a tinted panel behind the whole block, a stronger edge while the cursor is in it, the project icon in the chip.

**Status:** both being built 2026-12-11.

## 2026-12-11 · Dictation heard "stalk Texas speech" for "stock text to speech"

Matt: "stalk Texas speech = stock text to speech; bad dictation".

**Take:** a one-off Whisper mishearing of an uncommon phrase said fast. Cheap fix: add "text to speech" to the dictation custom words with the alias "Texas speech", so the phrase is in Whisper's vocabulary hint and the alias is rewritten. "Stalk" for "stock" can't be aliased safely because it is a real word. Not worth a code change unless mishearings of ordinary phrases keep showing up; then the better tool is a short "recent corrections" list fed into the prompt.

## 2026-12-17 · Progress messages fade once they're old news; coming back shows one catch-up

**Matt (verbatim):**

> see the screen recording. I came back to to the thread (and I very often come to thread this way), and I see a huge amount of like "interstitial" messages with lots of detail I don't really want typically, and basically it's a lot of work for me to keep scrolling up to find the stuff I _actually_ want to know about...
> But the thing is, when I'm waiting on _one_ thread and it's open in view, I _want_ those interstitial messages; but I feel like, they should basically be ephemeral. And it's like, I should see a summary that is like... 'rolling' isn't the word, but it comes to mind; basically if you've done jobs 2/15, the summary of those 2 tasks should be more detailed than they are when all 15/15 jobs have been done and are all being described in one summary; does that make sense?

Evidence: `~/projects/ui-recorder/recordings/2026-12-17_00-18-34/` (the SpaceTime thread "never lose a Matt-Tyler call": many "Worked for …" blocks, delegate result cards and full reports with Tested / Not covered / Details / Read aloud; the question form covers the lower third).

**Take:** strong, and the right problem. The pile has two causes: every finished delegate wakes the agent, which writes a full stand-alone report (our own reply rules make each one complete), and the message list shows every report at full size forever. Fix the list, not the reports: a stand-alone report is still right when it's the only thing you read.

- **The existing summary doesn't cover this.** "What we did so far" (`threadSummaryServer.ts`) is one flat summary of the whole thread, written for agents and opened from a menu dialog. Reuse its model call and storage; this needs a separate catch-up for the stretch since your last message, shown inline.
- **"Rolling" = a fixed length budget shared by the finished jobs,** so 2 done get a few lines each and 15 done get one line each, grouped. The newest job and anything that failed or needs you keep the most detail. It's the same shape as the SpaceTime call notes (spacetime-server d221772: last lines verbatim, last 5–10 min detailed, earlier condensed), so reuse that prompt pattern.
- **Prior art:** GitHub's "N hidden items" timeline fold, Gmail folding read messages in a conversation, Slack's catch-up. Nothing to install; it's an overlay on the message list.
- **Risk:** a summary that drops a failure or an open question. Rule: questions, approvals and failures never fold, and every folded message is one tap away. Cost: one cheap-model call per new message in the stretch (debounced), only when the stretch has 3+ agent messages.
- **Separate, small:** the question form covers about a third of the thread on a laptop screen; it should shrink to a one-line bar while you scroll up.
- **Size:** medium. Web fold and catch-up card first; the summary job is small because the summary server exists; iPhone after.

**Proposed logic (sent to Matt for 👍, nothing built):**

1. A **stretch** is everything the agent posted since your last message: replies, progress notes, delegate result cards, work logs.
2. **Watching live:** each message shows in full as it arrives. When a newer one lands, the older ones shrink to one line each (headline + time), tap to open.
3. **Coming back** with unseen messages: the stretch folds into one catch-up card where you land, above the questions ("Since your message: 7 updates"), with a "Show all 7" row that opens the originals in place.
4. **Rolling detail** as above; the card updates as each job finishes.
5. **Never folded:** your messages, open questions and approvals, failures.

Open X/Y decisions: fold while watching (as soon as a newer one lands, or only after you leave); the newest reply (stays full under the card, or is folded into it); catch-up scope (since your last message, or since you last opened the thread). Layout wireframes come after.

**Decided (Matt, 2026-12-17):** older updates shrink as soon as a newer one lands; the newest reply stays full under the card; the card covers everything since your last message.

### Update 2026-12-17 · No separate reply box: questions live in the thread

**Matt (verbatim):**

> I remembered just now, a great idea; the reply box is obsolete for a lot of things I think.
> I don't like how there's a reply box and then the thread separately. when I see the reply box is present I'm SO tempted to read its questions instead of the thread; but sometimes I miss something as a result.
>
> And I don't get why the reply box should be so small etc...

**Take:** right, and it's the third time: "the thread IS the form" (2026-11-30) and "No reply box anywhere, on any surface" (2026-12-03, Slub Chat folds into Slub Code) asked for the same thing. Neither was built, and neither was tracked in ai-os ASKS.md, so nothing chased it; it now has an ASKS line. "Obsolete" is half right: the separate box goes, but what it does well stays: questions survive later replies, one-tap options, Skip, and the "2 unanswered" check at send. Those move into the newest reply, at full thread width and natural height, so the cramped inner scroll disappears too. It joins the catch-up naturally: card, then newest reply, then its questions, then a plain composer. Build them as one change. Size: medium for desktop web; the iPhone card from 2026-12-03 is replaced, not extended.

**Decided (Matt, 2026-12-17, design round):** a thread with new updates opens at the catch-up card, not the bottom. **Decided by Claude (small, veto any):** a small "2 questions open ↓" pill above the composer only while open questions are scrolled out of view; the card lists one item per job with failures and needs-you items in bold; it uses Slub Code's existing look, so no look round. Still open in the round: what older updates shrink into while you watch (rolling card or one-line rows), and where questions sit in the reply (gathered at the end or beside their paragraph).

## 2026-12-17 · Projects → home chat → tasks, in the alpha window (Duet-style)

**Idea (Matt):** go all in on project coordinators as chains: one sidebar item per project that you talk to, threads you almost never see, a task-oriented view copying Claude Duet's good ideas, and Slub Chat / Slub Code / Slub Design as variations of one tool where the choice sets the setting and intention. Build it only in the Slub Code Alpha window so the daily app stays safe.

**Take:** Strong, and most pieces exist (chains rotation, `/new` handoff, the 2026-12-03 home-thread + ⌘N grid idea, today's rolling catch-up). Duet already ships this exact shape: channels with a main chat that "starts fresh; messages, tasks and files stay", tasks with Needs you / Waiting / Scheduled / Suggested / Done, sessions hidden behind "Show sessions", "Catch me up" and "What's left for you". The waste today comes from two rules, not the idea: you start a new thread per ask, and the split-asks rule makes that thread start more threads. Fix: one level only (home chat → task; a task never starts a task), and new asks always go to the home chat. Auto-pinning came from the 2026-11-27 pin rule, replaced today. Alpha-only is feasible: the alpha window has its own web lane and storage; server additions must stay additive so stable sees tasks as ordinary threads. Size: medium-large. Design discussion first; nothing built.

**Matt's words (verbatim):**

> I kind of forgot that we were trying to do the "project coordinators" idea with "chains" of threads that are just one item in the sidebar, and I don't ever care or interface with threads the majority of the time.
> I think it _is_ the smartest way to go about it.
> Right now a big problem is, we've dipped our toe into the project coordinator idea, and it's actually just costing a ton of waste because I'm starting new threads for when I know I'm asking for something new, and then _those_ threads are _themselves_ starting new threads to do the work. Another annoying thing is all these threads are auto-pinned it seems; so I can't manually pin anything to make it stand out.
>
> I also am very much interested in having a task-oriented approach here. It seems like Claude Duet has some really great ideas; we should copy the good ones.
>
> Also, we need to think about Slub Chat and Slub Design.
> It seems like it makes perfect sense to have these all kind of be variations of the same tool, and they all kind of work interchangeably if one wants. But, which one you choose determines like the setting and intention of what you're doing.
>
> Maybe for now in the interest of not fucking myself over given that I rely on this, make this alpha window stuff only.

### Update 2026-12-18 · Hootie is the coordinator; answers to round 1

**Matt's picks:** you always type into one place, never start threads yourself; tasks live in Slub's own list; each chat picks its mode (Chat, Code, Design); copy Duet's task statuses with Needs you on top, Catch me up / What's left for you, and Suggested next tasks. "I want Hootie to be the coordinator." Overlapping threads archived (12).

**Take:** The two coordinator layers (Hootie routing into a per-project home agent that starts workers) would rebuild the waste you're escaping. Proposed: Hootie is the only coordinator. The sidebar's top item is one Hootie chat; a project page is that chat filtered to the project plus its task list; typing there sends to Hootie with the project locked. Hootie's four actions map onto tasks: Start = new task, Deliver = message to a task, File = a Suggested task, Plan = a planning task. A task is a chain (sessions rotate behind it, hidden). Until the Dot is paired (blocked on the OpenAI Tunnels setting), the alpha uses the local router from `docs/hootie-router.md` with the same rulebook. Round 2 questions pending.

> So at this point, I've already kind of I've mentioned this to other things, and I've realized also that I want Hootie to be the coordinator. So find all the threads that overlap with this one and just make sure that you just archive those threads, and then continue with all of that stuff in mind of all the decisions that I've made, and you'll probably have to give me a new round of questions.

- 2026-12-17 · Matt · **Don't ask for a pairing code between my own Macs** · On the M5 Pro, a read-only thread from the M2 showed "Connect to MacBook Pro… create a pairing code on MacBook Pro… or with `t3 auth pairing create`", with Remote link / SSH cards and a prefilled tailnet host. Matt: "This is confusing to me" and "Why is this necessary? I'm _in_ Slub Code on my Mac". Two problems: both machines are MacBook Pros, so "MacBook Pro" reads as _this_ Mac; and the M5's server already holds a working agent link to the M2 (access auto, until 2027-01-15), yet the app makes him walk to the other Mac for a code. · take: strong, cheap-to-medium. Name machines by chip and say "your other Mac" in this prompt; then let the existing link (or one "Allow" click on the other Mac, or the iCloud pairing idea above) upgrade read-only to full access. Keep the code flow only for machines that aren't his.

- 2026-12-17 · Matt · **Design studio needs X and Y on screen together; sidebar shrinks to icons** · In a design round the two options stacked (X above Y), so he couldn't see both at once to compare. Matt: "ideally I should see both on screen at the same time … perhaps the solution is to make the sidebar automatically collapse into just kind of the icons. Because really, I don't need the sidebar to be always visible". · take: right diagnosis, and it works with what's there: the card already puts X and Y side by side once it is about 990 px wide (`DesignRoundCard.tsx` container query `@[62rem]`); the open sidebar (and the right panel) push it just under that. Two parts. (1) Small and certain: while a round waits for answers, collapse the sidebar and restore it on send, and drop the side-by-side cutoff to ~45rem, letting previews scale down. (2) Bigger, needs design: a permanent icon-rail sidebar. Risk: most of his threads share one project icon, so a rail of identical icons is hard to navigate; the rail should show status (Working / Input / Done dots) and the title on hover, and the shadcn `collapsible="icon"` mode already in `ui/sidebar.tsx` gives the frame. Do (1) now, design (2) as X/Y decisions.

## Answer fields: leftovers from "type like the composer" (queued 2026-12-17)

Matt: "I don't like how the text input field in the reply box doesn't have the same autocomplete and all the other features that the normal one does." Desktop and web shipped in 4152399f4a; these parts were left out. Then: "I really don't like for obvious tasks to be left hanging."

Honest take: all four are obvious follow-ups, not new ideas. (1) iPhone: the answer field already grows and gets the iPhone keyboard's autocorrect and dictation, but not Slub's predictions, quote/bracket pairs or all-caps italics; swap its `AppTextInput` in `apps/mobile/src/features/threads/ThreadQuestionsCard.tsx` for the native composer editor, then check on a simulator and the real phone. Medium. (2) The @ file, / command and $ skill menus don't open in answer fields because they live in `ChatComposer`, not the editor; lift the trigger menu into something `ComposerAnswerField` can use. Medium, and worth asking whether answers really need / commands (@ and $ yes). (3) The browser test "dictates into the Other answer field" fails before and after this change: the Slub voice session override calls `platform.updateRecording`, which the test's fake recorder lacks. Small. (4) Check it in the installed app once the self-update lands: long answer grows, Tab takes a prediction, a pasted screenshot becomes a pill. Small.

Size: small (3, 4) · big (1, 2)

2026-12-17 status: Matt picked "Build all four now". (2) done: @ and $ menus merged in 8836c1721e and checked in a real built app in light and dark. (3) done in b1a2e6ad6b (feature entry dcf07dab12). (4) done: installed app (6e8f03ce) passed growth, Tab prediction and pasted-picture checks in a hidden window with throwaway data. (1) done: iPhone answer field 714ffce5ae, scrolling and first-tap Send 9246028346, simulator-checked; real phone still open.

The / command menu in answer fields (queued 2026-12-17, left out on purpose): Honest take: probably not worth it. An answer goes back to the agent as text, so a /command typed there would never run; it would only insert the command's name. Build it only if Matt wants answers to mention commands by name. Small once (2) lands, because it reuses the same menu.

2026-12-18 status: built in 661d18ac6b and merged with the iPhone fixes (fdb510f5fc): the / menu lists the provider's own commands only and inserts `/name ` as text. Browser tests 8 of 8.

## 2026-12-18 · Answer field / menu: recheck with Claude's long command list

**Idea (tester, from the built-app check of 661d18ac6b):** The check ran with only Codex signed in, so the menu listed 3 commands. A thread on Claude lists many more; check the list scrolls and filters well in an answer field.

**Take:** Low risk; it's the composer's own list component and search, already used with Claude's commands in the main composer. Worth a glance next time you answer a Claude question, no separate run needed.

**Size:** small

## 2026-12-18 · Answer fields: say on the card that answers go to the agent as instructions

**Idea (tester):** Answering "Please run /goal" made Codex start a real goal run. A short note on the question card could say answers are read as instructions, not run as commands.

**Take:** Weak; leave it. An answer is meant to be read and acted on: "please run /goal" doing what it says is the feature working. The runaway was a test that sent a real instruction, now covered by a proposed rule that test text sent to a real agent asks for nothing.

**Size:** small

## 2026-12-18 · iPhone: scroll-to-end button can sit over the next question's Skip

**Idea (builder, from fdb510f5fc):** The scroll-to-end button is back while questions are open, and a focused answer now scrolls clear of it, so Send and the answer you're typing are never covered. But with the keyboard up, the button can float over the next question's Skip or a timestamp row, and a tap there hits the button instead.

**Take:** Minor; the button floats over feed content everywhere in the thread, this is just the one spot you'd tap often. Cheapest fix: while an answer has focus, hide the button (you're typing, not scrolling). Check with a real finger first; it may never bother you.

**Size:** small

## 2026-12-18 · Answer field / menu: check dark mode and the installed app (done 2026-12-18)

**Idea (from the / menu build, 661d18ac6b):** The / menu passed its browser tests (8 of 8) in light mode only, in the test harness. Still to check: dark mode, and the installed app after the merge (type / in a reply-box answer, pick a command, confirm Enter doesn't send).

**Take:** Low risk: it reuses the popup the @ and $ menus use, which already passed in dark mode and in a built app. Do it right after the merge, together with the iPhone fixes.

**Size:** small

**Done 2026-12-18:** all six steps passed in a real built app (hidden, throwaway home), light and dark, system and app setting; / and @ menus have identical colours. Only Codex was signed in there, so its 3 commands were the list.

## 2026-12-18 · Answer field / menu: the composer's app commands (left out on purpose)

**Idea (from the / menu build):** The answer field's / menu lists only the agent's own commands. The composer's app commands (/model, /clear, /side, /btw, usage limits) are left out.

**Take:** Weak; leave it. Those commands act on the composer (open the model picker, start a fresh session, open a side chat), so in an answer they would do nothing or insert a name the agent can't use. Revisit only if you want answers to name them.

**Size:** small

## 2026-12-18 · Copy OpenBot's good ideas and design

**Idea (Matt):** "I feel like we should just copy its good ideas and design" about [OpenBot](https://openbot.run/), a local desktop app that runs Codex, Claude Code, Gemini, Grok and local models as a team.

**Take:** Good idea. Matt clarified "design" means basic layout and structure, not visuals, so copying it is fair: features, workflows and layout aren't protected, and OpenBot (17.9k stars) is the closest competitor to Slub Code. Two limits: its code is PolyForm Noncommercial, so none goes into Slub Code, and colours, fonts and icons stay Slub's own. Next step is a read-only catalogue like the [Duet one](/Users/matt/projects/ai-os/docs/research/2026-12-18-duet-claude-chatgpt-feature-steal.md): OpenBot's features and layout, what Slub Code already has, top ideas ranked. Size: small (research only). Nothing built.

## 2026-12-19 · Catch-up decisions, Steer messages, calls and model changes

- Matt picked one rolling card as older updates arrive. Each question belongs beside its paragraph. Keep the newest reply open below the card and open unseen work at the card.
- “Maybe when I do this, we can just combine them.” Three quick Steers separated only by commands and progress are often one thought. I’d group the bubbles visually, with one heading. Keep the messages in order, separately editable with their own delivery state. A substantive reply breaks the group.
- “I pressed Voice call, and then it made me click again to start it.” The handset can start the call directly. Drop the repeated label and the second panel, and replace the launcher with the active controls during a call.
- “Normally when we do a handoff I can click in and actually see it.” A model change can reuse the session without a separate handoff brief. Show a small clickable continuity indicator in the divider and let Matt inspect what actually happened, including the continuation note when present. Only say a handoff happened when there is evidence for it.

## 2026-12-19 · Open a file in one click

Matt wants Finder and VS Code to be separate buttons. A menu item named after an app should act immediately. Keep the familiar icons, let the keyboard shortcut follow the last successful choice, and offer the native player and Finder on a local audio clip’s context menu. The preview should still play in place.
