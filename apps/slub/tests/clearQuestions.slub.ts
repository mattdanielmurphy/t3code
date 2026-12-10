import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type OrchestratorMcpFailure,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../../server/src/persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "../../server/src/orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../server/src/orchestration-v2/ThreadManagementService.ts";
import * as ThreadQuestions from "../../server/src/orchestration-v2/ThreadQuestions.ts";
import * as ProviderReplayHarness from "../../server/src/orchestration-v2/testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const database = SqlitePersistence.layerMemory;
const harness = ProviderReplayHarness.layerWithRegistry(
  { name: "clear-questions" },
  ProviderAdapterRegistry.layerFromAdapters([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: () => Effect.die("Reply-form changes do not start a provider"),
    },
  ]),
  { databaseLayer: database, runEffectWorker: false },
);
let seed = 0;
const questionsLayer = ThreadQuestions.layer.pipe(
  Layer.provide(
    Layer.succeed(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => new Uint8Array(size).fill(++seed)),
    ),
  ),
  Layer.provide(
    Layer.unwrap(
      Effect.map(Orchestrator.OrchestratorV2, (orchestrator) =>
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: orchestrator.dispatch,
        }),
      ),
    ),
  ),
);

it.effect("withdraws only obsolete questions and keeps other questions answerable", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const service = yield* ThreadQuestions.ThreadQuestions;
    const questions = service as typeof service & {
      readonly clear: (
        threadId: ThreadId,
        ids: readonly string[],
      ) => Effect.Effect<void, OrchestratorMcpFailure>;
    };
    const threadId = ThreadId.make("thread:withdraw-questions");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create:withdraw-questions"),
      threadId,
      projectId: ProjectId.make("project:withdraw-questions"),
      title: "Withdraw questions",
      modelSelection: { instanceId, model: "fixture" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* questions.ask(threadId, {
      questions: [
        { id: "completed", text: "Did the build finish?", required: true },
        { id: "format", text: "Which format?" },
      ],
    });
    yield* questions.clear(threadId, ["completed"]);
    yield* questions.clear(threadId, ["completed", "unknown"]);
    assert.deepEqual(
      (yield* projections.getThreadShell(threadId))?.openQuestions?.map(({ id }) => id),
      ["format"],
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send:withdraw-questions"),
      threadId,
      messageId: MessageId.make("message:withdraw-questions"),
      text: "Keep going",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
      context: {
        version: 1,
        records: [],
        questionAnswers: [{ questionId: "format", selections: [], text: "JSON", skipped: false }],
      },
    });
    const persisted = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(persisted.thread.openQuestions, []);
    assert.equal(
      persisted.messages[0]?.text,
      "Keep going\n\n## Answers\n\n> Which format?\n\nJSON",
    );
  }).pipe(
    Effect.provide(
      questionsLayer.pipe(
        Layer.provideMerge(
          Layer.merge(harness, ProjectionStore.layer.pipe(Layer.provide(database))),
        ),
      ),
    ),
  ),
);
