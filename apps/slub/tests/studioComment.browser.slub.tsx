import { makeDesktopBridge } from "./fakeDesktopBridge";
import { createMemoryHistory } from "@tanstack/react-router";
import type { DesignRound } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import {
  designRoundStorageKey,
  readDesignRoundSubmission,
} from "../../web/src/components/chat/designRoundSubmission";
import { removeLocalStorageItem } from "../../web/src/hooks/useLocalStorage";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  assistantItem,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render, stubGlobal } from "../../web/test/render";

// Inert fixtures: the thread is local and its previews are small dummy documents.
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});
vi.mock("../../web/src/assets/longLivedAssetUrls", async (original) => ({
  ...(await original<typeof import("../../web/src/assets/longLivedAssetUrls")>()),
  useLongLivedAssetUrl: () => ({
    _tag: "Success",
    url: "data:text/html,%3Cp%3EDummy%20mockup%3C%2Fp%3E",
    expiresAt: Number.MAX_SAFE_INTEGER,
  }),
}));

beforeEach(() => appAtomRegistry.reset());

const SHOTS = "../../slub/tmp/studio-comment";
const sentTexts = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );
const studioEditor = () =>
  document.querySelector<HTMLElement>('[data-testid="studio-comment-editor"]');
const composerEditor = () => document.querySelector<HTMLElement>('[data-testid="composer-editor"]');

/** A thread whose last agent turn is one Design Studio round with a single X / Y step. */
async function openRound(name: string) {
  const history = threadWithHistory(name, 1);
  const option = (title: string) => ({
    title,
    description: title,
    page: { attachmentId: title, title, height: 120 },
  });
  const round: DesignRound = {
    title: "Layout options",
    steps: [
      {
        key: "Layout",
        question: "Layout",
        revision: "first",
        X: option("Clean"),
        Y: option("Bold"),
      },
    ],
  };
  const { type: _type, ...item } = assistantItem(
    history.id,
    history.runs[0]!.id,
    round.title,
    1,
    "",
  );
  const thread = {
    ...history,
    items: [
      ...history.items.slice(0, 1),
      {
        ...item,
        type: "dynamic_tool" as const,
        toolName: "mcp__t3-code__design_round",
        input: {},
        output: {
          structuredContent: { htmlRender: { ...round.steps[0]!.X.page, designRound: round } },
          content: [],
        },
      },
    ],
  };
  const storageKey = designRoundStorageKey(ENVIRONMENT_ID, thread.id, round);
  removeLocalStorageItem(storageKey);
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1050, 800);
  const app = await render(<AppRoot router={router} />, { router: false });
  const card = page.getByRole("region", { name: round.title });
  await expect.element(card).toBeVisible();
  return {
    card,
    pending: () => readDesignRoundSubmission(storageKey, round)?.text ?? "",
    openComment: async (label: "X" | "Y") => {
      await userEvent.click(card.getByRole("button", { name: `Comment · ${label}`, exact: true }));
      const editor = page.getByRole("textbox", { name: `Comment on ${label}` });
      await expect.element(editor).toHaveFocus();
      return editor;
    },
    async [Symbol.asyncDispose]() {
      removeLocalStorageItem(storageKey);
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

async function shootBothThemes(name: string) {
  for (const theme of ["light", "dark"] as const) {
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    });
    await vi.waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(theme === "dark"),
    );
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
  }
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
}

it("opens a Design Studio comment in the shared editor; Enter saves it and moves to the message box", async () => {
  const { desktopBridge } = makeDesktopBridge();

  using _bridge = stubGlobal("desktopBridge", desktopBridge);
  const previousSidebar = localStorage.getItem("chat_thread_sidebar_open");
  const previousControls = localStorage.getItem("slub:full-controls");
  using _preferences = {
    [Symbol.dispose]() {
      if (previousSidebar === null) removeLocalStorageItem("chat_thread_sidebar_open");
      else localStorage.setItem("chat_thread_sidebar_open", previousSidebar);
      if (previousControls !== null) localStorage.setItem("slub:full-controls", previousControls);
    },
  };
  removeLocalStorageItem("slub:full-controls");
  localStorage.setItem("chat_thread_sidebar_open", "true");
  await using round = await openRound("studio-comment");
  await expect.element(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Pull requests", exact: true }))
    .not.toBeInTheDocument();
  await round.openComment("Y");
  // The same frame, field and buttons as a selection or paragraph comment.
  const frame = studioEditor()!.closest("[data-studio-comment-editor]")!;
  expect(frame.querySelector('[data-slub-text-area="comment"]')).not.toBeNull();
  expect(frame.closest("[data-slub-studio-comment]")).not.toBeNull();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect
    .element(round.card.getByRole("button", { name: "Add comment" }))
    .not.toBeInTheDocument();

  // The composer's typing fixes and smart symbols work here, and Shift+Enter starts a new line.
  await userEvent.keyboard("i dont like this -> too loud");
  expect(studioEditor()!.textContent).toBe("I don't like this → too loud");
  await shootBothThemes("open");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}softer please");
  expect(round.pending()).toBe("");
  expect(studioEditor()).not.toBeNull();

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(studioEditor()).toBeNull());
  expect(round.pending()).toContain(
    "Layout · Layout: Comment on Y · Bold: I don't like this → too loud\nSofter please",
  );
  expect(sentTexts()).toEqual([]);
  // The caret is in the thread's message box, at the end, so the next Enter sends the comment.
  await vi.waitFor(() => expect(document.activeElement).toBe(composerEditor()));
  await userEvent.keyboard("Here you go");
  expect(composerEditor()!.textContent).toBe("Here you go");
  await userEvent.keyboard("{Enter}");
  // The send goes through the composer (spelling settles first), so allow it a moment.
  await vi.waitFor(() => expect(sentTexts()).toHaveLength(1), { timeout: 8_000 });
  expect(sentTexts()[0]).toContain("Here you go");
  expect(sentTexts()[0]).toContain("Comment on Y · Bold: I don't like this → too loud");
});

