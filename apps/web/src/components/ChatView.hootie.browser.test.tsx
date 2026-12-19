import { createMemoryHistory } from "@tanstack/react-router";
import { MessageId, ThreadId } from "@t3tools/contracts";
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

const openThread = async (
  threadId: ThreadId,
  fixtures: Parameters<typeof installFakeEnvironment>[0],
  pilotThreadIds: ReadonlyArray<ThreadId>,
  dedicatedThreadId?: ThreadId,
) => {
  await page.viewport(1050, 800);
  const environment = installFakeEnvironment(fixtures, {
    acceptCommands: true,
    ...(dedicatedThreadId === undefined ? {} : { providers: [] }),
    serverSettings: {
      hootiePilot: { threadIds: pilotThreadIds, clientSessionIds: ["session:hootie"] },
      ...(dedicatedThreadId === undefined
        ? {}
        : {
            hootieConversation: { threadId: dedicatedThreadId, clientSessionId: "session:hootie" },
          }),
    },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${threadId}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      style.remove();
      environment[Symbol.dispose]();
    },
  };
};

type Sent =
  | { readonly type: "message.dispatch"; readonly text: string }
  | { readonly type: "thread.hootie.ask"; readonly text: string; readonly threadId: string };

const sent = (): ReadonlyArray<Sent> =>
  dispatchedCommands().flatMap((command): ReadonlyArray<Sent> =>
    command.type === "message.dispatch"
      ? [{ type: command.type, text: command.text }]
      : command.type === "thread.hootie.ask"
        ? [{ type: command.type, text: command.text, threadId: command.threadId }]
        : [],
  );

it("sends an @Hootie message in a pilot thread to Hootie, not to the thread's agent", async () => {
  const thread = threadWithHistory("hootie-pilot", 1);
  await using _app = await openThread(thread.id, [thread], [thread.id]);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  await insertText("@Hootie reply with one random word");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(sent, { timeout: 4_000 })
    .toEqual([
      { type: "thread.hootie.ask", text: "reply with one random word", threadId: thread.id },
    ]);
  await expect.element(editor).toHaveTextContent("");

  // A plain message in the same thread still goes to the agent.
  await userEvent.click(editor);
  await insertText("Carry on");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => sent().filter((entry) => entry.type === "message.dispatch"), { timeout: 4_000 })
    .toEqual([{ type: "message.dispatch", text: "Carry on" }]);
});

it("leaves @Hootie to the agent in a thread outside the pilot", async () => {
  const thread = threadWithHistory("hootie-not-pilot", 1);
  await using _app = await openThread(thread.id, [thread], [ThreadId.make("thread:elsewhere")]);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  await insertText("@Hootie hello");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(sent, { timeout: 4_000 })
    .toEqual([{ type: "message.dispatch", text: "@Hootie hello" }]);
});

it("shows each ask with Hootie's answer, or that it waits, at the end of the thread", async () => {
  const base = threadWithHistory("hootie-exchanges", 1);
  // Far ahead, so the waiting ask has not lapsed when the test runs.
  const now = "2099-01-01T00:00:00.000Z";
  const thread = {
    ...base,
    hootie: {
      exchanges: [
        {
          id: MessageId.make("ask:answered"),
          text: "reply with one random word",
          askedAt: now,
          answer: { text: "**Plum.**", answeredAt: now },
        },
        { id: MessageId.make("ask:waiting"), text: "and another?", askedAt: now },
      ],
    },
  };
  await using _app = await openThread(thread.id, [thread], [thread.id]);
  const answered = page.getByText("reply with one random word");
  await expect.element(answered).toBeVisible();
  await expect.element(page.getByText("Plum.")).toBeVisible();
  await expect.element(page.getByText("Waiting for Hootie…")).toBeVisible();
  const list = page.getByRole("list", { name: "Messages with Hootie" });
  await expect.element(list).toBeVisible();
  if (import.meta.env.VITE_HOOTIE_SHOTS) {
    await page.screenshot({ path: "../../../../tmp/native-hootie/exchanges-light.png" });
    document.documentElement.classList.add("dark");
    await page.screenshot({ path: "../../../../tmp/native-hootie/exchanges-dark.png" });
    document.documentElement.classList.remove("dark");
  }
});

it("uses ordinary Enter in the dedicated conversation and keeps old unanswered asks visible", async () => {
  const base = threadWithHistory("hootie-conversation", 0);
  const thread = {
    ...base,
    hootie: {
      conversation: true as const,
      exchanges: [
        {
          id: MessageId.make("old:answered"),
          text: "Earlier message",
          askedAt: "2026-01-01T00:00:00.000Z",
          answer: { text: "**Earlier Hootie reply**", answeredAt: "2026-01-01T00:00:01.000Z" },
        },
        {
          id: MessageId.make("old:waiting"),
          text: "Earlier unanswered message",
          askedAt: "2026-01-01T00:00:02.000Z",
        },
      ],
    },
  };
  await using _app = await openThread(thread.id, [thread], [], thread.id);
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText("Earlier Hootie reply")).toBeVisible();
  await expect.element(page.getByText("Saved. Waiting for Hootie…")).toBeVisible();
  await expect.element(page.getByText("Hootie", { exact: true }).last()).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Permissions:", exact: false }))
    .not.toBeInTheDocument();
  for (const text of ["First ordinary send", "Second ordinary send"]) {
    await userEvent.click(editor);
    await insertText(text);
    await expect.element(editor).toHaveTextContent(text);
    const send = page.getByRole("button", { name: "Send to Hootie", exact: true });
    await expect.element(send).toBeEnabled();
    await expect
      .element(page.getByRole("button", { name: "Settle and save this as a note" }))
      .not.toBeInTheDocument();
    if (text === "First ordinary send") {
      await userEvent.keyboard("{Enter}");
    } else {
      await userEvent.click(send);
    }
    await expect
      .poll(() => sent().at(-1), { timeout: 4_000 })
      .toEqual({
        type: "thread.hootie.ask",
        text,
        threadId: thread.id,
      });
    await expect.element(editor).not.toHaveTextContent(text);
  }
  expect(sent()).toEqual([
    { type: "thread.hootie.ask", text: "First ordinary send", threadId: thread.id },
    { type: "thread.hootie.ask", text: "Second ordinary send", threadId: thread.id },
  ]);
});
