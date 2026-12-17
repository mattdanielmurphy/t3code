import { useThreadStyle } from "../threadStyle";
import { threadColors } from "../projectThread";
import { setTheme, setAppearanceMode } from "../../web/src/hooks/useTheme";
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

it.each(["light", "dark"] as const)(
  "scopes the %s project color to the conversation and follows draft changes",
  async (mode) => {
    const thread = threadWithHistory("project-tone-" + mode, 1);
    const second = ProjectId.make("second");
    const scratch = ProjectId.make("scratch");
    const noProject = { id: scratch, title: "Scratch", isScratch: true };
    using _environment = installFakeEnvironment([thread], {
      acceptCommands: true,
      extraProjects: [{ id: second, title: "Garden" }, noProject],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await page.viewport(1050, 730);
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    setTheme("slub");
    setAppearanceMode(mode);
    const editor = page.getByTestId("composer-editor");
    const conversation = () =>
      document.querySelector<HTMLElement>('[data-workspace-area="conversation"]')!;
    const action = () => getComputedStyle(conversation()).getPropertyValue("--message-action");
    const shell = () =>
      getComputedStyle(document.documentElement).getPropertyValue("--message-action");
    await vi.waitFor(() => expect(action()).not.toBe(shell()));
    const original = action();
    expect(getComputedStyle(editor.element()).getPropertyValue("--message-action")).toBe(original);
    const neutral = shell();
    expect(neutral).toMatch(/ 0 0\)$/);
    expect(getComputedStyle(conversation()).backgroundColor).not.toBe(
      getComputedStyle(document.body).backgroundColor,
    );
    await page.screenshot({ path: `../../slub/tmp/thread-color/${mode}-empty.png` });
    await userEvent.click(editor);
    await userEvent.keyboard("Can we move the meeting forward?");
    await expect.element(page.getByRole("button", { name: "Check wording" })).toBeVisible();
    await page.screenshot({ path: `../../slub/tmp/thread-color/${mode}-draft.png` });
    for (const id of [second, scratch]) {
      const draftId = `draft-project-${id}-${mode}` as DraftId;
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, id), draftId, {
          envMode: "local",
        });
      await router.navigate({ to: "/draft/$draftId", params: { draftId } });
      await expect.element(editor).toBeVisible();
      await vi.waitFor(() => {
        if (id === scratch) expect(action()).toBe(neutral);
        else {
          expect(action()).not.toBe(neutral);
          expect(action()).not.toBe(original);
        }
      });
      expect(shell()).toBe(neutral);
      if (id === second) {
        await page.screenshot({ path: `../../slub/tmp/thread-color/${mode}-second.png` });
      }
    }
    setTheme("ocean");
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
    });
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    await vi.waitFor(() => expect(action()).toBe(shell()));
  },
);

it("matches image icons and immediately follows an explicit project color or removal", async () => {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "red";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL();
  function Sample({ state }: { state: "image" | "override" | "none" }) {
    const style = useThreadStyle(
      state === "none"
        ? null
        : {
            title: "Render",
            projectIcon:
              state === "override" ? { kind: "monogram", text: "R", color: "violet" } : null,
          },
      "dark",
      url,
    );
    return <div data-testid="sample" style={style} />;
  }
  await using screen = await render(<Sample state="image" />, { router: false });
  const action = () =>
    (screen.getByTestId("sample").element() as HTMLElement).style.getPropertyValue(
      "--message-action",
    );
  await vi.waitFor(() => expect(action()).toBe(threadColors("red", "dark").messageAction));
  await screen.rerender(<Sample state="override" />);
  expect(action()).toBe(threadColors("violet", "dark").messageAction);
  await screen.rerender(<Sample state="none" />);
  expect(action()).toBe("");
});
