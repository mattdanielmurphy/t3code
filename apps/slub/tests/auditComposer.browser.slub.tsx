import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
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
  threadWithQuestion,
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

async function showThread(id: string) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1280, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${id}`] }));
  await router.load();
  return render(<AppRoot router={router} />, { router: false });
}

it("offers the normal settle action below a completed reply", async () => {
  const thread = threadWithHistory("settle-audit", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await showThread(thread.id);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await page.getByText("Settle thread", { exact: true }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(expect.objectContaining({ type: "thread.settle" })),
  );
});

// Settle is always available (Matt, 2026-12-17): a question waiting on an answer stays unanswered.
it("offers settle while the agent awaits an answer", async () => {
  const thread = threadWithQuestion("settle-awaiting-input", "Which format should I use?");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await showThread(thread.id);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await page.getByText("Settle thread", { exact: true }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(expect.objectContaining({ type: "thread.settle" })),
  );
});

it("offers settle below a stopped reply", async () => {
  const base = threadWithHistory("settle-stopped", 1);
  const thread = {
    ...base,
    runs: base.runs.map((run) => ({ ...run, status: "interrupted" as const })),
  };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await showThread(thread.id);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await expect.element(page.getByText("Settle thread", { exact: true })).toBeVisible();
});

it("applies only the selected wording and leaves the prompt unsent", async () => {
  const thread = threadWithHistory("wording-audit", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  const method = (WS_METHODS as { readonly serverSlubAmbiguityCheck?: string })
    .serverSlubAmbiguityCheck!;
  const inputs: unknown[] = [];
  using _rpc = answerRpc(method, (input) => {
    inputs.push(input);
    return Effect.succeed({
      status: "checked",
      flag: {
        excerpt: "the other build",
        readings: [
          { label: "Phone build", replacement: "the phone build" },
          { label: "Desktop build", replacement: "the desktop build" },
        ],
      },
    });
  });
  await using _app = await showThread(thread.id);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Install the other build tomorrow.");
  expect(inputs).toHaveLength(0);
  await page.getByRole("button", { name: "Check wording", exact: true }).click();
  await page.getByRole("button", { name: "Phone build", exact: true }).click();
  await expect.element(editor).toHaveTextContent("Install the phone build tomorrow.");
  expect(inputs).toEqual([{ draft: "Install the other build tomorrow." }]);
  expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toHaveLength(0);
});
