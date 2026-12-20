import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { workEntryDisplayIndicatesToolFailure } from "@t3tools/client-runtime/work-log/presentation";
import type {
  OrchestrationV2TurnItem,
  OrchestrationV2UserMessageInputIntent,
  RunId,
} from "@t3tools/contracts";
import {
  resolveT3McpToolDefinition,
  resolveT3McpToolId,
  type T3McpToolSummaryAction,
} from "@t3tools/shared/t3McpToolPresentation";
import type { WorkLogEntry } from "../../session-logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export type SteerMessageGroupPosition = "start" | "middle" | "end";

export type SteerMessageDeliveryState =
  | "pending"
  | "read"
  | "failed"
  | "interrupted"
  | "cancelled"
  | "other";

export interface SteerMessageGroupInfo {
  /** Stable identifier for this visual steer group (derived from the first steer row's id). */
  readonly groupId: string;
  /** Position of this steer row within the visual group (groups always have count >= 2). */
  readonly position: SteerMessageGroupPosition;
  /** Zero-based index of this steer row within the group. */
  readonly indexInGroup: number;
  /** Total number of steer messages in this group (always >= 2). */
  readonly count: number;
  /** Number of steer messages in this group still waiting to be read (`pending`). */
  readonly unreadCount: number;
  /** Number of steer messages in this group already read (`completed`). */
  readonly readCount: number;
  /** True when at least one steer in this group is still pending/unread. */
  readonly hasUnread: boolean;
  /** True when this steer row should render the single heading for the whole group. */
  readonly showGroupHeading: boolean;
  /** True when the immediately preceding timeline row is the previous steer in this group. */
  readonly adjacentToPrevious: boolean;
  /** True when the immediately following timeline row is the next steer in this group. */
  readonly adjacentToNext: boolean;
  /** True when nonessential command/progress rows sit between the previous steer and this one. */
  readonly bridgedFromPrevious: boolean;
  /** True when nonessential command/progress rows sit between this steer and the next one. */
  readonly bridgedToNext: boolean;
  /** Delivery state of this individual steer message. */
  readonly deliveryState: SteerMessageDeliveryState;
  /** Shared turn runId for the group, if known. */
  readonly runId: RunId | null;
  /** Ordered timeline row ids of every steer message in this group. */
  readonly memberRowIds: ReadonlyArray<string>;
  /** Ordered timeline row ids of nonessential rows bridged inside this group. */
  readonly bridgedRowIds: ReadonlyArray<string>;
}

export interface SteerMessageGroup {
  readonly groupId: string;
  readonly runId: RunId | null;
  readonly memberRowIds: ReadonlyArray<string>;
  readonly bridgedRowIds: ReadonlyArray<string>;
  readonly count: number;
  readonly unreadCount: number;
  readonly readCount: number;
}

export interface SteerMessageGroupingResult {
  /** Map from steer timeline row id to its visual group metadata (only for groups of >= 2). */
  readonly byRowId: ReadonlyMap<string, SteerMessageGroupInfo>;
  /** Nonessential command/progress row ids situated between steers of a multi-steer group. */
  readonly bridgedRowIds: ReadonlySet<string>;
  /** Ordered list of all multi-steer groups derived from the timeline rows. */
  readonly groups: ReadonlyArray<SteerMessageGroup>;
}

export interface DeriveSteerMessageGroupsOptions {
  /**
   * Assistant message ids that currently hold inline questions.
   */
  readonly questionMessageIds?: ReadonlySet<string> | undefined;
  readonly isProgressMessage?:
    | ((row: Extract<MessagesTimelineRow, { kind: "message" | "assistant-meta" }>) => boolean)
    | undefined;
  /**
   * Optional workflow opening message id (rendered as WorkflowOpeningBlock rather than a user
   * bubble). If present, that message is never grouped as a steer.
   */
  readonly workflowOpeningMessageId?: string | undefined;
}

