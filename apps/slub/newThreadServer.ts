import { CommandId, MessageId, ThreadId } from "@t3tools/contracts";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import {
  historicalMessage,
  renderHistory,
  selectHistory,
} from "../../packages/provider-core/src/server/handoffBudget.ts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as ThreadManagement from "../server/src/orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../server/src/provider/ProviderRegistry.ts";
import {
  newThreadBriefPrompt,
  handoffSeedText,
  newThreadPath,
  SlubNewThreadError,
  type SlubNewThreadInput,
  type SlubNewThreadResult,
} from "./newThreadContract.ts";
import { queueHandoffSeed } from "./chainRotationServer.ts";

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
          queueHandoffSeed(threadId, handoffSeedText(threadId, brief));
          return { threadId, parentThreadId: threadId, title: parent.title, ...decision };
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
