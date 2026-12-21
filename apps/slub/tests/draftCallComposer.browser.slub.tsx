import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ThreadId,
  VoiceTranscriptionDestination,
  WS_METHODS,
  type WorktreeSetupSnapshot,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { chooseAudioDestination } from "../../web/src/speech/voiceConsent";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  acceptPendingLaunch,
  answerRpc,
  dispatchedCommands,
  emitThreadShellUpdate,
  installFakeEnvironment,
  launchedThreads,
  rejectPendingLaunch,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { act, render } from "../../web/test/render";

beforeEach(() => appAtomRegistry.reset());

const audio = vi.hoisted(() => ({
  open: vi.fn<(signal: AbortSignal, frame: (pcm: Float32Array) => void) => Promise<unknown>>(),
  transcribe: vi.fn(),
}));
const decodeDestination = Schema.decodeUnknownSync(VoiceTranscriptionDestination);

vi.mock("../../web/src/env", () => ({ isElectron: true }));
vi.mock("../voiceDecisionClient", () => ({
  decideVoiceTurn: async () => ({ action: "thread", answer: "" }),
}));
vi.mock("../threadVoiceAudio", () => ({ openCallAudio: audio.open }));
vi.mock("../../web/src/state/environments", async (original) => {
  const actual = await original<typeof import("../../web/src/state/environments")>();
  return {
    ...actual,
    useEnvironment(id: Parameters<typeof actual.useEnvironment>[0]) {
      const environment = actual.useEnvironment(id);
      const serverConfig = environment?.serverConfig;
      return serverConfig
        ? {
            ...environment,
            serverConfig: {
              ...serverConfig,
              environment: {
                ...serverConfig.environment,
                capabilities: {
                  ...serverConfig.environment.capabilities,
                  voiceTranscription: true,
                  cloudVoiceTranscription: true,
                },
              },
            },
          }
        : environment;
    },
  };
});
vi.mock("@t3tools/client-runtime/voice-input", async (original) => ({
  ...(await original<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: () => Effect.succeed({ supported: true, state: "ready" }),
  transcribeEnvironmentPcm: audio.transcribe,
}));
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const createdDraftIds: DraftId[] = [];

function createDraft(
  id: string,
  options?: Parameters<
    ReturnType<typeof useComposerDraftStore.getState>["setProjectDraftThreadId"]
  >[2] & {
    readonly prompt?: string;
  },
) {
  const draftId = id as DraftId;
  createdDraftIds.push(draftId);
  const drafts = useComposerDraftStore.getState();
  const { prompt, ...threadOptions } = options ?? {};
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    envMode: "local",
    ...threadOptions,
  });
  if (prompt !== undefined) {
    drafts.setPrompt(draftId, prompt);
  }
  return draftId;
}

