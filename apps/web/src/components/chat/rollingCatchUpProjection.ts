import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import * as DateTime from "effect/DateTime";
import type { TimelineEntry } from "../../session-logic";
import {
  deriveTerminalAssistantMessageIds,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import {
  classifyMessageEntry,
  classifyRollingCatchUpEntry,
  summarizeRollingCatchUp,
} from "./rollingCatchUp.logic";

type Update = NonNullable<ReturnType<typeof classifyRollingCatchUpEntry>>;

export function rollingCatchUpScope(entries: readonly TimelineEntry[]) {
  const boundary = entries.findLastIndex((entry) => {
    if (
      entry.kind !== "message" ||
      entry.message.role !== "user" ||
      entry.projectedItem?.item.status === "cancelled"
    )
      return false;
    const { attribution } = resolveUserMessagePresentation(entry.message);
    return attribution === null || attribution === "guest";
  });
  if (boundary < 0) return null;
  const stretch = entries.slice(boundary + 1);
  const newestReply = stretch.findLast(
    (entry) => entry.kind === "message" && entry.message.role === "assistant",
  );
  const terminalIds = deriveTerminalAssistantMessageIds(stretch);
  const updates = new Map<string, Update>();
  let latestUpdateAt = 0;
  for (const entry of stretch) {
    const item =
      entry.kind === "event"
        ? entry.projectedItem.item
        : entry.kind === "work"
          ? entry.entry.projectedItem?.item
          : undefined;
    const update =
      entry === newestReply || item?.deferredWork
        ? null
        : entry.kind === "message"
          ? classifyMessageEntry(entry, terminalIds)
          : classifyRollingCatchUpEntry(entry);
    if (update) updates.set(entry.id, update);
    const at =
      update?.updatedAt ??
      (item && DateTime.isDateTime(item.updatedAt)
        ? DateTime.formatIso(item.updatedAt)
        : entry.kind === "message"
          ? entry.message.updatedAt
          : entry.createdAt);
    const timestamp = Date.parse(at);
    if (timestamp > latestUpdateAt) latestUpdateAt = timestamp;
  }
  if (updates.size === 0) return null;
  return {
    id: `rolling-catch-up:${entries[boundary]!.id}`,
    newestReplyId: newestReply?.id ?? null,
    latestUpdateAt,
    stretch,
    updates,
  };
}

export function projectRollingCatchUpRows(
  rows: MessagesTimelineRow[],
  scope: ReturnType<typeof rollingCatchUpScope>,
  options: {
    readonly expanded: boolean;
    readonly findEntryId: string | undefined;
    readonly citationMessageId: string | null;
    readonly protectedMessageIds: ReadonlyMap<string, unknown> | undefined;
  },
): MessagesTimelineRow[] {
  if (!scope) return rows;
  const hidden = new Set<string>();
  const updates = new Map<string, Update>();
  for (const row of rows) {
    if (
      (row.kind === "message" || row.kind === "assistant-meta") &&
      (options.citationMessageId === row.message.id ||
        options.protectedMessageIds?.has(row.message.id))
    )
      continue;
    const entryIds =
      row.kind === "assistant-meta"
        ? [String(row.message.id)]
        : row.kind === "event" && row.subagents
          ? row.subagents.map(({ item }) => String(item.id))
          : row.kind === "work"
            ? row.groupedEntries.map(({ id }) => id)
            : [row.id];
    if (
      row.id === options.findEntryId ||
      entryIds.length === 0 ||
      !entryIds.every((id) => id !== options.findEntryId && scope.updates.has(id))
    )
      continue;
    hidden.add(row.id);
    for (const id of entryIds) updates.set(id, scope.updates.get(id)!);
  }
  if (updates.size === 0) return rows;
  const anchorId = rows.some((row) => row.id === scope.newestReplyId) ? scope.newestReplyId : null;
  const lastHiddenId = rows.findLast((row) => hidden.has(row.id))?.id;
  const card = {
    kind: "rolling-catch-up",
    id: scope.id,
    createdAt: scope.stretch.at(-1)?.createdAt ?? null,
    expanded: options.expanded,
    count: updates.size,
    lines: summarizeRollingCatchUp([...updates.values()]),
  } satisfies MessagesTimelineRow;
  const visible: MessagesTimelineRow[] = [];
  for (const row of rows) {
    if (row.id === (anchorId ?? lastHiddenId)) visible.push(card);
    if (options.expanded || !hidden.has(row.id)) visible.push(row);
  }
  return visible;
}
