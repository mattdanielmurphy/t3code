import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/index.css";
import "../../web/src/components/ChatView";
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

it.each([1280, 640])(
  "the paperclip sits at the end of the footer at %ipx, clear of Send",
  async (width) => {
    const thread = threadWithHistory("attach-placement", 1);
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await page.viewport(width, 900);
    await using _app = await render(<AppRoot router={router} />, { router: false });

    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("hello");
    const attach = page.getByRole("button", { name: "Attach files" });
    const save = page.getByRole("button", { name: /^Save as draft/ });
    await expect.element(save).toBeVisible();
    await expect.element(attach).toBeVisible();

    const footer = document.querySelector<HTMLElement>('[data-chat-composer-footer="true"]')!;
    const attachEl = attach.element();
    const saveEl = save.element();
    const sendEl = footer.querySelector<HTMLElement>('button[type="submit"]')!;
    expect(footer.contains(attachEl)).toBe(true);
    expect(footer.querySelector('[data-slub-finish-pill="true"]')!.contains(attachEl)).toBe(false);
    // Tab order follows the visual order: Send, Save, then the paperclip.
    const order = [sendEl, saveEl, attachEl].map((el) => el.compareDocumentPosition(attachEl));
    expect(order[0]! & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1]! & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const a = attachEl.getBoundingClientRect();
    const s = sendEl.getBoundingClientRect();
    const v = saveEl.getBoundingClientRect();
    expect(a.left).toBeGreaterThanOrEqual(v.right);
    expect(a.left).toBeGreaterThanOrEqual(s.right);
    expect(a.right).toBeLessThanOrEqual(footer.getBoundingClientRect().right);
    // Nothing is left in the old spot beside the editor.
    expect(
      document
        .querySelector('[data-testid="composer-editor"]')!
        .closest("form")!
        .contains(attachEl),
    ).toBe(true);
    expect(document.querySelectorAll('button[aria-label="Attach files"]')).toHaveLength(1);
  },
);