function setupVoiceTestEnvironment() {
  audio.open.mockReset();
  audio.transcribe.mockReset();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  audio.open.mockResolvedValue({ decode: vi.fn(), play: vi.fn() });
  audio.transcribe.mockReturnValue(Effect.succeed({ text: "hello from voice" }));
  chooseAudioDestination(
    decodeDestination({
      kind: "cloud",
      provider: "slub",
      environmentId: ENVIRONMENT_ID,
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
}

function messageDispatchCommands() {
  return dispatchedCommands().filter((command) => command.type === "message.dispatch");
}

function threadCreateCommands() {
  return dispatchedCommands().filter((command) => command.type === "thread.create");
}

afterEach(() => {
  const drafts = useComposerDraftStore.getState();
  for (const draftId of createdDraftIds.splice(0)) {
    drafts.clearDraftThread(draftId);
    drafts.clearComposerContent(draftId);
  }
  chooseAudioDestination(null);
  vi.restoreAllMocks();
});

it("promotes a blank New Thread on handset click, transitions to the server route without a synthetic text turn, and runs the live call", async () => {
  setupVoiceTestEnvironment();
  audio.transcribe
    .mockReturnValueOnce(Effect.succeed({ text: "first words" }))
    .mockReturnValue(Effect.succeed({ text: "first spoken turn" }));

  const existing = threadWithHistory("existing-voice-peer", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const draftThreadId = ThreadId.make("thread-voice-blank-new");
  const draftId = createDraft("draft-voice-blank-new", { threadId: draftThreadId });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const editor = page.getByTestId("composer-editor");
  const mic = page.getByRole("button", { name: "Start voice input", exact: true });
  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const yourTurn = page.getByRole("button", { name: "Your Turn", exact: true });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await expect.element(editor).toBeVisible();
  await expect.element(mic).toBeVisible();
  await expect.element(call).toBeVisible();
  expect(document.querySelectorAll('[aria-label="Voice call in this thread"]')).toHaveLength(1);
  expect(call.element().parentElement).toBe(mic.element().parentElement);
  expect(mic.element().nextElementSibling).toBe(call.element());
  expect(call.element().closest("[data-chat-composer-footer]")).not.toBeNull();
  expect(audio.open).not.toHaveBeenCalled();

  if (import.meta.env.VITE_SLUB_CALL_SHOTS)
    await page.screenshot({ path: "../tmp/call-composer/blank.png" });
  await call.click();

  // Pending state during draft promotion: Starting + Hang up, one launch without initialMessage, no audio yet.
  await expect.element(panel.getByText("Starting")).toBeVisible();
  await expect.element(hangUp).toBeVisible();
  expect(call.query()).toBeNull();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));
  const launch = launchedThreads()[0]!;
  expect(launch.projectId).toBe(PROJECT_ID);
  expect(launch.threadId).toBe(draftThreadId);
  expect(launch.initialMessage).toBeUndefined();
  expect(messageDispatchCommands()).toHaveLength(0);
  expect(threadCreateCommands()).toHaveLength(0);
  expect(audio.open).not.toHaveBeenCalled();

  // Server accepts launchThread: route transitions to server thread, then call enters Listening.
  await acceptPendingLaunch();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${draftThreadId}`),
  );
  await expect.element(panel.getByText("Listening")).toBeVisible();
  await expect
    .element(page.getByText("Send a message to start the conversation."))
    .not.toBeInTheDocument();
  if (import.meta.env.VITE_SLUB_CALL_SHOTS)
    await page.screenshot({ path: "../tmp/call-composer/listening.png" });
  await expect.element(yourTurn).toBeDisabled();
  await expect.element(hangUp).toBeVisible();
  expect(audio.open).toHaveBeenCalledTimes(1);
  expect(launchedThreads()).toHaveLength(1);
  expect(messageDispatchCommands()).toHaveLength(0);

  // Speaking sends the turn to the newly created persistent server thread.
  const [signal, frame] = audio.open.mock.calls[0]!;
  const speech = new Float32Array(800).fill(0.05);
  const silence = new Float32Array(800);
  await act(() => {
    for (let i = 0; i < 6; i++) frame(speech);
    for (let i = 0; i < 8; i++) frame(silence);
  });
  await vi.waitFor(() =>
    expect(editor.element().querySelector("[data-call-transcript]")?.textContent).toBe(
      "first words",
    ),
  );
  await act(() => {
    for (let i = 0; i < 5; i++) frame(speech);
    for (let i = 0; i < 25; i++) frame(silence);
  });
  await vi.waitFor(() => expect(messageDispatchCommands()).toHaveLength(1));
  expect(messageDispatchCommands()[0]).toMatchObject({
    threadId: draftThreadId,
    text: "first spoken turn",
    attachments: [],
  });

  // Hanging up restores the handset on the server thread; clicking again reuses that same thread.
  await hangUp.click();
  expect(signal.aborted).toBe(true);
  await expect.element(call).toBeVisible();
  await call.click();
  await expect.element(panel.getByText("Listening")).toBeVisible();
  expect(audio.open).toHaveBeenCalledTimes(2);
  expect(launchedThreads()).toHaveLength(1);
  await hangUp.click();
  await expect.element(call).toBeVisible();
});

it("preserves unsent draft text and draft settings across voice-call promotion without sending the draft text", async () => {
  setupVoiceTestEnvironment();
  audio.transcribe.mockReturnValue(Effect.succeed({ text: "spoken question" }));

  const existing = threadWithHistory("existing-voice-settings", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const draftThreadId = ThreadId.make("thread-voice-unsent-settings");
  const draftId = createDraft("draft-voice-unsent-settings", {
    threadId: draftThreadId,
    runtimeMode: "approval-required",
    interactionMode: "plan",
    prompt: "Keep these unsent notes",
  });
  useComposerDraftStore.getState().setRuntimeMode(draftId, "approval-required");
  useComposerDraftStore.getState().setInteractionMode(draftId, "plan");
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const editor = page.getByTestId("composer-editor");
  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await vi.waitFor(() => expect(editor.element()).toHaveTextContent("Keep these unsent notes"));
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();

  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));
  const launch = launchedThreads()[0]!;
  expect(launch).toMatchObject({
    projectId: PROJECT_ID,
    threadId: draftThreadId,
    runtimeMode: "approval-required",
    interactionMode: "plan",
  });
  expect(launch.initialMessage).toBeUndefined();
  expect(messageDispatchCommands()).toHaveLength(0);

  await acceptPendingLaunch();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${draftThreadId}`),
  );
  await expect.element(panel.getByText("Listening")).toBeVisible();
  expect(editor.element()).toHaveTextContent("Keep these unsent notes");
  expect(messageDispatchCommands()).toHaveLength(0);

  // Spoken turn sends only spoken text and keeps the unsent draft text intact.
  const [, frame] = audio.open.mock.calls[0]!;
  const speech = new Float32Array(800).fill(0.05);
  const silence = new Float32Array(800);
  await act(() => {
    for (let i = 0; i < 6; i++) frame(speech);
    for (let i = 0; i < 25; i++) frame(silence);
  });
  await vi.waitFor(() => expect(messageDispatchCommands()).toHaveLength(1));
  expect(messageDispatchCommands()[0]).toMatchObject({
    threadId: draftThreadId,
    text: "spoken question",
  });
  await vi.waitFor(() =>
    expect(editor.element().querySelector("[data-call-transcript]")).toBeNull(),
  );
  expect(editor.element()).toHaveTextContent("Keep these unsent notes");

  await hangUp.click();
  await expect.element(call).toBeVisible();
});

