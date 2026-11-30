import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { createNewThreadHandler } from "./useHandleNewThread";

it("keeps a draft that has text and opens a separate new draft in the same project", async () => {
  const environmentId = EnvironmentId.make("kept-draft-env");
  const projectId = ProjectId.make("kept-draft-project");
  const projectRef = scopeProjectRef(environmentId, projectId);
  const oldDraftId = DraftId.make("kept-draft-old");
  const store = useComposerDraftStore.getState();
  store.setLogicalProjectDraftThreadId("kept-draft-project-key", projectRef, oldDraftId, {
    threadId: "kept-draft-old-thread" as never,
    envMode: "local",
  });
  store.setPrompt(oldDraftId, "Half-written idea");
  const router = {
    state: { matches: [{ params: { draftId: oldDraftId } }] },
    navigate: vi.fn(async () => undefined),
  } as unknown as AnyRouter;

  const opened = await createNewThreadHandler(router)(projectRef);

  expect(opened).not.toBeNull();
  expect(opened?.draftId).not.toBe(oldDraftId);
  expect(useComposerDraftStore.getState().getComposerDraft(oldDraftId)?.prompt).toBe(
    "Half-written idea",
  );
  expect(useComposerDraftStore.getState().getDraftSession(oldDraftId)).not.toBeNull();
  expect(router.navigate).toHaveBeenCalledWith(
    expect.objectContaining({ params: { draftId: opened?.draftId } }),
  );
});
