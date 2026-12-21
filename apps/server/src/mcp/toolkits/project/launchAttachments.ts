import {
  ChatAttachmentId,
  type ChatAttachment,
  type OrchestrationMessageContext,
  OrchestratorMcpFailure,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  remapComposerContextAttachments,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  createPendingAttachmentId,
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
  toSafeThreadAttachmentSegment,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import { attachmentIsPendingUpload } from "../../../orchestration-v2/AttachmentClaims.ts";
import { type Caller, unavailable } from "../../threadAccess.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const prepareLaunchAttachments = Effect.fn("mcp.prepareLaunchAttachments")(function* (
  { caller, threads }: Caller,
  requested: readonly ChatAttachment[],
  text: string,
) {
  if (requested.every(attachmentIsPendingUpload))
    return { attachments: requested, context: undefined };
  const denied = invalid(
    "A new thread accepts only pending attachment uploads or attachments from the calling thread.",
  );
  if (!caller) return yield* denied;
  const requestedIds = new Set(requested.map((a) => a.id));
  if (requestedIds.size !== requested.length)
    return yield* invalid("Duplicate attachment ids are not allowed.");
  const { messages } = yield* threads
    .getProjectThreadRecords({ projectId: caller.projectId, threadId: caller.id }, ["messages"])
    .pipe(Effect.mapError(unavailable));
  const segment = toSafeThreadAttachmentSegment(caller.id);
  const references = collectComposerContextReferences(text);
  const referenced = new Set(references.map((ref) => ref.contextId));
  const owned = new Map<string, ChatAttachment>();
  const bindings = new Map<string, Set<string>>();
  const bind = (contextId: string, id: string) => {
    const ids = bindings.get(contextId) ?? new Set<string>();
    ids.add(id);
    bindings.set(contextId, ids);
  };
  for (const message of messages) {
    if (message.threadId !== caller.id || message.role !== "user") continue;
    for (const file of message.attachments) {
      if (
        segment &&
        requestedIds.has(file.id) &&
        parseThreadSegmentFromAttachmentId(file.id) === segment
      )
        owned.set(file.id, file);
    }
    for (const record of message.context?.records ?? []) {
      if (
        referenced.has(record.contextId) &&
        (record.kind === "image" || record.kind === "file") &&
        "attachmentId" in record &&
        message.attachments.some((a) => a.id === record.attachmentId)
      )
        bind(record.contextId, record.attachmentId);
    }
  }
  const originals: ChatAttachment[] = [];
  for (const ref of requested) {
    const file = attachmentIsPendingUpload(ref) ? ref : owned.get(ref.id);
    if (!file || file.type !== ref.type || (file.type !== "image" && file.type !== "file"))
      return yield* denied;
    originals.push(file);
    bind(file.id, file.id);
    bind(toKindScopedComposerContextId(file.type, file.id), file.id);
  }
  const problem = getProviderAttachmentLimitError(originals);
  if (problem) return yield* invalid(problem);

  const records: OrchestrationMessageContext["records"][number][] = [];
  for (const { kind, contextId, label } of references) {
    if (kind !== "image" && kind !== "file") continue;
    const previous = records.find((r) => r.contextId === contextId);
    if (previous?.kind === kind) continue;
    const ids = bindings.get(contextId);
    const file = originals.find((a) => ids?.has(a.id));
    if (previous || !file || ids?.size !== 1 || file.type !== kind)
      return yield* invalid("An inline attachment reference is missing or ambiguous.");
    const binding = {
      version: 1 as const,
      contextId,
      label,
      attachmentId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    };
    records.push(kind === "image" ? { ...binding, kind: "image" } : { ...binding, kind: "file" });
  }
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const attachments: ChatAttachment[] = [];
  for (const file of originals) {
    if (attachmentIsPendingUpload(file)) {
      attachments.push(file);
      continue;
    }
    const pending = {
      ...file,
      id: ChatAttachmentId.make(
        createPendingAttachmentId(parseAttachmentFileExtension(file.id) ?? undefined),
      ),
    };
    const from = resolveAttachmentPath({ attachmentsDir, attachment: file });
    const to = resolveAttachmentPath({ attachmentsDir, attachment: pending });
    if (!from || !to) return yield* denied;
    // The scoped link pins the original without another full copy. Intake still
    // validates the pending upload and copies it to independent destination storage.
    yield* Effect.acquireRelease(fs.link(from, to), () => fs.remove(to).pipe(Effect.ignore)).pipe(
      Effect.mapError(unavailable),
    );
    const info = yield* fs.lstat(to).pipe(Effect.mapError(unavailable));
    if (info.type !== "File") return yield* denied;
    attachments.push(pending);
  }
  return {
    attachments,
    context: remapComposerContextAttachments(
      records.length ? { version: 1, records } : undefined,
      originals,
      attachments,
    ),
  };
});
