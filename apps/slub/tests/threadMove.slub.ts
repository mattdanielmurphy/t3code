// The real move command on the server's orchestration runtime, with the overlay's upstream edits.
// apps/slub has no dependency on these server packages, so reach them as the server does.
import * as NodeCrypto from "../../server/node_modules/@effect/platform-node/dist/NodeCrypto.js";
import * as NodeServices from "../../server/node_modules/@effect/platform-node/dist/NodeServices.js";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "../../../packages/provider-core/src/server/McpProviderSessions.ts";
import type * as ProviderAdapter from "../../../packages/provider-core/src/server/ProviderAdapter.ts";
import type { ProviderInstance } from "../../../packages/provider-core/src/server/driver.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../../server/src/config.ts";
import * as GitWorkflow from "../../server/src/git/GitWorkflowService.ts";
import * as McpSessionRegistryTestkit from "../../server/src/mcp/McpSessionRegistry.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "../../server/src/orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import { layerNoTaskFolders } from "../../server/src/orchestration-v2/ProviderTurnStartService.testkit.ts";
import * as RuntimeLayer from "../../server/src/orchestration-v2/runtimeLayer.ts";
import * as ThreadManagementService from "../../server/src/orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../server/src/persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../../server/src/project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../../server/src/project/ProjectEnrichmentService.ts";
import * as ProjectService from "../../server/src/project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../../server/src/project/ProjectSetupScriptRunner.ts";
import * as RepositoryIdentityResolver from "../../server/src/project/RepositoryIdentityResolver.ts";
import * as ModelManifest from "../../server/src/provider/ModelManifest.ts";
import * as ProviderInstanceRegistry from "../../server/src/provider/ProviderInstanceRegistry.ts";
import * as ScheduledTaskService from "../../server/src/scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../server/src/serverSettings.ts";
import * as SourceControlProviderRegistry from "../../server/src/sourceControl/SourceControlProviderRegistry.ts";
import * as CheckpointStore from "../../server/src/checkpointing/CheckpointStore.ts";
import * as VcsDriverRegistry from "../../server/src/vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../../server/src/vcs/VcsProcess.ts";
import * as WorkspacePaths from "../../server/src/workspace/WorkspacePaths.ts";
import * as SlubThreadMove from "../threadMoveServer.ts";

const SCRATCH = ProjectId.make("move-scratch");
const REPO_A = ProjectId.make("move-repo-a");
const REPO_A_CLONE = ProjectId.make("move-repo-a-clone");
const REPO_B = ProjectId.make("move-repo-b");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;

const driver = ProviderDriverKind.make("codex");
const providerInstance = {
  instanceId: modelSelection.instanceId,
  driverKind: driver,
  continuationIdentity: { driverKind: driver, continuationKey: "codex:test" },
  displayName: "Codex test",
  enabled: true,
  snapshot: { getSnapshot: Effect.succeed({}) } as unknown as ProviderInstance["snapshot"],
  orchestrationAdapter: {
    instanceId: modelSelection.instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: () => Effect.die("sessions are not used by thread move tests"),
  } as ProviderAdapter.ProviderAdapterV2["Service"],
  textGeneration: {} as ProviderInstance["textGeneration"],
} satisfies ProviderInstance;

const layerPlatform = Layer.mergeAll(
  Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({
    runForThread: () => Effect.succeed({ status: "no-script" }),
  }),
  Layer.mergeAll(NodeServices.layer, NodeCrypto.layer),
  Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
    resolveLink: () => Effect.die("unused"),
  }),
);
const layerServerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "slub-thread-move-",
});

const movedTasks: Array<{ threadIds: ReadonlyArray<ThreadId>; projectId: ProjectId }> = [];

const layerRuntime = Layer.mergeAll(
  RuntimeLayer.layer.pipe(Layer.provide(RuntimeLayer.layerProjectService)),
  RuntimeLayer.layerProjectService,
).pipe(
  Layer.provide(
    Layer.mock(ProjectEnrichmentService.ProjectEnrichmentService)({
      peek: () =>
        Effect.succeed({
          repositoryIdentity: null,
          faviconPath: null,
          repositoryIdentityResolved: false,
        }),
      getAvailable: () =>
        Effect.succeed({
          repositoryIdentity: null,
          faviconPath: null,
          repositoryIdentityResolved: false,
        }),
      invalidate: () => Effect.void,
    }),
  ),
  Layer.provide(
    Layer.mock(WorkspacePaths.WorkspacePaths)({
      normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
    }),
  ),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(
    CheckpointStore.layer.pipe(
      Layer.provide(
        VcsDriverRegistry.layer.pipe(
          Layer.provide(VcsProcess.layer),
          Layer.provide(layerServerConfig),
          Layer.provide(layerPlatform),
        ),
      ),
    ),
  ),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(
    Layer.merge(
      ModelManifest.layerTest,
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) =>
          Effect.succeed(instanceId === providerInstance.instanceId ? providerInstance : undefined),
        listInstances: Effect.succeed([providerInstance]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
  ),
  Layer.provide(
    Layer.merge(
      Layer.mock(GitWorkflow.GitWorkflowService)({
        pruneWorktrees: () => Effect.void,
        createWorktree: () => Effect.succeed({} as never),
      }),
      layerNoTaskFolders,
    ),
  ),
  Layer.provideMerge(layerPlatform),
);

const layerTest = SlubThreadMove.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        isScratchProject: (projectId) => Effect.succeed(projectId === SCRATCH),
        namedProjectsRoot: "/tmp/slub-move",
      }),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({
        moveThreadTasks: (input) => Effect.sync(() => void movedTasks.push(input)),
      }),
      Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({
        // Both repo-a folders and their worktrees are one repository.
        resolve: (cwd) =>
          Effect.succeed({
            canonicalKey: cwd.includes("repo-a") ? "github.com/x/a" : `local:${cwd}`,
          } as never),
      }),
    ),
  ),
  Layer.provideMerge(layerRuntime),
);

