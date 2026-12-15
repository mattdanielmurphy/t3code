import "../../web/src/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type ProjectReadFileInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import { openCommandPalette } from "../../web/src/commandPaletteBus";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { readDraftSendTarget } from "../draftSendTarget";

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

it("finds an exported chat in search, opens a reviewable draft and keeps other drafts intact", async () => {
  const thread = threadWithHistory("help-original", 1);
  const scratch = {
    id: ProjectId.make("help-scratch"),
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
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 850);
  const container = document.createElement("div");
  container.id = "root";
  container.style.height = "100dvh";
  await using _app = await render(<AppRoot router={router} />, { container, router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("Unsent message in the current thread");
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
    launches.push(input);
    return Effect.never;
  });
  openCommandPalette({ query: "Continue a Claude chat" });
  const action = page.getByRole("option", { name: /Continue a Claude chat/u });
  await expect.element(action).toBeVisible();
  await userEvent.click(action);
  await expect.element(page.getByRole("dialog", { name: "Continue a Claude chat" })).toBeVisible();
  await page.viewport(390, 740);
  const file = document.querySelector<HTMLInputElement>('input[accept=".json,application/json"]')!;
  const files = new DataTransfer();
  files.items.add(
    new File(
      [
        JSON.stringify([
          { name: "Drums", chat_messages: [{ sender: "human", text: "One two three" }] },
          { name: "Another", chat_messages: [{ sender: "human", text: "Unrelated" }] },
        ]),
      ],
      "conversations.json",
      { type: "application/json" },
    ),
  );
  file.files = files.files;
  file.dispatchEvent(new Event("change", { bubbles: true }));
  const search = page.getByRole("searchbox", { name: "Search exported chats" });
  await expect.element(search).toBeVisible();
  await userEvent.fill(search, "two three");
  await expect.element(page.getByText("Another", { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Drums" }));
  const summary = page.getByRole("textbox", { name: "Chat text or summary" });
  await expect.element(summary).toHaveValue("You: One two three");
  await userEvent.fill(summary, "Reviewed summary");
  await userEvent.click(page.getByRole("button", { name: "Review in new draft" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
  const draftId = router.state.location.pathname.split("/").at(-1) as DraftId;
  await vi.waitFor(() => expect(editor.element().textContent).toContain("Reviewed summary"));
  expect(readDraftSendTarget(draftId).kind).toBe("none");
  expect(launches).toHaveLength(0);
  expect(
    useComposerDraftStore
      .getState()
      .getComposerDraft({ environmentId: ENVIRONMENT_ID, threadId: thread.id })?.prompt,
  ).toContain("Unsent message");
  await page.viewport(1200, 780);
  await userEvent.click(page.getByRole("button", { name: "Quick tips" }));
  await expect.element(page.getByText("Start with one question")).toBeVisible();
  await userEvent.click(page.getByText("Change direction or finish a thread"));
  await expect.element(page.getByText(/Fork from a reply to keep/u)).toBeVisible();
  await userEvent.click(page.getByText("Attach a screenshot or fix a name"));
  await expect.element(page.getByText(/Choose Alias and save/u)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(editor.element().textContent).toContain("Reviewed summary"));
});