it("keeps an empty Design Studio comment open, and Escape keeps the draft for next time", async () => {
  await using round = await openRound("studio-comment-empty");
  await round.openComment("X");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("   {Enter}");
  expect(studioEditor()).not.toBeNull();
  expect(round.pending()).toBe("");

  await userEvent.keyboard("maybe later");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(studioEditor()).toBeNull());
  expect(round.pending()).toBe("");
  // Opening it again picks the words back up, with the caret after them.
  await round.openComment("X");
  await vi.waitFor(() => expect(studioEditor()!.textContent).toContain("Maybe later"));
  await userEvent.keyboard(" works");
  await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
  await vi.waitFor(() => expect(studioEditor()).toBeNull());
  // Saved without the stray spaces around it.
  expect(round.pending()).toContain("Comment on X · Clean: Maybe later works\n");
  // Save by mouse hands over the caret too, and a saved comment starts the next one empty.
  await vi.waitFor(() => expect(document.activeElement).toBe(composerEditor()));
  await round.openComment("X");
  expect(studioEditor()!.textContent).toBe("");
});

it("saves and sends a Design Studio comment with Cmd/Ctrl+Enter", async () => {
  await using round = await openRound("studio-comment-send");
  await round.openComment("X");
  await userEvent.keyboard("ship this one");
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  // The send goes through the composer (spelling settles first), so allow it a moment.
  await vi.waitFor(() => expect(sentTexts()).toHaveLength(1), { timeout: 8_000 });
  expect(sentTexts()[0]).toContain("Comment on X · Clean: Ship this one");
  expect(studioEditor()).toBeNull();
});

it("sends a comment from the expanded viewer and returns focus to the canvas", async () => {
  await using round = await openRound("studio-comment-expanded");
  const opener = round.card.getByRole("button", { name: "Zoom X", exact: true });
  await userEvent.click(opener, { position: { x: 12, y: 12 } });
  const dialog = page.getByRole("dialog", { name: "Expanded Clean preview" });
  const canvas = dialog.getByRole("region", { name: "Design canvas" });
  await expect.element(canvas).toHaveFocus();
  await userEvent.click(dialog.getByRole("button", { name: "Comment", exact: true }));
  await userEvent.keyboard("reviewed here{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() => expect(sentTexts()).toHaveLength(1), { timeout: 8_000 });
  expect(sentTexts()[0]).toContain("Comment on X · Clean: Reviewed here");
  await expect.element(canvas).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(opener).toHaveFocus();
});

it("opens each shared choice ready to type and keeps drafts separate", async () => {
  await using round = await openRound("studio-choice");
  const choose = async (name: string) => {
    await userEvent.click(round.card.getByRole("button", { name, exact: true }));
    await expect.element(page.getByRole("textbox", { name: "Comment on " + name })).toHaveFocus();
    expect(round.pending()).toContain("Layout · Layout: " + name);
  };
  await choose("Like both");
  await userEvent.keyboard("Great spacing");
  await choose("Like neither");
  expect(studioEditor()!.textContent).toBe("");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(studioEditor()).toBeNull());
  expect(round.pending()).toContain("Layout · Layout: Like neither");
  await choose("Not sure");
  await choose("Like both");
  await vi.waitFor(() => expect(studioEditor()!.textContent).toBe("Great spacing"));
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  await vi.waitFor(() => expect(sentTexts()).toHaveLength(1), { timeout: 8000 });
  expect(sentTexts()[0]).toContain("Layout · Layout: Comment on Like both: Great spacing");
  expect(sentTexts()[0]).not.toContain("Not sure");
});

it("centers the preview, tools and comment in a wide lane and picks with one click", async () => {
  await using round = await openRound("studio-pick-comment");
  await page.viewport(1200, 900);
  const button = (name: string) => round.card.getByRole("button", { name, exact: true });
  await userEvent.click(button("Pick Y with comment"));
  await expect.element(page.getByRole("textbox", { name: "Comment on Y" })).toHaveFocus();
  expect(round.pending()).toContain("Layout · Layout: Y · Bold");
  const rect = (element: Element) => element.getBoundingClientRect();
  const center = (element: Element) => rect(element).x + rect(element).width / 2;
  const preview = button("Zoom Y").element();
  const frame = studioEditor()!.closest("[data-studio-comment-editor]")!;
  expect(rect(round.card.element()).width).toBeGreaterThan(rect(preview).width + 50);
  expect(Math.abs(center(round.card.element()) - center(preview))).toBeLessThan(2);
  expect(Math.abs(center(frame) - center(preview))).toBeLessThan(2);
  for (const name of [
    "Pick Y",
    "Pick Y with comment",
    "Comment · Y",
    "Mark up · Y",
    "I hate this · Y",
  ]) {
    const tool = rect(button(name).element());
    expect(tool.top).toBeGreaterThan(rect(preview).bottom);
    expect(tool.bottom).toBeLessThan(rect(frame).top);
  }
  await userEvent.keyboard("Better contrast{Enter}");
  await vi.waitFor(() => expect(round.pending()).toContain("Comment on Y · Bold: Better contrast"));
});
