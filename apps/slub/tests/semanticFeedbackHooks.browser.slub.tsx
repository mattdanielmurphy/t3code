import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import type { FakeDriver } from "../../web/test/fakeEnvironment";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { ComposerQuestions } from "../../web/src/components/chat/ComposerQuestions";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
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

it("exposes stable semantic hooks in the rendered chat DOM", async () => {
  await page.viewport(1280, 800);
  const thread = threadWithHistory("semantic-hooks", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using app = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(page.getByRole("form", { name: "Composer", exact: true }))
    .toHaveAttribute("id", `composer-${thread.id}`);
  await expect
    .element(page.getByRole("group", { name: "Chat header", exact: true }))
    .toHaveAttribute("id", "chat-header");
  await expect
    .element(page.getByRole("group", { name: "Thread sidebar", exact: true }))
    .toHaveAttribute("id", "thread-sidebar");
  await expect
    .element(page.getByRole("article", { name: "Your message", exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("article", { name: "Assistant message", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Toggle right panel", exact: true }).click();
  await expect
    .poll(() => app.container.querySelector("#right-panel")?.getAttribute("role"))
    .toBe("region");
  await expect
    .poll(() => app.container.querySelector("#right-panel")?.getAttribute("aria-label"))
    .toBe("Right panel");
});

it("names the question card without using its question text", async () => {
  await using screen = await render(
    <ComposerQuestions
      questions={[
        { id: "choice", text: "Proceed?", options: [{ label: "Make it" }, { label: "Not yet" }] },
      ]}
      answers={{}}
      disabled={false}
      held={false}
      environmentId={ENVIRONMENT_ID}
      onChange={() => {}}
      onSendAnyway={() => {}}
    />,
  );
  await expect
    .element(screen.getByRole("group", { name: "Question card", exact: true }))
    .toBeVisible();
});
