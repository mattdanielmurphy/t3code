import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  ProviderDriverKind,
  ProviderThreadId,
  type OrchestrationV2ProviderThread,
  WS_METHODS,
  type ThreadQuestion,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import appCss from "../../web/src/index.css?inline";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  PROJECT_ID,
  dispatchedCommands,
  answerRpc,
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

// Added to WS_METHODS by the overlay at build time; the unmodified source lacks it.
const QUESTION_CHECK_METHOD = (
  WS_METHODS as unknown as { readonly serverSlubQuestionCheck: string }
).serverSlubQuestionCheck;

const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");

const QUESTION: ThreadQuestion = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON" }, { label: "CSV" }],
};

// The composer reads open questions from the shell, which the fake builds without them, so this
// test serves its own shell snapshot.
const UNCHECKED = {
  verdicts: [{ questionId: "format", verdict: "unanswered" }],
  failure: "no key",
} as const;

// Every test serves a new shell for the same environment id.
beforeEach(() => appAtomRegistry.reset());

async function openThreadWithQuestion(
  name: string,
  running = false,
  check: { readonly verdicts: ReadonlyArray<unknown>; readonly failure?: string } = UNCHECKED,
  questions: readonly ThreadQuestion[] = [QUESTION],
  limited = false,
) {
  const checkInputs: unknown[] = [];
  const checkRpc = answerRpc(QUESTION_CHECK_METHOD, (input) => {
    checkInputs.push(input);
    return Effect.succeed(check);
  });
  const base = threadWithHistory(
    name,
    1,
    limited
      ? {
          instanceId: ProviderInstanceId.make(CLAUDE_PROVIDER.instanceId),
          model: CLAUDE_PROVIDER.models[0]!.slug,
        }
      : undefined,
  );
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("session-" + name),
    driver: ProviderDriverKind.make(CLAUDE_PROVIDER.driver),
    providerInstanceId: ProviderInstanceId.make(CLAUDE_PROVIDER.instanceId),
    providerSessionId: null,
    appThreadId: base.id,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    nativeMetadata: null,
    goal: null,
    createdAt: AT,
    updatedAt: AT,
  };
  const thread = limited
    ? { ...base, providerThreads: [providerThread] }
    : running
      ? {
          ...base,
          runs: base.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
        }
      : base;
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    ...(limited
      ? {
          providers: [
            {
              ...CLAUDE_PROVIDER,
              displayName: "Claude",
              usageLimits: {
                checkedAt: new Date().toISOString(),
                windows: [
                  {
                    id: "seven_day",
                    kind: "weekly",
                    label: "Weekly",
                    usedPercent: 100,
                    windowDurationMins: 10080,
                    resetsAt: new Date(Date.now() + 86_400_000).toISOString(),
                  },
                ],
              },
            },
            { ...CODEX_PROVIDER, displayName: "Slub Business" },
          ],
        }
      : {}),
  });
  const model = thread.modelSelection ?? {
    instanceId: ProviderInstanceId.make("codex"),
    model: "",
  };
  const latest = thread.runs.at(-1);
  const shell = {
    id: thread.id,
    projectId: PROJECT_ID,
    title: thread.title,
    providerInstanceId: model.instanceId,
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: thread.providerThreads?.[0]?.id ?? null,
    openQuestions: questions,
    lineage: { rootThreadId: thread.id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: latest?.id ?? null,
    activeRunId: running ? (latest?.id ?? null) : null,
    status: running ? "running" : "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    hasActionableProposedPlan: false,
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: AT,
    deletedAt: null,
  };
  const shellRpc = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeShell, () =>
    Stream.concat(
      Stream.make(
        {
          kind: "snapshot",
          snapshot: {
            schemaVersion: 1,
            snapshotSequence: 1,
            projects: [
              {
                id: PROJECT_ID,
                title: "render",
                workspaceRoot: "/workspace/render",
                repositoryIdentity: null,
                defaultModelSelection: null,
                scripts: [],
                createdAt: "2026-03-17T19:12:28.000Z",
                updatedAt: "2026-03-17T19:12:28.000Z",
              },
            ],
            threads: [shell],
            archivedThreads: [],
          },
        },
        { kind: "synchronized" },
      ),
      Stream.never,
    ),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  const rpcs = {
    [Symbol.dispose]: () => {
      shellRpc[Symbol.dispose]();
      checkRpc[Symbol.dispose]();
    },
  };
  try {
    const question = questions[0];
    if (!question) {
      await expect.element(page.getByTestId("composer-editor")).toBeInTheDocument();
      return { app, environment, shellRpc: rpcs, checkInputs };
    }
    await expect
      .element(
        app.getByRole("group", {
          name: question.required ? `${question.text} Required` : question.text,
        }),
      )
      .toBeVisible();
  } catch (error) {
    await app[Symbol.asyncDispose]();
    rpcs[Symbol.dispose]();
    environment[Symbol.dispose]();
    throw error;
  }
  return { app, environment, shellRpc: rpcs, checkInputs };
}