it("prevents duplicate thread creation on rapid double click of the draft handset", async () => {
  setupVoiceTestEnvironment();

  const existing = threadWithHistory("existing-voice-double", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const draftThreadId = ThreadId.make("thread-voice-double-click");
  const draftId = createDraft("draft-voice-double-click", {
    threadId: draftThreadId,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });
  await expect.element(call).toBeVisible();

  // Fire two clicks synchronously before React swaps the button to the Starting state.
  const button = call.element() as HTMLButtonElement;
  await act(() => {
    button.click();
    button.click();
  });

  await expect.element(panel.getByText("Starting")).toBeVisible();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));
  expect(launchedThreads()).toHaveLength(1);
  expect(audio.open).not.toHaveBeenCalled();

  await acceptPendingLaunch();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${draftThreadId}`),
  );
  await expect.element(panel.getByText("Listening")).toBeVisible();
  expect(launchedThreads()).toHaveLength(1);
  expect(audio.open).toHaveBeenCalledTimes(1);
  expect(messageDispatchCommands()).toHaveLength(0);

  await hangUp.click();
});

it("cancels pending promotion on Hang up and blocks late navigation or call start after navigating away", async () => {
  setupVoiceTestEnvironment();

  const existing = threadWithHistory("existing-voice-nav", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const draftA = createDraft("draft-voice-cancel-hangup", {
    threadId: ThreadId.make("thread-voice-cancel-hangup"),
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();

  // Part 1: Hang up while launchThread is still pending prevents audio/call start and route jump on late resolve.
  await router.navigate({ to: "/draft/$draftId", params: { draftId: draftA } });
  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await expect.element(call).toBeVisible();
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));

  await hangUp.click();
  await expect.element(call).toBeVisible();
  expect(panel.query()).toBeNull();
  expect(router.state.location.pathname).toBe(`/draft/${draftA}`);

  await acceptPendingLaunch();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(audio.open).not.toHaveBeenCalled();
  expect(panel.query()).toBeNull();
  expect(router.state.location.pathname).toBe(`/draft/${draftA}`);

  // Part 2: Navigating away while promotion is pending prevents late navigation hijack and call start.
  const draftB = createDraft("draft-voice-cancel-nav", {
    threadId: ThreadId.make("thread-voice-cancel-nav"),
  });
  await router.navigate({ to: "/draft/$draftId", params: { draftId: draftB } });
  await expect.element(call).toBeVisible();
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(2));

  await router.navigate({ href: `/${ENVIRONMENT_ID}/${existing.id}` });
  await expect
    .element(page.getByRole("textbox", { name: `Message ${existing.title}` }))
    .toBeVisible();

  await acceptPendingLaunch();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${existing.id}`);
  expect(audio.open).not.toHaveBeenCalled();
  expect(panel.query()).toBeNull();
  expect(messageDispatchCommands()).toHaveLength(0);
});