const NONESSENTIAL_WORK_ITEM_TYPES: ReadonlySet<OrchestrationV2TurnItem["type"]> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "reasoning",
  "todo_list",
  "checkpoint",
  "dynamic_tool",
]);
const RAPID_STEER_GAP_MS = 90_000;

const BREAKING_MCP_TOOL_IDS: ReadonlySet<string> = new Set([
  "t3_ask_questions",
  "request_secret",
  "send_to_user",
  "design_round",
  "html_render",
]);

const BREAKING_MCP_SUMMARY_ACTIONS: ReadonlySet<T3McpToolSummaryAction> = new Set([
  "question-respond",
  "secret-request",
  "send-to-user",
  "html-render",
]);

const BREAKING_GENERIC_TOOL_NAMES: ReadonlySet<string> = new Set([
  "ask_user_question",
  "askuserquestion",
  "request_user_input",
  "requestuserinput",
  "ask_question",
  "askquestion",
]);

const BREAKING_WORK_LIFECYCLE_STATUSES: ReadonlySet<WorkLogEntry["toolLifecycleStatus"]> = new Set([
  "failed",
  "declined",
  "stopped",
]);

const BREAKING_PROJECTED_ITEM_STATUSES: ReadonlySet<OrchestrationV2TurnItem["status"]> = new Set([
  "failed",
  "cancelled",
  "interrupted",
]);

function resolveSteerInputIntent(
  row: Extract<MessagesTimelineRow, { kind: "message" }>,
): OrchestrationV2UserMessageInputIntent | undefined {
  if (row.message.inputIntent !== undefined) {
    return row.message.inputIntent;
  }
  const item = row.projectedItem?.item;
  return item?.type === "user_message" ? item.inputIntent : undefined;
}

function isSteerInputIntent(
  intent: OrchestrationV2UserMessageInputIntent | undefined,
): intent is "steer" | "promoted_queued_to_steer" {
  return intent === "steer" || intent === "promoted_queued_to_steer";
}

function resolveSteerRunId(row: Extract<MessagesTimelineRow, { kind: "message" }>): RunId | null {
  return row.message.runId ?? row.projectedItem?.item.runId ?? null;
}

function isOptimisticSteerRow(row: Extract<MessagesTimelineRow, { kind: "message" }>): boolean {
  return row.projectedItem === undefined && row.message.runId === null;
}

function steerHasLifecycleBoundaryAbove(
  row: Extract<MessagesTimelineRow, { kind: "message" }>,
): boolean {
  const item = row.projectedItem?.item;
  if (item?.type !== "user_message") return false;
  return item.freshContext === true || item.modelSwitch !== undefined;
}

export function classifySteerDeliveryState(
  row: Extract<MessagesTimelineRow, { kind: "message" }>,
): SteerMessageDeliveryState {
  const status = row.projectedItem?.item.status;
  if (status === "pending") return "pending";
  if (status === "completed") return "read";
  if (status === "failed") return "failed";
  if (status === "interrupted") return "interrupted";
  if (status === "cancelled") return "cancelled";
  return "other";
}

/**
 * Returns true when `row` is an own user Steer message eligible to participate in visual steer
 * grouping. Non-own attributions (automation, agent, guest, t3code), workflow openings, cancelled
 * steers, and non-steer user turns return false.
 */
export function isGroupableSteerRow(
  row: MessagesTimelineRow,
  options?: DeriveSteerMessageGroupsOptions,
): row is Extract<MessagesTimelineRow, { kind: "message" }> {
  if (row.kind !== "message" || row.message.role !== "user") {
    return false;
  }
  if (
    options?.workflowOpeningMessageId !== undefined &&
    row.message.id === options.workflowOpeningMessageId
  ) {
    return false;
  }
  if (resolveUserMessagePresentation(row.message).attribution !== null) {
    return false;
  }
  if (!isSteerInputIntent(resolveSteerInputIntent(row))) {
    return false;
  }
  if (row.projectedItem?.item.status === "cancelled") {
    return false;
  }
  return true;
}

