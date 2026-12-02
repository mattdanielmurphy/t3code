import { createMemoryHistory } from "@tanstack/react-router";
import { ORCHESTRATION_V2_WS_METHODS, ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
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

async function openComposer(name: string) {
  const thread = threadWithHistory(`project-tags-${name}`, 1);
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [{ id: ProjectId.make("project-music"), title: "Music Connect" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  return { editor, app, environment, thread };
}

const chips = (editor: { element: () => Element }) =>
  editor.element().querySelectorAll("[data-project-tag-chip]");

it("opens the project menu only for # plus a letter, and Escape closes it", async () => {
  const { editor, app, environment } = await openComposer("menu");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 # Heading");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  await userEvent.keyboard(" #mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  expect(chips(editor)).toHaveLength(0);
});

it("a picked project becomes a chip; Enter extends its block and Enter on the empty line ends it", async () => {
  const { editor, app, environment } = await openComposer("chip");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => chips(editor).length).toBe(1);
  await userEvent.keyboard("fix audio{Enter}");
  await expect.poll(() => chips(editor).length).toBe(2);
  await userEvent.keyboard("and levels{Enter}");
  await expect.poll(() => chips(editor).length).toBe(3);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => chips(editor).length).toBe(2);
  await userEvent.keyboard("for me");
  expect(editor.element().textContent).toContain("for me");
  expect(editor.element().querySelectorAll("[data-project-tag-block]")).toHaveLength(2);
});

it("sends the tagged part to a new thread in its project and marks it in the current thread", async () => {
  const { editor, app, environment } = await openComposer("send");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("hello there{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Enter}fix audio{Enter}{Enter}bye");
  await expect.poll(() => chips(editor).length).toBe(1);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(JSON.stringify(dispatchedCommands())).toContain("[Sent to Music Connect, not for you]");
  expect(launches[0]).toMatchObject({
    projectId: "project-music",
    initialMessage: {
      text: "fix audio\n\n[Context from the rest of the message]\nhello there\nbye",
    },
  });
});

it("sends an untagged message exactly as before", async () => {
  const { app, environment } = await openComposer("plain");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 plain{Enter}");
  await vi.waitFor(() => expect(JSON.stringify(dispatchedCommands())).toContain("#123 plain"));
  const dispatched = JSON.stringify(dispatchedCommands());
  expect(dispatched).not.toContain("Sent to");
  expect(dispatched).not.toContain("project-music");
});
