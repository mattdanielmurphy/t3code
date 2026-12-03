import * as Schema from "effect/Schema";
import { ModelSelection } from "../../packages/contracts/src/modelSelection.ts";
import {
  RuntimeMode,
  ProviderInteractionMode,
} from "../../packages/contracts/src/providerPolicy.ts";
import {
  ChatImageAttachment,
  ChatFileAttachment,
} from "../../packages/contracts/src/chatAttachment.ts";

export class TaskDraftError extends Schema.TaggedError<TaskDraftError>()("TaskDraftError", {
  message: Schema.String,
}) {}

export const TaskDraftContent = Schema.Struct({
  projectId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Schema.Union([ChatImageAttachment, ChatFileAttachment])),
  modelSelection: Schema.NullOr(ModelSelection),
  runtimeMode: Schema.NullOr(RuntimeMode),
  interactionMode: Schema.NullOr(ProviderInteractionMode),
  workspace: Schema.Struct({
    mode: Schema.Literals(["local", "worktree"]),
    branch: Schema.NullOr(Schema.String),
    worktreePath: Schema.NullOr(Schema.String),
    startFromOrigin: Schema.Boolean,
    repositories: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
});
export type TaskDraftContent = typeof TaskDraftContent.Type;

export const TaskDraft = Schema.Struct({
  id: Schema.String,
  revision: Schema.Number,
  content: TaskDraftContent,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  device: Schema.String,
  copiedFrom: Schema.NullOr(Schema.String),
  deletedAt: Schema.NullOr(Schema.String),
  deletion: Schema.NullOr(Schema.Literals(["discarded", "sent"])),
  clearedByThreadId: Schema.NullOr(Schema.String),
  clearedByTitle: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
});
export type TaskDraft = typeof TaskDraft.Type;
export const TaskDraftEvent = Schema.Struct({
  snapshot: Schema.Boolean,
  drafts: Schema.Array(TaskDraft),
});
export type TaskDraftEvent = typeof TaskDraftEvent.Type;

export const TaskDraftSave = Schema.Struct({
  id: Schema.String,
  operationId: Schema.String,
  baseRevision: Schema.Number,
  device: Schema.String,
  content: TaskDraftContent,
});
export type TaskDraftSave = typeof TaskDraftSave.Type;
export const TaskDraftChange = Schema.Struct({
  id: Schema.String,
  operationId: Schema.String,
  action: Schema.Literals(["discard", "restore", "sent"]),
  threadId: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
});
export type TaskDraftChange = typeof TaskDraftChange.Type;
export const DRAFT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