const sentMessages = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");

const waitForConfirmation = () => new Promise((resolve) => setTimeout(resolve, 1100));

it("falls back on a typed message without sending to the full provider", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion(
    "limited-typed",
    false,
    UNCHECKED,
    [],
    true,
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Keep the existing summary.{Enter}");
  await expect.element(page.getByText(/Falling back to Slub Business/)).toBeVisible();
  expect(sentMessages()).toHaveLength(0);
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 5000 });
  expect(sentMessages()[0]).toMatchObject({
    text: "Keep the existing summary.",
    modelSelection: { instanceId: CODEX_PROVIDER.instanceId },
  });
}, 15_000);

it.each(["automatic", "choose", "wait", "cancel"])(
  "holds an answer-only send before dispatch: %s",
  async (action) => {
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    await page.viewport(action === "choose" ? 390 : 1280, 850);
    const { app, environment, shellRpc } = await openThreadWithQuestion(
      "limited-" + action,
      false,
      UNCHECKED,
      [
        {
          id: "build",
          text: "Build them now?",
          options: [{ label: "Build now" }, { label: "Later" }],
        },
      ],
      true,
    );
    await using _app = app;
    using _environment = environment;
    using _shellRpc = shellRpc;
    await page.getByRole("button", { name: "Build now", exact: true }).click();
    await page.getByRole("button", { name: "Send Build now", exact: true }).click();
    await expect.element(page.getByText(/Falling back to Slub Business/)).toBeVisible();
    expect(sentMessages()).toHaveLength(0);
    if (action === "choose") {
      await page.getByRole("button", { name: "Choose model" }).click();
      await new Promise((resolve) => setTimeout(resolve, 3100));
      expect(sentMessages()).toHaveLength(0);
      await page
        .getByRole("button", { name: "Slub Business · " + CODEX_PROVIDER.models[0]!.name })
        .click();
    } else if (action === "wait") {
      await page.getByRole("button", { name: "Wait for Claude" }).click();
    } else if (action === "cancel") {
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect
        .element(page.getByRole("button", { name: "Build now", exact: true }))
        .toHaveAttribute("aria-pressed", "true");
      expect(sentMessages()).toHaveLength(0);
      return;
    }
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 5000 });
    const provider = action === "wait" ? CLAUDE_PROVIDER : CODEX_PROVIDER;
    expect(sentMessages()[0]).toMatchObject({
      modelSelection: {
        instanceId: provider.instanceId,
        model: provider.models[action === "automatic" ? 1 : 0]!.slug,
      },
      context: {
        questionAnswers: [{ questionId: "build", selections: ["Build now"], skipped: false }],
      },
    });
  },
  15_000,
);

it("reveals the send arrow on hover and immediately sends a selected option", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await page.viewport(1280, 900);
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion("option-arrow");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;

  const option = page.getByRole("button", { name: "JSON", exact: true });
  const arrow = page.getByRole("button", { name: "Send JSON", exact: true });
  const icon = arrow.element().querySelector("svg")!;
  expect(getComputedStyle(icon).opacity).toBe("0");
  const optionBounds = option.element().getBoundingClientRect();
  expect(arrow.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(optionBounds.right);

  await userEvent.hover(option);
  expect(getComputedStyle(icon).opacity).toBe("1");
  expect(option.element().getBoundingClientRect().toJSON()).toEqual(optionBounds.toJSON());
  await option.click();
  await expect.element(option).toHaveAttribute("aria-pressed", "true");
  expect(sentMessages()).toHaveLength(0);

  await arrow.click();
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "format", selections: ["JSON"], skipped: false }] },
  });
  expect(checkInputs).toHaveLength(0);
});

