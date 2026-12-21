import {
  CommandId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadLaunchResult,
  type ScopedThreadRef,
  type WorktreeSetupSnapshot,
} from "@t3tools/contracts";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { createModelSelection } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { NO_PROVIDER_MODEL_SELECTION } from "../../providerInstances";
import {
  createDraftVoicePromotionController,
  evaluateWorktreePreparationState,
  planDraftVoiceWorkspaceStrategy,
  resolveVoicePromotionModelSelection,
  type DraftVoicePromotionDeps,
  type DraftVoicePromotionInput,
  type WorktreePreparationWaitOutcome,
} from "./draftVoicePromotion";

const ENV_ID = EnvironmentId.make("env:mac");
const PROJECT_ID = ProjectId.make("project:t3code");
const THREAD_ID = ThreadId.make("thread:draft-voice-1");
const DRAFT_ID = DraftId.make("draft:voice-1");
const PROVIDER_INSTANCE = ProviderInstanceId.make("claudeAgent");

const MODEL_SELECTION: ModelSelection = createModelSelection(
  PROVIDER_INSTANCE,
  "claude-sonnet-4-6",
  [{ id: "effort", value: "high" }],
);

function makeLaunchResult(
  threadId: ThreadId,
  worktreePath: string | null = null,
): AtomCommandResult<OrchestrationV2ThreadLaunchResult, unknown> {
  return AsyncResult.success({
    threadId,
    resumed: false,
    projection: {
      thread: { id: threadId, worktreePath },
    } as OrchestrationV2ThreadLaunchResult["projection"],
  });
}

function seedDraft(options?: {
  readonly draftId?: DraftId;
  readonly threadId?: ThreadId;
  readonly prompt?: string;
  readonly envMode?: "local" | "worktree";
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly startFromOrigin?: boolean;
  readonly worktreeRepositories?: ReadonlyArray<string>;
  readonly checkoutPullRequest?: { readonly url: string; readonly branch: string } | null;
}) {
  const draftId = options?.draftId ?? DRAFT_ID;
  const threadId = options?.threadId ?? THREAD_ID;
  const store = useComposerDraftStore.getState();
  store.setLogicalProjectDraftThreadId(
    `${ENV_ID}:${PROJECT_ID}`,
    scopeProjectRef(ENV_ID, PROJECT_ID),
    draftId,
    {
      threadId,
      branch: options?.branch ?? null,
      worktreePath: options?.worktreePath ?? null,
      envMode: options?.envMode ?? "local",
      startFromOrigin: options?.startFromOrigin ?? false,
      runtimeMode: "approval-required",
      interactionMode: "default",
      checkoutPullRequest: options?.checkoutPullRequest ?? null,
    },
  );
  if (options?.worktreeRepositories) {
    store.setDraftThreadContext(draftId, {
      worktreeRepositories: [...options.worktreeRepositories],
    });
  }
  if (options?.prompt) {
    store.setPrompt(draftId, options.prompt);
  }
  return { draftId, threadId, ref: scopeThreadRef(ENV_ID, threadId) };
}

