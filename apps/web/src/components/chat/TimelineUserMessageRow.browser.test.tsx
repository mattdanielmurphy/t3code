import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { createRef, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { AnchoredToastProvider } from "../ui/toast";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { deriveSteerMessageGroups } from "./steerMessageGrouping";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRowActivityState,
  type TimelineRowSharedState,
} from "./timelineRowContext";
import { UserMessageRow } from "./TimelineUserMessageRow";

const ENVIRONMENT_ID = EnvironmentId.make("env-test");
const THREAD_ID = ThreadId.make("thread-steer-ui");
const RUN_ID = RunId.make("run-steer-ui");

function at(second: number): string {
  return new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
}

function makeSteerRow(
  id: string,
  text: string,
  options: {
    second: number;
    status: OrchestrationV2TurnItem["status"];
    revertTurnCount?: number;
    inputIntent?: "steer" | "promoted_queued_to_steer";
  },
): Extract<MessagesTimelineRow, { kind: "message" }> {
  const messageId = MessageId.make(id);
  const inputIntent = options.inputIntent ?? "steer";
  return {
    kind: "message",
    id,
    createdAt: at(options.second),
    message: {
      id: messageId,
      role: "user",
      text,
      runId: RUN_ID,
      inputIntent,
      createdAt: at(options.second),
      updatedAt: at(options.second),
      streaming: false,
    },
    projectedItem: {
      sourceThreadId: THREAD_ID,
      sourceItemId: TurnItemId.make(`item-${id}`),
      position: options.second,
      visibility: "local",
      item: {
        id: TurnItemId.make(`item-${id}`),
        threadId: THREAD_ID,
        runId: RUN_ID,
        nodeId: NodeId.make("node-1"),
        providerThreadId: ProviderThreadId.make("pt-1"),
        providerTurnId: ProviderTurnId.make("pturn-1"),
        nativeItemRef: null,
        parentItemId: null,
        ordinal: options.second,
        status: options.status,
        title: null,
        startedAt: DateTime.makeUnsafe(at(options.second)),
        completedAt: DateTime.makeUnsafe(at(options.second)),
        updatedAt: DateTime.makeUnsafe(at(options.second)),
        type: "user_message",
        createdBy: "user",
        creationSource: "web",
        messageId,
        inputIntent,
        text,
        attachments: [],
      },
    },
    showAssistantMeta: false,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
    revertTurnCount: options.revertTurnCount,
  };
}

function makeWorkRow(id: string, second: number): Extract<MessagesTimelineRow, { kind: "work" }> {
  return {
    kind: "work",
    id,
    createdAt: at(second),
    groupedEntries: [
      {
        id: `entry-${id}`,
        createdAt: at(second),
        runId: RUN_ID,
        label: "Ran git status",
        tone: "tool",
        itemType: "command_execution",
        toolLifecycleStatus: "completed",
      },
    ],
    isExpandedToolGroup: false,
  };
}

function TimelineHarness({
  children,
  onRevertToTurnCount = vi.fn(),
}: {
  readonly children: ReactNode;
  readonly onRevertToTurnCount?: (targetTurnCount: number, messageId: MessageId) => void;
}) {
  const shared: TimelineRowSharedState = {
    inlineQuestions: new Map(),
    inlineReplyKey: "reply-key",
    inlineQuestionProjectId: null,
    pendingApprovals: new Map(),
    respondingRequestIds: [],
    canOperateThread: true,
    onRespondToApproval: undefined,
    citationRequest: null,
    onReplyToResponse: undefined,
    listRef: createRef(),
    timestampFormat: "24-hour",
    routeThreadKey: "env-test:thread-steer-ui",
    threadRef: null,
    markdownCwd: undefined,
    resolvedTheme: "light",
    workspaceRoot: undefined,
    skills: [],
    runs: [],
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    onRevertToTurnCount,
    onUseArtifactTemplate: () => {},
    onSendAppMessage: undefined,
    onAppFullscreenChange: () => {},
    onRunShellCommand: undefined,
    findActive: false,
    onImageExpand: () => {},
    onOpenToolDiff: undefined,
    renderHtmlRender: undefined,
    turnItemSource: undefined,
    onOpenThread: () => {},
    workflowOpening: null,
    onForkFromRun: undefined,
    onToggleTurnFold: () => {},
    onToggleAttemptFold: () => {},
    onFileOpen: () => {},
    onFileDownload: () => {},
    openPullRequest: () => {},
    onToggleWorkGroup: () => {},
    onToggleWorkEntry: () => {},
    onCancelWorktreeSetup: null,
    retryableWorkspacePreparationRunIds: new Set(),
    onRetryWorkspacePreparation: null,
    onWorktreeSetupWorkLocally: null,
    onOpenWorktreeSetupTerminal: null,
    workGroupViewState: { scrollPositions: new Map(), expandedEntries: new Set() },
  };
  const activity: TimelineRowActivityState = {
    isWorking: false,
    isCompacting: false,
    isRevertingCheckpoint: false,
    awaitingUser: false,
    isPreparingWorktree: false,
    providerStartingLabel: null,
    providerStarting: null,
    latestRunId: RUN_ID,
    backgroundWorktreeSetup: null,
    liveAnswerPreview: null,
  };
  return (
    <AnchoredToastProvider timeout={0}>
      <TimelineRowCtx value={shared}>
        <TimelineRowActivityCtx value={activity}>{children}</TimelineRowActivityCtx>
      </TimelineRowCtx>
    </AnchoredToastProvider>
  );
}

