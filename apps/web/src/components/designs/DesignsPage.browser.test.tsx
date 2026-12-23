import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId, TurnItemId, type DesignSummary } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import "~/components/designs/DesignsPage";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const drawing = (attachmentId: string) => ({ attachmentId, title: attachmentId, height: 160 });
const option = (attachmentId: string) => ({
  title: attachmentId,
  description: attachmentId,
  page: drawing(attachmentId),
});

function fixture() {
  const first = threadWithHistory("heron", 1);
  const second = threadWithHistory("muzak", 1);
  const base = { projectId: ProjectId.make("project-1"), projectTitle: "Web" };
  const preview = (threadId: DesignSummary["threadId"], title: string, minute: number) => ({
    ...base,
    id: TurnItemId.make(`design-${title}`),
    threadId,
    threadTitle: `Thread ${threadId}`,
    title,
    kind: "preview" as const,
    updatedAt: `2026-01-01T00:0${minute}:00.000Z` as DesignSummary["updatedAt"],
    attachmentId: title,
    thumbnails: [title],
    questions: 0,
    page: { ...drawing(title), title },
  });
  const round: DesignSummary = {
    ...preview(second.id, "Home page", 5),
    kind: "round",
    questions: 1,
    thumbnails: ["home-x", "home-y"],
    page: {
      ...drawing("home-x"),
      designRound: {
        title: "Home page",
        steps: [
          {
            key: "layout",
            question: "Layout",
            revision: "1",
            X: option("home-x"),
            Y: option("home-y"),
          },
        ],
      },
    },
  };
  return {
    threads: [first, second] as const,
    designs: [preview(first.id, "Pricing chart", 1), round, preview(first.id, "Settings", 3)],
  };
}

async function open(path: string) {
  await page.viewport(1200, 820);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const stopTracking = startMainAppLocationTracking(router);
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      stopTracking();
      style.remove();
    },
  };
}

const appView = page.getByRole("group", { name: "App view" });
const appCode = appView.getByRole("button", { name: "Code" });
const appDesign = appView.getByRole("button", { name: "Design" });
const cards = page.getByTestId("design-card");
const cardNames = () => cards.elements().map((card) => card.querySelector("h2")?.textContent);
const chord = "{ControlOrMeta>}{Alt>}p{/Alt}{/ControlOrMeta}";

it("opens every thread's designs from the app switch, and a card opens its thread in Design", async () => {
  const { threads, designs } = fixture();
  using _environment = installFakeEnvironment(threads, { acceptCommands: true, designs });
  await using app = await open(`/${ENVIRONMENT_ID}/${threads[0].id}`);
  const threadView = page.getByRole("group", { name: "Thread view" });

  await expect.element(appCode).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(appDesign);
  await expect.element(appDesign).toHaveAttribute("aria-pressed", "true");
  expect(app.router.state.location.pathname).toBe("/design");
  // The fake environment takes a moment to connect.
  await expect
    .poll(cardNames, { timeout: 8_000 })
    .toEqual(["Home page", "Settings", "Pricing chart"]);

  // Narrow by kind, then by a misspelled search.
  await userEvent.click(page.getByRole("button", { name: "Choices", exact: true }));
  await expect.poll(cardNames).toEqual(["Home page"]);
  await userEvent.click(page.getByRole("button", { name: "All", exact: true }));
  await userEvent.click(page.getByRole("textbox", { name: "Search designs" }));
  await userEvent.keyboard("setings");
  await expect.poll(cardNames).toEqual(["Settings"]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(cardNames).toHaveLength(3);

  // Code returns to the thread it left.
  await userEvent.click(appCode);
  await expect
    .poll(() => app.router.state.location.pathname)
    .toBe(`/${ENVIRONMENT_ID}/${threads[0].id}`);
  await expect.element(appCode).toHaveAttribute("aria-pressed", "true");

  // A card opens its own thread in Design, showing a design its loaded history does not hold.
  await userEvent.click(appDesign);
  await userEvent.click(cards.first());
  await expect
    .poll(() => app.router.state.location.pathname)
    .toBe(`/${ENVIRONMENT_ID}/${threads[1].id}`);
  const board = page.getByTestId("design-board");
  await expect.element(board.getByRole("region", { name: "Home page" })).toBeVisible();
  await expect
    .element(threadView.getByRole("button", { name: "Design" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(appDesign).toHaveAttribute("aria-pressed", "true");

  // Design again goes back to all of them; Code from there shows that thread's conversation.
  await userEvent.click(appDesign);
  await expect.poll(() => app.router.state.location.pathname).toBe("/design");
  await userEvent.click(appCode);
  await expect
    .element(threadView.getByRole("button", { name: "Code" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(board).not.toBeInTheDocument();
});

it("goes there and back with the shortcut when no thread is open", async () => {
  const { threads, designs } = fixture();
  using _environment = installFakeEnvironment(threads, { designs });
  await using app = await open("/");
  const path = () => app.router.state.location.pathname;
  await expect.poll(path, { timeout: 8_000 }).toMatch(/^\/draft\//);
  const draft = path();
  await expect.element(appCode).toBeVisible();
  await userEvent.keyboard(chord);
  await expect.poll(path).toBe("/design");
  await expect.poll(cardNames, { timeout: 8_000 }).toHaveLength(3);
  await userEvent.keyboard(chord);
  await expect.poll(path).toBe(draft);
});

it("says so when there are no designs yet", async () => {
  const { threads } = fixture();
  using _environment = installFakeEnvironment(threads);
  await using _app = await open("/design");
  await expect.element(page.getByText("No designs yet")).toBeVisible();
});
