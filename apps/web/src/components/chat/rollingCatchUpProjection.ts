import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import * as DateTime from "effect/DateTime";
import { workEntryDisplayIndicatesToolFailure, type TimelineEntry } from "../../session-logic";
import {
  deriveTerminalAssistantMessageIds,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import {
  classifyMessageEntry,
  classifyRollingCatchUpEntry,
  summarizeRollingCatchUp,
  proseRequiresAttention,
} from "./rollingCatchUp.logic";

type Update = NonNullable<ReturnType<typeof classifyRollingCatchUpEntry>>;

export function rollingCatchUpScope(entries: readonly TimelineEntry[], active: boolean) {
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
  const activityIds = new Set<string>();
  const settledThoughts = new Set<string>();
  let plan: Extract<MessagesTimelineRow, { kind: "rolling-catch-up" }>["steps"];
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
    // Do not flash commentary into the conversation while it streams. Unmarked prose
    // may be the answer, so only fold explicit commentary before it settles.
    if (
      active &&
      entry.kind === "message" &&
      entry.message.role === "assistant" &&
      !entry.message.attachments?.length
    ) {
      const message = entry.projectedItem?.item;
      if (
        message?.type === "assistant_message" &&
        message.phase === "commentary" &&
        message.delivery !== "async" &&
        message.status === "running" &&
        !proseRequiresAttention(entry.message.text || message.text || "")
      )
        activityIds.add(entry.id);
    }
    if (entry.kind === "work" && !item?.deferredWork) {
      const work = entry.entry;
      const payload = work.structuredPayload ?? item;
      if (
        !workEntryDisplayIndicatesToolFailure(work) &&
        work.tone !== "error" &&
        !work.questionAnswer &&
        !work.requestKind
      ) {
        if (payload?.type === "todo_list") {
          plan = payload.steps;
          activityIds.add(entry.id);
        } else if (
          work.itemType === "reasoning" ||
          (active &&
            work.toolLifecycleStatus === "inProgress" &&
            work.tone === "tool" &&
            work.itemType !== "approval_request" &&
            work.itemType !== "user_input_request")
        ) {
          activityIds.add(entry.id);
          if (work.itemType === "reasoning" && work.toolLifecycleStatus === "completed")
            settledThoughts.add(entry.id);
        }
      }
    }
    const update =
      (!active && entry === newestReply) || item?.deferredWork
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

  return {
    id: `rolling-catch-up:${entries[boundary]!.id}`,
    latestUpdateAt,
    activityIds,
    settledThoughts,
    plan,
    stretch,
    updates,
  };
}

export function projectRollingCatchUpRows(
  rows: MessagesTimelineRow[],
  scope: ReturnType<typeof rollingCatchUpScope>,
  options: {
    readonly combineActivity: boolean;
    readonly expanded: boolean;
    readonly findEntryId: string | undefined;
    readonly citationMessageId: string | null;
    readonly protectedMessageIds: ReadonlyMap<string, unknown> | undefined;
  },
): MessagesTimelineRow[] {
  if (!scope || (!options.combineActivity && !scope.updates.size && !scope.activityIds.size))
    return rows;
  const working = options.combineActivity
    ? rows.find((row) => row.kind === "working" && !row.compacting)
    : undefined;
  let liveEntry: Extract<MessagesTimelineRow, { kind: "work-live" }>["entry"] | undefined;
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
          : row.kind === "work" || row.kind === "work-live"
            ? row.groupedEntries.map(({ id }) => id)
            : [row.id];
    if (
      row.id === options.findEntryId ||
      entryIds.length === 0 ||
      !entryIds.every(
        (id) => id !== options.findEntryId && (scope.updates.has(id) || scope.activityIds.has(id)),
      )
    )
      continue;
    hidden.add(row.id);
    if (row.kind === "work-live" && row.active) liveEntry = row.entry;
    for (const id of entryIds) {
      const update = scope.updates.get(id);
      if (update) updates.set(id, update);
    }
  }
  if (!working && hidden.size === 0) return rows;
  const anchor = working ?? rows.find((row) => hidden.has(row.id));
  const activity = {
    kind: "rolling-catch-up",
    id: scope.id,
    createdAt: anchor?.createdAt ?? null,
    ...(working && { workingSince: working.createdAt }),
    ...(liveEntry && { liveEntry }),
    ...(scope.plan && { steps: scope.plan }),
    expanded: options.expanded,
    lines: summarizeRollingCatchUp([...updates.values()]),
  } satisfies MessagesTimelineRow;
  const visible: MessagesTimelineRow[] = [];
  for (const row of rows) {
    if (row === anchor) visible.push(activity);
    if (row === working) continue;
    if (working && row.kind === "thinking" && !row.label && !row.groupId) continue;
    // The current checklist replaces the repeated plan snapshots. Find targets stay native.
    if (
      hidden.has(row.id) &&
      scope.plan?.length &&
      row.kind === "work" &&
      row.groupedEntries.every((entry) => entry.itemType === "todo_list")
    )
      continue;
    if (options.expanded || !hidden.has(row.id)) visible.push(row);
  }
  return visible;
}