function extractDynamicToolName(entry: WorkLogEntry): string | null {
  if (entry.structuredPayload?.type === "dynamic_tool" && entry.structuredPayload.toolName) {
    return entry.structuredPayload.toolName;
  }
  if (entry.projectedItem?.item.type === "dynamic_tool" && entry.projectedItem.item.toolName) {
    return entry.projectedItem.item.toolName;
  }
  if (
    entry.toolData !== null &&
    typeof entry.toolData === "object" &&
    !Array.isArray(entry.toolData) &&
    "toolName" in entry.toolData &&
    typeof (entry.toolData as { toolName?: unknown }).toolName === "string"
  ) {
    return (entry.toolData as { toolName: string }).toolName;
  }
  return entry.toolTitle ?? null;
}

function dynamicToolIsProtectedOrInteractive(entry: WorkLogEntry): boolean {
  const rawName = extractDynamicToolName(entry);
  if (!rawName) return false;
  const mcpId = resolveT3McpToolId(rawName);
  if (mcpId !== null && BREAKING_MCP_TOOL_IDS.has(mcpId)) {
    return true;
  }
  const definition = resolveT3McpToolDefinition(rawName);
  if (definition && BREAKING_MCP_SUMMARY_ACTIONS.has(definition.summaryAction)) {
    return true;
  }
  const normalized = rawName.trim().toLowerCase();
  const tail = normalized.split(/[.:/]/).at(-1) ?? normalized;
  return BREAKING_GENERIC_TOOL_NAMES.has(normalized) || BREAKING_GENERIC_TOOL_NAMES.has(tail);
}

function workEntryHasBreakingCommandFailure(entry: WorkLogEntry): boolean {
  const structured = entry.structuredPayload;
  if (
    structured?.type === "command_execution" &&
    (structured.outputIndicatesFailure === true ||
      (structured.exitCode !== undefined && structured.exitCode !== 0))
  ) {
    return true;
  }
  const projected = entry.projectedItem?.item;
  if (
    projected?.type === "command_execution" &&
    (projected.outputIndicatesFailure === true ||
      (projected.exitCode !== undefined && projected.exitCode !== 0))
  ) {
    return true;
  }
  return false;
}

function workEntryMatchesActiveRun(entry: WorkLogEntry, activeRunId: RunId | null): boolean {
  const entryRunId = entry.runId ?? entry.projectedItem?.item.runId ?? null;
  if (activeRunId === null) {
    return true;
  }
  return entryRunId === activeRunId;
}

export function workEntryIsNonessentialProgress(
  entry: WorkLogEntry,
  activeRunId: RunId | null,
): boolean {
  if (!workEntryMatchesActiveRun(entry, activeRunId)) {
    return false;
  }
  if (
    entry.tone === "error" ||
    entry.questionAnswer !== undefined ||
    entry.requestKind !== undefined ||
    entry.sourceActivityKind === "runtime.error" ||
    entry.sourceActivityKind === "context-compaction" ||
    BREAKING_WORK_LIFECYCLE_STATUSES.has(entry.toolLifecycleStatus)
  ) {
    return false;
  }
  const projectedStatus = entry.projectedItem?.item.status;
  if (projectedStatus !== undefined && BREAKING_PROJECTED_ITEM_STATUSES.has(projectedStatus)) {
    return false;
  }
  if (workEntryHasBreakingCommandFailure(entry) || workEntryDisplayIndicatesToolFailure(entry)) {
    return false;
  }

  const itemTypes = [
    entry.itemType,
    entry.sourceItemType,
    entry.structuredPayload?.type,
    entry.projectedItem?.item.type,
  ].filter((type): type is OrchestrationV2TurnItem["type"] => type !== undefined);

  for (const itemType of itemTypes) {
    if (!NONESSENTIAL_WORK_ITEM_TYPES.has(itemType)) {
      return false;
    }
    if (itemType === "dynamic_tool" && dynamicToolIsProtectedOrInteractive(entry)) {
      return false;
    }
  }

  if (itemTypes.length === 0 && dynamicToolIsProtectedOrInteractive(entry)) {
    return false;
  }

  return true;
}

