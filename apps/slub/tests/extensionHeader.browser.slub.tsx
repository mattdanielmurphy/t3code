import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { setAppearanceMode, setTheme } from "../../web/src/hooks/useTheme";
import { getRouter } from "../../web/src/router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import type { SlubAsanaResult } from "../asanaContract";
import { setThreadAsana } from "../asanaStore";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const frame = vi.hoisted(() => ({ framed: false }));
vi.mock("../extensionFrame", () => ({
  extensionParentOrigin: () => (frame.framed ? "chrome-extension://test" : null),
  postToExtension: () => true,
  extensionMessage: () => null,
}));

const disconnected: SlubAsanaResult = {
  connected: false,
  tokenRejected: false,
  userName: null,
  autoAttach: false,
  linkBase: "https://app.asana.com",
  boardUrl: null,
  feedbackBoardUrl: null,
  feedbackBoardIsDefault: false,
  link: null,
  card: null,
};

const header = () =>
  page.elementLocator(document.querySelector<HTMLElement>("[data-chat-header]")!);
const title = "Investigate the conversation header when the workspace column becomes much narrower";

async function openHeader(name: string) {
  const thread = { ...threadWithHistory(name, 1), title };
  const ref = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  const environment = installFakeEnvironment([thread]);
  setThreadAsana(ref, disconnected);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByRole("button", { name: "Set up Asana" })).toBeVisible();
  setTheme("slub");
  return { app, environment, ref };
}

it("keeps the wide app header labels in both themes", async () => {
  frame.framed = false;
  await page.viewport(1280, 860);
  const { app, environment } = await openHeader("wide-header");
  using _environment = environment;
  await using _app = app;
  await expect.element(page.getByText("Asana", { exact: true })).toBeVisible();
  for (const mode of ["light", "dark"] as const) {
    setAppearanceMode(mode);
    await expect
      .poll(() => document.documentElement.classList.contains("dark"))
      .toBe(mode === "dark");
    await header().screenshot({ path: `../../slub/tmp/sidebar-header/desktop-${mode}-after.png` });
  }
});

const linked: SlubAsanaResult = {
  ...disconnected,
  connected: true,
  boardUrl: "https://app.asana.com/board",
  link: {
    taskGid: "task-1",
    projectGid: null,
    name: "Review the updated Chrome sidebar",
    url: "https://app.asana.com/card",
    source: "manual",
    linkedAt: "2026-01-01T00:00:00.000Z",
  },
};

function checkHeaderLayout() {
  const element = header().element();
  const bounds = element.getBoundingClientRect();
  const sidebarToggles = document.querySelectorAll<HTMLButtonElement>(
    'button[aria-label="Toggle main sidebar"]',
  );
  const alignedSidebarToggles = Array.from(sidebarToggles).filter((button) => {
    const rect = button.getBoundingClientRect();
    return rect.left >= bounds.left && rect.top < bounds.bottom && rect.bottom > bounds.top;
  });
  const visibleButtons = [...element.querySelectorAll("button"), ...alignedSidebarToggles].filter(
    (button) => {
      const rect = button.getBoundingClientRect();
      return !button.closest("[inert]") && rect.width > 0 && rect.height > 0;
    },
  );
  const controls = visibleButtons.map((button) => ({
    name: button.getAttribute("aria-label") ?? button.textContent,
    rect: button.getBoundingClientRect(),
  }));
  expect(controls.length).toBeGreaterThanOrEqual(6);
  for (const [index, { name, rect }] of controls.entries()) {
    expect(rect.left, name ?? undefined).toBeGreaterThanOrEqual(bounds.left);
    expect(rect.right, name ?? undefined).toBeLessThanOrEqual(bounds.right);
    for (const other of controls.slice(index + 1)) {
      const overlap = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left);
      expect(overlap, `${name} overlaps ${other.name}`).toBeLessThanOrEqual(0.5);
    }
  }
  const truncation = element.querySelector<HTMLElement>(
    '[aria-current="page"] h2 [data-slot="workspace-breadcrumb-text"]',
  )!;
  expect(truncation.textContent).toBe(title);
  expect(truncation.clientWidth).toBeGreaterThan(12);
  expect(truncation.scrollWidth).toBeGreaterThan(truncation.clientWidth);
  expect(getComputedStyle(truncation).textOverflow).toBe("ellipsis");
}

it("keeps the title and controls separate across sidebar widths and themes", async () => {
  frame.framed = true;
  await page.viewport(630, 800);
  const { app, environment, ref } = await openHeader("narrow-header");
  using _environment = environment;
  await using _app = app;
  for (const mode of ["light", "dark"] as const) {
    setAppearanceMode(mode);
    await expect
      .poll(() => document.documentElement.classList.contains("dark"))
      .toBe(mode === "dark");
    for (const width of [360, 420, 480, 560, 630, 700]) {
      await page.viewport(width, 800);
      setThreadAsana(ref, disconnected);
      await expect.element(page.getByRole("button", { name: "Set up Asana" })).toBeVisible();
      await expect.element(page.getByText("Asana", { exact: true })).not.toBeVisible();
      await vi.waitFor(checkHeaderLayout);
      await header().screenshot({ path: `../../slub/tmp/sidebar-header/${width}-${mode}.png` });

      setThreadAsana(ref, linked);
      await expect
        .element(page.getByRole("button", { name: "Open the Asana board" }))
        .toBeVisible();
      await expect
        .element(
          page.getByRole("button", { name: "Asana card: Review the updated Chrome sidebar" }),
        )
        .toBeVisible();
      await expect.element(page.getByText("Board", { exact: true })).not.toBeVisible();
      await vi.waitFor(checkHeaderLayout);
    }
  }
  await userEvent.click(
    page.getByRole("button", { name: "Asana card: Review the updated Chrome sidebar" }),
  );
  await expect.element(page.getByRole("menuitem", { name: "Open card" })).toBeVisible();
});

it("compacts a narrow header for a standalone web window too", async () => {
  frame.framed = false;
  await page.viewport(560, 800);
  const { app, environment } = await openHeader("standalone-narrow-header");
  using _environment = environment;
  await using _app = app;
  await expect.element(page.getByText("Asana", { exact: true })).not.toBeVisible();
  await vi.waitFor(checkHeaderLayout);
});
