# Shared text area: what's done, what's next

Source request: Matt's Slub Code feedback on 2026-12-18 (two Comment buttons, different fields, glass toolbar), building on the [Adaptive Commenting Textarea](t3-thread://v2/d682971c-b70f-4199-b034-62aa67ffab4f/8e6c9a4e-b991-4fe4-b2f1-5f1331eed570) thread of 2026-12-10.

## How it's split

- **HUD Kit owns the rules** (`~/projects/hud-kit/web/textarea/hudTextArea.ts`, copied here as `hudkit/hudTextArea.ts` with `bin/sync-into apps/slub/hudkit textarea/hudTextArea.ts --flat`): smart symbols, Backspace-to-revert, wrapping, protected text, basic slash commands, modes, adapters, and a binding for any plain `<textarea>`. No framework, no Slub imports.
- **Slub owns the field** (`TextArea.tsx`, `SlubTextArea`): the thread composer's Tiptap editor with predictions, spelling, all-caps emphasis (`composerProse.ts`), pairs, dictation and the @ / $ / / menus. `composerTextRules.ts` runs the HUD Kit rules inside that editor. Slub powers (@ files, $ skills, the provider's commands, `#project` tags) are passed in, never imported by HUD Kit.
- Why not one React component inside HUD Kit: the composer's editor is T3's Tiptap editor with Slub overrides (chips, Markdown, predictions, native iPhone twin). Moving it into HUD Kit would drag T3's web app with it. The kit holds the behaviour contract; each stack hosts it.

## Migrated (verified 2026-12-18)

| Field                        | Where                                                                                           | Status                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Question answers             | `ComposerAnswerField` → `SlubTextArea`                                                          | Done (alias kept for the question card overrides)                                                                                                   |
| Selection comment            | `CitationComposer.tsx`                                                                          | Done: shared field, comment frame, now gets prose fixes and pairs (was literal)                                                                     |
| Paragraph comment            | `InlineReplies.tsx` → `InlineCommentField` (Slub replaces it with `ParagraphCommentEditor.tsx`) | Done: same editor and frame as selection comments                                                                                                   |
| Design Studio option comment | `DesignRoundCard.tsx` → `DesignCommentField` (Slub replaces it with `StudioCommentEditor.tsx`)  | Done: same editor and frame. Enter saves and moves the caret to the thread's message box (`threadComposerFocus.ts`); Cmd/Ctrl+Enter saves and sends |
| Main composer                | `ComposerPromptEditorTiptap`                                                                    | Gets smart symbols and revert; its own `/` menu is unchanged (it runs real commands)                                                                |

## Still to migrate (not done; don't call the migration complete)

1. **Slub's own multiline fields** (same app, easiest): `SelectionSendTarget.tsx` (side agent instructions), `SettlementLines.tsx`, `ConversationHelp.tsx`, `SlubFeedback.tsx`. Swap the `<Textarea>` for `SlubTextArea` with `enter="submit"` or `"send-setting"` as each needs.
2. ~~Design Studio comment~~ Done 2026-12-18 (see the table). `tests/plainTextAreas.test.ts` now fails when a new plain `<textarea>` appears in web or Slub code; the fields in items 1 and 3 are listed there as not migrated yet, item 4's as plain on purpose. Take a file off its list when you migrate it.
3. **Writing fields in upstream web**: `IssueCommentComposer.tsx`, `PullRequestMarkdownTextarea.tsx`, `GitActionsControl.tsx` (commit message), `ScheduledTasksSettings.tsx` (task prompt), `ThreadTitleInstructionsSettings.tsx`, `BranchNamingSettings.tsx`, `SourceControlWritingSettings.tsx` (3 prompts), `ProviderSettingsForm.tsx` (2). Prose fields: `SlubTextArea`. Commit messages and prompts that hold code: `defaultMode="plain"`.
4. **Leave as plain textareas** (data, not writing): `ThemeCssEditor.tsx`, `ThemeImportDialog.tsx`, `projectScriptEditor.tsx`, `AuthorizedClientsSettings.tsx`, `VoiceSettingsPanel.tsx` (vocabulary lists), `ServerBrowserSurface.tsx`, `GuestPage.tsx`. At most `bindTextArea(textarea, { mode: () => "code" })` for wrapping.
5. **iPhone**: the native composer editor (`apps/mobile/modules/t3-composer-editor`) has pairs, prose fixes and italics but not the HUD Kit symbols or `/` basics. Port `smartSymbolEdit` into `ComposerPairs.swift` (or stage it like `composerProse.ts`), using the same table.
6. **Other suite apps**: the HUD Kit web composer (`web/composer`) can call `bindTextArea` on its field in one line; JAM, Study Party and Pages copy it with `bin/sync-into`.
7. **All-caps emphasis in HUD Kit**: it lives in `composerProse.ts` (tied to the prediction vocabulary and the native editor). Move the rule and word lists into HUD Kit once a second app needs them.

## Richer editing (Cmd+D, multicursor, Markdown/code WYSIWYG)

- ProseMirror (today's Tiptap editor) has one selection by design; there is no supported multicursor. Faking it with decorations would fight every existing plugin (predictions, chips, pairs).
- **Recommended primitive: CodeMirror 6** (`@codemirror/view`, `state`, `commands`, `search`, `lang-markdown`): multiple selections are native, `selectNextOccurrence` is its stock Mod-d binding, and Markdown live preview is done with decorations. A few hundred KB, unlike Monaco's several MB; Monaco is wrong for small fields.
- **Plan:** (1) mount CodeMirror only for `code` mode and code blocks inside a field (first slice: Cmd+D and multicursor there, behind a setting); (2) keep Tiptap for prose WYSIWYG, adding Markdown niceties it lacks; (3) revisit a single CodeMirror-based editor only if (1) proves the feel and the chips/predictions can be ported. Nothing in this list is built yet: the foundation came first, as asked.

## Known issues found on the way

- Quoted paragraphs in "## Reactions" gain a space before punctuation after inline code (`MAX_WIDTH) , so`). Pre-existing: `ChatView.inlineReplies.browser.test.tsx` fails the same way on the untouched base.
- `tests/mcpApproval.slub.ts` fails in a fresh worktree but passes in the main checkout; it doesn't touch this change.
- Not tested on a real iPhone or with real dictation audio; the paragraph comment uses the same dictation as the selection comment, which has its own tests.
