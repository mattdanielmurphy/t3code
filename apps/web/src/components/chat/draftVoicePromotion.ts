import {
  CommandId,
  DEFAULT_MODEL,
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadLaunchResult,
  type ProjectId,
  type RuntimeMode,
  type ScopedThreadRef,
  type ThreadId,
  type WorktreeSetupSnapshot,
} from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { worktreeSetupAgentStarted } from "@t3tools/client-runtime/worktree-setup";
import { createModelSelection } from "@t3tools/shared/model";
import { AsyncResult, type Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { flushSync } from "react-dom";

import {
  checkoutPullRequestUrlToLink,
  finalizePromotedDraftThreadByRef,
  restoreFailedDraftThread,
  useComposerDraftStore,
  type DraftId,
  type DraftThreadEnvMode,
} from "../../composerDraftStore";
import { connectionAtomRuntime } from "../../connection/runtime";
import { m } from "../../i18n/messages";
import { readPendingWorkspaceDefault } from "../../lib/draftWorkspaceDefaults";
import { randomUUID } from "../../lib/utils";
import { NO_PROVIDER_MODEL_SELECTION } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { vcsEnvironment } from "../../state/vcs";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import {
  ensureWorktreeLayoutApproved,
  type WorktreeLayoutApprovalOutcome,
} from "../../worktreeLayoutApproval";
import { resolveSendEnvMode } from "../ChatView.logic";

export const launchDraftThreadRpcCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:launch-thread",
  tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
});

export type WorktreePreparationWaitOutcome =
  | { readonly status: "ready" }
  | { readonly status: "aborted"; readonly setupCancelled: boolean; readonly startedAt?: string }
  | { readonly status: "failed"; readonly message: string; readonly startedAt?: string };

export interface DraftVoicePromotionSendContext {
  readonly providerAvailable: boolean;
  readonly selectedModelSelection: ModelSelection;
  readonly selectedModel: string;
}

export interface DraftVoicePromotionInput {
  readonly signal: AbortSignal;
  readonly routeKind: "server" | "draft";
  readonly draftId: DraftId | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isCurrentRoute: () => boolean;
  readonly isServerThread: boolean;
  readonly canOperateThread: boolean;
  readonly clientSettingsHydrated: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly isSendBusy: boolean;
  readonly sendInFlightRef: { current: boolean };
  readonly needsLoadBalancing: boolean;
  readonly hasPendingEnvironmentChange: boolean;
  readonly activeProject: {
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
  } | null;
  readonly isGitRepo: boolean;
  readonly tracksGitRepositories: boolean;
  readonly isScratchProject: boolean;
  readonly plainProjectBaseBranch: string | undefined;
  readonly resolveWorktreeRepositories: (
    chosen: ReadonlyArray<string> | undefined,
  ) => ReadonlyArray<{ readonly path: string }> | undefined;
  readonly defaultTitle: string;
  readonly runtimeMode: RuntimeMode;
  readonly activeThreadModelSelection: ModelSelection | undefined;
  readonly activeProjectDefaultModelSelection: ModelSelection | null;
  readonly readSendContext: () => DraftVoicePromotionSendContext | undefined;
  readonly beginWorktreeSetup: (target: ScopedThreadRef) => void;
  readonly launchThread: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: OrchestrationV2ThreadLaunchInput;
  }) => Promise<AtomCommandResult<OrchestrationV2ThreadLaunchResult, unknown>>;
  readonly linkCheckoutPullRequest: (ref: ScopedThreadRef, url: string) => void;
  readonly navigateToServerThread: (ref: ScopedThreadRef) => Promise<void>;
}

/** Optional overrides for focused unit tests; production reads the real store and atoms. */
export interface DraftVoicePromotionDeps {
  readonly allocateCommandId?: () => CommandId;
  readonly readPendingWorkspaceDefault?: typeof readPendingWorkspaceDefault;
  readonly ensureWorktreeLayoutApproved?: (input: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly projectTitle: string;
  }) => Promise<WorktreeLayoutApprovalOutcome>;
  readonly readThreadShell?: (
    ref: ScopedThreadRef,
  ) => { readonly worktreePath: string | null } | null;
  readonly waitForThreadShell?: (
    ref: ScopedThreadRef,
    signal: AbortSignal,
    requireWorktreePath: boolean,
  ) => Promise<boolean>;
  readonly subscribeThreadShell?: (ref: ScopedThreadRef, onPresent: () => void) => () => void;
  readonly waitForWorktreeReady?: (
    ref: ScopedThreadRef,
    signal: AbortSignal,
    ignoredAttempt?: string,
  ) => Promise<WorktreePreparationWaitOutcome>;
}