it("adds the clicked option to a multi-select answer and leaves unanswered optional questions open", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion(
    "option-arrow-multi",
    false,
    UNCHECKED,
    [
      { ...QUESTION, multiSelect: true },
      { id: "details", text: "Anything else?" },
    ],
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;

  await userEvent.click(page.getByRole("button", { name: "JSON", exact: true }));
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use both for the export.");
  const arrow = page.getByRole("button", { name: "Send CSV", exact: true });
  (arrow.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("Use both for the export."),
    context: {
      questionAnswers: [{ questionId: "format", selections: ["JSON", "CSV"], skipped: false }],
    },
  });
});

it("keeps the clicked answer selected when another required question still needs an answer", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "option-arrow-required",
    false,
    UNCHECKED,
    [QUESTION, { id: "details", text: "Anything else?", required: true }],
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;

  await userEvent.click(page.getByRole("button", { name: "Send JSON", exact: true }));
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "JSON", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  expect(sentMessages()).toHaveLength(0);
  expect(checkInputs).toHaveLength(0);
});

it("keeps the submit button visible while typing an answer in the reply form", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await page.viewport(1280, 900);
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-form");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  const answer = page.getByRole("textbox", { name: "Other answer for: Which format?" });
  const submit = page.getByRole("button", { name: "Submit message" });
  await expect.element(submit).toBeVisible();
  await userEvent.click(answer);
  await userEvent.keyboard("Plain text");
  await expect.element(answer).toHaveFocus();
  await expect.element(submit).toBeVisible();
  await userEvent.click(submit);
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "format", text: "Plain text", skipped: false }] },
  });
});

it("Send anyway sends the typed message and skips the open question", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Send anyway" }));
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("Use whatever fits"),
    context: { questionAnswers: [{ questionId: "format", skipped: true }] },
  });
  expect(page.getByTestId("composer-editor").element().textContent).not.toContain(
    "Use whatever fits",
  );
});

it("a second Enter sends the typed message as the answer to an optional question", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await waitForConfirmation();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("Use whatever fits"),
    context: {
      questionAnswers: [
        { questionId: "format", text: "Answered in my message above.", skipped: false },
      ],
    },
  });
});

it.each(["button", "Enter"] as const)(
  "sends a free-text answer to a required question after the checker disagrees (%s)",
  async (method) => {
    const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
      `required-question-${method}`,
      false,
      { verdicts: [{ questionId: "format", verdict: "unanswered" }] },
      [{ ...QUESTION, required: true }],
    );
    await using _app = app;
    using _environment = environment;
    using _shellRpc = shellRpc;

    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("Use whatever fits{Enter}");
    await expect.element(page.getByText("1 question unanswered")).toBeVisible();
    expect(sentMessages()).toHaveLength(0);
    await expect
      .element(page.getByRole("button", { name: "Skip", exact: true }))
      .not.toBeInTheDocument();
    if (method === "button") {
      await userEvent.click(page.getByRole("button", { name: "I answered the question" }));
    } else {
      await userEvent.keyboard("{Enter}");
      expect(sentMessages()).toHaveLength(0);
      await waitForConfirmation();
      expect(sentMessages()).toHaveLength(0);
      await userEvent.keyboard("{Enter}");
    }
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
    expect(sentMessages()[0]).toMatchObject({
      text: expect.stringContaining("Use whatever fits"),
      context: {
        questionAnswers: [
          {
            questionId: "format",
            selections: [],
            text: "Answered in my message above.",
            skipped: false,
          },
        ],
      },
    });
    expect(checkInputs).toHaveLength(1);
  },
);

it("requires a reply before a required question can be answered from the message", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "required-question-empty",
    false,
    UNCHECKED,
    [{ ...QUESTION, required: true }],
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;

  await userEvent.click(page.getByRole("button", { name: "Submit message" }));
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "I answered the question" }))
    .not.toBeInTheDocument();
  await waitForConfirmation();
  await userEvent.click(page.getByRole("button", { name: "Submit message" }));
  expect(sentMessages()).toHaveLength(0);
  expect(checkInputs).toHaveLength(0);
});

