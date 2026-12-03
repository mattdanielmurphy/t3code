import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { EnvironmentId, ThreadId, ProviderInstanceId } from "@t3tools/contracts";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- Reads the production registrar in an isolated test; never registers a tool directly.
import { McpServer } from "effect/ai";
import {
  toolkitRegistration,
  layerInProcessMcpServer,
} from "../../server/src/mcp/McpHttpServer.ts";
import * as Invocation from "../../server/src/mcp/McpInvocationContext.ts";
import * as Threads from "../../server/src/orchestration-v2/ThreadManagementService.ts";
import { liveThreadShell } from "../../server/src/mcp/McpToolAccess.testkit.ts";
import { make, TaskDraftStore } from "../taskDraftServer.ts";
import {
  TaskDraftToolkit,
  layer,
  listDrafts,
  readDraft,
  discardDraft,
  restoreDraft,
} from "../taskDraftMcp.ts";
import type { TaskDraftContent } from "../taskDraftContract.ts";

const content: TaskDraftContent = {
  projectId: "project",
  text: "words",
  attachments: [],
  modelSelection: null,
  runtimeMode: null,
  interactionMode: null,
  workspace: { mode: "local", branch: null, worktreePath: null, startFromOrigin: false },
};

const threadId = ThreadId.make("cleanup");
const scope: Invocation.McpInvocationScope = {
  environmentId: EnvironmentId.make("server"),
  requestNamespace: "session",
  thread: {
    threadId,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerSessionId: "session",
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
const storeLayer = Layer.effect(TaskDraftStore, make()).pipe(
  Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
);
const threadLayer = Layer.mock(Threads.ThreadManagementService)({
  getThreadShell: () => Effect.succeed({ ...liveThreadShell(threadId), title: "Finished tasks" }),
});

it.effect(
  "lists and reads drafts, records cleanup provenance, and allows discard again after undo",
  () =>
    Effect.gen(function* () {
      const store = yield* TaskDraftStore;
      yield* store.save({
        id: "a",
        operationId: "initial",
        device: "iPhone",
        baseRevision: 0,
        content,
      });
      expect((yield* listDrafts({})).drafts[0]).toMatchObject({
        id: "a",
        projectId: "project",
        text: "words",
        attachmentCount: 0,
        device: "iPhone",
      });
      expect((yield* readDraft({ id: "a" }))?.revision).toBe(1);
      const discarded = yield* discardDraft({ id: "a", note: "Already completed" });
      expect(discarded).toMatchObject({
        clearedByThreadId: "cleanup",
        clearedByTitle: "Finished tasks",
        note: "Already completed",
        deletion: "discarded",
      });
      expect((yield* listDrafts({})).drafts).toHaveLength(0);
      expect((yield* listDrafts({ includeDiscarded: true })).drafts).toHaveLength(1);
      yield* restoreDraft({ id: "a" });
      expect((yield* readDraft({ id: "a" }))?.deletedAt).toBeNull();
      yield* discardDraft({ id: "a" });
      expect((yield* readDraft({ id: "a" }))?.deletedAt).not.toBeNull();
    }).pipe(
      Effect.provide(Layer.mergeAll(storeLayer, threadLayer)),
      Effect.provideService(Invocation.McpInvocationContext, scope),
    ),
);

it.effect("registers all four draft tools through the production MCP registrar", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    expect(server.tools.map((item) => item.tool.name)).toEqual(
      expect.arrayContaining([
        "t3_drafts_list",
        "t3_draft_read",
        "t3_draft_discard",
        "t3_draft_restore",
      ]),
    );
  }).pipe(
    Effect.provide(
      toolkitRegistration(TaskDraftToolkit, layer).pipe(
        Layer.provideMerge(layerInProcessMcpServer),
        Layer.provide(storeLayer),
        Layer.provide(threadLayer),
      ),
    ),
  ),
);
