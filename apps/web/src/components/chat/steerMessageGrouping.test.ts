import * as DateTime from "effect/DateTime";
import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
  type ModelSelection,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserMessageInputIntent,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";
import { deriveMessagesTimelineRows, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  classifySteerDeliveryState,
  deriveSteerMessageGroups,
  isGroupableSteerRow,
  isNonessentialSteerBridgeRow,
} from "./steerMessageGrouping";

const THREAD_ID = ThreadId.make("thread-steer-test");
const NODE_ID = NodeId.make("node-steer-test");
const PROVIDER_THREAD_ID = ProviderThreadId.make("provider-thread-1");
const PROVIDER_TURN_ID = ProviderTurnId.make("provider-turn-1");

function at(second: number): string {
  return new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
}

function projected(item: OrchestrationV2TurnItem, position = 1): OrchestrationV2ProjectedTurnItem {
  return {
    sourceThreadId: THREAD_ID,
    sourceItemId: item.id,
    position,
    visibility: "local",
    item,
  };
}

function baseItemFields(id: string, runId: RunId | null, second: number) {
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId,
    nodeId: NODE_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    providerTurnId: PROVIDER_TURN_ID,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    title: null,
    startedAt: DateTime.makeUnsafe(at(second)),
    completedAt: DateTime.makeUnsafe(at(second)),
    updatedAt: DateTime.makeUnsafe(at(second)),
  };
}

function steerRow(
  id: string,
  options: {
    runId?: RunId | null;
    second?: number;
    inputIntent?: OrchestrationV2UserMessageInputIntent;
    status?: OrchestrationV2TurnItem["status"];
    optimistic?: boolean;
    freshContext?: boolean;
    modelSwitch?: {
      from: ModelSelection;
      to: ModelSelection;
    };
    createdBy?: "user" | "agent";
    creationSource?: "web" | "server" | "mcp";
    scheduledTaskId?: ScheduledTaskId;
    guestName?: string;
    omitMessageInputIntent?: boolean;
  } = {},
): Extract<MessagesTimelineRow, { kind: "message" }> {
  const second = options.second ?? 1;
  const runId = options.runId === undefined ? RunId.make("run-1") : options.runId;
  const inputIntent = options.inputIntent ?? "steer";
  const status = options.status ?? "completed";
  const messageId = MessageId.make(id);
  const projectedUserItem: Extract<OrchestrationV2TurnItem, { type: "user_message" }> = {
    ...baseItemFields(`item-${id}`, runId, second),
    type: "user_message",
    status,
    createdBy: options.createdBy ?? "user",
    creationSource: options.creationSource ?? "web",
    messageId,
    inputIntent,
    text: id,
    attachments: [],
    ...(options.freshContext === true ? { freshContext: true as const } : {}),
    ...(options.modelSwitch !== undefined ? { modelSwitch: options.modelSwitch } : {}),
    ...(options.scheduledTaskId !== undefined ? { scheduledTaskId: options.scheduledTaskId } : {}),
  };
  const projectedItem = options.optimistic ? undefined : projected(projectedUserItem, second);

  const chatMessage: ChatMessage = {
    id: messageId,
    role: "user",
    text: id,
    runId,
    streaming: false,
    createdAt: at(second),
    updatedAt: at(second),
    ...(options.omitMessageInputIntent ? {} : { inputIntent }),
    ...(options.createdBy !== undefined ? { createdBy: options.createdBy } : {}),
    ...(options.creationSource !== undefined ? { creationSource: options.creationSource } : {}),
    ...(options.scheduledTaskId !== undefined ? { scheduledTaskId: options.scheduledTaskId } : {}),
    ...(options.guestName !== undefined
      ? {
          context: {
            version: 1 as const,
            records: [],
            guest: {
              name: options.guestName,
              text: id,
              displayText: id,
            } as unknown as NonNullable<ChatMessage["context"]>["guest"],
          },
        }
      : {}),
  };

  return {
    kind: "message",
    id,
    createdAt: at(second),
    message: chatMessage,
    ...(projectedItem ? { projectedItem } : {}),
    showAssistantMeta: false,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
  };
}

