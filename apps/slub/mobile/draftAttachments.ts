import type { ComposerContextRecord, OrchestrationMessageContext } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextHref,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

type DraftFile = {
  readonly id: string;
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
};

// The editor can use a raw id or a fresh clipboard id. The shared draft format uses
// kind-scoped ids so the upload bridge can rebind them without carrying local records.
export function textForDraftSync(text: string, context?: OrchestrationMessageContext): string {
  if (!context?.records.length) return text;
  const records = new Map(context.records.map((record) => [record.contextId, record]));
  return replaceComposerContextReferences(text, ({ source, kind, contextId }) => {
    const record = records.get(contextId);
    if (
      (kind !== "image" && kind !== "file") ||
      record?.kind !== kind ||
      !("attachmentId" in record)
    )
      return source;
    const id = toKindScopedComposerContextId(kind, record.attachmentId);
    if (id === contextId) return source;
    return (
      source.slice(0, source.lastIndexOf("](") + 2) + formatComposerContextHref(kind, id) + ")"
    );
  });
}

// Restore only references that resolve by id. Multiple screenshots can have the
// same name, size and label. A deleted or unmatched link must never claim a sibling.
export function contextForSyncedDraft(
  text: string,
  attachments: readonly DraftFile[],
  previous?: OrchestrationMessageContext,
): OrchestrationMessageContext | undefined {
  const byId = new Map<string, DraftFile | null>();
  for (const file of attachments) {
    for (const id of [toKindScopedComposerContextId(file.type, file.id), file.id]) {
      // A legacy raw id could coincide with another attachment's scoped id.
      byId.set(id, byId.has(id) ? null : file);
    }
  }
  const records = new Map<string, ComposerContextRecord>();
  const refs = collectComposerContextReferences(text);
  for (const record of previous?.records ?? []) {
    if (
      !("attachmentId" in record) &&
      refs.some((ref) => ref.kind === record.kind && ref.contextId === record.contextId)
    )
      records.set(record.contextId, record);
  }
  for (const { kind, contextId, label } of refs) {
    const file = byId.get(contextId);
    if (!file || file.type !== kind || records.has(contextId)) continue;
    const binding = {
      version: 1 as const,
      contextId,
      label,
      attachmentId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    };
    records.set(
      contextId,
      kind === "image" ? { ...binding, kind: "image" } : { ...binding, kind: "file" },
    );
  }
  return records.size ? { version: 1, records: [...records.values()] } : undefined;
}
