import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sqlite from "../../server/src/persistence/Sqlite.ts";
import * as EventSink from "../../server/src/orchestration-v2/EventSink.ts";
import * as EventStore from "../../server/src/orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";

const layer = EventSink.layer.pipe(
  Layer.provideMerge(Layer.merge(EventStore.layer, ProjectionStore.layer)),
  Layer.provide(Sqlite.layerMemory),
);

it.effect("closes two orphaned command approvals on interrupt and preserves other decisions", () =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make("project");
    const runId = RunId.make("stopped");
    const rootNodeId = NodeId.make("root");
    const providerInstanceId = ProviderInstanceId.make("test");
    const modelSelection = { instanceId: providerInstanceId, model: "fixture" };
    const base = { threadId, occurredAt: now };
    const run: OrchestrationV2Run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make("first"),
      rootNodeId,
      activeAttemptId: null,
      status: "running",
      requestedAt: now,
      startedAt: now,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    };
    const events: OrchestrationV2DomainEvent[] = [
      {
        ...base,
        id: EventId.make("create"),
        type: "thread.created",
        payload: {
          id: threadId,
          projectId: ProjectId.make("project"),
          title: "Work",
          createdBy: "user",
          creationSource: "web",
          providerInstanceId,
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          deletedAt: null,
          settledOverride: null,
          settledAt: null,
          snoozedUntil: null,
          snoozedAt: null,
          lastVisitedAt: null,
        },
      },
      { ...base, id: EventId.make("start"), type: "run.created", runId, payload: run },
    ];
    for (const [ordinal, key] of [
      "one",
      "two",
      "other",
      "question",
      "answered",
      "file",
    ].entries()) {
      const requestId = RuntimeRequestId.make(key);
      const nodeId = NodeId.make(key);
      const providerTurnId = ProviderTurnId.make("turn");
      const owner = key === "other" ? RunId.make("parallel") : runId;
      const common = {
        threadId,
        runId: owner,
        providerThreadId: null,
        providerTurnId,
        nativeItemRef: null,
        startedAt: now,
        completedAt: null,
        status: "waiting",
      } as const;
      const event = { ...base, nodeId, runId: owner };
      events.push(
        {
          ...event,
          id: EventId.make("node-" + key),
          type: "node.updated",
          payload: {
            ...common,
            id: nodeId,
            parentNodeId: rootNodeId,
            rootNodeId,
            kind: key === "question" ? "user_input_request" : "approval_request",
            countsForRun: false,
            runtimeRequestId: requestId,
            checkpointScopeId: null,
          },
        },
        {
          ...event,
          id: EventId.make("request-" + key),
          type: "runtime-request.updated",
          payload: {
            id: requestId,
            nodeId,
            providerTurnId,
            nativeRequestRef: null,
            kind: key === "question" ? "user_input" : key === "file" ? "file-read" : "command",
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: ProviderSessionId.make("session"),
            },
            createdAt: now,
            resolvedAt: null,
          },
        },
      );
      if (key === "one" || key === "two")
        events.push({
          ...event,
          id: EventId.make("item-" + key),
          type: "turn-item.updated",
          payload: {
            ...common,
            id: TurnItemId.make(key),
            nodeId,
            parentItemId: null,
            ordinal,
            title: null,
            updatedAt: now,
            type: "approval_request",
            requestId,
            requestKind: "command",
          },
        });
    }
    yield* sink.write({ events });
    const before = yield* store.getThreadRecords(threadId, ["runtimeRequests"]);
    assert.equal(before.runtimeRequests.length, 6);
    const answered = before.runtimeRequests.find((request) => request.id === "answered")!;
    yield* sink.write({
      events: [
        {
          ...base,
          id: EventId.make("answered"),
          type: "runtime-request.updated",
          nodeId: answered.nodeId,
          payload: { ...answered, status: "resolved", resolvedAt: now, decision: "decline" },
        },
        {
          ...base,
          id: EventId.make("stop"),
          type: "run.updated",
          runId,
          payload: { ...run, status: "interrupted", completedAt: now },
        },
      ],
    });
    const after = yield* store.getThreadRecords(threadId, [
      "runtimeRequests",
      "turnItems",
      "nodes",
    ]);
    for (const request of after.runtimeRequests) {
      if (request.id === "one" || request.id === "two") {
        assert.equal(request.status, "cancelled");
        assert.isUndefined(request.decision);
        assert.equal(after.nodes.find((node) => node.id === request.nodeId)?.status, "cancelled");
        assert.equal(
          after.turnItems.find((item) => item.nodeId === request.nodeId)?.status,
          "cancelled",
        );
      } else if (request.id === "answered") {
        assert.equal(request.decision, "decline");
      } else assert.equal(request.status, "pending");
    }
  }).pipe(Effect.provide(layer)),
);
