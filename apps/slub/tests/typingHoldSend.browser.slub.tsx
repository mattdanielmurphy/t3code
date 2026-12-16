import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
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
import { setTypingHoldTimingsForTests } from "../typingHold";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

beforeEach(() => {
  appAtomRegistry.reset();
  setTypingHoldTimingsForTests({ graceMs: 400, typingIdleMs: 1_200, maxMs: 20_000 });
});
afterEach(() => setTypingHoldTimingsForTests());

async function openIdleThread(name: string) {
  const thread = threadWithHistory(name, 1);
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  return { app, environment };
}

const sentMessages = () =>
  dispatchedCommands().flatMap((command) => (command.type === "message.dispatch" ? [command] : []));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("folds a follow-up typed right after sending into one message", async () => {
  const { app, environment } = await openIdleThread("typing-hold-fold");
  await using _app = app;
  using _environment = environment;

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Fix the header{Enter}");
  // Typing again right away keeps the first message waiting.
  await sleep(150);
  await userEvent.keyboard("and the footer");
  await expect.element(page.getByText("Waiting while you type")).toBeVisible();
  await sleep(700);
  expect(sentMessages()).toHaveLength(0);
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Waiting while you type · 2 messages will go as one"))
    .toBeVisible();

  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 3_000 });
  expect(sentMessages()[0]?.text).toBe("Fix the header\n\nand the footer");
  await sleep(600);
  expect(sentMessages()).toHaveLength(1);
  await expect.element(page.getByText("Waiting while you type")).not.toBeInTheDocument();
});

it("sends a message on its own after a short pause when nothing else is typed", async () => {
  const { app, environment } = await openIdleThread("typing-hold-single");
  await using _app = app;
  using _environment = environment;

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Just this{Enter}");
  await sleep(100);
  expect(sentMessages()).toHaveLength(0);
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 2_000 });
  expect(sentMessages()[0]?.text).toBe("Just this");
});

it("Send now sends the waiting message at once", async () => {
  const { app, environment } = await openIdleThread("typing-hold-now");
  await using _app = app;
  using _environment = environment;

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Go{Enter}");
  await sleep(50);
  await userEvent.keyboard("still typing");
  await userEvent.click(page.getByRole("button", { name: "Send now" }));
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 300 });
  expect(sentMessages()[0]?.text).toBe("Go");
  expect(page.getByTestId("composer-editor").element().textContent).toContain("still typing");
});