describe("TimelineUserMessageRow steer visual grouping", () => {
  it("renders one group heading while preserving order, per-row delivery state, and per-row edit actions across bridged work", async () => {
    const onRevert = vi.fn();
    const s1 = makeSteerRow("steer-1", "First steer thought", {
      second: 1,
      status: "completed",
      revertTurnCount: 1,
    });
    const w1 = makeWorkRow("work-1", 2);
    const s2 = makeSteerRow("steer-2", "Second steer thought", {
      second: 3,
      status: "pending",
      revertTurnCount: 2,
    });
    const s3 = makeSteerRow("steer-3", "Third steer thought", {
      second: 4,
      status: "pending",
      revertTurnCount: 3,
      inputIntent: "promoted_queued_to_steer",
    });

    const rows: MessagesTimelineRow[] = [s1, w1, s2, s3];
    const grouping = deriveSteerMessageGroups(rows);

    await using screen = await render(
      <TimelineHarness onRevertToTurnCount={onRevert}>
        <div className="w-[42rem] space-y-2 p-4">
          {rows.map((row) =>
            row.kind === "message" ? (
              <div key={row.id} data-test-row={row.id}>
                <UserMessageRow row={row} steerGroup={grouping.byRowId.get(row.id)} />
              </div>
            ) : (
              <div key={row.id} data-test-row={row.id}>
                Ran git status
              </div>
            ),
          )}
        </div>
      </TimelineHarness>,
    );

    // Order is preserved (including the intervening command row).
    const orderedIds = Array.from(screen.container.querySelectorAll("[data-test-row]")).map((el) =>
      el.getAttribute("data-test-row"),
    );
    expect(orderedIds).toEqual(["steer-1", "work-1", "steer-2", "steer-3"]);

    // Exactly one Steer heading renders for the whole group, on the first row only.
    const headings = screen.container.querySelectorAll("[data-user-message-intent]");
    expect(headings).toHaveLength(1);
    expect(headings[0]?.getAttribute("data-steer-group-heading")).toBe("true");
    expect(headings[0]?.textContent).toContain("Steer · 3 · 2 not read yet");
    expect(
      screen.container.querySelector('[data-test-row="steer-1"] [data-steer-group-heading="true"]'),
    ).not.toBeNull();
    expect(
      screen.container.querySelector('[data-test-row="steer-2"] [data-user-message-intent]'),
    ).toBeNull();
    expect(
      screen.container.querySelector('[data-test-row="steer-3"] [data-user-message-intent]'),
    ).toBeNull();

    // Every steer in the group shows its group position, rail, and tightened corners.
    const row1Group = screen.container.querySelector(
      '[data-test-row="steer-1"] [data-steer-group-id]',
    );
    const row2Group = screen.container.querySelector(
      '[data-test-row="steer-2"] [data-steer-group-id]',
    );
    const row3Group = screen.container.querySelector(
      '[data-test-row="steer-3"] [data-steer-group-id]',
    );
    expect(row1Group?.getAttribute("data-steer-group-position")).toBe("start");
    expect(row2Group?.getAttribute("data-steer-group-position")).toBe("middle");
    expect(row2Group?.getAttribute("data-steer-group-bridged")).toBe("true");
    expect(row3Group?.getAttribute("data-steer-group-position")).toBe("end");
    expect(screen.container.querySelectorAll("[data-steer-group-rail]")).toHaveLength(3);

    const b1 = screen.container.querySelector(
      '[data-test-row="steer-1"] [data-user-message-bubble]',
    );
    const b2 = screen.container.querySelector(
      '[data-test-row="steer-2"] [data-user-message-bubble]',
    );
    const b3 = screen.container.querySelector(
      '[data-test-row="steer-3"] [data-user-message-bubble]',
    );
    expect(b1?.className).toContain("rounded-br-md");
    expect(b2?.className).toContain("rounded-tr-md");
    expect(b2?.className).toContain("rounded-br-md");
    expect(b3?.className).toContain("rounded-tr-md");

    // Per-row delivery state is preserved: steer-1 is read (thumbs-up), steer-2 & steer-3 are pending.
    expect(
      screen.container.querySelector(
        '[data-test-row="steer-1"] [aria-label="The agent read this"]',
      ),
    ).not.toBeNull();
    expect(
      screen.container.querySelector('[data-test-row="steer-1"] [data-steer-delivery-status]'),
    ).toBeNull();
    expect(
      screen.container.querySelector(
        '[data-test-row="steer-2"] [data-steer-delivery-status="pending"]',
      )?.textContent,
    ).toContain("Not read yet");
    expect(
      screen.container.querySelector(
        '[data-test-row="steer-3"] [data-steer-delivery-status="pending"]',
      )?.textContent,
    ).toContain("Not read yet");
    expect(b2?.className).toContain("border-dashed");
    expect(b3?.className).toContain("border-dashed");

    // Every steer preserves its own Edit from here action independently.
    // steer-1 is bridged (not adjacent), so actions render below; steer-2 is adjacent to steer-3,
    // so it mounts both the wide floating slot and the narrow fallback slot.
    const edit1 = screen.container.querySelectorAll(
      '[data-test-row="steer-1"] button[aria-label="Edit from here"]',
    );
    const edit2 = screen.container.querySelectorAll(
      '[data-test-row="steer-2"] button[aria-label="Edit from here"]',
    );
    const edit3 = screen.container.querySelectorAll(
      '[data-test-row="steer-3"] button[aria-label="Edit from here"]',
    );
    expect(edit1).toHaveLength(1);
    expect(edit2).toHaveLength(2);
    expect(edit3).toHaveLength(1);

    (edit1[0] as HTMLButtonElement).click();
    expect(onRevert).toHaveBeenCalledWith(1, MessageId.make("steer-1"));
    (edit2[0] as HTMLButtonElement).click();
    expect(onRevert).toHaveBeenCalledWith(2, MessageId.make("steer-2"));
    (edit3[0] as HTMLButtonElement).click();
    expect(onRevert).toHaveBeenCalledWith(3, MessageId.make("steer-3"));
  });

  it("uses all-read and all-unread group heading variants with matching token rails", async () => {
    const readRows: MessagesTimelineRow[] = [
      makeSteerRow("r1", "Read one", { second: 1, status: "completed" }),
      makeSteerRow("r2", "Read two", { second: 2, status: "completed" }),
    ];
    const readGrouping = deriveSteerMessageGroups(readRows);

    await using screen = await render(
      <TimelineHarness>
        <div className="w-[42rem] space-y-2 p-4">
          {readRows.map((row) =>
            row.kind === "message" ? (
              <UserMessageRow
                key={row.id}
                row={row}
                steerGroup={readGrouping.byRowId.get(row.id)}
              />
            ) : null,
          )}
        </div>
      </TimelineHarness>,
    );

    const readHeading = screen.container.querySelector("[data-steer-group-heading='true']");
    expect(readHeading?.textContent).toBe("Steer · 2");
    expect(screen.container.querySelector("[data-steer-group-rail]")?.className).toContain(
      "bg-input",
    );

    const unreadRows: MessagesTimelineRow[] = [
      makeSteerRow("u1", "Unread one", { second: 1, status: "pending" }),
      makeSteerRow("u2", "Unread two", { second: 2, status: "pending" }),
    ];
    const unreadGrouping = deriveSteerMessageGroups(unreadRows);

    await screen.rerender(
      <TimelineHarness>
        <div className="w-[42rem] space-y-2 p-4">
          {unreadRows.map((row) =>
            row.kind === "message" ? (
              <UserMessageRow
                key={row.id}
                row={row}
                steerGroup={unreadGrouping.byRowId.get(row.id)}
              />
            ) : null,
          )}
        </div>
      </TimelineHarness>,
    );

    const unreadHeading = screen.container.querySelector("[data-steer-group-heading='true']");
    expect(unreadHeading?.textContent).toBe("Steer · 2 · Not read yet");
    expect(screen.container.querySelector("[data-steer-group-rail]")?.className).toContain(
      "bg-primary/40",
    );
  });

  it("keeps standalone steer rendering unchanged when steerGroup is omitted", async () => {
    const standalone = makeSteerRow("steer-only", "Just one steer", {
      second: 1,
      status: "pending",
    });

    await using screen = await render(
      <TimelineHarness>
        <div className="w-[42rem] p-4">
          <UserMessageRow row={standalone} />
        </div>
      </TimelineHarness>,
    );

    const heading = screen.container.querySelector("[data-user-message-intent]");
    expect(heading?.textContent).toContain("Steer · Not read yet");
    expect(heading?.getAttribute("data-steer-group-heading")).toBeNull();
    expect(screen.container.querySelector("[data-steer-group-rail]")).toBeNull();
    expect(screen.container.querySelector("[data-steer-delivery-status]")).toBeNull();
  });
});
