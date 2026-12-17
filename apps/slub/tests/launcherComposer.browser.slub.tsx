import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
  type ProjectReadFileInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import { openCommandPalette } from "../../web/src/commandPaletteBus";
import { finalizePromotedDraftThreadByRef } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import { makeThreadProjectionFixture } from "../../web/src/test-fixtures";
import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import type { LauncherComposerRequest } from "../launcherComposerContract";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The fixture has a published scratch project but its config omits the scratch workspace root.
vi.mock("../../web/src/hooks/useScratchProject", async (original) => {
  const actual = await original<typeof import("../../web/src/hooks/useScratchProject")>();
  return {
    ...actual,
    useScratchProject: () => ({
      ...actual.useScratchProject(),
      scratchEnvironmentId: () => ENVIRONMENT_ID,
      scratchWorkspaceRootFor: () => "/workspace/No project",
    }),
  };
});

it("keeps the launcher's draft and sends to the same Auto intake as an in-app new chat", async () => {
  const thread = threadWithHistory("launcher-original", 1);
  const scratch = {
    id: ProjectId.make("launcher-scratch"),
    title: "No project",
    isScratch: true as const,
  };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [scratch],
  });
  using _scratch = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.succeed({ projectId: scratch.id }),
  );
  using _workspaceDefaults = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) =>
    Effect.succeed({
      relativePath: input.relativePath,
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const listeners = new Set<(action: LauncherComposerRequest) => void>();
  vi.stubGlobal("slubLauncherComposer", {
    report: vi.fn(),
    onRequest: (receive: (action: LauncherComposerRequest) => void) => {
      listeners.add(receive);
      return () => listeners.delete(receive);
    },
  });
  const fire = (action: "open" | "close") => {
    for (const receive of listeners) receive(action);
  };
  const original = `/${ENVIRONMENT_ID}/${thread.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [original] }));
  const draftStorageKey = "slub:launcher-composer-draft";
  try {
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    const normalEditor = page.getByTestId("composer-editor");
    await expect.element(normalEditor).toBeVisible();

    fire("open");
    await vi.waitFor(() =>
      expect(window.slubLauncherComposer?.report).toHaveBeenCalledWith("ready"),
    );
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toHaveFocus();
    // Escape closes the desktop launcher only once its inline prediction is gone.
    await userEvent.keyboard("Please let me kn");
    expect(editor.element().querySelector("[data-slub-prediction]")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(editor.element().querySelector("[data-slub-prediction]")).toBeNull();
    await expect.element(editor).toHaveFocus();
    await userEvent.keyboard("o{Tab}");
    expect(editor.element().textContent).toBe("Please let me know ");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(editor.element().textContent).toBe("Please let me know when it's done.");
    await userEvent.keyboard("{Meta>}a{/Meta}{Backspace}");
    // No click before typing. The first character and newline go into the real editor.
    await userEvent.keyboard('"');
    expect(editor.element().textContent).toBe('""');
    await userEvent.keyboard('First line"{Shift>}{Enter}{/Shift}Second line');
    expect((editor.element() as HTMLElement).innerText).toMatch(/"First line"\n+Second line/);
    await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Save as draft" })).toBeVisible();

    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", " pasted");
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }),
      );
    expect(editor.element().textContent).toContain("Second line pasted");

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const image = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) =>
        blob ? resolve(blob) : reject(new Error("Could not make test image")),
      ),
    );
    const dropped = new DataTransfer();
    dropped.items.add(new File([image], "launcher.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dropped }),
      );
    await expect.element(page.getByRole("button", { name: "Remove launcher.png" })).toBeVisible();

    const picker = page.getByRole("button", { name: "Choose a project to send to" });
    await userEvent.click(picker);
    await expect.element(page.getByText("No project", { exact: true }).last()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(router.state.location.pathname).toMatch(/^\/draft\//);
    await expect.element(picker).toHaveAttribute("aria-expanded", "false");

    // Closing the compose surface restores the previous thread but keeps its separate draft.
    await userEvent.click(editor);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(original));
    fire("open");
    await vi.waitFor(() => expect(editor.element().textContent).toContain("Second line pasted"));
    await expect.element(editor).toHaveFocus();
    await expect.element(page.getByRole("button", { name: "Remove launcher.png" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove launcher.png" }));
    const confirm = page.getByRole("button", { name: "Confirm" });
    await expect.element(confirm).toBeVisible();
    (confirm.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("button", { name: "Send with Auto" })).toBeVisible();

    const launches: OrchestrationV2ThreadLaunchInput[] = [];
    const projection = makeThreadProjectionFixture();
    using _launch = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      (input: OrchestrationV2ThreadLaunchInput) => {
        launches.push(input);
        const { threadId, initialMessage } = input;
        if (!threadId || !initialMessage?.messageId) throw new Error("Missing launch message");
        return Effect.succeed({
          threadId,
          projection: {
            ...projection,
            thread: {
              ...projection.thread,
              id: threadId,
              projectId: input.projectId,
              lineage: { ...projection.thread.lineage, rootThreadId: threadId },
            },
            messages: [
              {
                ...initialMessage,
                id: initialMessage.messageId,
                threadId,
                runId: null,
                nodeId: null,
                role: "user",
                streaming: false,
                createdAt: projection.updatedAt,
                updatedAt: projection.updatedAt,
                createdBy: "user",
                creationSource: "desktop",
              },
            ],
          },
          resumed: false,
        });
      },
    );
    await userEvent.click(editor);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(launches).toHaveLength(1), { timeout: 8_000 });
    expect(launches[0]).toMatchObject({ projectId: scratch.id });
    expect(launches[0]?.initialMessage?.text).toContain('"First line"');
    expect(launches[0]?.initialMessage?.text).toContain("Second line pasted");
    expect(launches[0]?.initialMessage?.text).not.toContain("Auto intake agent");
    expect(launches[0]?.initialMessage?.context).toMatchObject({ slubAutoIntake: true });
    const launchedThreadId = launches[0]?.threadId;
    if (!launchedThreadId) throw new Error("Missing launched thread");
    // AppRoot fixtures do not start the background shell-to-draft promotion subscription.
    finalizePromotedDraftThreadByRef(scopeThreadRef(ENVIRONMENT_ID, launchedThreadId));
    await vi.waitFor(() =>
      expect(window.slubLauncherComposer?.report).toHaveBeenCalledWith("finished"),
    );
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${launchedThreadId}`);

    await router.navigate({ href: original });
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    openCommandPalette({ open: "new-thread-in" });
    await userEvent.click(page.getByRole("option", { name: /^No project/ }));
    await expect.element(page.getByRole("button", { name: "Send with Auto" })).toBeVisible();
    await userEvent.click(editor);
    await userEvent.keyboard('"First line"{Shift>}{Enter}{/Shift}Second line pasted{Enter}');
    await vi.waitFor(() => expect(launches).toHaveLength(2), { timeout: 8_000 });
    expect(launches[1]).toMatchObject({
      projectId: scratch.id,
      modelSelection: launches[0]!.modelSelection,
      initialMessage: { text: launches[0]!.initialMessage!.text },
    });
  } finally {
    localStorage.removeItem(draftStorageKey);
    vi.unstubAllGlobals();
  }
}, 60_000);
