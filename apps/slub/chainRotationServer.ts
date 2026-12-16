import {
  CommandId,
  MessageId,
  RunId,
  ThreadId,
  type OrchestrationV2Command,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as IdAllocator from "../../packages/provider-core/src/server/IdAllocator.ts";
import { contextBoundaryOrdinal } from "../server/src/orchestration-v2/contextBoundary.ts";
import * as EventSink from "../server/src/orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../server/src/orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../server/src/serverSettings.ts";
import * as ThreadManagementService from "../server/src/orchestration-v2/ThreadManagementService.ts";
import {
  buildSeedText,
  canUndoRotation,
  decideRotation,
  rotationSettings,
  SlubChainRotationError,
  type SlubChainSeedInput,
  type SlubChainSeedResult,
  type SlubChainUndoResult,
  type SlubRotationMark,
} from "./chainRotationContract.ts";
import {
  handoffMessageId,
  handoffSeedText,
  isHandoffPrompt,
  readHandoffBrief,
} from "./newThreadContract.ts";
import { readThreadSummary } from "./threadSummaryServer.ts";

type MessageDispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

type RotationProjection = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "messages"
  | "turnItems"
  | "providerThreads"
  | "runtimeRequests"
  | "contextTransfers"
>;

// Cache warm handoffs, including the history fallback when the provider could not write a brief.
const pendingHandoffs = new Map<string, string>();

/** `/new` queues its brief; the thread's next message starts a fresh session seeded with it. */
export function queueHandoffSeed(threadId: string, seed: string) {
  pendingHandoffs.set(threadId, seed);
}

/** A decision to start a fresh session from the summary, with the seed it will be given. */
export interface SlubRotationPlan {
  readonly seedText: string;
  readonly lastRunOrdinal: number;
  readonly contextBasis: "reported" | "estimated";
  readonly contextTokens: number;
}

/** The mark lives on the prompt's turn item; the overlay adds the field to its schema. */
export function rotationMark(item: unknown): SlubRotationMark | undefined {
  const mark = (item as { readonly slubRotation?: SlubRotationMark } | undefined)?.slubRotation;
  return mark === "summary" || mark === "undone" ? mark : undefined;
}

const OPEN_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

/** The first prompt of a run: a steering restart replaces `userMessageId`, the first item stays. */
function firstPrompt(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  runId: string,
): Extract<OrchestrationV2TurnItem, { readonly type: "user_message" }> | undefined {
  let prompt: Extract<OrchestrationV2TurnItem, { readonly type: "user_message" }> | undefined;
  for (const item of turnItems) {
    if (item.type !== "user_message" || item.runId !== runId) continue;
    if (prompt === undefined || item.ordinal < prompt.ordinal) prompt = item;
  }
  return prompt;
}

/**
 * Whether this send starts a fresh session from the thread's summary, and with what seed. Called
 * once per send by the orchestrator, under the thread's lock, so every client and agent send gets
 * the same answer. `backgroundWork` is asked last: a fresh session would end that work.
 */
export const planSlubRotation = Effect.fn("SlubChainRotation.plan")(function* (input: {
  readonly command: MessageDispatch;
  readonly projection: RotationProjection;
  readonly projectionStore: Pick<ProjectionStore.ProjectionStoreV2Shape, "getThreadRecords">;
  readonly backgroundWork: Effect.Effect<boolean>;
}) {
  const { command, projection } = input;
  const modelInstanceId = (command.modelSelection ?? projection.thread.modelSelection).instanceId;
  const activeProviderThread = projection.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  // A provider switch has its own handoff; a rotation keeps the provider and model.
  if (
    activeProviderThread === undefined ||
    activeProviderThread.providerInstanceId !== modelInstanceId
  ) {
    return null;
  }
  const lastRun = projection.runs.reduce<OrchestrationV2Run | undefined>(
    (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
    undefined,
  );
  const mode = command.dispatchMode.type;
  const automatic =
    mode === "defer_start" ||
    command.createdBy === "system" ||
    command.scheduledTaskId !== undefined ||
    command.notification !== undefined ||
    command.delegatedCompletion !== undefined ||
    command.idleCompaction !== undefined ||
    command.restartContinuationOfRunId !== undefined ||
    command.usageLimitContinuationOfRunId !== undefined ||
    command.manualContinuationOfRunId !== undefined ||
    command.steerFollowUpOfRunId !== undefined ||
    isSlashCommand(command);
  const openWork =
    projection.runs.some((run) => OPEN_RUN_STATUSES.has(run.status)) ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.contextTransfers.some(
      (transfer) =>
        transfer.targetThreadId === projection.thread.id && transfer.status === "pending",
    );
  // A completed /new prompt is already durable. Only the last run can supply a seed.
  // As soon as a new run is accepted the marker stops matching, even after a restart.
  const threadId = projection.thread.id;
  const queued = pendingHandoffs.get(threadId);
  const recover =
    queued === undefined &&
    lastRun?.status === "completed" &&
    lastRun.threadId === threadId &&
    lastRun.providerThreadId === activeProviderThread.id &&
    lastRun.userMessageId.startsWith(handoffMessageId(threadId, "")) &&
    projection.turnItems.some(
      (item) =>
        item.type === "user_message" &&
        item.runId === lastRun.id &&
        item.messageId === lastRun.userMessageId &&
        isHandoffPrompt(item.text),
    );
  if (
    (queued !== undefined || recover) &&
    lastRun !== undefined &&
    !openWork &&
    mode !== "steer_active" &&
    mode !== "restart_active" &&
    !automatic &&
    !(yield* input.backgroundWork)
  ) {
    let handoff = queued;
    if (handoff === undefined && recover) {
      // The command projection intentionally omits replies. Fetch this one run only.
      const brief = yield* input.projectionStore
        .getThreadRecords(threadId, ["turnItems"], {
          turnItemRunIds: [lastRun.id],
          turnItemTypes: ["assistant_message"],
        })
        .pipe(
          Effect.map((answer) => readHandoffBrief(threadId, lastRun.id, answer.turnItems)),
          Effect.orElseSucceed(() => null),
        );
      if (brief !== null) handoff = handoffSeedText(threadId, brief);
    }
    if (handoff !== undefined) {
      pendingHandoffs.delete(threadId);
      return {
        seedText: handoff,
        lastRunOrdinal: lastRun.ordinal,
        contextBasis: "estimated",
        contextTokens: 0,
      } satisfies SlubRotationPlan;
    }
  }
  // Without the settings service the off switch cannot be honoured, so nothing rotates.
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsService)) return null;
  const settings = rotationSettings(
    yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => ({}))),
  );
  if (!settings.enabled) return null;

  const boundary = contextBoundaryOrdinal(projection);
  const sinceBoundary = new Set(
    projection.runs.filter((run) => run.ordinal >= boundary).map((run) => run.id),
  );
  const transcriptChars = projection.messages.reduce(
    (sum, message) =>
      message.role !== "system" && message.runId !== null && sinceBoundary.has(message.runId)
        ? sum + message.text.length
        : sum,
    0,
  );
  const summary = yield* readThreadSummary(projection.thread.id);
  const decision = decideRotation({
    ...settings,
    nowMs: DateTime.toEpochMillis(yield* DateTime.now),
    freshContext: command.freshContext,
    steersRunningTurn: mode === "steer_active" || mode === "restart_active",
    automatic,
    busy: openWork,
    sideChat: projection.thread.lineage.sideChat === true,
    lastRun:
      lastRun === undefined
        ? null
        : {
            status: lastRun.status,
            completedAtMs:
              lastRun.completedAt === null ? null : DateTime.toEpochMillis(lastRun.completedAt),
          },
    summaryText: summary.summary?.text ?? null,
    reportedContextTokens: activeProviderThread.contextUsage?.usedTokens ?? null,
    transcriptChars,
  });
  if (!decision.rotate || lastRun === undefined || summary.summary === null) return null;
  if (yield* input.backgroundWork) return null;

  const lastRunMessages = projection.messages.filter((message) => message.runId === lastRun.id);
  const lastUser = lastRunMessages.findLast((message) => message.role === "user");
  const lastAssistant = lastRunMessages.findLast(
    (message) => message.role === "assistant" && message.text.trim() !== "",
  );
  return {
    seedText: buildSeedText({
      threadId: projection.thread.id,
      summary: summary.summary.text,
      lastUserMessage: lastUser?.text ?? null,
      lastAssistantReply: lastAssistant?.text ?? null,
    }),
    lastRunOrdinal: lastRun.ordinal,
    contextBasis: decision.contextBasis,
    contextTokens: decision.contextTokens,
  } satisfies SlubRotationPlan;
});

