import { CommandId, MessageId, NodeId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as Scheduler from "../server/src/scheduling/Scheduler.ts";
import * as Orchestrator from "../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../server/src/orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../server/src/orchestration-v2/ThreadManagementService.ts";

export const sweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;
  const due = yield* sql<{
    thread_id: string;
    subagent_id: string;
    action: "stop" | "check_in";
    minutes: number;
    assignment_id: string;
  }>`SELECT task.thread_id, task.subagent_id,
          json_extract(task.payload_json, '$.elapsed.action') AS action,
          json_extract(task.payload_json, '$.elapsed.minutes') AS minutes,
          json_extract(task.payload_json, '$.elapsed.assignmentId') AS assignment_id
        FROM orchestration_v2_projection_subagents task
        INNER JOIN orchestration_v2_projection_threads parent ON parent.thread_id = task.thread_id
        WHERE json_extract(task.payload_json, '$.elapsed.dueAt') <= ${DateTime.formatIso(now)}
          AND json_extract(task.payload_json, '$.result') IS NULL
          AND parent.deleted_at IS NULL
          AND (json_extract(task.payload_json, '$.elapsed.action') = 'stop' OR (
            parent.archived_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM orchestration_v2_projection_messages m
              WHERE m.message_id = 'message:delegated-task-check-in:' || json_extract(task.payload_json, '$.elapsed.assignmentId')
            )
          ))`.pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        threadId: ThreadId.make(row.thread_id),
        taskId: NodeId.make(row.subagent_id),
        elapsed: { action: row.action, minutes: row.minutes, assignmentId: row.assignment_id },
      })),
    ),
    NodeSqliteClient.readOnly,
  );
  yield* Effect.forEach(
    due,
    ({ threadId, taskId, elapsed }) =>
      Effect.gen(function* () {
        const parent = yield* projections.getThreadRecords(threadId, ["subagents"], {
          subagentIds: [taskId],
        });
        const task = parent.subagents.find((t) => t.id === taskId);
        if (
          !task ||
          task.result !== null ||
          task.childThreadId === null ||
          parent.thread.deletedAt !== null
        )
          return;
        const { childThreadId } = task;
        if (elapsed.action === "stop") {
          const commandId = CommandId.make(`server:delegated-task-deadline:${task.id}`);
          const reason = `Delegated task reached its ${elapsed.minutes}-minute elapsed deadline.`;
          const cancellation = {
            parentThreadId: threadId,
            taskId,
            command: {
              type: "thread.stop" as const,
              commandId,
              threadId: childThreadId,
              stopDelegatedTasks: false,
              reason,
            },
            onlyIfUnfinished: true,
            stopDescendants: (remoteDispatch: Orchestrator.OrchestratorV2["Service"]["dispatch"]) =>
              threads.stopDelegatedTasks({
                threadId: childThreadId,
                commandId,
                reason,
                remoteDispatch,
              }),
          };
          yield* threads.cancelDelegatedTask(cancellation);
          return;
        }
        if (parent.thread.archivedAt !== null) return;
        yield* engine.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`server:delegated-task-check-in:${elapsed.assignmentId}`),
          threadId,
          messageId: MessageId.make(`message:delegated-task-check-in:${elapsed.assignmentId}`),
          text: `Delegated task ${task.id} has reached its ${elapsed.minutes}-minute check-in and can keep working. Review its progress and decide whether to leave it running, steer it, hand it off, or ask the user for a decision.`,
          notification: {
            source: { kind: "delegated_task", taskIds: [task.id], childThreadId },
            outcome: "updated",
            summary: `Progress review for ${task.title ?? "delegated task"}`,
          },
          createdBy: "agent",
          creationSource: "server",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Delegated task elapsed action failed", { threadId, taskId, cause }),
        ),
      ),
    { concurrency: 4, discard: true },
  );
});

// Persistent deadlines catch up on boot and wake from sleep, even after a session changes.
export const start = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The Slub index belongs to the overlay. Upstream keeps its migration numbering.
  yield* sql`CREATE INDEX IF NOT EXISTS slub_delegated_task_elapsed_due
    ON orchestration_v2_projection_subagents (json_extract(payload_json, '$.elapsed.dueAt'))
    WHERE json_extract(payload_json, '$.elapsed.dueAt') IS NOT NULL
      AND json_extract(payload_json, '$.result') IS NULL`;
  yield* (yield* Scheduler.Scheduler).register("slub-delegated-task-elapsed", sweep);
});
