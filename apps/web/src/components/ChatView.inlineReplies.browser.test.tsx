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

it("answers questions and reacts inside the agent's message, then sends it all at once", async () => {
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
  const questions = page.getByRole("group", { name: "Questions for you" });
  // The questions sit inside the first agent message (the run that asked), not the composer.
  await expect.element(questions).toBeVisible();
  const askingMessage = document
    .querySelector("[data-inline-questions]")
    ?.closest("[data-message-role]");
  expect(askingMessage?.textContent).toContain("Answer 0 for inline-replies.");
  expect(askingMessage?.textContent).not.toContain("Answer 1 for inline-replies.");
  expect(document.querySelector("[data-chat-composer-form] fieldset")).toBeNull();

  await userEvent.click(questions.getByRole("button", { name: "JSON" }));
  await userEvent.click(questions.getByRole("button", { name: "Skip" }).last());

  // React to a paragraph of the newer agent message.
  const paragraph = page.getByText("Answer 1 for inline-replies.", { exact: true });
  await userEvent.hover(paragraph);
  await userEvent.click(page.getByRole("button", { name: "Agree" }));
  const marker = () => document.querySelector("[data-paragraph-reaction]")?.textContent ?? null;
  await expect.poll(marker).toContain("👍");

  const editor = page.getByTestId("composer-editor");
  const send = page.getByRole("button", { name: "Submit message", exact: true });
  await userEvent.click(editor);
  await insertText("Thanks");
  if (import.meta.env.VITE_INLINE_REPLY_SHOTS) {
    // Pictures for review: the questions in place, then the same in dark mode.
    askingMessage?.scrollIntoView({ block: "start" });
    await page.screenshot({ path: "../../../../tmp/inline-replies/desktop-light.png" });
    document.documentElement.classList.add("dark");
    await page.screenshot({ path: "../../../../tmp/inline-replies/desktop-dark.png" });
    document.documentElement.classList.remove("dark");
  }
  await expect.element(send).toBeEnabled();
  rejectNextSend = true;
  await userEvent.keyboard("{Enter}");

  const expectedText = "Thanks\n\n## Reactions\n\n> Answer 1 for inline-replies.\n\n👍";
  await expect.poll(sends, { timeout: 4_000 }).toEqual([
    {
      text: expectedText,
      answers: [
        { questionId: "format", selections: ["JSON"], text: "", skipped: false },
        { questionId: "deadline", selections: [], text: "", skipped: true },
      ],
    },
  ]);
  // Sent: the answers and the reaction leave the thread at once.
  await expect.element(questions).not.toBeInTheDocument();
  await expect.poll(marker).toBeNull();

  // The send fails: everything comes back as it was.
  await rejectPendingCommand("Send failed.");
  rejectNextSend = false;
  await expect.element(questions).toBeVisible();
  await expect
    .element(questions.getByRole("button", { name: "JSON" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.poll(marker).toContain("👍");
  await expect.element(editor).toHaveTextContent("Thanks");

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sends().length, { timeout: 4_000 }).toBe(2);
  expect(sends()[1]).toEqual(sends()[0]);
  await expect.element(questions).not.toBeInTheDocument();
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
