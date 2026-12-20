import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";

const windowState = vi.hoisted(() => ({ alpha: false }));
vi.mock("../useWebUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../useWebUpdate")>()),
  isAlphaWindow: () => windowState.alpha,
}));

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

async function openWorkspace(alpha: boolean) {
  windowState.alpha = alpha;
  const alphaPreference = "slub:alpha-full-controls";
  const stableSidebarPreference = "chat_thread_sidebar_open";
  const previousPreference = localStorage.getItem(alphaPreference);
  const previousSidebarPreference = localStorage.getItem(stableSidebarPreference);
  localStorage.removeItem(alphaPreference);
  if (alpha) localStorage.setItem(stableSidebarPreference, "false");
  await page.viewport(1200, 850);
  const history = threadWithHistory("needs-review", 1);
  const first = {
    ...history,
    openQuestions: [
      { id: "version", text: "Which version should we use?", askedInRunId: history.runs[0]!.id },
    ],
  };
  const second = threadWithHistory("ready-to-start", 0);
  const environment = installFakeEnvironment([first, second], {
    acceptCommands: true,
    extraProjects: [{ id: ProjectId.make("other-project"), title: "Other project" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [alpha ? "/" : `/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    router,
    first,
    second,
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      style.remove();
      environment[Symbol.dispose]();
      windowState.alpha = false;
      if (previousPreference === null) localStorage.removeItem(alphaPreference);
      else localStorage.setItem(alphaPreference, previousPreference);
      if (previousSidebarPreference === null) localStorage.removeItem(stableSidebarPreference);
      else localStorage.setItem(stableSidebarPreference, previousSidebarPreference);
    },
  };
}

function panelControlsAreVisible() {
  return [...document.querySelectorAll("[data-panel-layout-controls]")].some(
    (element) => element.getClientRects().length > 0,
  );
}

it("opens a real task alongside the task list, filters by project, and restores full controls", async () => {
  await using workspace = await openWorkspace(true);
  const tasks = page.getByRole("navigation", { name: "Tasks" });
  await expect.element(tasks.getByRole("heading", { name: "Needs you" })).toBeVisible();
  await expect
    .poll(() => workspace.router.state.location.pathname)
    .toBe(`/${ENVIRONMENT_ID}/${workspace.first.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.poll(panelControlsAreVisible).toBe(false);

  await userEvent.click(tasks.getByRole("combobox", { name: "Filter tasks by project" }));
  await userEvent.click(page.getByRole("option", { name: "Other project" }));
  await expect
    .element(tasks.getByRole("link", { name: workspace.second.title }))
    .not.toBeInTheDocument();
  await expect.element(tasks.getByRole("link", { name: workspace.first.title })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Show full controls" }));
  await expect.element(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
  await expect.poll(panelControlsAreVisible).toBe(true);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Show tasks" }));
  await expect.element(tasks).toBeVisible();
});

it("keeps Stable on the existing workspace", async () => {
  await using _workspace = await openWorkspace(false);
  await expect.element(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Show full controls" }))
    .not.toBeInTheDocument();
  await expect.poll(panelControlsAreVisible).toBe(true);
});