it("Send anyway sends while the agent is still running", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send", true);
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Send anyway" }));
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "format", skipped: true }] },
  });
});

it("a second Enter sends while the agent is still running", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send", true);
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await waitForConfirmation();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
});

it("pressing the Send button, then Send anyway, sends after a pause", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits");
  await userEvent.click(page.getByRole("button", { name: "Submit message" }));
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await waitForConfirmation();
  await userEvent.click(page.getByRole("button", { name: "Submit message" }));
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
});

it("sends straight away when the checker recognizes a rejection of the proposed option", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "required-question-answered",
    false,
    { verdicts: [{ questionId: "format", verdict: "answered" }] },
    [{ id: "format", text: "Should I use the paid converter?", required: true }],
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Find a free converter{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("Find a free converter"),
    context: {
      questionAnswers: [
        { questionId: "format", text: "Answered in my message above.", skipped: false },
      ],
    },
  });
  expect(checkInputs).toHaveLength(1);
  expect(checkInputs[0]).toMatchObject({
    draft: "Find a free converter",
    questions: [{ id: "format", required: true }],
  });
  await expect.element(page.getByText("1 question unanswered")).not.toBeInTheDocument();
});

it("skips an optional question the message made moot", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send", false, {
    verdicts: [{ questionId: "format", verdict: "moot" }],
  });
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Forget the export, fix the login bug instead{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "format", skipped: true }] },
  });
});

it("still holds when the check says the question is unanswered", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "question-send",
    false,
    { verdicts: [{ questionId: "format", verdict: "unanswered" }] },
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Thanks, looks good{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  expect(sentMessages()).toHaveLength(0);
  expect(checkInputs).toHaveLength(1);
  await waitForConfirmation();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(checkInputs).toHaveLength(1);
});

it("checks an edited reply again after the earlier confirmation pause", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "required-question-edited",
    false,
    UNCHECKED,
    [{ ...QUESTION, required: true }],
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Thanks{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await waitForConfirmation();

  await userEvent.keyboard(", I will use PDF{Enter}");
  await vi.waitFor(() => expect(checkInputs).toHaveLength(2));
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  expect(sentMessages()).toHaveLength(0);
  expect(checkInputs[1]).toMatchObject({ draft: "Thanks, I will use PDF" });
});

it("shows Checking your answer on the Send button while the check runs", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  using _slow = answerRpc(QUESTION_CHECK_METHOD, () =>
    Effect.sleep(1200).pipe(Effect.as(UNCHECKED)),
  );
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Thanks, looks good{Enter}");
  await expect.element(page.getByRole("button", { name: "Checking your answer…" })).toBeVisible();
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  expect(sentMessages()).toHaveLength(0);
});

// Settle is never disabled (Matt, 2026-12-17: "This button should never be disabled"). Typed text
// becomes the Settlement note and the open question stays unanswered on the thread.
const settleWithNote = () => page.getByRole("button", { name: "Settle and save this as a note" });

it("settles with the typed text as the note while a question is open", async () => {
  const { app, environment, shellRpc, checkInputs } =
    await openThreadWithQuestion("settle-open-question");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Don't care about the folders");
  await expect.element(settleWithNote()).toBeVisible();
  await expect.element(settleWithNote()).not.toHaveAttribute("aria-disabled");
  await settleWithNote().click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "thread.settle",
        settlement: expect.objectContaining({ note: "Don't care about the folders" }),
      }),
    ),
  );
  expect(sentMessages()).toHaveLength(0);
  expect(checkInputs).toHaveLength(0);
});

it("keeps Settle clickable while the agent is still running", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("settle-running", true);
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Done with this");
  await expect.element(settleWithNote()).toBeVisible();
  await expect.element(settleWithNote()).not.toHaveAttribute("aria-disabled");
});

it("offers Settle below the reply while reply-box questions are open", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("settle-offer-question");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await page.getByText("Settle thread", { exact: true }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(expect.objectContaining({ type: "thread.settle" })),
  );
  expect(sentMessages()).toHaveLength(0);
});
