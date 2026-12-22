import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  assistantItem,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const insertText = (text: string) => cdp().send("Input.insertText", { text });

it("switches one thread between Code and Design without a run, keeping the draft and picks", async () => {
  await page.viewport(1200, 820);
  const history = threadWithHistory("design-mode", 1);
  const option = (title: string) => ({
    title,
    description: title,
    page: { attachmentId: title, title, height: 120 },
  });
  const steps = [
    { key: "Layout", question: "Layout", revision: "first", X: option("Clean"), Y: option("Bold") },
  ];
  const { type: _type, ...item } = assistantItem(history.id, history.runs[0]!.id, "Home", 1, "");
  const roundItem = {
    ...item,
    type: "dynamic_tool" as const,
    toolName: "mcp__t3-code__design_round",
    input: {},
    output: {
      structuredContent: {
        htmlRender: { ...steps[0]!.X.page, designRound: { title: "Home page", steps } },
      },
      content: [],
    },
  };
  const thread = { ...history, items: [...history.items.slice(0, 1), roundItem] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const switcher = page.getByRole("group", { name: "Thread view" });
  const codeButton = switcher.getByRole("button", { name: "Code" });
  const designButton = switcher.getByRole("button", { name: "Design" });
  const board = page.getByTestId("design-board");
  const editor = page.getByTestId("composer-editor");
  const toggle = page.getByRole("switch", { name: /^Submit answers/ });
  const commandCount = () => dispatchedCommands().length;

  await expect.element(codeButton).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(editor);
  await insertText("Keep this draft");
  const before = commandCount();

  // Into Design: the board covers the conversation, the composer and its draft stay.
  await userEvent.click(designButton);
  await expect.element(designButton).toHaveAttribute("aria-pressed", "true");
  await expect.element(board).toBeVisible();
  const boardRound = board.getByRole("region", { name: "Home page" });
  await expect.element(boardRound).toBeVisible();
  expect(document.querySelector('[data-chat-conversation="true"]')?.hasAttribute("inert")).toBe(
    true,
  );
  await expect.element(editor).toHaveTextContent("Keep this draft");

  // Pick Y with a comment on the board: both are attached to the same composer.
  await userEvent.click(
    boardRound.getByRole("button", { name: "Pick Y with comment", exact: true }),
  );
  await userEvent.keyboard("Wider headline, please");
  await userEvent.keyboard("{Enter}");
  await expect.element(toggle).toBeChecked();

  const threadPath = router.state.location.pathname;
  // Back to Code by keyboard from the composer: same draft, pick still attached, focus kept.
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}p{/Alt}{/ControlOrMeta}");
  await expect.element(codeButton).toHaveAttribute("aria-pressed", "true");
  await expect.element(board).not.toBeInTheDocument();
  expect(document.querySelector('[data-chat-conversation="true"]')?.hasAttribute("inert")).toBe(
    false,
  );
  await expect.element(editor).toHaveTextContent("Keep this draft");
  await expect.element(toggle).toBeChecked();
  expect(document.activeElement?.closest('[data-testid="composer-editor"]')).not.toBeNull();
  const conversationRound = page.getByRole("region", { name: "Home page" });
  await expect.element(conversationRound.getByText("Picked", { exact: true })).toBeVisible();

  // Switching never sent anything, and it stayed on the same thread.
  expect(commandCount()).toBe(before);
  expect(router.state.location.pathname).toBe(threadPath);
  expect(threadPath).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);

  // The next send carries the draft and the pick in one message.
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(
      () =>
        dispatchedCommands().flatMap((command) =>
          command.type === "message.dispatch" ? [command.text] : [],
        ),
      { timeout: 4_000 },
    )
    .toEqual([
      "Keep this draft\n\n## Answers\n\nDesign round: Home page\n- Layout · Layout: Y · Bold\nNotes:\n- Layout · Layout: Comment on Y · Bold: Wider headline, please",
    ]);
});
