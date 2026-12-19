import {
  AuthSessionId,
  type MilestoneEvent as MilestoneEventValue,
  MilestoneEvent,
  MilestoneId,
  type MilestoneFilter,
  ProjectId,
  isHootiePilotThread,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Schedule from "effect/Schedule";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema, type McpServer } from "effect/ai";

import * as SessionStore from "../auth/SessionStore.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as HootieReplyTokens from "../hootie/HootieReplyTokens.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as MilestoneHub from "./MilestoneHub.ts";

// Matches the hub's buffer, so a poll can drain everything it keeps at once.
const MAX_EVENTS = 1_000;
const DEFAULT_EVENTS = 100;

const includeSubagentChildren = Schema.optional(
  Schema.Boolean.annotate({
    description: "Also subagent threads and runs another run invoked.",
  }),
);
const workflowRunIds = Schema.optional(Schema.Array(TrimmedNonEmptyString));

const Parameters = Schema.Struct({
  projectIds: Schema.optional(Schema.Array(ProjectId)),
  threadIds: Schema.optional(Schema.Array(ThreadId)),
  workflowRunIds: Schema.optional(
    Schema.Array(TrimmedNonEmptyString).annotate({
      description: "Workflow runs, for the threads that are their agent steps.",
    }),
  ),
  includeSubagentChildren,
});

const WorkflowParameters = Schema.Struct({
  workflows: Schema.optional(
    Schema.Array(TrimmedNonEmptyString).annotate({ description: "Workflow names." }),
  ),
  workflowRunIds,
  includeSubagentChildren,
});

const DESCRIPTIONS: Record<MilestoneEventValue["type"], string> = {
  "thread.run_settled": "A thread's turn ended: completed, failed, interrupted or cancelled.",
  "thread.needs_input": "An agent waits on a person to answer a question or approve an action.",
  "thread.input_resolved": "A question or approval an agent waited on was answered, or lapsed.",
  "thread.guest_request": "A guest on a shared thread asked for something.",
  "thread.guest_request_resolved": "A guest's request was sent, dismissed, or its link closed.",
  "thread.hootie_addressed":
    "A message from the owner to Hootie. Subscribe with the exact dedicated threadId. Process each askId once and reply with t3_hootie_answer and its replyToken. An unanswered conversation ask can be replayed after reconnect.",
  "pr.watch_wake": "A watched pull request changed and woke its thread.",
  "workflow.run_started": "A workflow run started.",
  "workflow.needs_input": "A workflow run asks a person a question.",
  "workflow.input_resolved":
    "A workflow run's question was answered, timed out, withdrawn, or ended with its run.",
  "workflow.run_paused": "A workflow run paused: a step failed, or someone paused it.",
  "workflow.run_resumed": "A paused workflow run went on again.",
  "workflow.run_ended": "A workflow run ended: completed, stopped, skipped or cancelled.",
};

/**
 * Each milestone type as an MCP event type (SEP-3415), for outside clients to poll, stream or
 * receive by webhook. Cursors are the hub's, so a client that was away catches up on what the
 * hub still keeps. Workflow runs have no project or thread, so their types are narrowed by
 * workflow and run.
 */