function turnFoldMatchesRunId(foldRunId: RunId, activeRunId: RunId | null): boolean {
  if (activeRunId === null) {
    return foldRunId.includes(":steer:");
  }
  return foldRunId === activeRunId || foldRunId.startsWith(`${activeRunId}:steer:`);
}

/** A Steer group may cross only nonessential activity in the same turn. */
export function isNonessentialSteerBridgeRow(
  row: MessagesTimelineRow,
  activeRunId: RunId | null,
  options?: DeriveSteerMessageGroupsOptions,
): boolean {
  switch (row.kind) {
    case "thinking":
      // A thinking row with `groupId` represents a failed tool group at the active tail.
      return row.groupId === undefined;

    case "working":
      // A compacting working row signals a context-compaction boundary.
      return row.compacting !== true;

    case "work":
      return (
        row.groupedEntries.length > 0 &&
        row.groupedEntries.every((entry) => workEntryIsNonessentialProgress(entry, activeRunId))
      );

    case "work-live":
      if (!workEntryIsNonessentialProgress(row.entry, activeRunId)) {
        return false;
      }
      if (row.thought && !workEntryIsNonessentialProgress(row.thought, activeRunId)) {
        return false;
      }
      return row.groupedEntries.every((entry) =>
        workEntryIsNonessentialProgress(entry, activeRunId),
      );

    case "work-toggle":
      if (row.hasFailure) {
        return false;
      }
      if (activeRunId !== null && row.runId !== activeRunId) {
        return false;
      }
      return true;

    case "turn-fold":
      return !row.steerBoundary && turnFoldMatchesRunId(row.runId, activeRunId);

    case "attempt-fold":
      return !row.steerBoundary && (activeRunId === null || row.runId === activeRunId);

    case "message":
    case "assistant-meta":
      return (
        row.message.role === "assistant" &&
        (activeRunId === null || row.message.runId === activeRunId) &&
        !options?.questionMessageIds?.has(row.message.id) &&
        options?.isProgressMessage?.(row) === true
      );

    case "sent-message":
    case "proposed-plan":
    case "html-render":
    case "mcp-app":
    case "event":
    case "context-compaction":
    case "worktree-setup":
    case "viewed-images":
    case "rolling-catch-up":
    default:
      return false;
  }
}

interface PendingSteerMember {
  readonly row: Extract<MessagesTimelineRow, { kind: "message" }>;
  readonly rowIndex: number;
  readonly bridgedBeforeIds: ReadonlyArray<string>;
}

interface ActiveSteerCluster {
  runId: RunId | null;
  onlyOptimistic: boolean;
  readonly members: PendingSteerMember[];
  pendingBridgeIds: string[];
}

function canJoinActiveCluster(
  cluster: ActiveSteerCluster,
  row: Extract<MessagesTimelineRow, { kind: "message" }>,
): {
  readonly allowed: boolean;
  readonly nextRunId: RunId | null;
  readonly nextOnlyOptimistic: boolean;
} {
  const previous = cluster.members.at(-1)?.row;
  const gap = previous ? Date.parse(row.createdAt) - Date.parse(previous.createdAt) : 0;
  if (steerHasLifecycleBoundaryAbove(row) || gap > RAPID_STEER_GAP_MS) {
    return { allowed: false, nextRunId: null, nextOnlyOptimistic: false };
  }
  const steerRunId = resolveSteerRunId(row);
  const optimistic = isOptimisticSteerRow(row);

  if (cluster.runId !== null && steerRunId !== null) {
    return {
      allowed: cluster.runId === steerRunId,
      nextRunId: cluster.runId,
      nextOnlyOptimistic: false,
    };
  }
  if (cluster.runId !== null && steerRunId === null) {
    return {
      allowed: optimistic,
      nextRunId: cluster.runId,
      nextOnlyOptimistic: false,
    };
  }
  if (cluster.runId === null && steerRunId !== null) {
    return {
      allowed: cluster.onlyOptimistic,
      nextRunId: steerRunId,
      nextOnlyOptimistic: false,
    };
  }
  return {
    allowed: true,
    nextRunId: null,
    nextOnlyOptimistic: cluster.onlyOptimistic && optimistic,
  };
}

