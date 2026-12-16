import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  OrchestratorMcpDelegateTaskInput,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as SqlitePersistence from "../../server/src/persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "../../server/src/orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EventSink from "../../server/src/orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../../server/src/orchestration-v2/ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../server/src/orchestration-v2/testkit/ProviderReplayHarness.ts";
import { sweep } from "../delegatedTaskElapsedServer.ts";

const decodeDelegate = Schema.decodeEffect(OrchestratorMcpDelegateTaskInput);
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "fixture" };
const db = SqlitePersistence.layerMemory;
const harness = ProviderReplayHarness.layerWithRegistry(
  { name: "elapsed-delegation" },
  ProviderAdapterRegistry.layerFromAdapters([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: () => Effect.die("This test does not start a provider"),
    },
  ]),
  { databaseLayer: db, runEffectWorker: false },
);

it.effect("only an explicit stop cancels work, and a check-in is durable and delivered once", () =>
  Effect.gen(function* () {
    const engine = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const parent = ThreadId.make("thread:elapsed-parent");
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make("parent"),
      threadId: parent,
      projectId: ProjectId.make("project:elapsed"),
      title: "Parent",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("start"),
      threadId: parent,
      messageId: MessageId.make("start"),
      text: "Delegate work",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    const run = (yield* projections.getThreadRecords(parent, ["runs"])).runs[0]!;
    const start = yield* DateTime.now;
    const assignments = [
      { title: "check_in", model: "fixture", elapsed: { action: "check_in" } },
      { title: "stop", model: "fable", elapsed: { action: "stop", minutes: 35 } },
      { title: "default", model: "fixture", elapsed: undefined },
      { title: "implicit", model: "fable", elapsed: undefined },
    ] as const;
    for (const { title, model, elapsed } of assignments) {
      const input = { task: "work", ...(elapsed === undefined ? {} : { elapsed }) };
      assert.deepEqual(yield* decodeDelegate(input), input);
      yield* engine.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(title),
        parentThreadId: parent,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "Work",
        title,
        modelSelection: { ...modelSelection, model },
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "agent",
        creationSource: "mcp",
        ...(input.elapsed && { elapsed: input.elapsed }),
      });
    }
    const tasks = (yield* projections.getThreadRecords(parent, ["subagents"])).subagents;
    const review = tasks.find((t) => t.title === "check_in")!,
      stop = tasks.find((t) => t.title === "stop")!;
    assert.deepEqual(Reflect.get(review, "elapsed"), {
      action: "check_in",
      minutes: 30,
      assignmentId: review.id,
      dueAt: DateTime.formatIso(DateTime.add(start, { minutes: 30 })),
    });
    const implicit = tasks.find((t) => t.title === "implicit")!;
    assert.deepEqual(Reflect.get(implicit, "elapsed"), {
      action: "check_in",
      minutes: 30,
      assignmentId: implicit.id,
      dueAt: DateTime.formatIso(DateTime.add(start, { minutes: 30 })),
    });
    // Finish one task before its check-in, then send a fresh assignment on its child thread.
    const childId = implicit.childThreadId!;
    const eventSink = yield* EventSink.EventSinkV2;
    const finishChild = Effect.fnUntraced(function* (label: string) {
      const childRun = (yield* projections.getThreadRecords(childId, ["runs"])).runs.toSorted(
        (a, b) => b.ordinal - a.ordinal,
      )[0]!;
      const now = yield* DateTime.now;
      yield* eventSink.write({
        commandId: CommandId.make(`command:runtime-reconcile:${label}`),
        events: [
          {
            id: EventId.make(`event:${label}-done`),
            type: "run.updated",
            threadId: childId,
            runId: childRun.id,
            occurredAt: now,
            payload: { ...childRun, status: "completed", completedAt: now },
          },
        ],
      });
      yield* engine.recoverDelegatedTask(childId);
    });
    yield* finishChild("original");
    yield* TestClock.adjust("10 minutes");
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("automatic"),
      messageId: MessageId.make("automatic"),
      threadId: childId,
      text: "Continue the assignment",
      attachments: [],
      createdBy: "agent",
      creationSource: "server",
      dispatchMode: { type: "queue_after_active" },
      notification: {
        source: { kind: "background_task" },
        outcome: "completed",
        summary: "Background work completed",
      },
    });
    const automatic = (yield* projections.getThreadRecords(parent, ["subagents"])).subagents.find(
      (t) => t.prompt === "Continue the assignment",
    );
    assert.isDefined(automatic);
    assert.deepEqual(Reflect.get(automatic!, "elapsed"), Reflect.get(implicit, "elapsed"));
    yield* finishChild("automatic");
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("follow-up"),
      threadId: childId,
      messageId: MessageId.make("follow-up"),
      text: "A separate task",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    const followup = (yield* projections.getThreadRecords(parent, ["subagents"])).subagents.find(
      (t) => t.prompt === "A separate task",
    );
    assert.isDefined(followup);
    assert.isUndefined(Reflect.get(followup!, "elapsed"));
    const readReviews = projections
      .getThreadRecords(parent, ["messages"])
      .pipe(
        Effect.map((r) =>
          r.messages.filter((m) => m.id.startsWith("message:delegated-task-check-in:")),
        ),
      );
    yield* TestClock.adjust("19 minutes");
    yield* sweep;
    assert.lengthOf(yield* readReviews, 0);
    yield* TestClock.adjust("1 minute");
    yield* sweep;
    yield* sweep;
    assert.lengthOf(yield* readReviews, 1);
    assert.isNull(
      (yield* projections.getThreadRecords(parent, ["subagents"])).subagents.find(
        (t) => t.id === review.id,
      )!.result,
    );
    yield* TestClock.adjust("5 minutes");
    yield* sweep;
    const after = (yield* projections.getThreadRecords(parent, ["subagents"])).subagents;
    assert.isDefined(after.find((t) => t.id === stop.id)?.cancelledRunId);
    assert.isUndefined(after.find((t) => t.id === review.id)?.cancelledRunId);
    assert.isUndefined(after.find((t) => t.title === "default")?.cancelledRunId);
    assert.lengthOf(yield* readReviews, 1);
  }).pipe(
    Effect.provide(
      Layer.unwrap(
        Effect.map(Orchestrator.OrchestratorV2, (engine) =>
          Layer.mock(ThreadManagement.ThreadManagementService)({
            cancelDelegatedTask: engine.cancelDelegatedTask,
            stopDelegatedTasks: () => Effect.void,
          }),
        ),
      ).pipe(
        Layer.provideMerge(
          Layer.mergeAll(harness, db, ProjectionStore.layer.pipe(Layer.provide(db))),
        ),
      ),
    ),
  ),
);
