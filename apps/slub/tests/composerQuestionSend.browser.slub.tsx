import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  WS_METHODS,
  type ThreadQuestion,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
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

async function openThreadWithQuestion(
  name: string,
  running = false,
  check: { readonly verdicts: ReadonlyArray<unknown>; readonly failure?: string } = UNCHECKED,
) {
  const checkInputs: unknown[] = [];
  const checkRpc = answerRpc(QUESTION_CHECK_METHOD, (input) => {
    checkInputs.push(input);
    return Effect.succeed(check);
  });
  const base = threadWithHistory(name, 1);
  const thread = running
    ? {
        ...base,
        runs: base.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
      }
    : base;
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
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
    activeProviderThreadId: null,
    openQuestions: [QUESTION],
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
  await expect.element(page.getByText("Which format?")).toBeVisible();
  const rpcs = {
    [Symbol.dispose]: () => {
      shellRpc[Symbol.dispose]();
      checkRpc[Symbol.dispose]();
    },
  };
  return { app, environment, shellRpc: rpcs, checkInputs };
}

const sentMessages = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");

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

it("a second Enter sends the typed message and skips the open question", async () => {
  const { app, environment, shellRpc } = await openThreadWithQuestion("question-send");
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Use whatever fits{Enter}");
  await expect.element(page.getByText("1 question unanswered")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("Use whatever fits"),
    context: { questionAnswers: [{ questionId: "format", skipped: true }] },
  });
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
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await userEvent.click(page.getByRole("button", { name: "Submit message" }));
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
});

it("sends straight away, with no hold, when the typed message already answers the question", async () => {
  const { app, environment, shellRpc, checkInputs } = await openThreadWithQuestion(
    "question-send",
    false,
    { verdicts: [{ questionId: "format", verdict: "answered" }] },
  );
  await using _app = app;
  using _environment = environment;
  using _shellRpc = shellRpc;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("CSV is fine{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    text: expect.stringContaining("CSV is fine"),
    context: {
      questionAnswers: [
        { questionId: "format", text: "Answered in my message above.", skipped: false },
      ],
    },
  });
  expect(checkInputs).toHaveLength(1);
  expect(checkInputs[0]).toMatchObject({ draft: "CSV is fine", questions: [{ id: "format" }] });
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
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(checkInputs).toHaveLength(1);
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
