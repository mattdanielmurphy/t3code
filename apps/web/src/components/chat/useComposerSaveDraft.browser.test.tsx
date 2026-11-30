import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { isMacPlatform } from "../../lib/utils";
import { toastManager } from "../ui/toast";
import { useComposerSaveDraft } from "./useComposerSaveDraft";

const handleNewThread = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../../hooks/useHandleNewThread", () => ({
  useNewThreadHandler: () => handleNewThread,
}));

type SaveDraftInput = Parameters<typeof useComposerSaveDraft>[0];

function Harness({ input }: { input: SaveDraftInput }) {
  useComposerSaveDraft(input);
  return null;
}

const environmentId = EnvironmentId.make("save-draft-env");
const projectId = ProjectId.make("save-draft-project");
const target = DraftId.make("save-draft-target");

function makeInput(overrides: Partial<SaveDraftInput> & { prompt: string }) {
  const { prompt, ...rest } = overrides;
  return {
    environmentId,
    activeProjectId: projectId,
    routeKind: "draft",
    composerDraftTarget: target,
    promptRef: { current: prompt },
    routeThreadRef: { environmentId, threadId: ThreadId.make("save-draft-thread") },
    canSaveDraft: true,
    isRevertingCheckpoint: () => false,
    ...rest,
  } satisfies SaveDraftInput;
}

function pressSave() {
  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const event = new KeyboardEvent("keydown", {
    key: "s",
    code: "KeyS",
    ...mod,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event;
}

function setup() {
  handleNewThread.mockClear();
  const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast-id");
  return {
    toast,
    [Symbol.dispose]: () => {
      toast.mockRestore();
      useComposerDraftStore.getState().clearComposerContent(target);
    },
  };
}

it("keeps a new-thread draft and opens a fresh composer in its project", async () => {
  using test = setup();
  useComposerDraftStore.getState().setPrompt(target, "Fix the flaky test");
  await using _screen = await render(
    <Harness input={makeInput({ prompt: "Fix the flaky test" })} />,
  );

  let event: KeyboardEvent | undefined;
  await act(() => {
    event = pressSave();
  });

  expect(event?.defaultPrevented).toBe(true);
  expect(handleNewThread).toHaveBeenCalledExactlyOnceWith(
    scopeProjectRef(environmentId, projectId),
  );
  // The draft is left as it is; the new-thread handler adds another beside it.
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.prompt).toBe(
    "Fix the flaky test",
  );
  expect(test.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Saved as draft", type: "info" }),
  );
});

it("keeps an existing thread's text in its composer and stays on the thread", async () => {
  using test = setup();
  const serverTarget = { environmentId, threadId: ThreadId.make("save-draft-existing") };
  useComposerDraftStore.getState().setPrompt(serverTarget, "Follow up on this");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(serverTarget),
  };
  await using _screen = await render(
    <Harness
      input={makeInput({
        routeKind: "server",
        composerDraftTarget: serverTarget,
        prompt: "Follow up on this",
      })}
    />,
  );

  await act(() => {
    pressSave();
  });

  expect(handleNewThread).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getComposerDraft(serverTarget)?.prompt).toBe(
    "Follow up on this",
  );
  expect(test.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Saved as draft" }));
});

it("does nothing in an empty composer but still claims the key from the browser", async () => {
  using test = setup();
  await using _screen = await render(<Harness input={makeInput({ prompt: "  " })} />);

  let event: KeyboardEvent | undefined;
  await act(() => {
    event = pressSave();
  });

  expect(event?.defaultPrevented).toBe(true);
  expect(handleNewThread).not.toHaveBeenCalled();
  expect(test.toast).not.toHaveBeenCalled();
});