it("reports promotion failure without opening audio and succeeds cleanly on retry", async () => {
  setupVoiceTestEnvironment();

  const existing = threadWithHistory("existing-voice-retry", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const draftThreadId = ThreadId.make("thread-voice-retry");
  const draftId = createDraft("draft-voice-retry", {
    threadId: draftThreadId,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await expect.element(call).toBeVisible();
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));

  await rejectPendingLaunch("Thread creation temporarily failed");
  await expect.element(panel.getByRole("alert")).toBeVisible();
  expect(router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(audio.open).not.toHaveBeenCalled();
  expect(messageDispatchCommands()).toHaveLength(0);
  await expect.element(call).toBeVisible();

  // Retry succeeds, transitions to the server thread, and enters Listening.
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();
  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(2));

  await acceptPendingLaunch();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${draftThreadId}`),
  );
  await expect.element(panel.getByText("Listening")).toBeVisible();
  await expect.element(hangUp).toBeVisible();
  expect(audio.open).toHaveBeenCalledTimes(1);
  expect(messageDispatchCommands()).toHaveLength(0);

  await hangUp.click();
  await expect.element(call).toBeVisible();
});

it("starts an existing server thread voice call directly without launching a new thread", async () => {
  setupVoiceTestEnvironment();
  audio.transcribe.mockReturnValue(Effect.succeed({ text: "check existing thread" }));

  const existing = threadWithHistory("existing-voice-direct", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await expect.element(call).toBeVisible();
  expect(document.querySelectorAll('[aria-label="Voice call in this thread"]')).toHaveLength(1);
  await call.click();

  await expect.element(panel.getByText("Listening")).toBeVisible();
  expect(launchedThreads()).toHaveLength(0);
  expect(threadCreateCommands()).toHaveLength(0);
  expect(audio.open).toHaveBeenCalledTimes(1);
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${existing.id}`);

  const [signal, frame] = audio.open.mock.calls[0]!;
  const speech = new Float32Array(800).fill(0.05);
  const silence = new Float32Array(800);
  await act(() => {
    for (let i = 0; i < 6; i++) frame(speech);
    for (let i = 0; i < 25; i++) frame(silence);
  });
  await vi.waitFor(() => expect(messageDispatchCommands()).toHaveLength(1));
  expect(messageDispatchCommands()[0]).toMatchObject({
    threadId: existing.id,
    text: "check existing thread",
  });

  await hangUp.click();
  expect(signal.aborted).toBe(true);
  await expect.element(call).toBeVisible();
});

it("promotes a worktree New Thread via launchThread workspaceStrategy and waits for worktree readiness before opening audio", async () => {
  setupVoiceTestEnvironment();

  const existing = threadWithHistory("existing-voice-worktree", 1);
  using _environment = installFakeEnvironment([existing], {
    acceptCommands: true,
    holdLaunch: () => true,
  });
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const setupQueue = Effect.runSync(Queue.unbounded<WorktreeSetupSnapshot>());
  using _worktreeSetup = answerRpc(WS_METHODS.subscribeWorktreeSetup, () =>
    Stream.fromQueue(setupQueue),
  );

  const draftThreadId = ThreadId.make("thread-voice-worktree");
  const draftId = createDraft("draft-voice-worktree", {
    threadId: draftThreadId,
    envMode: "worktree",
    branch: "main",
    worktreePath: null,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${existing.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${existing.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
  const panel = page.getByRole("group", { name: "Thread voice call" });
  const hangUp = page.getByRole("button", { name: "Hang up", exact: true });

  await expect.element(call).toBeVisible();
  await call.click();
  await expect.element(panel.getByText("Starting")).toBeVisible();

  await vi.waitFor(() => expect(launchedThreads()).toHaveLength(1));
  expect(launchedThreads()[0]).toMatchObject({
    projectId: PROJECT_ID,
    threadId: draftThreadId,
    workspaceStrategy: { type: "worktree", baseRef: "main" },
  });
  expect(launchedThreads()[0]!.initialMessage).toBeUndefined();
  expect(messageDispatchCommands()).toHaveLength(0);

  // Launch returns before worktree setup completes: stay on draft and hold audio until setup finishes.
  await acceptPendingLaunch();
  await Effect.runPromise(
    Queue.offer(setupQueue, {
      threadId: draftThreadId,
      phase: "running",
      startedAt: "2026-03-17T19:12:28.000Z",
      endedAt: null,
      branch: "main",
      baseRef: "main",
      worktreePath: null,
      setupScript: null,
      stages: [],
      error: null,
      sequence: 1,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(audio.open).not.toHaveBeenCalled();
  await expect.element(panel.getByText("Starting")).toBeVisible();

  // Setup done alone without a bound shell worktreePath still waits before opening the server route.
  await Effect.runPromise(
    Queue.offer(setupQueue, {
      threadId: draftThreadId,
      phase: "done",
      startedAt: "2026-03-17T19:12:28.000Z",
      endedAt: "2026-03-17T19:12:30.000Z",
      branch: "main",
      baseRef: "main",
      worktreePath: "/workspace/render/.worktrees/voice-wt",
      setupScript: null,
      stages: [],
      error: null,
      sequence: 2,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(audio.open).not.toHaveBeenCalled();

  // Once the server binds worktreePath on the thread shell, route transitions and enters Listening.
  await emitThreadShellUpdate(draftThreadId, {
    worktreePath: "/workspace/render/.worktrees/voice-wt",
  });
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${draftThreadId}`),
  );
  await expect.element(panel.getByText("Listening")).toBeVisible();
  expect(audio.open).toHaveBeenCalledTimes(1);
  expect(launchedThreads()).toHaveLength(1);
  expect(messageDispatchCommands()).toHaveLength(0);

  await hangUp.click();
  await expect.element(call).toBeVisible();
});
