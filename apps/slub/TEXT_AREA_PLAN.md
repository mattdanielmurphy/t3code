# Shared text area: what's done, what's next

Source request: Matt's Slub Code feedback on 2026-12-18 (two Comment buttons, different fields, glass toolbar), building on the [Adaptive Commenting Textarea](t3-thread://v2/d682971c-b70f-4199-b034-62aa67ffab4f/8e6c9a4e-b991-4fe4-b2f1-5f1331eed570) thread of 2026-12-10.

## How it's split

- **HUD Kit owns the rules** (`~/projects/hud-kit/web/textarea/hudTextArea.ts`, copied here as `hudkit/hudTextArea.ts` with `bin/sync-into apps/slub/hudkit textarea/hudTextArea.ts --flat`): smart symbols, Backspace-to-revert, wrapping, protected text, basic slash commands, modes, adapters, and a binding for any plain `<textarea>`. No framework, no Slub imports.
- **Slub owns the field** (`TextArea.tsx`, `SlubTextArea`): the thread composer's Tiptap editor with predictions, spelling, all-caps emphasis (`composerProse.ts`), pairs, dictation and the @ / $ / / menus. `composerTextRules.ts` runs the HUD Kit rules inside that editor. Slub powers (@ files, $ skills, the provider's commands, `#project` tags) are passed in, never imported by HUD Kit.
- Why not one React component inside HUD Kit: the composer's editor is T3's Tiptap editor with Slub overrides (chips, Markdown, predictions, native iPhone twin). Moving it into HUD Kit would drag T3's web app with it. The kit holds the behaviour contract; each stack hosts it.

## Migrated

| Field                        | Where                                                                                           | Status                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Question answers             | `ComposerAnswerField` → `SlubTextArea`                                                          | Done (alias kept for the question card overrides)                                                                                                   |
| Selection comment            | `CitationComposer.tsx`                                                                          | Done: shared field, comment frame, now gets prose fixes and pairs (was literal)                                                                     |
| Paragraph comment            | `InlineReplies.tsx` → `InlineCommentField` (Slub replaces it with `ParagraphCommentEditor.tsx`) | Done: same editor and frame as selection comments                                                                                                   |
| Design Studio option comment | `DesignRoundCard.tsx` → `DesignCommentField` (Slub replaces it with `StudioCommentEditor.tsx`)  | Done: same editor and frame. Enter saves and moves the caret to the thread's message box (`threadComposerFocus.ts`); Cmd/Ctrl+Enter saves and sends |
| Main composer                | `ComposerPromptEditorTiptap`                                                                    | Gets smart symbols and revert; its own `/` menu is unchanged (it runs real commands)                                                                |
| Side agent instructions      | `SelectionSendTarget.tsx`                                                                       | Enter starts the agent with the original selection. Shift+Enter adds a line.                                                                        |
| Settlement note              | `SettlementLines.tsx`                                                                           | Enter adds a line. Cmd/Ctrl+Enter saves the note, outcome and attachments.                                                                          |
| Imported chat or summary     | `ConversationHelp.tsx`                                                                          | Starts in plain mode. Enter always adds a line. Only Review opens a new draft.                                                                      |
| Toolbar feedback             | `SlubFeedback.tsx`                                                                              | Enter submits, Shift+Enter adds a line, Escape keeps the draft. Screenshots stay with feedback.                                                     |

## Migration inventory

1. **Slub’s four remaining fields** moved to `SlubTextArea` on 2026-12-21. The four browser fixtures use mocked destinations. Buttons and keyboard actions both wait for any active dictation to finish.
2. **Design Studio comment** moved on 2026-12-18. `tests/plainTextAreas.test.ts` fails when a new plain textarea appears. Remove each file in item 3 from that test’s pending list as it moves. Item 4 lists the intentional exceptions.
3. **Writing fields in upstream web**: `IssueCommentComposer.tsx`, `PullRequestMarkdownTextarea.tsx`, `GitActionsControl.tsx` (commit message), `ScheduledTasksSettings.tsx` (task prompt), `ThreadTitleInstructionsSettings.tsx`, `BranchNamingSettings.tsx`, `SourceControlWritingSettings.tsx` (3 prompts), `ProviderSettingsForm.tsx` (2). Prose fields: `SlubTextArea`. Commit messages and prompts that hold code: `defaultMode="plain"`.
4. **Leave as plain textareas** (data, not writing): `ThemeCssEditor.tsx`, `ThemeImportDialog.tsx`, `projectScriptEditor.tsx`, `AuthorizedClientsSettings.tsx`, `VoiceSettingsPanel.tsx` (vocabulary lists), `ServerBrowserSurface.tsx`, `GuestPage.tsx`. At most `bindTextArea(textarea, { mode: () => "code" })` for wrapping.
5. **iPhone**: the native composer editor (`apps/mobile/modules/t3-composer-editor`) has pairs, prose fixes and italics but not the HUD Kit symbols or `/` basics. Port `smartSymbolEdit` into `ComposerPairs.swift` (or stage it like `composerProse.ts`), using the same table.
6. **Other suite apps**: the HUD Kit web composer (`web/composer`) can call `bindTextArea` on its field in one line; JAM, Study Party and Pages copy it with `bin/sync-into`.
7. **All-caps emphasis in HUD Kit**: it lives in `composerProse.ts` (tied to the prediction vocabulary and the native editor). Move the rule and word lists into HUD Kit once a second app needs them.

## Richer editing (Cmd+D, multicursor, Markdown/code WYSIWYG)

- ProseMirror (today's Tiptap editor) has one selection by design; there is no supported multicursor. Faking it with decorations would fight every existing plugin (predictions, chips, pairs).
- **Isolated experiment, 2026-12-21.** Run `sh apps/slub/tests/experiments/codemirror-cmd-d.sh`. It installs CodeMirror 6 under the repo’s temporary directory, uses the web tests’ headless Chromium, then removes the scratch project. No production dependency, setting or shortcut was added.
- `EditorState.allowMultipleSelections`, `drawSelection()`, and a local `Mod-d` keymap calling `selectNextOccurrence` selected the current word, then the next two occurrences across lines. A fourth press added no duplicate and stayed inside the editor. Typing replaced all three, and one Cmd+Z restored the text and selections. An unrelated input kept its shortcut.
- **Next experiment** — Try an opt-in code block with a single undo history across the Tiptap boundary. Check selection and focus on exit, Markdown round trips, IME and desktop shortcut conflicts before considering integration. Keep prose, chips and predictions in Tiptap.

## Known issues found on the way

- Quoted paragraphs in "## Reactions" gain a space before punctuation after inline code (`MAX_WIDTH) , so`). Pre-existing: `ChatView.inlineReplies.browser.test.tsx` fails the same way on the untouched base.
- `tests/mcpApproval.slub.ts` fails in a fresh worktree but passes in the main checkout; it doesn't touch this change.
- Not tested on a real iPhone or with real dictation audio; the paragraph comment uses the same dictation as the selection comment, which has its own tests.
