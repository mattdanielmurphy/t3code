import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/index.css";
import "../../web/src/components/ChatView";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock("../../web/src/hooks/useScratchProject", async (original) => {
  const actual = await original<typeof import("../../web/src/hooks/useScratchProject")>();
  return {
    ...actual,
    useScratchProject: () => ({
      ...actual.useScratchProject(),
      scratchWorkspaceRootFor: () => "/workspace/Scratch",
    }),
  };
});

it.each([
  { width: 1280, projectless: false },
  { width: 640, projectless: false },
  { width: 1280, projectless: true },
])(
  "the paperclip aligns above Save as draft at $width px (projectless: $projectless)",
  async ({ width, projectless }) => {
    const thread = threadWithHistory(`attach-placement-${width}-${projectless}`, 1);
    const scratchProject = ProjectId.make("scratch");
    using _environment = installFakeEnvironment([thread], {
      acceptCommands: true,
      extraProjects: [{ id: scratchProject, title: "Scratch" }],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await page.viewport(width, 900);
    // AppRoot brings its own router.
    await using _app = await render(<AppRoot router={router} />, { router: false });
    if (projectless) {
      await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
      const draftId = "draft-attach-placement" as DraftId;
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, scratchProject), draftId, {
          envMode: "local",
        });
      await router.navigate({ to: "/draft/$draftId", params: { draftId } });
      await expect
        .element(page.getByRole("button", { name: "Choose a project to send to" }))
        .toBeVisible();
    }

    const editor = page.getByTestId("composer-editor");
    const attach = page.getByRole("button", { name: "Attach files" });
    const save = page.getByRole("button", { name: /^Save as draft/ });
    await expect.element(attach).toBeVisible();

    function expectAligned() {
      const editorEl = editor.element();
      const attachEl = attach.element();
      const sendEl = editorEl.closest("form")!.querySelector('button[type="submit"]')!;
      const saveSlot = sendEl.closest('[data-slub-finish-pill="true"]')!.lastElementChild!;
      const a = attachEl.getBoundingClientRect();
      const s = sendEl.getBoundingClientRect();
      const e = editorEl.getBoundingClientRect();
      const v = (save.query() ?? saveSlot).getBoundingClientRect();
      const describe = JSON.stringify({ a, s, e, v });
      const textEnd = e.right - parseFloat(getComputedStyle(editorEl).paddingRight);
      const bodyStyle = getComputedStyle(editorEl.closest("[data-chat-composer-body]")!);
      expect(bodyStyle.paddingTop).toBe(bodyStyle.paddingLeft);
      expect(a.bottom).toBeLessThanOrEqual(s.top);
      expect(Math.abs(a.left + a.width / 2 - (v.left + v.width / 2)), describe).toBeLessThanOrEqual(
        1,
      );
      expect(Math.abs(textEnd - s.left), describe).toBeLessThanOrEqual(1);
      expect(
        editorEl.compareDocumentPosition(attachEl) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        attachEl.compareDocumentPosition(sendEl) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    const wording = page.getByRole("button", { name: "Check wording" });
    expectAligned();
    expect(wording.query()).toBeNull();
    const initialHeight = editor.element().closest("form")!.getBoundingClientRect().height;
    await userEvent.click(editor);
    await userEvent.keyboard("draft");
    await expect.element(wording).toBeVisible();
    const w = wording.element().getBoundingClientRect();
    const a = attach.element().getBoundingClientRect();
    expect(w.right).toBeLessThanOrEqual(a.left);
    expect(w.top).toBeCloseTo(a.top, 0);
    expect(w.left).toBeGreaterThanOrEqual(editor.element().getBoundingClientRect().right);
    expect(wording.element().textContent).toBe("");
    expect(editor.element().closest("form")!.getBoundingClientRect().height).toBe(initialHeight);
    await userEvent.keyboard("hello{Shift>}{Enter}{/Shift}second line");
    await expect.element(save).toBeVisible();
    await vi.waitFor(expectAligned);
  },
);

it("focuses the prompt from empty space near the editor and in the footer", async () => {
  const thread = threadWithHistory("composer-focus", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 900);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const input = editor.element() as HTMLElement;
  const surface = input.closest<HTMLElement>("[data-chat-composer-main-surface]")!;
  const bounds = surface.getBoundingClientRect();
  const button = page
    .getByRole("button", { name: "Attach files" })
    .element()
    .getBoundingClientRect();
  const position = { x: 5, y: button.top + button.height / 2 - bounds.top };
  input.blur();
  await userEvent.click(surface, { position });
  expect(input).toHaveFocus();
  await userEvent.keyboard("hello");
  await expect.element(editor).toHaveTextContent("hello");
  await userEvent.keyboard("{ArrowLeft}");
  await vi.waitFor(() => expect(window.getSelection()?.anchorOffset).toBe(4));
  input.blur();
  await userEvent.click(surface, { position: { x: 5, y: bounds.height - 14 } });
  expect(input).toHaveFocus();
  await userEvent.keyboard("!");
  await expect.element(editor).toHaveTextContent("hell!o");

  // Native selection must still work, and the background must not collapse it.
  await userEvent.dblClick(input.querySelector("p")!, { position: { x: 8, y: 8 } });
  expect(window.getSelection()?.toString()).toBe("hell");
  await userEvent.click(surface, { position });
  expect(window.getSelection()?.toString()).toBe("hell");

  input.blur();
  const attach = page.getByRole("button", { name: "Attach files" }).element();
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  attach.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(false);
  expect(input).not.toHaveFocus();
});
