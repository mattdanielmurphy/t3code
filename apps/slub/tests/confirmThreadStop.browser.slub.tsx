import "~/index.css";

import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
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

it("cancels safely by default and interrupts only the confirmed run", async () => {
  appAtomRegistry.reset();
  const thread = threadWithHistory("confirm-stop", 1);
  using _environment = installFakeEnvironment(
    [
      {
        ...thread,
        runs: thread.runs.map((run) => ({ ...run, status: "running", completedAt: null })),
      },
    ],
    { acceptCommands: true },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const stop = page.getByRole("button", { name: "Stop generation" });
  const prompt = page.getByText("Stop the agent?", { exact: true });
  const interrupts = () =>
    dispatchedCommands().filter((command) => command.type === "run.interrupt");

  await expect.element(stop).toBeVisible();
  await userEvent.keyboard("{Escape}{Escape}");
  await new Promise((resolve) => setTimeout(resolve, 550));
  expect(prompt.query()).toBeNull();
  await userEvent.keyboard("{Escape>}");
  await expect.element(prompt).toBeVisible();
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", repeat: true, bubbles: true, cancelable: true }),
  );
  await userEvent.keyboard("{/Escape}");
  await expect.element(page.getByText(/Resuming may use more of your quota/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toHaveFocus();
  expect(interrupts()).toHaveLength(0);

  await userEvent.keyboard("{Enter}");
  await expect.element(prompt).not.toBeInTheDocument();
  expect(interrupts()).toHaveLength(0);

  await userEvent.click(stop);
  await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
  await vi.waitFor(() => expect(interrupts()).toHaveLength(1));
  expect(interrupts()[0]).toMatchObject({ threadId: thread.id, runId: thread.runs[0]?.id });
});