type CreatedThread = {
  readonly needsWorktreePreparation: boolean;
  readonly ignoredWorktreeAttempt?: string | undefined;
};

type RaceOutcome<T> =
  | { readonly aborted: true; readonly rejected: false }
  | { readonly aborted: false; readonly rejected: false; readonly value: T }
  | { readonly aborted: false; readonly rejected: true; readonly error: unknown };

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<RaceOutcome<T>> {
  if (signal.aborted) return Promise.resolve({ aborted: true, rejected: false });
  return new Promise<RaceOutcome<T>>((resolve) => {
    let settled = false;
    const finish = (outcome: RaceOutcome<T>) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => finish({ aborted: true, rejected: false });
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish({ aborted: false, rejected: false, value }),
      (error: unknown) => finish({ aborted: false, rejected: true, error }),
    );
  });
}

function waitForAtoms<T>(
  atoms: ReadonlyArray<Atom.Atom<unknown>>,
  read: () => T | null,
  signal: AbortSignal | null,
  onAbortValue: T,
): Promise<T> {
  if (signal?.aborted) return Promise.resolve(onAbortValue);
  const initial = read();
  if (initial !== null) return Promise.resolve(initial);
  return new Promise<T>((resolve) => {
    let settled = false;
    const unsubs: Array<() => void> = [];
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      for (const unsub of unsubs) unsub();
      unsubs.length = 0;
      resolve(value);
    };
    const check = () => {
      const value = read();
      if (value !== null) finish(value);
    };
    const onAbort = () => finish(onAbortValue);
    signal?.addEventListener("abort", onAbort, { once: true });
    for (const atom of atoms) {
      const unsubscribe = appAtomRegistry.subscribe(atom, check);
      if (settled) {
        unsubscribe();
        return;
      }
      unsubs.push(unsubscribe);
    }
    check();
  });
}

export function resolveVoicePromotionModelSelection(input: {
  readonly sendContext: DraftVoicePromotionSendContext | undefined;
  readonly activeThreadModelSelection: ModelSelection | undefined;
  readonly activeProjectDefaultModelSelection: ModelSelection | null;
}): ModelSelection | null {
  if (input.sendContext && !input.sendContext.providerAvailable) return null;
  const candidate =
    input.sendContext?.selectedModelSelection ??
    input.activeThreadModelSelection ??
    input.activeProjectDefaultModelSelection;
  if (!candidate || candidate.instanceId === NO_PROVIDER_MODEL_SELECTION.instanceId) return null;
  const model =
    input.sendContext?.selectedModel ||
    candidate.model ||
    input.activeProjectDefaultModelSelection?.model ||
    DEFAULT_MODEL;
  return model.trim().length > 0
    ? createModelSelection(candidate.instanceId, model, candidate.options)
    : null;
}