function assistantRow(
  id: string,
  options: {
    runId?: RunId | null;
    second?: number;
    phase?: "commentary" | "partial_answer" | "final_answer";
    text?: string;
  } = {},
): Extract<MessagesTimelineRow, { kind: "message" }> {
  const second = options.second ?? 5;
  const runId = options.runId === undefined ? RunId.make("run-1") : options.runId;
  const messageId = MessageId.make(id);
  const text = options.text ?? "Assistant response";
  return {
    kind: "message",
    id,
    createdAt: at(second),
    message: {
      id: messageId,
      role: "assistant",
      text,
      runId,
      streaming: false,
      createdAt: at(second),
      updatedAt: at(second),
    },
    projectedItem: projected(
      {
        ...baseItemFields(`item-${id}`, runId, second),
        type: "assistant_message",
        status: "completed",
        messageId,
        text,
        streaming: false,
        ...(options.phase ? { phase: options.phase } : {}),
      },
      second,
    ),
    showAssistantMeta: true,
    showAssistantCopyButton: true,
    assistantCopyStreaming: false,
  };
}

function workRow(
  id: string,
  entries: WorkLogEntry[],
  second = 2,
): Extract<MessagesTimelineRow, { kind: "work" }> {
  return {
    kind: "work",
    id,
    createdAt: at(second),
    groupedEntries: entries,
    isExpandedToolGroup: false,
  };
}

function workEntry(id: string, overrides: Partial<WorkLogEntry> = {}): WorkLogEntry {
  return {
    id,
    createdAt: at(2),
    runId: RunId.make("run-1"),
    label: "Ran command",
    tone: "tool",
    itemType: "command_execution",
    toolLifecycleStatus: "completed",
    ...overrides,
  };
}