export const make = Effect.gen(function* () {
  const hub = yield* MilestoneHub.MilestoneHub;
  const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);
  // A webhook subscription outlives its request, so it ends itself when the client's session does.
  const untilRevoked = Effect.fnUntraced(function* <A, E>(items: Stream.Stream<A, E>) {
    const scope = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
    const sessionId = Option.getOrUndefined(scope)?.client?.sessionId;
    if (sessionId === undefined || Option.isNone(sessions)) return items;
    const revoked = sessions.value.awaitInvalidation(AuthSessionId.make(sessionId)).pipe(
      Effect.ignore,
      Effect.andThen(
        Effect.fail(
          new McpSchema.Forbidden({
            message: "Access revoked",
            data: { reason: "Access revoked" },
          }),
        ),
      ),
    );
    return items.pipe(Stream.interruptWhen(revoked));
  });
  const digest = yield* Effect.service(Digest.Digest).pipe(Effect.provide(Digest.layerWebCrypto));
  // TODO(#41158): drop this bridge for clients predating SEP-3415 (ChatGPT, @ai-sdk/mcp).
  // They take an event's eventId as its webhook-id, which allows only [A-Za-z0-9_-], so the
  // eventId is a hash of the milestone id, the same in every delivery mode.
  const occurrence = (event: MilestoneEventValue) =>
    Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(event.id)), (hash) => ({
      eventId: `evt_${Base64Url.encode(hash).slice(0, 22)}`,
      timestamp: event.occurredAt,
      data: event,
    }));
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const readSettings = Option.isNone(settings)
    ? Effect.undefined
    : settings.value.getSettings.pipe(Effect.orElseSucceed(() => undefined));
  const projections = Option.getOrUndefined(
    yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2),
  );
  const tokens = Option.getOrUndefined(
    yield* Effect.serviceOption(HootieReplyTokens.HootieReplyTokens),
  );
  const forbidden = () =>
    new McpSchema.Forbidden({
      message: "Only Hootie's designated sign-in and thread may subscribe.",
    });
  // Other chats can share the sign-in. Allow one receiver for the dedicated thread at a time.
  const activeConversations = new Set<ThreadId>();
  const hootieGate: HootieGate = {
    admit: Effect.fnUntraced(function* (filter) {
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const client = scope?.client;
      if (scope?.thread !== undefined || client === undefined || client.linked === true) {
        return yield* forbidden();
      }
      const settings = yield* readSettings;
      const pilot = settings?.hootiePilot;
      const dedicated = settings?.hootieConversation;
      const exactThread = filter.threadIds?.length === 1 ? filter.threadIds[0] : undefined;
      if (
        dedicated != null &&
        exactThread === dedicated.threadId &&
        !isHootiePilotThread(pilot, dedicated.threadId)
      ) {
        if (
          client.sessionId !== dedicated.clientSessionId ||
          client.access === "read-only" ||
          filter.includeSubagentChildren === true ||
          filter.projectIds !== undefined ||
          filter.workflowRunIds !== undefined ||
          projections === undefined ||
          tokens === undefined
        ) {
          return yield* forbidden();
        }
        yield* Effect.acquireRelease(
          Effect.suspend(() => {
            if (activeConversations.has(dedicated.threadId)) {
              return Effect.fail(
                new McpSchema.Forbidden({
                  message: "This Hootie conversation already has a receiver.",
                }),
              );
            }
            activeConversations.add(dedicated.threadId);
            return Effect.void;
          }),
          () =>
            Effect.sync(() => {
              activeConversations.delete(dedicated.threadId);
            }),
        );
        const nextAsk = Effect.gen(function* () {
          const current = yield* readSettings;
          if (
            current?.hootieConversation?.threadId !== dedicated.threadId ||
            current.hootieConversation.clientSessionId !== client.sessionId ||
            isHootiePilotThread(current.hootiePilot, dedicated.threadId)
          )
            return yield* forbidden();
          const thread = yield* projections.findThread(dedicated.threadId).pipe(
            Effect.tapError((error) => Effect.logWarning("Hootie conversation read failed", error)),
            Effect.orElseSucceed(() => null),
          );
          if (thread?.deletedAt != null) return yield* forbidden();
          if (thread?.hootie?.conversation !== true) return null;
          const ask = thread.hootie.exchanges.find((exchange) => exchange.answer === undefined);
          if (ask === undefined) return null;
          return { thread, ask };
        });
        // A webhook retries one occurrence itself. A recreated subscription reads the same
        // unanswered head with the same ask ID, even after a server restart or an old cursor.
        const items = Stream.fromEffect(nextAsk).pipe(
          Stream.repeat(Schedule.spaced("2 seconds")),
          Stream.filter((item) => item !== null),
          Stream.changesWith((a, b) => a.ask.id === b.ask.id),
          Stream.mapEffect(({ thread, ask }) =>
            Effect.gen(function* () {
              const event = yield* occurrence({
                id: MilestoneId.make(`thread.hootie_addressed:${thread.id}:${ask.id}`),
                type: "thread.hootie_addressed",
                occurredAt: ask.askedAt,
                threadId: thread.id,
                projectId: thread.projectId,
                parentThreadId: null,
                isSubagentChild: false,
                actor: { type: "user" },
                askId: ask.id,
                text: ask.text,
                replyToken: yield* tokens.sign(thread.id, ask.id),
                answerBefore: null,
              });
              return { _tag: "Event" as const, cursor: event.eventId, ...event };
            }),
          ),
        );
        return { mode: "conversation" as const, items };
      }
      if (!pilot?.clientSessionIds.includes(client.sessionId)) return yield* forbidden();
      return { mode: "pilot" as const, sessionId: client.sessionId };
    }),
    keep: (sessionId, event) =>
      Effect.map(
        readSettings,
        (settings) =>
          settings !== undefined &&
          settings.hootiePilot.clientSessionIds.includes(sessionId) &&
          event.threadId !== null &&
          isHootiePilotThread(settings.hootiePilot, event.threadId),
      ),
  };
  const context = { hub, untilRevoked, occurrence, hootieGate };
  const isWorkflow = (payload: (typeof MilestoneEvent.members)[number]) =>
    payload.fields.type.literal.startsWith("workflow.");
  return {
    threads: MilestoneEvent.members
      .filter((payload) => !isWorkflow(payload))
      .map((payload) => eventOf(context, payload, Parameters)),
    workflows: MilestoneEvent.members
      .filter(isWorkflow)
      .map((payload) => eventOf(context, payload, WorkflowParameters)),
  };
});

