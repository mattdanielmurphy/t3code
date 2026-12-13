import { EventId, type OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "../server/src/orchestration-v2/ProjectionStore.ts";

type DomainEvent = OrchestrationV2DomainEvent;

// Run inside EventSink's write transaction. A provider turn ending alone can leave live
// work behind, and a response already in this batch must win over cleanup.
export const closeInterruptedCommands = Effect.fn("Slub.closeInterruptedCommands")(function* (
  events: readonly DomainEvent[],
  store: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
) {
  const updates: DomainEvent[] = [];
  for (const stop of events) {
    if (
      stop.type !== "run.updated" ||
      stop.payload.status !== "interrupted" ||
      stop.payload.completedAt === null
    )
      continue;
    const { threadId, occurredAt } = stop;
    const { id: runId, completedAt, rootNodeId } = stop.payload;
    if (rootNodeId === null) continue;
    const { runtimeRequests } = yield* store.getThreadRecords(threadId, ["runtimeRequests"], {
      runtimeRequestStatuses: ["pending"],
    });
    const commands = runtimeRequests.filter(
      (request) =>
        request.kind === "command" &&
        request.status === "pending" &&
        request.decision === undefined &&
        request.responseCapability.type !== "message" &&
        !events.some(
          (event) =>
            event.type === "runtime-request.updated" &&
            event.threadId === threadId &&
            event.payload.id === request.id,
        ),
    );
    if (!commands.length) continue;
    const { nodes, turnItems } = yield* store.getThreadRecords(threadId, ["nodes", "turnItems"], {
      nodeIds: commands.map((request) => request.nodeId),
      turnItemTypes: ["approval_request"],
      turnItemStatuses: ["waiting"],
      turnItemRunIds: [runId],
    });
    for (const request of commands) {
      const node = nodes.find((candidate) => candidate.id === request.nodeId);
      if (
        node?.kind !== "approval_request" ||
        node.runId !== runId ||
        node.rootNodeId !== rootNodeId ||
        node.runtimeRequestId !== request.id ||
        node.providerTurnId !== request.providerTurnId ||
        node.status !== "waiting"
      )
        continue;
      const base = { threadId, runId, nodeId: node.id, occurredAt };
      const prefix = stop.id + ":command:" + request.id;
      updates.push({
        ...base,
        id: EventId.make(prefix),
        type: "runtime-request.updated",
        payload: {
          ...request,
          status: "cancelled",
          resolvedAt: completedAt,
          responseCapability: { type: "not_resumable", reason: "The run was interrupted." },
        },
      });
      if (!events.some((event) => event.type === "node.updated" && event.payload.id === node.id))
        updates.push({
          ...base,
          id: EventId.make(prefix + ":node"),
          type: "node.updated",
          payload: { ...node, status: "cancelled", completedAt },
        });
      for (const item of turnItems) {
        if (
          item.type !== "approval_request" ||
          item.requestId !== request.id ||
          item.nodeId !== node.id ||
          events.some((event) => event.type === "turn-item.updated" && event.payload.id === item.id)
        )
          continue;
        updates.push({
          ...base,
          id: EventId.make(prefix + ":item:" + item.id),
          type: "turn-item.updated",
          payload: { ...item, status: "cancelled", updatedAt: occurredAt, completedAt },
        });
      }
    }
  }
  return updates.length ? [...events, ...updates] : events;
});