/** The handoff the fresh run's first turn is given: the seed, delivered like any manual context. */
export function slubSeedHandoff(
  plan: SlubRotationPlan,
  ids: {
    readonly id: OrchestrationV2ContextHandoff["id"];
    readonly threadId: OrchestrationV2ContextHandoff["threadId"];
    readonly targetRunId: OrchestrationV2ContextHandoff["targetRunId"];
    readonly toProviderThreadId: OrchestrationV2ContextHandoff["toProviderThreadId"];
    readonly createdAt: DateTime.Utc;
  },
): OrchestrationV2ContextHandoff {
  return {
    id: ids.id,
    transferId: null,
    threadId: ids.threadId,
    targetRunId: ids.targetRunId,
    fromProviderThreadIds: [],
    toProviderThreadId: ids.toProviderThreadId,
    coveredRunOrdinals: { from: 1, to: plan.lastRunOrdinal },
    strategy: "manual_context",
    status: "ready",
    summaryMessageId: null,
    summaryText: plan.seedText,
    createdByProviderInstanceId: null,
    createdAt: ids.createdAt,
    updatedAt: ids.createdAt,
  };
}

const failure = (message: string) => new SlubChainRotationError({ message });

/** The seed behind a divider, read on demand so thread snapshots carry nothing extra. */
export const slubChainSeedEffect = Effect.fn("SlubChainRotation.seed")(function* (
  input: SlubChainSeedInput,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threadId = ThreadId.make(input.threadId);
  const runId = RunId.make(input.runId);
  const records = yield* projections
    .getThreadRecords(threadId, ["runs", "turnItems", "contextHandoffs"], {
      latestRunLimit: 1,
      turnItemRunId: runId,
      turnItemTypes: ["user_message"],
    })
    .pipe(Effect.mapError((cause) => failure(`Could not read the thread: ${String(cause)}`)));
  const run = yield* projections
    .getRun(threadId, runId)
    .pipe(Effect.mapError((cause) => failure(`Could not read the run: ${String(cause)}`)));
  const latest = records.runs.reduce<OrchestrationV2Run | undefined>(
    (best, candidate) =>
      best === undefined || candidate.ordinal > best.ordinal ? candidate : best,
    undefined,
  );
  if (run === undefined) {
    return { seed: null, undone: false, canUndo: false } satisfies SlubChainSeedResult;
  }
  const mark = rotationMark(firstPrompt(records.turnItems, runId));
  const handoff = records.contextHandoffs.find(
    (candidate) => candidate.id === run.contextHandoffId,
  );
  return {
    seed: mark === undefined ? null : (handoff?.summaryText ?? null),
    undone: mark === "undone",
    canUndo: canUndoRotation({
      mark,
      runOrdinal: run.ordinal,
      latestRunOrdinal: latest?.ordinal ?? run.ordinal,
    }),
  } satisfies SlubChainSeedResult;
});