interface HootieGate {
  readonly admit: (filter: MilestoneFilter) => Effect.Effect<
    | { readonly mode: "pilot"; readonly sessionId: string }
    | {
        readonly mode: "conversation";
        readonly items: Stream.Stream<
          McpServer.EventStreamItem<MilestoneEventValue>,
          McpSchema.Forbidden
        >;
      },
    McpSchema.Forbidden,
    import("effect/Scope").Scope
  >;
  readonly keep: (sessionId: string, event: MilestoneEventValue) => Effect.Effect<boolean>;
}

const eventOf = <P extends typeof Parameters | typeof WorkflowParameters>(
  {
    hub,
    untilRevoked,
    occurrence,
    hootieGate,
  }: {
    readonly hootieGate?: HootieGate;
    readonly hub: MilestoneHub.MilestoneHub["Service"];
    readonly occurrence: (event: MilestoneEventValue) => Effect.Effect<{
      readonly eventId: string;
      readonly timestamp: string;
      readonly data: MilestoneEventValue;
    }>;
    readonly untilRevoked: <A, E>(
      items: Stream.Stream<A, E>,
    ) => Effect.Effect<Stream.Stream<A, E | McpSchema.Forbidden>>;
  },
  payload: (typeof MilestoneEvent.members)[number],
  parameters: P,
) => {
  const type = payload.fields.type.literal;
  const filterOf = (args: P["Type"]): MilestoneFilter => ({ ...args, types: [type] });
  const hootie = type === "thread.hootie_addressed" ? hootieGate : undefined;
  return {
    name: type,
    description: DESCRIPTIONS[type],
    parameters,
    payload,
    // Webhook and push only: a poll would hand an ask's reply token to any signed-in client.
    poll: hootie
      ? undefined
      : (args, request) =>
          hub
            .read({
              cursor: request.cursor,
              maxAgeMs: request.maxAgeMs,
              filter: filterOf(args),
              limit: Math.min(request.maxEvents ?? DEFAULT_EVENTS, MAX_EVENTS),
            })
            .pipe(
              Effect.flatMap((page) =>
                Effect.map(
                  Effect.forEach(page.events, ({ event }) => occurrence(event)),
                  (events) => ({
                    ...page,
                    events,
                  }),
                ),
              ),
            ),
    stream: Effect.fn("MilestoneEvents.stream")(function* (
      args: P["Type"],
      request: McpServer.EventStreamRequest,
    ) {
      const admitted = hootie === undefined ? undefined : yield* hootie.admit(filterOf(args));
      if (admitted?.mode === "conversation") {
        return {
          cursor: request.cursor,
          truncated: false,
          items: yield* untilRevoked(admitted.items),
        };
      }
      const followed = yield* hub.follow({
        cursor: request.cursor,
        maxAgeMs: request.maxAgeMs,
        filter: filterOf(args),
      });
      const { cursor, truncated } = followed;
      const items =
        hootie === undefined || admitted === undefined
          ? followed.items
          : followed.items.pipe(
              Stream.filterEffect((item) =>
                item._tag === "Milestone"
                  ? hootie.keep(admitted.sessionId, item.event)
                  : Effect.succeed(true),
              ),
            );
      return {
        cursor,
        truncated,
        items: yield* untilRevoked(
          items.pipe(
            Stream.mapEffect(
              (item): Effect.Effect<McpServer.EventStreamItem<MilestoneEventValue>> =>
                item._tag === "Milestone"
                  ? Effect.map(occurrence(item.event), (event) => ({
                      _tag: "Event" as const,
                      cursor: item.cursor,
                      ...event,
                    }))
                  : Effect.succeed(item),
            ),
          ),
        ),
      };
    }),
  } satisfies McpServer.EventOptions<P, typeof payload, never>;
};