export function planDraftVoiceWorkspaceStrategy(input: {
  readonly requestedEnvMode: DraftThreadEnvMode;
  readonly isGitRepo: boolean;
  readonly tracksGitRepositories: boolean;
  readonly isScratchProject: boolean;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly startFromOrigin: boolean;
  readonly plainProjectBaseBranch: string | undefined;
  readonly worktreeRepositories: ReadonlyArray<{ readonly path: string }> | undefined;
}):
  | { readonly ok: false; readonly errorMessage: string }
  | {
      readonly ok: true;
      readonly needsWorktreePreparation: boolean;
      readonly workspaceStrategy: OrchestrationV2ThreadLaunchInput["workspaceStrategy"];
    } {
  const sendEnvMode = resolveSendEnvMode({
    requestedEnvMode: input.requestedEnvMode,
    isGitRepo: input.isGitRepo,
    tracksGitRepositories: input.tracksGitRepositories,
  });
  const shouldCreateWorktree =
    sendEnvMode === "worktree" && input.worktreePath === null && !input.isScratchProject;
  if (shouldCreateWorktree && input.isGitRepo && !input.branch) {
    return {
      ok: false,
      errorMessage: m(msg("Select a base branch before starting in New worktree mode.")),
    };
  }
  if (shouldCreateWorktree) {
    return {
      ok: true,
      needsWorktreePreparation: true,
      workspaceStrategy: {
        type: "worktree",
        baseRef: input.isGitRepo ? input.branch! : input.plainProjectBaseBranch || "HEAD",
        ...(input.startFromOrigin ? { startFromOrigin: true } : {}),
        ...(input.worktreeRepositories ? { repositories: input.worktreeRepositories } : {}),
      },
    };
  }
  if (input.worktreePath !== null) {
    return {
      ok: true,
      needsWorktreePreparation: false,
      workspaceStrategy: {
        type: "existing_worktree",
        worktreePath: input.worktreePath,
        ...(input.branch === null ? {} : { branch: input.branch }),
      },
    };
  }
  return {
    ok: true,
    needsWorktreePreparation: false,
    workspaceStrategy: { type: "root", ...(input.branch === null ? {} : { branch: input.branch }) },
  };
}

export function evaluateWorktreePreparationState(input: {
  readonly worktreePath: string | null;
  readonly setupSnapshot: WorktreeSetupSnapshot | null;
  readonly ignoredAttempt?: string | undefined;
}): WorktreePreparationWaitOutcome | null {
  const { worktreePath, setupSnapshot } = input;
  if (setupSnapshot !== null) {
    if (input.ignoredAttempt !== undefined && setupSnapshot.startedAt === input.ignoredAttempt) {
      return null;
    }
    if (setupSnapshot.phase === "failed") {
      return {
        status: "failed",
        message: setupSnapshot.error ?? m(msg("Failed to prepare worktree.")),
        startedAt: setupSnapshot.startedAt,
      };
    }
    if (setupSnapshot.phase === "cancelled") {
      return { status: "aborted", setupCancelled: true, startedAt: setupSnapshot.startedAt };
    }
    return setupSnapshot.phase === "done" || worktreeSetupAgentStarted(setupSnapshot)
      ? { status: "ready" }
      : null;
  }
  return worktreePath !== null ? { status: "ready" } : null;
}