it.layer(layerTest)("moving a thread to another project", (it) => {
  const setup = Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    for (const [projectId, workspaceRoot] of [
      [SCRATCH, "/tmp/slub-move/scratch"],
      [REPO_A, "/tmp/slub-move/repo-a"],
      [REPO_A_CLONE, "/tmp/slub-move/repo-a-clone"],
      [REPO_B, "/tmp/slub-move/repo-b"],
    ] as const) {
      yield* projects
        .create({
          commandId: CommandId.make(`${projectId}-create`),
          projectId,
          title: projectId,
          workspaceRoot,
        })
        .pipe(Effect.ignore);
    }
  });
  const createThread = (name: string, projectId: ProjectId, worktreePath: string | null) =>
    Effect.gen(function* () {
      yield* setup;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make(`move-${name}`);
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`move-thread-${name}-create`),
        threadId,
        projectId,
        title: name,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: worktreePath === null ? null : ("feat" as never),
        worktreePath,
      });
      return threadId;
    });
  const shellOf = (threadId: ThreadId) =>
    Effect.flatMap(ThreadManagementService.ThreadManagementService, (threads) =>
      threads.getThreadShell(threadId),
    );
  const move = (input: Parameters<SlubThreadMove.SlubThreadMove["Service"]["move"]>[0]) =>
    Effect.flatMap(SlubThreadMove.SlubThreadMove, (service) => service.move(input));

  it.effect("moves an idle thread out of No project and undoes it", () =>
    Effect.gen(function* () {
      const threadId = yield* createThread("scratch", SCRATCH, "/tmp/slub-move/scratch/2026-notes");
      const moved = yield* move({ threadId, projectId: REPO_B });
      assert.equal(moved.toProjectId, REPO_B);
      assert.equal(moved.cwd, "/tmp/slub-move/repo-b");
      assert.equal(moved.folderChange, "next-turn");
      assert.equal((yield* shellOf(threadId))?.projectId, REPO_B);
      assert.isNull((yield* shellOf(threadId))?.worktreePath);
      assert.deepEqual(movedTasks.at(-1), { threadIds: [threadId], projectId: REPO_B });

      const back = yield* move({ threadId, undo: true });
      assert.equal(back.toProjectId, SCRATCH);
      const shell = yield* shellOf(threadId);
      assert.equal(shell?.projectId, SCRATCH);
      assert.equal(shell?.worktreePath, "/tmp/slub-move/scratch/2026-notes");
      const again = yield* move({ threadId, undo: true }).pipe(Effect.flip);
      assert.equal(again.message, "There is no move of this thread to undo.");
    }),
  );

  it.effect("keeps a git worktree within its repository", () =>
    Effect.gen(function* () {
      const threadId = yield* createThread("worktree", REPO_A, "/tmp/slub-move/repo-a-wt/feat");
      const moved = yield* move({ threadId, projectId: REPO_A_CLONE });
      assert.equal(moved.folderChange, "unchanged");
      const shell = yield* shellOf(threadId);
      assert.equal(shell?.projectId, REPO_A_CLONE);
      assert.equal(shell?.worktreePath, "/tmp/slub-move/repo-a-wt/feat");
      assert.equal(shell?.branch, "feat");
    }),
  );

  it.effect("refuses a git worktree thread moving to another repository", () =>
    Effect.gen(function* () {
      const threadId = yield* createThread("refused", REPO_A, "/tmp/slub-move/repo-a-wt/other");
      const error = yield* move({ threadId, projectId: REPO_B }).pipe(Effect.flip);
      assert.equal(
        error.message,
        `This thread works in a git worktree of another repository, so it cannot move to ${REPO_B}. Start a new thread there instead.`,
      );
      assert.equal((yield* shellOf(threadId))?.projectId, REPO_A);
    }),
  );

  it.effect("refuses moving into No project", () =>
    Effect.gen(function* () {
      const threadId = yield* createThread("into-scratch", REPO_B, null);
      const error = yield* move({ threadId, projectId: SCRATCH }).pipe(Effect.flip);
      assert.include(error.message, "cannot be moved into No project");
    }),
  );

  it.effect("moves a busy thread now; its folder changes after the turn", () =>
    Effect.gen(function* () {
      const threadId = yield* createThread("busy", REPO_A, null);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("move-busy-message"),
        threadId,
        messageId: MessageId.make("move-busy-message"),
        text: "Keep this run active.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const moved = yield* move({ threadId, projectId: REPO_B });
      assert.equal(moved.folderChange, "after-current-turn");
      assert.equal((yield* shellOf(threadId))?.projectId, REPO_B);
    }),
  );
});
