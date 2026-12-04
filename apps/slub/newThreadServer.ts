import {
  CommandId,
  EventId,
  MessageId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import {
  historicalMessage,
  renderHistory,
  selectHistory,
} from "../../packages/provider-core/src/server/handoffBudget.ts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as ThreadManagement from "../server/src/orchestration-v2/ThreadManagementService.ts";
import * as EventSink from "../server/src/orchestration-v2/EventSink.ts";
import * as ProviderRegistry from "../server/src/provider/ProviderRegistry.ts";
import {
  newThreadBriefPrompt,
  newThreadPath,
  newThreadTitle,
  SlubNewThreadError,
  type SlubNewThreadInput,
  type SlubNewThreadResult,
} from "./newThreadContract.ts";
import { threadLockLevel, withThreadLock } from "./thinkingEffort.ts";

const OPEN_RUNS = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
  "queued",
  "interrupting",
]);

export class SlubNewThread extends Context.Service<
  SlubNewThread,
  {
    readonly continue: (
      input: SlubNewThreadInput,
    ) => Effect.Effect<SlubNewThreadResult, SlubNewThreadError>;
  }
>()("@slub/desktop/newThreadServer/SlubNewThread") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* EventSink.EventSinkV2;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const random = yield* SecureRandom.SecureRandom;
  const inFlight = new Set<string>();
  const fail = (cause: unknown) => new SlubNewThreadError({ message: String(cause) });
  const commandId = () => Effect.map(random.uuidV4(), CommandId.make);

  const continueThread = Effect.fn("SlubNewThread.continue")(function* (input: SlubNewThreadInput) {
    if (inFlight.has(input.threadId))
      return yield* fail("A handoff is already being prepared for this thread.");
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        inFlight.add(input.threadId);
      }),
      () =>
        Effect.gen(function* () {
          const threadId = ThreadId.make(input.threadId);
          let projection = yield* threads
            .getThreadRecords(threadId, ["runs", "runtimeRequests", "turnItems"])
            .pipe(Effect.mapError(fail));
          const parent = projection.thread;
          if (parent.deletedAt !== null) return yield* fail("This thread has been deleted.");
          const catalog = yield* providers.getProviders;
          const provider = catalog.find(
            (candidate) => candidate.instanceId === parent.modelSelection.instanceId,
          );
          const enabled = yield* threads.isProviderInstanceEnabledForProject({
            projectId: parent.projectId,
            instanceId: parent.modelSelection.instanceId,
          });
          let decision = newThreadPath({
            busy: projection.runs.some((run) => OPEN_RUNS.has(run.status)),
            pendingRequest: projection.runtimeRequests.some(
              (request) => request.status === "pending",
            ),
            runnable:
              parent.archivedAt === null &&
              enabled &&
              provider !== undefined &&
              provider.status === "ready",
          });
          const links: string[] = [];
          const seen = new Set<string>();
          let ancestor: Pick<typeof parent, "id" | "title" | "lineage"> | null = parent;
          while (ancestor !== null && !seen.has(ancestor.id)) {
            seen.add(ancestor.id);
            links.unshift(
              formatThreadLink({ environmentId: null, threadId: ancestor.id }, ancestor.title),
            );
            ancestor =
              ancestor.lineage.parentThreadId === null
                ? null
                : yield* threads
                    .getThreadShell(ancestor.lineage.parentThreadId)
                    .pipe(Effect.mapError(fail));
          }
          let brief: string | null = null;
          if (decision.path === "agent") {
            const id = yield* commandId();
            const afterSequence = yield* threads
              .getThreadEventSequence(threadId)
              .pipe(Effect.mapError(fail));
            const briefCommand = {
              type: "message.dispatch" as const,
              commandId: id,
              threadId,
              messageId: MessageId.make(id),
              text: newThreadBriefPrompt(input.focus?.trim() ?? "", links),
              attachments: [],
              dispatchMode: { type: "start_immediately" as const },
              requireIdle: true,
              createdBy: "user" as const,
              creationSource: "web" as const,
            };
            const sent = yield* threads.dispatch(briefCommand).pipe(Effect.result);
            if (sent._tag === "Success") {
              const run = sent.success.storedEvents.find(
                (stored) =>
                  stored.event.type === "run.created" && stored.event.payload.threadId === threadId,
              )?.event;
              if (run?.type === "run.created") {
                const pendingRequest = threads
                  .streamStoredEventsFrom({
                    threadId,
                    afterSequence,
                    eventType: "runtime-request.updated",
                  })
                  .pipe(
                    Stream.filter(
                      (stored) =>
                        stored.event.type === "runtime-request.updated" &&
                        stored.event.payload.status === "pending",
                    ),
                    Stream.runHead,
                    Effect.as(null),
                  );
                const waited = yield* Effect.raceFirst(
                  threads.waitForThread({
                    projectId: parent.projectId,
                    threadId,
                    runId: run.payload.id,
                    timeoutMs: 180_000,
                  }),
                  pendingRequest,
                ).pipe(Effect.result);
                if (
                  waited._tag === "Success" &&
                  waited.success !== null &&
                  !waited.success.timedOut &&
                  waited.success.run?.status === "completed"
                ) {
                  const answer = yield* threads
                    .getThreadRecords(threadId, ["turnItems"], {
                      turnItemRunIds: [run.payload.id],
                      turnItemTypes: ["assistant_message"],
                    })
                    .pipe(Effect.mapError(fail));
                  brief =
                    answer.turnItems
                      .filter((item) => item.type === "assistant_message")
                      .map((item) => item.text)
                      .join("\n\n")
                      .trim() || null;
                  if (brief !== null && brief.split("\n").length > 120) brief = null;
                }
              }
            }
            if (brief === null) decision = { path: "history", reason: "brief-unavailable" };
          }
          if (brief === null) {
            projection = yield* threads
              .getThreadRecords(threadId, ["runs", "runtimeRequests", "turnItems"])
              .pipe(Effect.mapError(fail));
            const selected = selectHistory({
              messages: projection.turnItems.flatMap((item) => {
                const message = historicalMessage(item);
                return message === null ? [] : [message];
              }),
              coverage: `History handoff from ${parent.title}.`,
              budget: 64_000,
            });
            brief = `# ${parent.title}\n\n${links.join("\n")}\n\n${input.focus?.trim() ? `Requested focus: ${input.focus.trim()}\n\n` : ""}${renderHistory(selected.messages, selected.context)}`;
          }
          const title = newThreadTitle(parent.title, brief);
          const childId = ThreadId.make(yield* random.uuidV4());
          const selection = withThreadLock(
            parent.modelSelection,
            provider?.driver ?? "",
            threadLockLevel(parent.modelSelection),
          );
          const createCommand = {
            type: "thread.create" as const,
            commandId: yield* commandId(),
            threadId: childId,
            projectId: parent.projectId,
            title,
            titleRenamed: true,
            modelSelection: selection,
            runtimeMode: parent.runtimeMode,
            interactionMode: parent.interactionMode,
            continuationOf: parent.id,
            worktreePath: parent.worktreePath,
            branch: parent.branch,
            initialMessage: {
              messageId: MessageId.make(yield* random.uuidV4()),
              text: `Continuing from ${formatThreadLink({ environmentId: null, threadId }, parent.title)}\n\n${brief}`,
              attachments: [],
            },
            createdBy: "user" as const,
            creationSource: "web" as const,
            ...(parent.linkOrigin === undefined ? {} : { linkOrigin: parent.linkOrigin }),
          };
          const launched = yield* threads.dispatch(createCommand).pipe(Effect.mapError(fail));
          const childRun = launched.storedEvents.find(
            (stored) => stored.event.type === "run.created",
          )?.event;
          const lastRun = projection.runs.toSorted((a, b) => b.ordinal - a.ordinal)[0];
          const now = yield* DateTime.now;
          const notice: OrchestrationV2TurnItem = {
            id: TurnItemId.make(yield* random.uuidV4()),
            threadId,
            runId: lastRun?.id ?? null,
            nodeId: lastRun?.rootNodeId ?? null,
            providerThreadId: lastRun?.providerThreadId ?? null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: Math.max(0, ...projection.turnItems.map((item) => item.ordinal)) + 1,
            status: "completed",
            title: `Continued in ${title}`,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "thread_created",
            targetProviderInstanceId: selection.instanceId,
            targetModel: selection.model,
            targetThreadId: childId,
            targetRunId: childRun?.type === "run.created" ? childRun.payload.id : null,
          };
          yield* events
            .write({
              events: [
                {
                  id: EventId.make(yield* random.uuidV4()),
                  type: "turn-item.updated",
                  threadId,
                  ...(lastRun === undefined ? {} : { runId: lastRun.id }),
                  providerInstanceId: parent.providerInstanceId,
                  occurredAt: now,
                  payload: notice,
                },
              ],
            })
            .pipe(Effect.mapError(fail));
          return { threadId: childId, parentThreadId: threadId, title, ...decision };
        }),
      () =>
        Effect.sync(() => {
          inFlight.delete(input.threadId);
        }),
    );
  });
  const service = { continue: continueThread };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      liveService = service;
    }),
    () =>
      Effect.sync(() => {
        if (liveService === service) liveService = undefined;
      }),
  );
  return service;
});

let liveService: SlubNewThread["Service"] | undefined;
export const layer = Layer.effect(SlubNewThread, make);
export const slubNewThreadEffect = Effect.fn("slubNewThreadEffect")(function* (
  input: SlubNewThreadInput,
) {
  const service = Option.getOrUndefined(yield* Effect.serviceOption(SlubNewThread)) ?? liveService;
  if (service === undefined)
    return yield* new SlubNewThreadError({
      message: "Thread handoff is unavailable on this server.",
    });
  return yield* service.continue(input);
});