export function createDraftVoicePromotionController(deps: DraftVoicePromotionDeps = {}) {
  const allocateCommandId = deps.allocateCommandId ?? (() => CommandId.make(randomUUID()));
  const readPendingDefault = deps.readPendingWorkspaceDefault ?? readPendingWorkspaceDefault;
  const approveWorktreeLayout = deps.ensureWorktreeLayoutApproved ?? ensureWorktreeLayoutApproved;
  const readShell = deps.readThreadShell ?? readThreadShell;
  const waitForShell =
    deps.waitForThreadShell ??
    ((ref, signal, requireWorktreePath) => {
      const atom = environmentThreadShells.quietThreadShellAtom(ref);
      return waitForAtoms(
        [atom],
        () => {
          const shell = appAtomRegistry.get(atom);
          return shell !== null && (!requireWorktreePath || shell.worktreePath !== null)
            ? true
            : null;
        },
        signal,
        false,
      );
    });
  const subscribeShell =
    deps.subscribeThreadShell ??
    ((ref, onPresent) => {
      const atom = environmentThreadShells.quietThreadShellAtom(ref);
      const ac = new AbortController();
      void waitForAtoms(
        [atom],
        () => (appAtomRegistry.get(atom) !== null ? true : null),
        ac.signal,
        false,
      ).then((present) => {
        if (present) onPresent();
      });
      return () => ac.abort();
    });
  const waitForWorktree =
    deps.waitForWorktreeReady ??
    ((ref, signal, ignoredAttempt) => {
      const shellAtom = environmentThreadShells.quietThreadShellAtom(ref);
      const setupAtom = vcsEnvironment.worktreeSetup({
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId },
      });
      return waitForAtoms(
        [shellAtom, setupAtom],
        () =>
          evaluateWorktreePreparationState({
            worktreePath: appAtomRegistry.get(shellAtom)?.worktreePath ?? null,
            setupSnapshot: AsyncResult.getOrElse(appAtomRegistry.get(setupAtom), () => null),
            ignoredAttempt,
          }),
        signal,
        { status: "aborted", setupCancelled: false },
      );
    });

  const inFlightByKey = new Map<string, Promise<CreatedThread>>();
  const retryCommandIdByKey = new Map<string, CommandId>();
  const createdByKey = new Map<string, CreatedThread>();
  /** Threads created for New worktree whose setup failed or was cancelled; must retry with reuseExistingThread, never open on root. */
  const retryWorktreeReuseKeys = new Map<string, string | undefined>();

  const restoreDraftIfPresent = (draftId: DraftId, ref: ScopedThreadRef) => {
    const current = useComposerDraftStore.getState().getDraftSession(draftId);
    if (
      current &&
      current.environmentId === ref.environmentId &&
      current.threadId === ref.threadId
    ) {
      restoreFailedDraftThread(draftId, current, ref.threadId);
    }
  };

  const navigateIfValid = async (
    input: DraftVoicePromotionInput,
    ref: ScopedThreadRef,
  ): Promise<ScopedThreadRef | null> => {
    const nav = await raceWithAbort(input.navigateToServerThread(ref), input.signal);
    if (nav.aborted || !input.isCurrentRoute()) return null;
    if (nav.rejected) {
      throw nav.error instanceof Error
        ? nav.error
        : new Error(thrownErrorMessage(nav.error, m) ?? m(msg("Failed to open thread.")));
    }
    return !input.signal.aborted && input.isCurrentRoute() ? ref : null;
  };

  const finalizeQuietlyOnShell = (ref: ScopedThreadRef, key: string) => {
    subscribeShell(ref, () => {
      createdByKey.delete(key);
      finalizePromotedDraftThreadByRef(ref);
    });
  };

  const promote = async (input: DraftVoicePromotionInput): Promise<ScopedThreadRef | null> => {
    const isValid = () => !input.signal.aborted && input.isCurrentRoute();
    if (!isValid()) return null;

    const targetRef = scopeThreadRef(input.environmentId, input.threadId);
    const targetKey = scopedThreadKey(targetRef);

    if (input.routeKind === "server") {
      return input.isServerThread || readShell(targetRef) !== null ? targetRef : null;
    }

    const draftId = input.draftId;
    if (draftId === null) return null;

    const existingRedirect = useComposerDraftStore.getState().getPromotedDraftRedirect(draftId);
    if (existingRedirect !== null) return navigateIfValid(input, existingRedirect);

    const pendingDefault = readPendingDefault(draftId);
    if (pendingDefault !== null) {
      const waited = await raceWithAbort(pendingDefault, input.signal);
      if (waited.aborted || !input.isCurrentRoute()) return null;
    }

    const liveDraft = useComposerDraftStore.getState().getDraftSession(draftId);
    if (liveDraft === null) {
      const redirect = useComposerDraftStore.getState().getPromotedDraftRedirect(draftId);
      return redirect !== null ? navigateIfValid(input, redirect) : null;
    }
    if (liveDraft.environmentId !== input.environmentId || liveDraft.threadId !== input.threadId) {
      return null;
    }

    let needsWorktreePreparation: boolean;
    const ignoredWorktreeAttempt =
      retryWorktreeReuseKeys.get(targetKey) ?? createdByKey.get(targetKey)?.ignoredWorktreeAttempt;
    const inFlight = inFlightByKey.get(targetKey);
    if (inFlight !== undefined) {
      const joined = await raceWithAbort(inFlight, input.signal);
      if (joined.aborted || !input.isCurrentRoute()) return null;
      if (joined.rejected) throw joined.error;
      needsWorktreePreparation = joined.value.needsWorktreePreparation;
    } else if (
      !retryWorktreeReuseKeys.has(targetKey) &&
      (createdByKey.has(targetKey) || input.isServerThread || readShell(targetRef) !== null)
    ) {
      const existingShell = readShell(targetRef);
      needsWorktreePreparation =
        createdByKey.get(targetKey)?.needsWorktreePreparation ??
        (liveDraft.envMode === "worktree" &&
          !input.isScratchProject &&
          (existingShell?.worktreePath ?? liveDraft.worktreePath) === null);
    } else {
      if (input.sendInFlightRef.current || input.isSendBusy) {
        throw new Error(
          m(msg("Wait for the current message send to finish before starting a call.")),
        );
      }
      if (input.hasPendingEnvironmentChange) {
        throw new Error(
          m(msg("Wait for the environment switch to finish before starting a call.")),
        );
      }
      if (input.needsLoadBalancing) {
        throw new Error(
          m(msg("Selecting an environment. Try starting the call again in a moment.")),
        );
      }
      if (input.activeEnvironmentUnavailable) {
        throw new Error(m(msg("This environment is disconnected. Reconnect and try again.")));
      }
      if (!input.canOperateThread) {
        throw new Error(m(msg("This connection cannot create threads.")));
      }
      if (!input.clientSettingsHydrated) {
        throw new Error(m(msg("Settings are still loading. Try again in a moment.")));
      }
      if (
        input.activeProject === null ||
        input.activeProject.environmentId !== liveDraft.environmentId ||
        input.activeProject.id !== liveDraft.projectId
      ) {
        throw new Error(m(msg("Choose a project before starting a call.")));
      }

      const modelSelection = resolveVoicePromotionModelSelection({
        sendContext: input.readSendContext(),
        activeThreadModelSelection: input.activeThreadModelSelection,
        activeProjectDefaultModelSelection: input.activeProjectDefaultModelSelection,
      });
      if (modelSelection === null) {
        throw new Error(m(msg("Select an available model before starting a call.")));
      }

      const workspacePlan = planDraftVoiceWorkspaceStrategy({
        requestedEnvMode: liveDraft.envMode,
        isGitRepo: input.isGitRepo,
        tracksGitRepositories: input.tracksGitRepositories,
        isScratchProject: input.isScratchProject,
        branch: liveDraft.branch,
        worktreePath: liveDraft.worktreePath,
        startFromOrigin: liveDraft.startFromOrigin,
        plainProjectBaseBranch: input.plainProjectBaseBranch,
        worktreeRepositories: input.resolveWorktreeRepositories(liveDraft.worktreeRepositories),
      });
      if (!workspacePlan.ok) throw new Error(workspacePlan.errorMessage);

      if (workspacePlan.needsWorktreePreparation) {
        input.sendInFlightRef.current = true;
        let approval: RaceOutcome<WorktreeLayoutApprovalOutcome>;
        try {
          approval = await raceWithAbort(
            approveWorktreeLayout({
              environmentId: liveDraft.environmentId,
              projectId: liveDraft.projectId,
              projectTitle: input.activeProject.title,
            }),
            input.signal,
          );
        } finally {
          input.sendInFlightRef.current = false;
        }
        if (approval.aborted || !input.isCurrentRoute()) return null;
        if (approval.rejected) {
          throw approval.error instanceof Error
            ? approval.error
            : new Error(
                thrownErrorMessage(approval.error, m) ??
                  m(msg("Could not check worktree setup commands.")),
              );
        }
        if (approval.value.status === "cancelled") return null;
        if (approval.value.status === "blocked") throw new Error(approval.value.message);

        const afterApproval = useComposerDraftStore.getState().getDraftSession(draftId);
        if (
          !afterApproval ||
          afterApproval.environmentId !== input.environmentId ||
          afterApproval.threadId !== input.threadId
        ) {
          return null;
        }
        if (input.sendInFlightRef.current || input.isSendBusy) {
          throw new Error(
            m(msg("Wait for the current message send to finish before starting a call.")),
          );
        }
      }

      const reuseExistingThread =
        retryWorktreeReuseKeys.has(targetKey) && readShell(targetRef) !== null;
      const checkoutPullRequestUrl = checkoutPullRequestUrlToLink(liveDraft);
      const commandId = retryCommandIdByKey.get(targetKey) ?? allocateCommandId();
      retryCommandIdByKey.set(targetKey, commandId);

      input.sendInFlightRef.current = true;
      useComposerDraftStore.getState().markDraftThreadPromoting(draftId, targetRef);

      const tracked = (async () => {
        const result = await input.launchThread({
          environmentId: targetRef.environmentId,
          input: {
            commandId,
            creationSource: "web",
            threadId: targetRef.threadId,
            ...(reuseExistingThread ? { reuseExistingThread: true } : {}),
            projectId: liveDraft.projectId,
            title: input.defaultTitle,
            modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: liveDraft.interactionMode ?? DEFAULT_INTERACTION_MODE,
            workspaceStrategy: workspacePlan.workspaceStrategy,
          },
        });
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          if (
            !reuseExistingThread &&
            !workspacePlan.needsWorktreePreparation &&
            readShell(targetRef) !== null
          ) {
            retryCommandIdByKey.delete(targetKey);
            const record = { needsWorktreePreparation: false };
            createdByKey.set(targetKey, record);
            if (checkoutPullRequestUrl) {
              input.linkCheckoutPullRequest(targetRef, checkoutPullRequestUrl);
            }
            return record;
          }
          if (!isAtomCommandInterrupted(result)) retryCommandIdByKey.delete(targetKey);
          restoreDraftIfPresent(draftId, targetRef);
          throw new Error(thrownErrorMessage(error, m) ?? m(msg("Failed to create thread.")));
        }
        retryCommandIdByKey.delete(targetKey);
        retryWorktreeReuseKeys.delete(targetKey);
        const record = {
          needsWorktreePreparation:
            workspacePlan.needsWorktreePreparation &&
            result.value.projection.thread.worktreePath === null,
          ignoredWorktreeAttempt,
        };
        createdByKey.set(targetKey, record);
        if (checkoutPullRequestUrl) {
          input.linkCheckoutPullRequest(targetRef, checkoutPullRequestUrl);
        }
        if (!input.isCurrentRoute() && !record.needsWorktreePreparation) {
          finalizeQuietlyOnShell(targetRef, targetKey);
        }
        return record;
      })().finally(() => {
        if (inFlightByKey.get(targetKey) === tracked) inFlightByKey.delete(targetKey);
        input.sendInFlightRef.current = false;
      });
      inFlightByKey.set(targetKey, tracked);
      void tracked.catch(() => undefined);

      const outcome = await raceWithAbort(tracked, input.signal);
      if (outcome.aborted || !input.isCurrentRoute()) return null;
      if (outcome.rejected) throw outcome.error;
      needsWorktreePreparation = outcome.value.needsWorktreePreparation;
    }

    if (!isValid()) return null;

    if (needsWorktreePreparation) {
      input.beginWorktreeSetup(targetRef);
      const worktreeOutcome = await waitForWorktree(
        targetRef,
        input.signal,
        ignoredWorktreeAttempt,
      );
      if (worktreeOutcome.status === "failed") {
        createdByKey.delete(targetKey);
        retryWorktreeReuseKeys.set(targetKey, worktreeOutcome.startedAt);
        restoreDraftIfPresent(draftId, targetRef);
        throw new Error(worktreeOutcome.message);
      }
      if (worktreeOutcome.status === "aborted") {
        if (worktreeOutcome.setupCancelled) {
          createdByKey.delete(targetKey);
          retryWorktreeReuseKeys.set(targetKey, worktreeOutcome.startedAt);
          restoreDraftIfPresent(draftId, targetRef);
        }
        return null;
      }
      if (!isValid()) return null;
    }

    const shellReady = await waitForShell(targetRef, input.signal, needsWorktreePreparation);
    if (!shellReady || !isValid()) {
      if (!input.isCurrentRoute() && !needsWorktreePreparation) {
        finalizeQuietlyOnShell(targetRef, targetKey);
      }
      return null;
    }

    // Flush finalization first so ThreadRouteView records handoffKey = draftId before route swap.
    createdByKey.delete(targetKey);
    retryWorktreeReuseKeys.delete(targetKey);
    flushSync(() => finalizePromotedDraftThreadByRef(targetRef));
    return navigateIfValid(input, targetRef);
  };

  return { promote };
}

export const draftVoicePromotionController = createDraftVoicePromotionController();