const TERMINAL_WAIT_MS = 30_000;

/**
 * Undo a summary rotation. Marks the fresh run as undone, which takes it out of the context
 * boundary so the thread's session is the earlier one again, then sends the same prompt once more.
 * The fresh run is interrupted first if it is still running.
 */
export const slubChainUndoEffect = Effect.fn("SlubChainRotation.undo")(function* (
  input: SlubChainSeedInput,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const random = yield* SecureRandom.SecureRandom;
  const threadId = ThreadId.make(input.threadId);
  const runId = RunId.make(input.runId);
  const readFailure = (cause: unknown) => failure(`Could not undo: ${String(cause)}`);

  const read = projections.getThreadRecords(threadId, ["runs", "turnItems"], {
    latestRunLimit: 1,
    turnItemRunId: runId,
    turnItemTypes: ["user_message"],
  });
  const before = yield* read.pipe(Effect.mapError(readFailure));
  const run = before.runs.find((candidate) => candidate.id === runId);
  const prompt = firstPrompt(before.turnItems, runId);
  const latest = before.runs.reduce<OrchestrationV2Run | undefined>(
    (best, candidate) =>
      best === undefined || candidate.ordinal > best.ordinal ? candidate : best,
    undefined,
  );
  if (
    run === undefined ||
    prompt === undefined ||
    !canUndoRotation({
      mark: rotationMark(prompt),
      runOrdinal: run.ordinal,
      latestRunOrdinal: latest?.ordinal ?? run.ordinal,
    })
  ) {
    return yield* failure("This new session can no longer be undone: the thread moved on.");
  }

  if (
    run.status !== "completed" &&
    run.status !== "failed" &&
    run.status !== "interrupted" &&
    run.status !== "cancelled"
  ) {
    yield* threadManagement
      .interruptThread({
        projectId: before.thread.projectId,
        commandId: CommandId.make(yield* random.uuidV4()),
        threadId,
        runId,
        reason: "Undoing the new session",
      })
      .pipe(Effect.mapError(readFailure));
    yield* threadManagement
      .waitForThread({
        projectId: before.thread.projectId,
        threadId,
        runId,
        timeoutMs: TERMINAL_WAIT_MS,
      })
      .pipe(Effect.mapError(readFailure));
    const stopped = yield* projections.getRun(threadId, runId).pipe(Effect.mapError(readFailure));
    if (stopped === undefined || OPEN_RUN_STATUSES.has(stopped.status)) {
      return yield* failure("The new session is still running; try again once it has stopped.");
    }
  }

  const setMark = Effect.fn("SlubChainRotation.setMark")(function* (mark: SlubRotationMark) {
    const now = yield* DateTime.now;
    const event = {
      id: yield* ids.allocate.event({ threadId }),
      type: "turn-item.updated" as const,
      threadId,
      runId,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
      payload: { ...prompt, slubRotation: mark, updatedAt: now },
    };
    yield* eventSink.write({ events: [event as never] });
  });

  yield* setMark("undone").pipe(Effect.mapError(readFailure));
  const message = yield* projections
    .getThreadRecords(threadId, ["messages"], { messageIds: [prompt.messageId] })
    .pipe(Effect.mapError(readFailure));
  const original = message.messages.find((candidate) => candidate.id === prompt.messageId);
  const sent = yield* threadManagement
    .sendToThread({
      projectId: before.thread.projectId,
      commandId: CommandId.make(yield* random.uuidV4()),
      threadId,
      messageId: MessageId.make(yield* random.uuidV4()),
      text: original?.text ?? prompt.text,
      attachments: original?.attachments ?? prompt.attachments,
      ...(run.modelSelection === undefined ? {} : { modelSelection: run.modelSelection }),
      mode: "auto",
      freshContext: false,
      createdBy: "user",
      creationSource: "web",
    })
    .pipe(
      Effect.tapError(() => setMark("summary").pipe(Effect.ignore)),
      Effect.mapError(readFailure),
    );
  return { rerunId: sent.run.id } satisfies SlubChainUndoResult;
});

/**
 * The services the seed and undo methods need beyond a connection's own. The websocket layer takes
 * them when it is built, so the per-connection handler context can stay as it is.
 */
export const slubChainContext = Effect.context<
  ProjectionStore.ProjectionStoreV2 | EventSink.EventSinkV2 | IdAllocator.IdAllocatorV2
>();
