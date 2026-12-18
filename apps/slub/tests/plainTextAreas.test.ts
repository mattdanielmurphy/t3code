// @effect-diagnostics nodeBuiltinImport:off -- Reads the source tree to keep new writing fields on the shared text area.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { repo } from "../scripts/paths.ts";

/**
 * Every file that still draws a plain `<textarea>`. A new one fails this test: people write in
 * `SlubTextArea` (apps/slub/TextArea.tsx) so every field gets the same predictions, typing fixes and
 * dictation. On 2026-12-18 the Design Studio comment was found still plain after the other
 * comments had moved; this list is what keeps the next one from slipping through.
 */
const PLAIN_ON_PURPOSE: Record<string, string> = {
  "apps/web/src/components/ui/textarea.tsx": "the plain component itself",
  "apps/slub/hudkit/hudTextArea.ts": "HUD Kit's binding for plain fields, copied from hud-kit",
  "apps/web/src/components/chat/AssistantCitationCommentEditor.tsx":
    "upstream fallback; Slub replaces it with CitationComposer.tsx",
  "apps/web/src/components/chat/DesignCommentField.tsx":
    "upstream fallback; Slub replaces it with StudioCommentEditor.tsx",
  "apps/web/src/components/settings/ThemeCssEditor.tsx": "CSS, not prose",
  "apps/web/src/components/settings/ThemeImportDialog.tsx": "pasted theme data",
  "apps/web/src/components/projectScriptEditor.tsx": "shell script",
  "apps/web/src/components/settings/AuthorizedClientsSettings.tsx": "pasted keys and ids",
  "apps/web/src/components/settings/VoiceSettingsPanel.tsx": "vocabulary lists, one term per line",
  "apps/web/src/browser/ServerBrowserSurface.tsx": "hidden input proxy for the remote browser",
  "apps/web/src/components/guest/GuestPage.tsx": "guest page, loads without the Slub editor",
};

/** Writing fields still waiting for the move; see apps/slub/TEXT_AREA_PLAN.md. Only ever shrink this. */
const NOT_MIGRATED_YET: Record<string, string> = {
  "apps/slub/SelectionSendTarget.tsx": "side agent instructions (plan item 1)",
  "apps/slub/SettlementLines.tsx": "settlement note (plan item 1)",
  "apps/slub/ConversationHelp.tsx": "help question (plan item 1)",
  "apps/slub/SlubFeedback.tsx": "feedback text (plan item 1)",
  "apps/web/src/components/issue/IssueCommentComposer.tsx": "issue comment (plan item 3)",
  "apps/web/src/components/pullRequest/PullRequestMarkdownTextarea.tsx":
    "pull request text (plan item 3)",
  "apps/web/src/components/GitActionsControl.tsx": "commit message (plan item 3, plain mode)",
  "apps/web/src/components/settings/ScheduledTasksSettings.tsx": "task prompt (plan item 3)",
  "apps/web/src/components/settings/ThreadTitleInstructionsSettings.tsx":
    "title instructions (plan item 3)",
  "apps/web/src/components/settings/BranchNamingSettings.tsx": "naming prompt (plan item 3)",
  "apps/web/src/components/settings/SourceControlWritingSettings.tsx":
    "writing prompts (plan item 3)",
  "apps/web/src/components/settings/ProviderSettingsForm.tsx": "provider prompts (plan item 3)",
};

const SKIP = /(^|\/)(node_modules|dist|tmp|release|tests|test|assets|audits)(\/|$)/;

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of NodeFS.readdirSync(NodePath.join(repo, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (SKIP.test(path)) continue;
    if (entry.isDirectory()) sources(path, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|slub)\.tsx?$/.test(entry.name))
      found.push(path);
  }
  return found;
}

it("keeps every writing field on the shared text area", () => {
  const plain = [...sources("apps/web/src"), ...sources("apps/slub")]
    .filter((path) =>
      /<(?:Textarea|textarea)\b/.test(NodeFS.readFileSync(NodePath.join(repo, path), "utf8")),
    )
    .toSorted();
  const known = { ...PLAIN_ON_PURPOSE, ...NOT_MIGRATED_YET };
  expect(
    plain.filter((path) => !(path in known)),
    "A new plain <textarea>. Use SlubTextArea (apps/slub/TextArea.tsx) so it types like every other " +
      "field, or add the file to PLAIN_ON_PURPOSE in this test with the reason it holds data, not prose.",
  ).toEqual([]);
  expect(
    Object.keys(known).filter((path) => !plain.includes(path)),
    "This file no longer has a plain <textarea>. Remove it from the lists in this test.",
  ).toEqual([]);
});
