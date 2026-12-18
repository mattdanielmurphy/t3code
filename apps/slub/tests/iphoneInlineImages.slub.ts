import { expect, it } from "vite-plus/test";
import { ComposerContextId } from "@t3tools/contracts";
import { inlineClaudeImagePlacements } from "../inlineClaudeImages";
import {
  collectComposerContextReferences,
  projectComposerContextForProvider,
} from "@t3tools/shared/composerContextReferences";
import { contextForSyncedDraft, textForDraftSync } from "../mobile/draftAttachments";
import { autoIntakeContext, autoIntakeUserText, forAutoIntakeProvider } from "../autoIntake";
import { withUploadedTaskDraftAttachments } from "../taskDraftBridge";
import { auditedSource } from "../scripts/stageUpstream";

const screenshot = (id: string) => ({
  type: "image" as const,
  id,
  name: "image.png",
  mimeType: "image/png",
  sizeBytes: 72,
});
const link = (id: string) => `![image.png](t3-context://v1/image/${id})`;
const ids = (text: string) => collectComposerContextReferences(text).map((ref) => ref.contextId);

it("round-trips two same-named screenshots by id through upload, edit, deletion and retry", () => {
  const files = [screenshot("a"), screenshot("b")];
  const uploaded = [screenshot("upload-a"), screenshot("upload-b")];
  const prompt = `Before ${link("b")} between ${link("a")} after`;
  const draft = {
    text: textForDraftSync(prompt, contextForSyncedDraft(prompt, files)),
    attachments: files,
    projectId: "test",
    runtimeMode: null,
    modelSelection: null,
    interactionMode: null,
    workspace: { mode: "local" as const, branch: null, worktreePath: null, startFromOrigin: false },
  };
  const synced = withUploadedTaskDraftAttachments(draft, uploaded);
  expect(synced.text).toBe(
    `Before ${link("image_upload-b")} between ${link("image_upload-a")} after`,
  );
  const context = contextForSyncedDraft(synced.text, synced.attachments);
  const auto = forAutoIntakeProvider({
    text: synced.text,
    context: autoIntakeContext(synced.text, context),
  });
  expect(autoIntakeUserText(auto.text)).toBe(synced.text);
  expect(auto.context?.records).toEqual(context?.records);
  expect(context?.records.map((r) => "attachmentId" in r && r.attachmentId)).toEqual([
    "upload-b",
    "upload-a",
  ]);
  // Receiver order comes from the prose, even when the upload array is reversed.
  for (const text of [synced.text, auto.text]) {
    const projected = projectComposerContextForProvider({ text, records: context!.records });
    const placements = inlineClaudeImagePlacements(projected);
    expect(placements.map(({ id }) => id)).toEqual(["upload-b", "upload-a"]);
    expect(projected.slice(placements[0]!.after, placements[1]!.after)).toMatch(
      /^ between \[Image: image\.png; ref=image_upload-a\]$/,
    );
    expect(projected.slice(placements[1]!.after)).toMatch(/^ after/);
  }
  expect(textForDraftSync(synced.text, context)).toBe(synced.text);
  expect(withUploadedTaskDraftAttachments(synced, uploaded)).toEqual(synced);
  const edited = synced.text.replace(link("image_upload-b"), "edited");
  expect(contextForSyncedDraft(edited, uploaded, context)?.records).toEqual([context?.records[1]]);
  expect(contextForSyncedDraft(edited, [screenshot("upload-b")], context)).toBeUndefined();
  expect(ids(prompt)).toEqual(["b", "a"]);
});

it("keeps fresh clipboard ids, labels, other references and code separate", () => {
  const file = screenshot("local");
  const context = contextForSyncedDraft(link("local"), [file])!;
  const clipboard = {
    ...context,
    records: context.records.map((r) => ({ ...r, contextId: ComposerContextId.make("copy") })),
  };
  const pasted = link("copy").replace("image.png", "Detail  1");
  const rest = ` \n\n\`\`\`md\n${pasted}\n\`\`\`\n${link("missing")} [thread](t3-context://v1/thread/copy)`;
  expect(textForDraftSync(pasted + rest, clipboard)).toBe(
    pasted.replace("copy", "image_local") + rest,
  );
  expect(contextForSyncedDraft(link("missing"), [file])).toBeUndefined();
  expect(
    contextForSyncedDraft(link("image_local"), [file, screenshot("image_local")]),
  ).toBeUndefined();
});

it("passes the native paste snapshot through the held-send queue without replaying stale text", () => {
  const source = (file: string) => auditedSource("apps/mobile/src/" + file);
  const editor = source("native/T3ComposerEditor.ios.tsx");
  expect(editor).toContain("paste.resetGeneration !== readResetGeneration()");
  expect(editor).toContain(
    "onPasteImages?.(paste.uris, { text: paste.value, ...paste.selection })",
  );
  expect(source("features/threads/ThreadComposer.tsx")).toContain("pasteImages(uris, insertion)");
  expect(source("features/threads/useSubmitAfterNativeImages.ts")).toContain(
    "props.onPasteImages(uris, insertion)",
  );
  expect(source("state/use-composer-attachment-actions.ts")).toContain(
    "target ?? captureComposerDraftInsertion(key)",
  );
});
