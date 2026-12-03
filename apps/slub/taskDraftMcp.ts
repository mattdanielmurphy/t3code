import { OrchestratorMcpFailure, ThreadId } from "@t3tools/contracts";
// @effect-diagnostics nodeBuiltinImport:off -- Each explicit MCP mutation needs a fresh operation identity.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as McpToolAccess from "../server/src/mcp/McpToolAccess.ts";
import * as Invocation from "../server/src/mcp/McpInvocationContext.ts";
import * as Threads from "../server/src/orchestration-v2/ThreadManagementService.ts";
import { TaskDraftStore } from "./taskDraftServer.ts";
import { TaskDraft } from "./taskDraftContract.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [Invocation.McpInvocationContext, Threads.ThreadManagementService, TaskDraftStore],
};
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
export const TaskDraftToolkit = Toolkit.make(
  Tool.make("t3_drafts_list", {
    ...shared,
    description:
      "List this server's unsent new-task drafts, including their text and attachment counts. Existing thread composers are private to each device. Set includeDiscarded to find drafts restorable for seven days.",
    parameters: Schema.Struct({ includeDiscarded: Schema.optionalKey(Schema.Boolean) }),
    success: Schema.Struct({
      drafts: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          projectId: Schema.String,
          title: Schema.String,
          text: Schema.String,
          attachmentCount: Schema.Number,
          updatedAt: Schema.String,
          device: Schema.String,
          deletedAt: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  }).annotate(Tool.Readonly, true),
  Tool.make("t3_draft_read", {
    ...shared,
    description:
      "Read one server-synced new-task draft, its revision, settings, attachments, and discard provenance.",
    parameters: Schema.Struct({ id: Id }),
    success: Schema.NullOr(TaskDraft),
  }).annotate(Tool.Readonly, true),
  Tool.make("t3_draft_discard", {
    ...shared,
    description:
      "Discard a new-task draft on every device, only when the user asks or has authorized draft cleanup. Records the calling thread and optional note. Undo remains available for seven days.",
    parameters: Schema.Struct({ id: Id, note: Schema.optionalKey(Schema.String) }),
    success: TaskDraft,
  }).annotate(Tool.Destructive, true),
  Tool.make("t3_draft_restore", {
    ...shared,
    description:
      "Restore a discarded new-task draft on every device within seven days. Sent drafts cannot be restored.",
    parameters: Schema.Struct({ id: Id }),
    success: TaskDraft,
  }).annotate(Tool.Destructive, false),
);

const failure = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "Could not access task drafts.",
  });
export const listDrafts = Effect.fn("mcp.listTaskDrafts")(function* (input: {
  readonly includeDiscarded?: boolean;
}) {
  const store = yield* TaskDraftStore;
  const drafts = yield* store.list().pipe(Effect.mapError(failure));
  return {
    drafts: drafts
      .filter(
        (draft) =>
          draft.deletedAt === null || (input.includeDiscarded && draft.deletion === "discarded"),
      )
      .map((draft) => ({
        id: draft.id,
        projectId: draft.content.projectId,
        title: draft.content.text.trim().split("\n")[0] ?? "",
        text: draft.content.text,
        attachmentCount: draft.content.attachments.length,
        updatedAt: draft.updatedAt,
        device: draft.device,
        deletedAt: draft.deletedAt,
      })),
  };
});
export const readDraft = Effect.fn("mcp.readTaskDraft")(function* (input: { readonly id: string }) {
  return yield* (yield* TaskDraftStore).read(input.id).pipe(Effect.mapError(failure));
});
export const discardDraft = Effect.fn("mcp.discardTaskDraft")(function* (input: {
  readonly id: string;
  readonly note?: string;
}) {
  const scope = yield* Invocation.McpInvocationContext;
  const threads = yield* Threads.ThreadManagementService;
  const threadId = scope.thread?.threadId;
  const thread = threadId
    ? yield* threads.getThreadShell(ThreadId.make(threadId)).pipe(Effect.mapError(failure))
    : null;
  const store = yield* TaskDraftStore;
  return yield* store
    .change(
      { ...input, operationId: NodeCrypto.randomUUID(), action: "discard" },
      threadId ? { threadId, title: thread?.title ?? threadId } : undefined,
    )
    .pipe(Effect.mapError(failure));
});
export const restoreDraft = Effect.fn("mcp.restoreTaskDraft")(function* (input: {
  readonly id: string;
}) {
  return yield* (yield* TaskDraftStore)
    .change({ ...input, operationId: NodeCrypto.randomUUID(), action: "restore" })
    .pipe(Effect.mapError(failure));
});

export const layer = McpToolAccess.toLayer(TaskDraftToolkit, {
  t3_drafts_list: McpToolAccess.reads(listDrafts),
  t3_draft_read: McpToolAccess.reads(readDraft),
  t3_draft_discard: McpToolAccess.writes(discardDraft),
  t3_draft_restore: McpToolAccess.writes(restoreDraft),
});