function makeHarness(overrides?: {
  readonly routeKind?: "server" | "draft";
  readonly isServerThread?: boolean;
  readonly canOperateThread?: boolean;
  readonly activeEnvironmentUnavailable?: boolean;
  readonly sendInFlight?: boolean;
  readonly needsLoadBalancing?: boolean;
  readonly hasPendingEnvironmentChange?: boolean;
  readonly activeProject?: DraftVoicePromotionInput["activeProject"];
  readonly isGitRepo?: boolean;
  readonly providerAvailable?: boolean;
  readonly initialShell?: { readonly worktreePath: string | null } | null;
  readonly launchThread?: DraftVoicePromotionInput["launchThread"];
  readonly ensureWorktreeLayoutApproved?: DraftVoicePromotionDeps["ensureWorktreeLayoutApproved"];
  readonly waitForWorktreeReady?: DraftVoicePromotionDeps["waitForWorktreeReady"];
  readonly readPendingWorkspaceDefault?: DraftVoicePromotionDeps["readPendingWorkspaceDefault"];
}) {
  const abortController = new AbortController();
  let routeCurrent = true;
  let serverShell: { readonly worktreePath: string | null } | null =
    overrides?.initialShell ?? null;
  const shellSubscribers = new Set<() => void>();
  const sendInFlightRef = { current: overrides?.sendInFlight ?? false };
  let commandCounter = 0;

  const launchCalls: Array<{
    readonly environmentId: EnvironmentId;
    readonly input: OrchestrationV2ThreadLaunchInput;
  }> = [];
  const navigateCalls: ScopedThreadRef[] = [];
  const linkedPrCalls: Array<{ readonly ref: ScopedThreadRef; readonly url: string }> = [];
  const beginWorktreeSetupCalls: ScopedThreadRef[] = [];
  const approvalCalls: Array<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly projectTitle: string;
  }> = [];

  const emitServerShell = (shell: { readonly worktreePath: string | null }) => {
    serverShell = shell;
    for (const listener of shellSubscribers) listener();
  };

  const deps: DraftVoicePromotionDeps = {
    allocateCommandId: () => CommandId.make(`cmd:voice-${++commandCounter}`),
    readPendingWorkspaceDefault: overrides?.readPendingWorkspaceDefault ?? (() => null),
    ensureWorktreeLayoutApproved:
      overrides?.ensureWorktreeLayoutApproved ??
      (async (req) => {
        approvalCalls.push(req);
        return { status: "proceed" as const };
      }),
    readThreadShell: () => serverShell,
    waitForThreadShell: async (_ref, signal, requireWorktreePath) => {
      const ready = () =>
        serverShell !== null && (!requireWorktreePath || serverShell.worktreePath !== null);
      if (ready()) return true;
      if (signal.aborted) return false;
      return await new Promise<boolean>((resolve) => {
        const done = (ok: boolean) => {
          shellSubscribers.delete(onShell);
          signal.removeEventListener("abort", onAbort);
          resolve(ok);
        };
        const onShell = () => {
          if (ready()) done(true);
        };
        const onAbort = () => done(false);
        shellSubscribers.add(onShell);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    },
    subscribeThreadShell: (_ref, onPresent) => {
      if (serverShell !== null) {
        onPresent();
        return () => {};
      }
      const listener = () => {
        shellSubscribers.delete(listener);
        onPresent();
      };
      shellSubscribers.add(listener);
      return () => shellSubscribers.delete(listener);
    },
    waitForWorktreeReady:
      overrides?.waitForWorktreeReady ??
      (async () => {
        emitServerShell({ worktreePath: "/tmp/wt/created" });
        return { status: "ready" as const };
      }),
  };

  const promotion = createDraftVoicePromotionController(deps);

  const input: DraftVoicePromotionInput = {
    signal: abortController.signal,
    routeKind: overrides?.routeKind ?? "draft",
    draftId: DRAFT_ID,
    environmentId: ENV_ID,
    threadId: THREAD_ID,
    isCurrentRoute: () => routeCurrent,
    isServerThread: overrides?.isServerThread ?? false,
    canOperateThread: overrides?.canOperateThread ?? true,
    clientSettingsHydrated: true,
    activeEnvironmentUnavailable: overrides?.activeEnvironmentUnavailable ?? false,
    isSendBusy: false,
    sendInFlightRef,
    needsLoadBalancing: overrides?.needsLoadBalancing ?? false,
    hasPendingEnvironmentChange: overrides?.hasPendingEnvironmentChange ?? false,
    activeProject:
      overrides?.activeProject === undefined
        ? { id: PROJECT_ID, environmentId: ENV_ID, title: "t3code" }
        : overrides.activeProject,
    isGitRepo: overrides?.isGitRepo ?? true,
    tracksGitRepositories: false,
    isScratchProject: false,
    plainProjectBaseBranch: undefined,
    resolveWorktreeRepositories: (chosen) =>
      chosen && chosen.length > 0 ? chosen.map((path) => ({ path })) : undefined,
    defaultTitle: "New thread",
    runtimeMode: "approval-required",
    activeThreadModelSelection: MODEL_SELECTION,
    activeProjectDefaultModelSelection: MODEL_SELECTION,
    readSendContext: () => ({
      providerAvailable: overrides?.providerAvailable ?? true,
      selectedModelSelection: MODEL_SELECTION,
      selectedModel: MODEL_SELECTION.model,
    }),
    beginWorktreeSetup: (target) => {
      beginWorktreeSetupCalls.push(target);
    },
    launchThread: async (call) => {
      launchCalls.push(call);
      if (overrides?.launchThread) return overrides.launchThread(call);
      const wt =
        call.input.workspaceStrategy.type === "existing_worktree"
          ? call.input.workspaceStrategy.worktreePath
          : null;
      emitServerShell({ worktreePath: wt });
      return makeLaunchResult(call.input.threadId ?? THREAD_ID, wt);
    },
    linkCheckoutPullRequest: (ref, url) => {
      linkedPrCalls.push({ ref, url });
    },
    navigateToServerThread: async (ref) => {
      // Finalization flushes before navigate so ThreadRouteView preserves ChatView key.
      expect(useComposerDraftStore.getState().getPromotedDraftRedirect(DRAFT_ID)).toEqual(ref);
      navigateCalls.push(ref);
    },
  };

  return {
    promotion,
    input,
    abortController,
    launchCalls,
    navigateCalls,
    linkedPrCalls,
    beginWorktreeSetupCalls,
    approvalCalls,
    sendInFlightRef,
    setRouteCurrent: (current: boolean) => {
      routeCurrent = current;
    },
    emitServerShell,
  };
}

afterEach(() => {
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
    promotedDraftRedirects: {},
    backgroundSubmissionThreadKeys: {},
  });
  vi.restoreAllMocks();
});