describe("deriveSteerMessageGroups", () => {
  it("keeps same-turn steers in separate bursts after a pause", () => {
    const rows = [
      steerRow("s1", { second: 0 }),
      steerRow("s2", { second: 1 }),
      steerRow("s3", { second: 92 }),
      steerRow("s4", { second: 93 }),
    ];

    expect(deriveSteerMessageGroups(rows).groups.map((group) => group.memberRowIds)).toEqual([
      ["s1", "s2"],
      ["s3", "s4"],
    ]);
  });

  it("does not group a standalone steer message", () => {
    const rows: MessagesTimelineRow[] = [
      steerRow("prompt", { inputIntent: "turn_start", second: 0 }),
      workRow("w1", [workEntry("we1")], 1),
      steerRow("s1", { second: 2 }),
      workRow("w2", [workEntry("we2")], 3),
      assistantRow("a1", { second: 4, phase: "final_answer" }),
    ];

    const result = deriveSteerMessageGroups(rows);
    expect(result.groups).toEqual([]);
    expect(result.byRowId.size).toBe(0);
    expect(result.bridgedRowIds.size).toBe(0);
  });

  it("groups back-to-back same-turn steers with one heading and adjacency flags", () => {
    const rows: MessagesTimelineRow[] = [
      steerRow("prompt", { inputIntent: "turn_start", second: 0 }),
      steerRow("s1", { second: 2, status: "completed" }),
      steerRow("s2", { second: 3, status: "pending" }),
      steerRow("s3", { second: 4, inputIntent: "promoted_queued_to_steer", status: "pending" }),
    ];

    const result = deriveSteerMessageGroups(rows);
    expect(result.groups).toEqual([
      {
        groupId: "steer-group:s1",
        runId: RunId.make("run-1"),
        memberRowIds: ["s1", "s2", "s3"],
        bridgedRowIds: [],
        count: 3,
        unreadCount: 2,
        readCount: 1,
      },
    ]);
    expect(result.byRowId.get("s1")).toMatchObject({
      groupId: "steer-group:s1",
      position: "start",
      indexInGroup: 0,
      count: 3,
      unreadCount: 2,
      readCount: 1,
      hasUnread: true,
      showGroupHeading: true,
      adjacentToPrevious: false,
      adjacentToNext: true,
      bridgedFromPrevious: false,
      bridgedToNext: false,
      deliveryState: "read",
    });
    expect(result.byRowId.get("s2")).toMatchObject({
      position: "middle",
      indexInGroup: 1,
      showGroupHeading: false,
      adjacentToPrevious: true,
      adjacentToNext: true,
      bridgedFromPrevious: false,
      bridgedToNext: false,
      deliveryState: "pending",
    });
    expect(result.byRowId.get("s3")).toMatchObject({
      position: "end",
      indexInGroup: 2,
      showGroupHeading: false,
      adjacentToPrevious: true,
      adjacentToNext: false,
      bridgedFromPrevious: false,
      bridgedToNext: false,
      deliveryState: "pending",
    });
  });

  it("joins rapid same-turn steers across nonessential commands, progress, folds, and excludes trailing work", () => {
    const runId = RunId.make("run-1");
    const rows: MessagesTimelineRow[] = [
      workRow("before", [workEntry("we-before", { runId })], 1),
      steerRow("s1", { runId, second: 2 }),
      workRow(
        "cmd-1",
        [
          workEntry("we-1", { runId, itemType: "command_execution" }),
          workEntry("we-2", { runId, itemType: "file_search" }),
          workEntry("we-3", { runId, itemType: "reasoning", tone: "thinking" }),
          workEntry("we-4", { runId, itemType: "todo_list", tone: "info" }),
        ],
        3,
      ),
      {
        kind: "work-toggle",
        id: "toggle-1",
        createdAt: at(4),
        runId,
        groupId: "work-group:1",
        hiddenCount: 2,
        expanded: false,
        summary: "Ran 2 commands",
        summaryKind: "command",
        hasFailure: false,
      },
      steerRow("s2", { runId, second: 5 }),
      {
        kind: "work-live",
        id: "live-1",
        createdAt: at(6),
        entry: workEntry("we-live", { runId, toolLifecycleStatus: "inProgress" }),
        groupedEntries: [workEntry("we-live", { runId, toolLifecycleStatus: "inProgress" })],
        groupId: "work-group:live",
        expanded: false,
        active: true,
      },
      { kind: "thinking", id: "thinking-1", createdAt: at(7) },
      { kind: "working", id: "working-1", createdAt: at(8) },
      {
        kind: "turn-fold",
        id: "fold-1",
        createdAt: at(9),
        runId: RunId.make(`${runId}:steer:s2`),
        label: "Continued for 4s",
        expanded: false,
      },
      {
        kind: "attempt-fold",
        id: "attempt-1",
        createdAt: at(10),
        runId,
        attemptId: RunAttemptId.make("att-1"),
        label: "Cut off by a steer",
        expanded: false,
      },
      steerRow("s3", { runId, second: 11 }),
      workRow("after", [workEntry("we-after", { runId })], 12),
      { kind: "thinking", id: "thinking-after", createdAt: at(13) },
    ];

    const result = deriveSteerMessageGroups(rows);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toMatchObject({
      groupId: "steer-group:s1",
      memberRowIds: ["s1", "s2", "s3"],
      bridgedRowIds: [
        "cmd-1",
        "toggle-1",
        "live-1",
        "thinking-1",
        "working-1",
        "fold-1",
        "attempt-1",
      ],
      count: 3,
    });
    expect(result.bridgedRowIds.has("before")).toBe(false);
    expect(result.bridgedRowIds.has("after")).toBe(false);
    expect(result.bridgedRowIds.has("thinking-after")).toBe(false);
    expect(result.byRowId.get("s1")).toMatchObject({
      adjacentToNext: false,
      bridgedToNext: true,
    });
    expect(result.byRowId.get("s2")).toMatchObject({
      adjacentToPrevious: false,
      adjacentToNext: false,
      bridgedFromPrevious: true,
      bridgedToNext: true,
    });
    expect(result.byRowId.get("s3")).toMatchObject({
      adjacentToPrevious: false,
      bridgedFromPrevious: true,
    });
  });

  it("handles optimistic steers alongside echoed steers in the same turn, but breaks on server-projected null runId mismatch", () => {
    const runId = RunId.make("run-1");
    const optimisticAfterEchoed = deriveSteerMessageGroups([
      steerRow("s1", { runId, second: 1, status: "completed" }),
      workRow("w1", [workEntry("we1", { runId })], 2),
      steerRow("s2", { runId: null, optimistic: true, second: 3 }),
    ]);
    expect(optimisticAfterEchoed.groups).toHaveLength(1);
    expect(optimisticAfterEchoed.groups[0]?.memberRowIds).toEqual(["s1", "s2"]);
    expect(optimisticAfterEchoed.groups[0]?.runId).toBe(runId);

    const echoedAfterOptimistic = deriveSteerMessageGroups([
      steerRow("s1", { runId: null, optimistic: true, second: 1 }),
      steerRow("s2", { runId, second: 2 }),
    ]);
    expect(echoedAfterOptimistic.groups).toHaveLength(1);
    expect(echoedAfterOptimistic.groups[0]?.runId).toBe(runId);

    const projectedNullMismatch = deriveSteerMessageGroups([
      steerRow("s1", { runId, second: 1 }),
      steerRow("s2", { runId: null, optimistic: false, second: 2 }),
    ]);
    expect(projectedNullMismatch.groups).toEqual([]);
  });

  it("breaks at real assistant replies, sent messages, plans, renders, MCP apps, viewed images, and rolling catch-up", () => {
    const runId = RunId.make("run-1");
    const breakingRows: Array<[string, MessagesTimelineRow]> = [
      ["final assistant reply", assistantRow("a-final", { runId, phase: "final_answer" })],
      ["partial assistant reply", assistantRow("a-partial", { runId, phase: "partial_answer" })],
      [
        "commentary assistant message",
        assistantRow("a-commentary", { runId, phase: "commentary" }),
      ],
      ["unphased assistant reply", assistantRow("a-plain", { runId })],
      [
        "assistant-meta",
        {
          kind: "assistant-meta",
          id: "meta-1",
          createdAt: at(3),
          message: assistantRow("a-meta", { runId }).message,
          showAssistantCopyButton: true,
          assistantCopyStreaming: false,
        },
      ],
      [
        "sent-message",
        {
          kind: "sent-message",
          id: "sent-1",
          createdAt: at(3),
          text: "Update from agent",
        },
      ],
      [
        "proposed-plan",
        {
          kind: "proposed-plan",
          id: "plan-1",
          createdAt: at(3),
          proposedPlan: {
            id: "plan-1" as never,
            runId,
            planMarkdown: "## Plan",
            status: "active",
            createdAt: at(3),
            updatedAt: at(3),
          },
        },
      ],
      [
        "html-render",
        {
          kind: "html-render",
          id: "html-1",
          createdAt: at(3),
          htmlRender: {
            title: "Design round",
            previewUrl: "https://docs.invalid",
          } as never,
        },
      ],
      [
        "mcp-app",
        {
          kind: "mcp-app",
          id: "mcp-1",
          createdAt: at(3),
          sourceThreadId: THREAD_ID,
          itemId: TurnItemId.make("mcp-item-1"),
          revision: "1",
          mcpApp: {} as never,
        },
      ],
      [
        "viewed-images",
        {
          kind: "viewed-images",
          id: "img-1",
          createdAt: at(3),
          images: [{ path: "screenshot.png", pending: false }],
        },
      ],
      [
        "rolling-catch-up",
        {
          kind: "rolling-catch-up",
          id: "catchup-1",
          createdAt: at(3),
          count: 3,
          lines: ["Did work"],
          expanded: false,
        },
      ],
    ];

    for (const [label, breaker] of breakingRows) {
      const result = deriveSteerMessageGroups([
        steerRow("s1", { runId, second: 1 }),
        breaker,
        steerRow("s2", { runId, second: 5 }),
      ]);
      expect(result.groups, `expected ${label} to break steer grouping`).toEqual([]);
    }
  });

  it("breaks conservatively on questions, approvals, failures, interrupts, notices, compactions, and standalone events", () => {
    const runId = RunId.make("run-1");
    const breakingRows: Array<[string, MessagesTimelineRow]> = [
      [
        "user_input_request work item",
        workRow("q-work", [workEntry("we-q", { runId, itemType: "user_input_request" })]),
      ],
      [
        "answered question work item",
        workRow("qa-work", [
          workEntry("we-qa", {
            runId,
            itemType: "command_execution",
            questionAnswer: { answers: [] } as never,
          }),
        ]),
      ],
      [
        "approval_request work item",
        workRow("app-work", [
          workEntry("we-app", { runId, itemType: "approval_request", requestKind: "command" }),
        ]),
      ],
      [
        "dynamic_tool t3_ask_questions",
        workRow("mcp-q", [
          workEntry("we-mcp-q", {
            runId,
            itemType: "dynamic_tool",
            toolTitle: "t3_ask_questions",
            structuredPayload: {
              ...baseItemFields("dt-1", runId, 3),
              type: "dynamic_tool",
              status: "completed",
              toolName: "mcp__t3-code__t3_ask_questions",
              input: {},
            },
          }),
        ]),
      ],
      [
        "dynamic_tool request_secret",
        workRow("mcp-secret", [
          workEntry("we-mcp-secret", {
            runId,
            itemType: "dynamic_tool",
            structuredPayload: {
              ...baseItemFields("dt-2", runId, 3),
              type: "dynamic_tool",
              status: "completed",
              toolName: "request_secret",
              input: {},
            },
          }),
        ]),
      ],
      [
        "dynamic_tool AskUserQuestion",
        workRow("native-q", [
          workEntry("we-native-q", {
            runId,
            itemType: "dynamic_tool",
            toolTitle: "AskUserQuestion",
          }),
        ]),
      ],
      [
        "failed command work item",
        workRow("err-cmd", [
          workEntry("we-err", {
            runId,
            itemType: "command_execution",
            toolLifecycleStatus: "failed",
          }),
        ]),
      ],
      [
        "command with non-zero exitCode",
        workRow("nonzero-cmd", [
          workEntry("we-nz", {
            runId,
            itemType: "command_execution",
            toolLifecycleStatus: "completed",
            structuredPayload: {
              ...baseItemFields("cmd-nz", runId, 3),
              type: "command_execution",
              status: "completed",
              input: "bun test",
              exitCode: 1,
            },
          }),
        ]),
      ],
      [
        "declined tool work item",
        workRow("declined-work", [workEntry("we-dec", { runId, toolLifecycleStatus: "declined" })]),
      ],
      [
        "stopped tool work item",
        workRow("stopped-work", [workEntry("we-stop", { runId, toolLifecycleStatus: "stopped" })]),
      ],
      [
        "error tone work item",
        workRow("err-tone", [workEntry("we-et", { runId, tone: "error", itemType: "error" })]),
      ],
      [
        "system_notice work item",
        workRow("notice", [workEntry("we-n", { runId, itemType: "system_notice", tone: "info" })]),
      ],
      [
        "notification work item",
        workRow("notif", [workEntry("we-nf", { runId, itemType: "notification", tone: "info" })]),
      ],
      [
        "work-toggle with failure",
        {
          kind: "work-toggle",
          id: "wt-fail",
          createdAt: at(3),
          runId,
          groupId: "g-fail",
          hiddenCount: 2,
          expanded: false,
          summary: "Failed command",
          summaryKind: "command",
          hasFailure: true,
        },
      ],
      [
        "work-live with failing entry",
        {
          kind: "work-live",
          id: "wl-fail",
          createdAt: at(3),
          entry: workEntry("we-wl", { runId, toolLifecycleStatus: "failed" }),
          groupedEntries: [workEntry("we-wl", { runId, toolLifecycleStatus: "failed" })],
          groupId: "g-wl",
          expanded: false,
          active: true,
        },
      ],
      [
        "thinking row carrying failed groupId",
        {
          kind: "thinking",
          id: "think-fail",
          createdAt: at(3),
          groupId: "work-group:failed",
        },
      ],
      [
        "working row during compaction",
        {
          kind: "working",
          id: "work-compact",
          createdAt: at(3),
          compacting: true,
        },
      ],
      [
        "context-compaction divider",
        {
          kind: "context-compaction",
          id: "compact-1",
          createdAt: at(3),
          label: "Context compacted",
          tokenCounts: null,
          active: false,
          compacted: true,
        },
      ],
      [
        "worktree-setup card",
        {
          kind: "worktree-setup",
          id: "wt-setup",
          createdAt: at(3),
          snapshot: {} as never,
          embedded: false,
        },
      ],
      [
        "run_interrupt_result event",
        {
          kind: "event",
          id: "ev-int",
          createdAt: at(3),
          projectedItem: projected({
            ...baseItemFields("ev-int-item", runId, 3),
            type: "run_interrupt_result",
            status: "interrupted",
            message: "Stopped",
          }),
        },
      ],
      [
        "secret_request event",
        {
          kind: "event",
          id: "ev-sec",
          createdAt: at(3),
          projectedItem: projected({
            ...baseItemFields("ev-sec-item", runId, 3),
            type: "secret_request",
            status: "waiting",
            label: "API key",
            reason: "Needed",
            secretStatus: "pending",
          }),
        },
      ],
      [
        "handoff event",
        {
          kind: "event",
          id: "ev-ho",
          createdAt: at(3),
          projectedItem: projected({
            ...baseItemFields("ev-ho-item", runId, 3),
            type: "handoff",
            status: "completed",
            contextHandoffId: "ho-1" as never,
            fromProviderThreadIds: [],
            toProviderThreadId: PROVIDER_THREAD_ID,
            fromProviderInstanceIds: [],
            toProviderInstanceId: ProviderInstanceId.make("codex"),
            strategy: "full_thread_summary",
          }),
        },
      ],
      [
        "subagent event",
        {
          kind: "event",
          id: "ev-sub",
          createdAt: at(3),
          projectedItem: projected({
            ...baseItemFields("ev-sub-item", runId, 3),
            type: "subagent",
            status: "running",
            subagentId: NODE_ID,
            origin: "app_owned",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: ProviderInstanceId.make("codex"),
            childThreadId: null,
            prompt: "Do work",
            result: null,
          }),
        },
      ],
    ];

    for (const [label, breaker] of breakingRows) {
      expect(
        isNonessentialSteerBridgeRow(breaker, runId),
        `expected ${label} not to be bridgeable`,
      ).toBe(false);
      const result = deriveSteerMessageGroups([
        steerRow("s1", { runId, second: 1 }),
        breaker,
        steerRow("s2", { runId, second: 5 }),
      ]);
      expect(result.groups, `expected ${label} to break steer grouping`).toEqual([]);
    }
  });

  it("breaks at actual turn boundaries, different runIds, foreign work, non-own attributions, and lifecycle dividers", () => {
    const run1 = RunId.make("run-1");
    const run2 = RunId.make("run-2");

    // Different turn runIds form two distinct groups rather than merging across turns.
    const acrossRuns = deriveSteerMessageGroups([
      steerRow("r1-s1", { runId: run1, second: 1 }),
      steerRow("r1-s2", { runId: run1, second: 2 }),
      steerRow("r2-s1", { runId: run2, second: 3 }),
      steerRow("r2-s2", { runId: run2, second: 4 }),
    ]);
    expect(acrossRuns.groups.map((g) => g.memberRowIds)).toEqual([
      ["r1-s1", "r1-s2"],
      ["r2-s1", "r2-s2"],
    ]);

    // Non-steer user turn breaks even if runId matches.
    const acrossTurnStart = deriveSteerMessageGroups([
      steerRow("s1", { runId: run1, second: 1 }),
      steerRow("normal-turn", { runId: run1, inputIntent: "turn_start", second: 2 }),
      steerRow("s2", { runId: run1, second: 3 }),
    ]);
    expect(acrossTurnStart.groups).toEqual([]);

    // Foreign-run work or turn-fold breaks.
    const acrossForeignWork = deriveSteerMessageGroups([
      steerRow("s1", { runId: run1, second: 1 }),
      workRow("foreign-w", [workEntry("we-f", { runId: run2 })], 2),
      steerRow("s2", { runId: run1, second: 3 }),
    ]);
    expect(acrossForeignWork.groups).toEqual([]);

    const acrossForeignFold = deriveSteerMessageGroups([
      steerRow("s1", { runId: run1, second: 1 }),
      {
        kind: "turn-fold",
        id: "foreign-fold",
        createdAt: at(2),
        runId: RunId.make(`${run2}:steer:other`),
        label: "Continued for 2s",
        expanded: false,
      },
      steerRow("s2", { runId: run1, second: 3 }),
    ]);
    expect(acrossForeignFold.groups).toEqual([]);

    // Non-own attributions (automation, agent, guest, t3code) never group with user steers.
    const nonOwnAttributions = [
      steerRow("auto", { runId: run1, scheduledTaskId: ScheduledTaskId.make("task-1"), second: 2 }),
      steerRow("agent", { runId: run1, createdBy: "agent", creationSource: "mcp", second: 2 }),
      steerRow("t3code", { runId: run1, createdBy: "agent", creationSource: "server", second: 2 }),
      steerRow("guest", { runId: run1, guestName: "Tyler", second: 2 }),
    ];
    for (const nonOwn of nonOwnAttributions) {
      expect(isGroupableSteerRow(nonOwn)).toBe(false);
      const res = deriveSteerMessageGroups([
        steerRow("s1", { runId: run1, second: 1 }),
        nonOwn,
        steerRow("s2", { runId: run1, second: 3 }),
      ]);
      expect(res.groups).toEqual([]);
    }

    // freshContext or modelSwitch breaks before itself, then starts a fresh group with following steers.
    const acrossFresh = deriveSteerMessageGroups([
      steerRow("s1", { runId: run1, second: 1 }),
      steerRow("s2", { runId: run1, freshContext: true, second: 2 }),
      steerRow("s3", { runId: run1, second: 3 }),
    ]);
    expect(acrossFresh.groups.map((g) => g.memberRowIds)).toEqual([["s2", "s3"]]);

    const acrossModelSwitch = deriveSteerMessageGroups([
      steerRow("s1", { runId: run1, second: 1 }),
      steerRow("s2", {
        runId: run1,
        modelSwitch: {
          from: { instanceId: ProviderInstanceId.make("codex"), model: "a" },
          to: { instanceId: ProviderInstanceId.make("codex"), model: "b" },
        },
        second: 2,
      }),
      steerRow("s3", { runId: run1, second: 3 }),
    ]);
    expect(acrossModelSwitch.groups.map((g) => g.memberRowIds)).toEqual([["s2", "s3"]]);
  });

  it("excludes cancelled steers and workflowOpeningMessageId and reads inputIntent fallback from projectedItem", () => {
    const runId = RunId.make("run-1");
    const cancelled = steerRow("s-cancelled", { runId, status: "cancelled", second: 2 });
    expect(isGroupableSteerRow(cancelled)).toBe(false);
    expect(
      deriveSteerMessageGroups([
        steerRow("s1", { runId, second: 1 }),
        cancelled,
        steerRow("s2", { runId, second: 3 }),
      ]).groups,
    ).toEqual([]);

    const workflowRow = steerRow("wf-1", { runId, second: 1 });
    expect(
      isGroupableSteerRow(workflowRow, { workflowOpeningMessageId: workflowRow.message.id }),
    ).toBe(false);

    const projectedOnlyIntent = deriveSteerMessageGroups([
      steerRow("s1", { runId, second: 1, omitMessageInputIntent: true }),
      steerRow("s2", { runId, second: 2, omitMessageInputIntent: true }),
    ]);
    expect(projectedOnlyIntent.groups).toHaveLength(1);
    expect(projectedOnlyIntent.groups[0]?.memberRowIds).toEqual(["s1", "s2"]);

    expect(classifySteerDeliveryState(steerRow("d-p", { status: "pending" }))).toBe("pending");
    expect(classifySteerDeliveryState(steerRow("d-r", { status: "completed" }))).toBe("read");
    expect(classifySteerDeliveryState(steerRow("d-f", { status: "failed" }))).toBe("failed");
    expect(classifySteerDeliveryState(steerRow("d-i", { status: "interrupted" }))).toBe(
      "interrupted",
    );
    expect(classifySteerDeliveryState(steerRow("d-c", { status: "cancelled" }))).toBe("cancelled");
  });

  it("works end-to-end on real deriveMessagesTimelineRows output for active and settled steered turns", () => {
    const runId = RunId.make("real-turn");
    const makeMessage = (
      id: string,
      second: number,
      role: "user" | "assistant",
      inputIntent?: "turn_start" | "steer",
      status: OrchestrationV2TurnItem["status"] = "completed",
    ): TimelineEntry => ({
      kind: "message",
      id,
      createdAt: at(second),
      message: {
        id: MessageId.make(id),
        role,
        text: id,
        runId,
        ...(inputIntent ? { inputIntent } : {}),
        createdAt: at(second),
        updatedAt: at(second),
        streaming: false,
      },
      projectedItem: projected(
        role === "user"
          ? {
              ...baseItemFields(`item-${id}`, runId, second),
              type: "user_message",
              status,
              createdBy: "user",
              creationSource: "web",
              messageId: MessageId.make(id),
              inputIntent: inputIntent ?? "turn_start",
              text: id,
              attachments: [],
            }
          : {
              ...baseItemFields(`item-${id}`, runId, second),
              type: "assistant_message",
              status,
              phase: "final_answer",
              messageId: MessageId.make(id),
              text: id,
              streaming: false,
            },
        second,
      ),
    });

    const makeWork = (id: string, second: number): TimelineEntry => ({
      kind: "work",
      id,
      createdAt: at(second),
      entry: {
        id,
        createdAt: at(second),
        runId,
        label: "Ran git status",
        tone: "tool",
        itemType: "command_execution",
        toolLifecycleStatus: "completed",
      },
    });

    const entries: TimelineEntry[] = [
      makeMessage("prompt", 0, "user", "turn_start"),
      makeWork("w0", 2),
      makeMessage("steer-1", 5, "user", "steer", "completed"),
      makeWork("w1", 7),
      makeMessage("steer-2", 9, "user", "steer", "completed"),
      makeWork("w2", 11),
      makeMessage("steer-3", 13, "user", "steer", "pending"),
      makeWork("w3", 15),
    ];

    // Active running turn: work rows sit directly between steers.
    const activeRows = deriveMessagesTimelineRows({
      timelineEntries: entries,
      latestRun: { runId, status: "running", startedAt: at(0), completedAt: null },
      isWorking: true,
      expandedRunIds: new Set(),
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const activeGrouped = deriveSteerMessageGroups(activeRows);
    expect(activeGrouped.groups).toHaveLength(1);
    expect(activeGrouped.groups[0]).toMatchObject({
      memberRowIds: ["steer-1", "steer-2", "steer-3"],
      count: 3,
      readCount: 2,
      unreadCount: 1,
    });
    expect(activeGrouped.bridgedRowIds.has("w1")).toBe(true);
    expect(activeGrouped.bridgedRowIds.has("w2")).toBe(true);
    expect(activeGrouped.bridgedRowIds.has("w0")).toBe(false);
    expect(activeGrouped.bridgedRowIds.has("w3")).toBe(false);

    // Settled turn: post-steer work folds into `turn-fold` rows ("Continued for ..."),
    // yet all three steers remain grouped as one burst.
    const settledRows = deriveMessagesTimelineRows({
      timelineEntries: [
        ...entries.slice(0, 6),
        makeMessage("steer-3", 13, "user", "steer", "completed"),
        makeWork("w3", 15),
        makeMessage("final-reply", 20, "assistant"),
      ],
      latestRun: { runId, status: "completed", startedAt: at(0), completedAt: at(20) },
      isWorking: false,
      expandedRunIds: new Set(),
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const settledGrouped = deriveSteerMessageGroups(settledRows);
    expect(settledGrouped.groups).toHaveLength(1);
    expect(settledGrouped.groups[0]?.memberRowIds).toEqual(["steer-1", "steer-2", "steer-3"]);
    expect(settledGrouped.groups[0]?.bridgedRowIds.length).toBeGreaterThanOrEqual(2);

    // Adding a real assistant reply between steer-1 and steer-2 breaks the group.
    const brokenRows = deriveMessagesTimelineRows({
      timelineEntries: [
        makeMessage("prompt", 0, "user", "turn_start"),
        makeMessage("steer-1", 5, "user", "steer"),
        makeMessage("mid-reply", 8, "assistant"),
        makeMessage("steer-2", 10, "user", "steer"),
        makeMessage("steer-3", 12, "user", "steer"),
        makeMessage("final-reply", 20, "assistant"),
      ],
      latestRun: { runId, status: "completed", startedAt: at(0), completedAt: at(20) },
      isWorking: false,
      expandedRunIds: new Set(),
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const brokenGrouped = deriveSteerMessageGroups(brokenRows);
    expect(brokenGrouped.groups.map((g) => g.memberRowIds)).toEqual([["steer-2", "steer-3"]]);
    expect(brokenGrouped.byRowId.has("steer-1")).toBe(false);
  });
});
