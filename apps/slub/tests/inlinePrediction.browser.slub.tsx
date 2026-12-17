import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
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
  const other = threadWithHistory(name + "-other", 1);
  const environment = installFakeEnvironment(
    [
      {
        ...thread,
        items: thread.items.map((item) =>
          item.type === "user_message"
            ? { ...item, text: "Move the rehearsal to Friday afternoon." }
            : item,
        ),
      },
      other,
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
  await page.viewport(1080, 720);
  const app = await render(<AppRoot router={router} />, { router: false });
  return { app, environment, router, other };
}

const sentMessages = () =>
  dispatchedCommands().flatMap((command) => (command.type === "message.dispatch" ? [command] : []));

const editor = page.getByTestId("composer-editor");
const prediction = () => editor.element().querySelector<HTMLElement>("[data-slub-prediction]");

it("keeps the preview out of the document and the dispatched message", async () => {
  const { app, environment } = await openIdleThread("prediction-send");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Can you take a lo");
  expect(prediction()?.dataset.slubPrediction).toBe("ok at this?");
  expect(editor.element().textContent).toBe("Can you take a lo");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Can you take a lo");
  expect(prediction()).toBeNull();
});

it("dismisses, accepts with Tab, and undoes the suffix separately", async () => {
  const { app, environment } = await openIdleThread("prediction-keys");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Can you take a lo{Escape}");
  expect(prediction()).toBeNull();
  await userEvent.keyboard("o");
  expect(prediction()?.dataset.slubPrediction).toBe("k at this?");
  await userEvent.keyboard("{Tab}");
  expect(editor.element().textContent).toBe("Can you take a look at this?");
  expect(prediction()).toBeNull();
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(editor.element().textContent).toBe("Can you take a loo");
});

it("drops stale hints on movement and accepts the visible suffix by touch", async () => {
  const { app, environment } = await openIdleThread("prediction-touch");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Please let me kn");
  const stale = prediction()!;
  expect(stale).not.toBeNull();
  await userEvent.keyboard("{ArrowLeft}");
  expect(prediction()).toBeNull();
  stale.click();
  expect(editor.element().textContent).toBe("Please let me kn");
  await userEvent.keyboard("{ArrowRight}o");
  await userEvent.click(prediction()!);
  expect(editor.element().textContent).toBe("Please let me know when it's done.");
});

it("uses the open thread's wording and drops it when the composer switches threads", async () => {
  const { app, environment, router, other } = await openIdleThread("prediction-context");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Could we move the reh");
  expect(prediction()?.dataset.slubPrediction).toBe("earsal to Friday afternoon.");
  await page.screenshot({ path: "../../slub/tmp/predictive.png" });
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: other.id },
  });
  await expect.element(page.getByText(`Answer 0 for ${other.id}.`)).toBeVisible();
  expect(prediction()).toBeNull();
  await userEvent.click(editor);
  await userEvent.keyboard("Could we move the reh");
  expect(prediction()).toBeNull();
});