describe("draftVoicePromotion", () => {
  it("promotes empty and non-empty local drafts without initialMessage and keeps unsent text intact", async () => {
    const { ref } = seedDraft({ envMode: "local", branch: "main", prompt: "keep unsent text" });
    const h = makeHarness();

    const result = await h.promotion.promote(h.input);

    expect(result).toEqual(ref);
    expect(h.launchCalls).toHaveLength(1);
    expect(h.launchCalls[0]).toEqual({
      environmentId: ENV_ID,
      input: {
        commandId: CommandId.make("cmd:voice-1"),
        creationSource: "web",
        threadId: THREAD_ID,
        projectId: PROJECT_ID,
        title: "New thread",
        modelSelection: MODEL_SELECTION,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root", branch: "main" },
      },
    });
    expect("initialMessage" in h.launchCalls[0]!.input).toBe(false);
    expect(h.navigateCalls).toEqual([ref]);
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)).toBeNull();
    expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toBe("keep unsent text");
    expect(h.sendInFlightRef.current).toBe(false);
  });

  it("promotes an existing worktree draft and links its checkout PR URL", async () => {
    const { ref } = seedDraft({
      envMode: "worktree",
      branch: "pr/42",
      worktreePath: "/tmp/wt/pr-42",
      checkoutPullRequest: { url: "https://github.com/acme/repo/pull/42", branch: "pr/42" },
    });
    const h = makeHarness();

    await expect(h.promotion.promote(h.input)).resolves.toEqual(ref);
    expect(h.approvalCalls).toHaveLength(0);
    expect(h.beginWorktreeSetupCalls).toHaveLength(0);
    expect(h.launchCalls[0]!.input.workspaceStrategy).toEqual({
      type: "existing_worktree",
      worktreePath: "/tmp/wt/pr-42",
      branch: "pr/42",
    });
    expect(h.linkedPrCalls).toEqual([{ ref, url: "https://github.com/acme/repo/pull/42" }]);
  });

  it("handles explicit New worktree mode: approves layout, launches without initialMessage, waits for worktree before navigating", async () => {
    const { ref } = seedDraft({
      envMode: "worktree",
      branch: "main",
      worktreePath: null,
      startFromOrigin: true,
      worktreeRepositories: ["packages/core"],
    });
    const worktreeReady = Promise.withResolvers<WorktreePreparationWaitOutcome>();
    const h = makeHarness({ waitForWorktreeReady: () => worktreeReady.promise });

    const pending = h.promotion.promote(h.input);
    await vi.waitFor(() => expect(h.beginWorktreeSetupCalls).toEqual([ref]));

    expect(h.approvalCalls).toEqual([
      { environmentId: ENV_ID, projectId: PROJECT_ID, projectTitle: "t3code" },
    ]);
    expect(h.launchCalls[0]!.input.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "main",
      startFromOrigin: true,
      repositories: [{ path: "packages/core" }],
    });
    expect("initialMessage" in h.launchCalls[0]!.input).toBe(false);
    // Must stay on draft until worktree preparation finishes.
    expect(h.navigateCalls).toHaveLength(0);

    h.emitServerShell({ worktreePath: "/tmp/wt/new-branch" });
    worktreeReady.resolve({ status: "ready" });
    await expect(pending).resolves.toEqual(ref);
    expect(h.navigateCalls).toEqual([ref]);
  });

  it("keeps draft on failed New worktree preparation and retries with reuseExistingThread instead of opening on root", async () => {
    const { ref } = seedDraft({ envMode: "worktree", branch: "main", worktreePath: null });
    let attempt = 0;
    const failedAt = "2026-03-17T19:12:28.000Z";
    const h = makeHarness({
      waitForWorktreeReady: async (_ref, _signal, ignoredAttempt) => {
        attempt += 1;
        if (attempt === 1) {
          expect(ignoredAttempt).toBeUndefined();
          return { status: "failed", message: "Setup script exited with 1.", startedAt: failedAt };
        }
        expect(ignoredAttempt).toBe(failedAt);
        expect(
          evaluateWorktreePreparationState({
            worktreePath: null,
            setupSnapshot: { phase: "failed", startedAt: failedAt } as WorktreeSetupSnapshot,
            ignoredAttempt,
          }),
        ).toBeNull();
        h.emitServerShell({ worktreePath: "/tmp/wt/retried" });
        return { status: "ready" };
      },
    });

    await expect(h.promotion.promote(h.input)).rejects.toThrow("Setup script exited with 1.");
    // Never finalized or navigated to root thread; draft stays intact with stable threadId.
    expect(h.navigateCalls).toHaveLength(0);
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)?.promotedTo).toBeNull();
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)?.threadId).toBe(THREAD_ID);

    // Retry reuses the existing empty thread to run worktree preparation again with a fresh commandId.
    await expect(h.promotion.promote(h.input)).resolves.toEqual(ref);
    expect(h.launchCalls).toHaveLength(2);
    expect(h.launchCalls[1]!.input.reuseExistingThread).toBe(true);
    expect(h.launchCalls[1]!.input.commandId).not.toBe(h.launchCalls[0]!.input.commandId);
    expect(h.launchCalls[1]!.input.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "main",
    });
    expect(h.navigateCalls).toEqual([ref]);
  });

  it("dedupes concurrent launches and excludes a concurrent normal Send via draftSendState lock", async () => {
    const { ref } = seedDraft({ prompt: "keep me" });
    const launchGate =
      Promise.withResolvers<AtomCommandResult<OrchestrationV2ThreadLaunchResult, unknown>>();
    const h = makeHarness({ launchThread: () => launchGate.promise });

    const first = h.promotion.promote(h.input);
    const second = h.promotion.promote({ ...h.input, signal: new AbortController().signal });
    expect(h.launchCalls).toHaveLength(1);
    expect(h.sendInFlightRef.current).toBe(true);

    h.emitServerShell({ worktreePath: null });
    launchGate.resolve(makeLaunchResult(THREAD_ID));
    await expect(first).resolves.toEqual(ref);
    await expect(second).resolves.toEqual(ref);
    expect(h.launchCalls).toHaveLength(1);

    // Separate draft blocked when normal Send already holds sendInFlight.
    seedDraft({ draftId: DraftId.make("draft:busy"), threadId: ThreadId.make("thread:busy") });
    const busy = makeHarness({ sendInFlight: true });
    await expect(
      busy.promotion.promote({
        ...busy.input,
        draftId: DraftId.make("draft:busy"),
        threadId: ThreadId.make("thread:busy"),
      }),
    ).rejects.toThrow(/Wait for the current message send to finish/);
  });

  it("prevents late navigation on abort or route switch, and reuses the created thread on retry", async () => {
    const { ref } = seedDraft({ prompt: "stay intact" });
    const launchGate =
      Promise.withResolvers<AtomCommandResult<OrchestrationV2ThreadLaunchResult, unknown>>();
    const h = makeHarness({ launchThread: () => launchGate.promise });

    const first = h.promotion.promote(h.input);
    h.abortController.abort();
    await expect(first).resolves.toBeNull();

    h.emitServerShell({ worktreePath: null });
    launchGate.resolve(makeLaunchResult(THREAD_ID));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.navigateCalls).toHaveLength(0);

    // Retry on the same draft skips launchThread and navigates cleanly.
    const retry = await h.promotion.promote({ ...h.input, signal: new AbortController().signal });
    expect(retry).toEqual(ref);
    expect(h.launchCalls).toHaveLength(1);
    expect(h.navigateCalls).toEqual([ref]);
    expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toBe("stay intact");
  });

  it("quietly finalizes without navigating when user switches to another draft mid-flight", async () => {
    const { ref } = seedDraft({ prompt: "draft A text" });
    const launchGate =
      Promise.withResolvers<AtomCommandResult<OrchestrationV2ThreadLaunchResult, unknown>>();
    const h = makeHarness({ launchThread: () => launchGate.promise });

    const pending = h.promotion.promote(h.input);
    h.setRouteCurrent(false);
    h.emitServerShell({ worktreePath: null });
    launchGate.resolve(makeLaunchResult(THREAD_ID));

    await expect(pending).resolves.toBeNull();
    expect(h.navigateCalls).toHaveLength(0);
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)).toBeNull();
    expect(useComposerDraftStore.getState().getPromotedDraftRedirect(DRAFT_ID)).toEqual(ref);
    expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toBe("draft A text");
  });

  it("restores draft on launch failure; uses fresh commandId after server error and same commandId after interrupt", async () => {
    const { ref } = seedDraft({ prompt: "retry me" });
    let attempt = 0;
    const h = makeHarness({
      launchThread: async () => {
        attempt += 1;
        if (attempt === 1) {
          return AsyncResult.failure<OrchestrationV2ThreadLaunchResult, unknown>(
            Cause.fail(new Error("Server rejected")),
          );
        }
        if (attempt === 2) {
          return AsyncResult.failure<OrchestrationV2ThreadLaunchResult, unknown>(Cause.interrupt());
        }
        h.emitServerShell({ worktreePath: null });
        return makeLaunchResult(THREAD_ID);
      },
    });

    await expect(h.promotion.promote(h.input)).rejects.toThrow("Server rejected");
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)?.promotedTo).toBeNull();

    await expect(h.promotion.promote(h.input)).rejects.toThrow();
    expect(useComposerDraftStore.getState().getDraftSession(DRAFT_ID)?.promotedTo).toBeNull();

    await expect(h.promotion.promote(h.input)).resolves.toEqual(ref);
    expect(h.launchCalls.map((c) => c.input.commandId)).toEqual([
      CommandId.make("cmd:voice-1"),
      CommandId.make("cmd:voice-2"),
      CommandId.make("cmd:voice-2"),
    ]);
  });

  it("validates preconditions, worktree strategy planning, and worktree setup evaluation", async () => {
    seedDraft({ envMode: "worktree", branch: null, worktreePath: null });
    await expect(makeHarness().promotion.promote(makeHarness().input)).rejects.toThrow(
      /Select a base branch/,
    );
    await expect(
      makeHarness({ activeProject: null }).promotion.promote(
        makeHarness({ activeProject: null }).input,
      ),
    ).rejects.toThrow(/Choose a project/);
    await expect(
      makeHarness({ providerAvailable: false }).promotion.promote(
        makeHarness({ providerAvailable: false }).input,
      ),
    ).rejects.toThrow(/Select an available model/);

    expect(
      resolveVoicePromotionModelSelection({
        sendContext: undefined,
        activeThreadModelSelection: NO_PROVIDER_MODEL_SELECTION,
        activeProjectDefaultModelSelection: null,
      }),
    ).toBeNull();

    expect(
      planDraftVoiceWorkspaceStrategy({
        requestedEnvMode: "worktree",
        isGitRepo: false,
        tracksGitRepositories: true,
        isScratchProject: false,
        branch: null,
        worktreePath: null,
        startFromOrigin: false,
        plainProjectBaseBranch: undefined,
        worktreeRepositories: [{ path: "apps/api" }],
      }),
    ).toEqual({
      ok: true,
      needsWorktreePreparation: true,
      workspaceStrategy: {
        type: "worktree",
        baseRef: "HEAD",
        repositories: [{ path: "apps/api" }],
      },
    });

    const runningSnapshot = {
      threadId: THREAD_ID,
      sequence: 1,
      phase: "running",
      error: null,
      stages: [
        { id: "checkout", status: "done" },
        { id: "setup-script", status: "running" },
        { id: "agent", status: "pending" },
      ],
    } as unknown as WorktreeSetupSnapshot;
    expect(
      evaluateWorktreePreparationState({ worktreePath: "/tmp/wt", setupSnapshot: runningSnapshot }),
    ).toBeNull();
    expect(
      evaluateWorktreePreparationState({
        worktreePath: "/tmp/wt",
        setupSnapshot: {
          ...runningSnapshot,
          stages: [
            { id: "checkout", status: "done" },
            { id: "setup-script", status: "done" },
            { id: "agent", status: "done" },
          ],
        } as unknown as WorktreeSetupSnapshot,
      }),
    ).toEqual({ status: "ready" });
  });
});