/**
 * Pure pass over derived `MessagesTimelineRow` items that groups same-turn rapid Steer messages
 * visually across nonessential commands and progress while preserving every actual row, order,
 * edit/action surface, and delivery state.
 *
 * Only bursts of 2 or more Steer messages appear in `byRowId` and `groups`.
 */
export function deriveSteerMessageGroups(
  rows: ReadonlyArray<MessagesTimelineRow>,
  options?: DeriveSteerMessageGroupsOptions,
): SteerMessageGroupingResult {
  const byRowId = new Map<string, SteerMessageGroupInfo>();
  const allBridgedRowIds = new Set<string>();
  const groups: SteerMessageGroup[] = [];

  let active: ActiveSteerCluster | null = null;

  const flush = () => {
    if (active === null || active.members.length < 2) {
      active = null;
      return;
    }
    const members = active.members;
    const firstMember = members[0]!;
    const groupId = `steer-group:${firstMember.row.id}`;
    const memberRowIds = members.map((member) => member.row.id);
    const groupBridgedRowIds = members.flatMap((member) => member.bridgedBeforeIds);
    const deliveryStates = members.map((member) => classifySteerDeliveryState(member.row));
    const unreadCount = deliveryStates.filter((state) => state === "pending").length;
    const readCount = deliveryStates.filter((state) => state === "read").length;
    const count = members.length;

    for (const id of groupBridgedRowIds) {
      allBridgedRowIds.add(id);
    }

    groups.push({
      groupId,
      runId: active.runId,
      memberRowIds,
      bridgedRowIds: groupBridgedRowIds,
      count,
      unreadCount,
      readCount,
    });

    for (let index = 0; index < count; index += 1) {
      const member = members[index]!;
      const previous = index > 0 ? members[index - 1] : undefined;
      const next = index + 1 < count ? members[index + 1] : undefined;
      const position: SteerMessageGroupPosition =
        index === 0 ? "start" : index === count - 1 ? "end" : "middle";
      const adjacentToPrevious =
        previous !== undefined && member.rowIndex === previous.rowIndex + 1;
      const adjacentToNext = next !== undefined && next.rowIndex === member.rowIndex + 1;
      const bridgedFromPrevious = previous !== undefined && !adjacentToPrevious;
      const bridgedToNext = next !== undefined && !adjacentToNext;

      byRowId.set(member.row.id, {
        groupId,
        position,
        indexInGroup: index,
        count,
        unreadCount,
        readCount,
        hasUnread: unreadCount > 0,
        showGroupHeading: index === 0,
        adjacentToPrevious,
        adjacentToNext,
        bridgedFromPrevious,
        bridgedToNext,
        deliveryState: deliveryStates[index]!,
        runId: active.runId,
        memberRowIds,
        bridgedRowIds: groupBridgedRowIds,
      });
    }

    active = null;
  };

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    if (isGroupableSteerRow(row, options)) {
      if (active !== null) {
        const join = canJoinActiveCluster(active, row);
        if (join.allowed) {
          active.runId = join.nextRunId;
          active.onlyOptimistic = join.nextOnlyOptimistic;
          active.members.push({
            row,
            rowIndex,
            bridgedBeforeIds: active.pendingBridgeIds,
          });
          active.pendingBridgeIds = [];
          continue;
        }
        flush();
      }
      active = {
        runId: resolveSteerRunId(row),
        onlyOptimistic: isOptimisticSteerRow(row),
        members: [{ row, rowIndex, bridgedBeforeIds: [] }],
        pendingBridgeIds: [],
      };
      continue;
    }

    if (active === null) {
      continue;
    }

    if (isNonessentialSteerBridgeRow(row, active.runId, options)) {
      active.pendingBridgeIds.push(row.id);
    } else {
      flush();
    }
  }

  flush();

  return {
    byRowId,
    bridgedRowIds: allBridgedRowIds,
    groups,
  };
}
