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
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  threadWithQuestion,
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

it("answers questions between the paragraphs they're about, comments, then sends it all at once", async () => {
  await page.viewport(1050, 800);
  const history = threadWithHistory("inline-replies", 2);
  const firstRun = history.runs[0]!.id;
  const thread = {
    ...history,
    openQuestions: [
      {
        id: "format",
        text: "Which export format?",
        options: [{ label: "JSON" }, { label: "CSV" }],
        askedInRunId: firstRun,
        after: "Answer 0 for inline-replies",
      },
      { id: "deadline", text: "When do you need it?", askedInRunId: firstRun },
    ],
  };
  let rejectNextSend = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch" && rejectNextSend,
  });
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

  const sends = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, answers: command.context?.questionAnswers ?? [] }]
        : [],
    );
  const json = page.getByRole("button", { name: "JSON" });
  const groups = () => [...document.querySelectorAll("[data-inline-questions]")];
  // The questions sit inside the first agent message (the run that asked), not the composer.
  await expect.element(json).toBeVisible();
  const askingMessage = groups()[0]?.closest("[data-message-role]");
  expect(askingMessage?.textContent).toContain("Answer 0 for inline-replies.");
  expect(askingMessage?.textContent).not.toContain("Answer 1 for inline-replies.");
  expect(document.querySelector("[data-chat-composer-form] fieldset")).toBeNull();
  // Interstitial: the quoted question right under its paragraph, before the rest of the reply;
  // the one with no clear paragraph after the reply's last paragraph.
  const [formatGroup, deadlineGroup] = groups();
  expect(formatGroup?.textContent).toContain("Which export format?");
  expect(deadlineGroup?.textContent).toContain("When do you need it?");
  const inAsking = (text: string) =>
    [...(askingMessage?.querySelectorAll("p, li") ?? [])].find((node) =>
      node.textContent?.includes(text),
    )!;
  const follows = (a: Node, b: Node) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(follows(inAsking("Answer 0 for"), formatGroup!)).toBe(true);
  expect(follows(formatGroup!, inAsking("checked"))).toBe(true);
  expect(follows(inAsking("The width is now"), deadlineGroup!)).toBe(true);
  // Only the last group explains when answers go.
  expect(formatGroup?.textContent).not.toContain("Press Send");
  expect(deadlineGroup?.textContent).toContain("Press Send");

  await userEvent.click(json);
  await userEvent.click(page.getByRole("button", { name: "Skip" }).last());

  // Disagree with one paragraph of the newer agent message and comment on another.
  await userEvent.hover(page.getByText("Answer 1 for inline-replies.", { exact: true }));
  await expect.element(page.getByRole("button", { name: "Agree" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Disagree" }));
  const markers = () =>
    [...document.querySelectorAll("[data-paragraph-reaction]")].map((node) => node.textContent);
  await expect.poll(markers).toEqual([expect.stringContaining("Disagree")]);
  // A split pane wraps this paragraph. Follow the pointer down both lines, then
  // across to Comment. Neither the text nor the click target should move.
  const target = page.getByText("so the layout no longer jumps", { exact: false }).last();
  const paragraph = target.element() as HTMLElement;
  const message = paragraph.closest<HTMLElement>("[data-paragraph-reactions]")!;
  message.style.maxWidth = "365px";
  await userEvent.hover(target, { position: { x: 12, y: 7 } });
  const before = paragraph.getBoundingClientRect();
  const actions = page.getByRole("toolbar", { name: "React to this paragraph" });
  await expect.element(actions).toBeVisible();
  await expect
    .poll(() => actions.element().getBoundingClientRect().top)
    .toBeGreaterThanOrEqual(before.top - 8);
  const anchor = actions.element().getBoundingClientRect();
  expect(before.height).toBeGreaterThan(36);
  await userEvent.hover(target, { position: { x: 12, y: before.height - 7 } });
  expect(actions.element().getBoundingClientRect().top).toBeCloseTo(anchor.top, 0);
  expect(paragraph.getBoundingClientRect().height).toBe(before.height);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  for (const rect of range.getClientRects()) expect(rect.right).toBeLessThanOrEqual(anchor.left);
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  message.style.removeProperty("max-width");
  await insertText("Use a named constant");
  await userEvent.keyboard("{Enter}");
  await expect.poll(markers).toHaveLength(2);
  const marker = () => markers().join(" | ") || null;

  const editor = page.getByTestId("composer-editor");
  const send = page.getByRole("button", { name: "Submit message", exact: true });
  await userEvent.click(editor);
  await insertText("Thanks");
  if (import.meta.env.VITE_INLINE_REPLY_SHOTS) {
    // Pictures for review: the questions in place, then the same in dark mode.
    askingMessage?.scrollIntoView({ block: "start" });
    await userEvent.hover(page.getByText("ran the tests").first());
    await page.screenshot({ path: "../../../../tmp/inline-replies/desktop-light.png" });
    document.documentElement.classList.add("dark");
    await page.screenshot({ path: "../../../../tmp/inline-replies/desktop-dark.png" });
    document.documentElement.classList.remove("dark");
  }
  await expect.element(send).toBeEnabled();
  rejectNextSend = true;
  await userEvent.keyboard("{Enter}");

  const expectedText =
    "Thanks\n\n## Reactions\n\n> Answer 1 for inline-replies.\n\n👎 I disagree.\n\n" +
    "> The width is now clamp(next, MIN_WIDTH, MAX_WIDTH), so the layout no longer jumps.\n\n" +
    "Use a named constant";
  await expect.poll(sends, { timeout: 4_000 }).toEqual([
    {
      text: expectedText,
      answers: [
        { questionId: "format", selections: ["JSON"], text: "", skipped: false },
        { questionId: "deadline", selections: [], text: "", skipped: true },
      ],
    },
  ]);
  // Sent: the answers and the reactions leave the thread at once.
  await expect.poll(() => groups().length).toBe(0);
  await expect.poll(marker).toBeNull();

  // The send fails: everything comes back as it was.
  await rejectPendingCommand("Send failed.");
  rejectNextSend = false;
  await expect.element(json).toHaveAttribute("aria-pressed", "true");
  await expect.poll(marker).toContain("Use a named constant");
  await expect.element(editor).toHaveTextContent("Thanks");

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sends().length, { timeout: 4_000 }).toBe(2);
  expect(sends()[1]).toEqual(sends()[0]);
  await expect.poll(() => groups().length).toBe(0);
});

it("shows a provider's own question at the end of the thread, not over it", async () => {
  await page.viewport(1050, 800);
  const thread = threadWithQuestion("inline-native-question", "Which file should change?");
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const question = page.getByText("Which file should change?").first();
  await expect.element(question).toBeVisible();
  const card = question.element().closest("[data-inline-pending-input]");
  expect(card?.closest("[data-inline-reply-slot]")).not.toBeNull();
  expect(card?.closest("[data-chat-composer-form]")).toBeNull();
  expect(document.querySelector("[data-chat-composer-top-drawer]")).toBeNull();
});
