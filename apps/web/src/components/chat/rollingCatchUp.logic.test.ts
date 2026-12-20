import {
  MessageId,
  NodeId,
  PlanId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineAttempt, TimelineEntry, WorkLogEntry } from "../../session-logic";
import {
  ROLLING_CATCH_UP_MAX_LINES,
  ROLLING_CATCH_UP_MAX_TOTAL_CHARS,
  classifyRollingCatchUpEntry,
  summarizeRollingCatchUp,
  type RollingCatchUpCandidate,
} from "./rollingCatchUp.logic";

const runId = RunId.make("run-1");
const threadId = ThreadId.make("thread-1");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = (second: number) => `2026-12-19T12:00:${String(second).padStart(2, "0")}.000Z`;
const dt = (second: number) => DateTime.makeUnsafe(at(second));

function makeAttempt(
  status: TimelineAttempt["status"],
  completedSecond: number | null = 10,
): TimelineAttempt {
  return {
    id: RunAttemptId.make(`attempt-${status}`),
    runId,
    attemptOrdinal: 1,
    rootNodeId: NodeId.make("node-root"),
    status,
    completedAt: completedSecond === null ? null : dt(completedSecond),
  };
}

function makeAssistantMessage(
  id: string,
  text: string,
  options: {
    readonly phase?: "commentary" | "partial_answer" | "final_answer";
    readonly status?: OrchestrationV2TurnItem["status"];
    readonly streaming?: boolean;
    readonly delivery?: "async";
    readonly completedSecond?: number | null;
    readonly updatedSecond?: number;
    readonly attempt?: TimelineAttempt;
    readonly omitProjectedItem?: boolean;
    readonly withAttachment?: boolean;
  } = {},
): TimelineEntry {
  const updatedSecond = options.updatedSecond ?? 5;
  const streaming = options.streaming ?? false;
  const status = options.status ?? (streaming ? "running" : "completed");
  const completedAt =
    options.completedSecond === undefined
      ? status === "completed"
        ? dt(updatedSecond)
        : null
      : options.completedSecond === null
        ? null
        : dt(options.completedSecond);

  return {
    id,
    kind: "message",
    createdAt: at(1),
    ...(options.attempt ? { attempt: options.attempt } : {}),
    message: {
      id: MessageId.make(id),
      role: "assistant",
      text,
      runId,
      streaming,
      createdAt: at(1),
      updatedAt: at(updatedSecond),
      ...(options.withAttachment
        ? {
            attachments: [
              {
                id: "att-1",
                type: "image",
                name: "shot.png",
                mimeType: "image/png",
                sizeBytes: 128,
              } as never,
            ],
          }
        : {}),
    },
    ...(options.omitProjectedItem
      ? {}
      : {
          projectedItem: {
            position: 1,
            visibility: "local",
            sourceThreadId: threadId,
            sourceItemId: TurnItemId.make(id),
            item: {
              id: TurnItemId.make(id),
              threadId,
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status,
              title: null,
              startedAt: dt(1),
              completedAt,
              updatedAt: dt(updatedSecond),
              type: "assistant_message",
              ...(options.phase === undefined ? {} : { phase: options.phase }),
              ...(options.delivery === undefined ? {} : { delivery: options.delivery }),
              messageId: MessageId.make(id),
              text,
              streaming,
            },
          } satisfies OrchestrationV2ProjectedTurnItem,
        }),
  };
}

function makeWorkEntry(
  id: string,
  entryOverrides: Partial<WorkLogEntry> = {},
  createdSecond = 4,
): TimelineEntry {
  return {
    id,
    kind: "work",
    createdAt: at(createdSecond),
    entry: {
      id,
      createdAt: at(createdSecond),
      runId,
      label: "Ran command",
      tone: "tool",
      toolLifecycleStatus: "completed",
      ...entryOverrides,
    },
  };
}

function makeCommandWork(
  id: string,
  command: string,
  options: {
    readonly status?: OrchestrationV2TurnItem["status"];
    readonly exitCode?: number;
    readonly output?: string;
    readonly outputIndicatesFailure?: boolean;
    readonly title?: string | null;
    readonly updatedSecond?: number;
    readonly toolLifecycleStatus?: WorkLogEntry["toolLifecycleStatus"];
    readonly tone?: WorkLogEntry["tone"];
  } = {},
): TimelineEntry {
  const status = options.status ?? "completed";
  const updatedSecond = options.updatedSecond ?? 6;
  const payload: Extract<OrchestrationV2TurnItem, { type: "command_execution" }> = {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status,
    title: options.title ?? null,
    startedAt: dt(2),
    completedAt: status === "completed" ? dt(updatedSecond) : null,
    updatedAt: dt(updatedSecond),
    type: "command_execution",
    input: command,
    ...(options.exitCode === undefined ? {} : { exitCode: options.exitCode }),
    ...(options.output === undefined ? {} : { output: options.output }),
    ...(options.outputIndicatesFailure === undefined
      ? {}
      : { outputIndicatesFailure: options.outputIndicatesFailure }),
  };

  return makeWorkEntry(
    id,
    {
      label: options.title ?? "Ran command",
      command,
      rawCommand: command,
      itemType: "command_execution",
      tone: options.tone ?? "tool",
      toolLifecycleStatus:
        options.toolLifecycleStatus ??
        (status === "completed"
          ? "completed"
          : status === "failed"
            ? "failed"
            : status === "cancelled" || status === "interrupted"
              ? "stopped"
              : "inProgress"),
      structuredPayload: payload,
    },
    2,
  );
}

function makeSubagentEvent(
  id: string,
  options: {
    readonly status?: OrchestrationV2TurnItem["status"];
    readonly title?: string | null;
    readonly prompt?: string;
    readonly progress?: string;
    readonly result?: string | null;
    readonly resultOmitted?: true;
    readonly updatedSecond?: number;
  } = {},
): TimelineEntry {
  const status = options.status ?? "completed";
  const updatedSecond = options.updatedSecond ?? 8;
  const item: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 3,
    status,
    title: options.title === undefined ? "Audit timeline logic" : options.title,
    startedAt: dt(2),
    completedAt: status === "completed" ? dt(updatedSecond) : null,
    updatedAt: dt(updatedSecond),
    type: "subagent",
    subagentId: NodeId.make(`sub-${id}`),
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId,
    childThreadId: ThreadId.make(`child-${id}`),
    prompt: options.prompt ?? "Inspect the timeline classifier",
    ...(options.progress === undefined ? {} : { progress: options.progress }),
    result: options.result === undefined ? "Verified all 7 entry kinds cleanly." : options.result,
    ...(options.resultOmitted ? { resultOmitted: true } : {}),
  };

  return {
    id,
    kind: "event",
    createdAt: at(2),
    projectedItem: {
      position: 3,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: TurnItemId.make(id),
      item,
    },
  };
}

function makeEventOfType(id: string, item: OrchestrationV2TurnItem): TimelineEntry {
  return {
    id,
    kind: "event",
    createdAt: at(5),
    projectedItem: {
      position: 4,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: TurnItemId.make(id),
      item,
    },
  };
}

describe("classifyRollingCatchUpEntry", () => {
  describe("progress candidates", () => {
    it("accepts known completed commentary and strips markdown cleanly", () => {
      const entry = makeAssistantMessage(
        "c-1",
        "### Checking timeline types\n\nInspecting `MessagesTimeline.logic.ts` and **session-logic** next.",
        { phase: "commentary", updatedSecond: 7 },
      );

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "progress",
        text: "Checking timeline types: Inspecting MessagesTimeline.logic.ts and session-logic next.",
        updatedAt: at(7),
      });
    });

    it("accepts superseded partial_answer progress", () => {
      const entry = makeAssistantMessage(
        "p-1",
        "Updated the parser helpers and moving to the unit test file.",
        {
          phase: "partial_answer",
          attempt: makeAttempt("superseded", 10),
          completedSecond: 10,
          updatedSecond: 10,
        },
      );

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "progress",
        text: "Updated the parser helpers and moving to the unit test file.",
        updatedAt: at(10),
      });
    });

    it("accepts unphased assistant progress clearly superseded at or after attempt completion", () => {
      const entry = makeAssistantMessage(
        "p-2",
        "Reading the contracts package to confirm turn item shapes.",
        {
          attempt: makeAttempt("superseded", 10),
          completedSecond: 11,
          updatedSecond: 11,
        },
      );

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "progress",
        text: "Reading the contracts package to confirm turn item shapes.",
        updatedAt: at(11),
      });
    });

    it("does not false-reject benign zero-failure counts, error-handling topics, URL queries or code spans", () => {
      const entry = makeAssistantMessage(
        "c-benign",
        "Verified error-handling paths for `updatedAt?: string` per https://docs.invalid/spec?v=2; 24 passed, 0 failed and no errors.",
        { phase: "commentary", updatedSecond: 9 },
      );

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "progress",
        text: "Verified error-handling paths for updatedAt?: string per https://docs.invalid/spec?v=2; 24 passed, 0 failed and no errors.",
        updatedAt: at(9),
      });
    });
  });

  describe("work candidates", () => {
    it("accepts completed ordinary command logs with exitCode 0", () => {
      const entry = makeCommandWork("w-1", "zsh -lc 'bun run test rollingCatchUp.logic.test.ts'", {
        exitCode: 0,
        updatedSecond: 12,
      });

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "work",
        text: "Ran a command",
        updatedAt: at(12),
      });
    });

    it("keeps shell arguments in the originals and groups commands by their latest occurrence", () => {
      const first = classifyRollingCatchUpEntry(
        makeCommandWork("one", "cat internal-notes", { exitCode: 0, updatedSecond: 1 }),
      );
      const last = classifyRollingCatchUpEntry(
        makeCommandWork("two", "git status", { exitCode: 0, updatedSecond: 3 }),
      );
      expect(
        summarizeRollingCatchUp([
          first!,
          { kind: "progress", text: "Checked changes", updatedAt: at(2) },
          last!,
        ]),
      ).toEqual(["Checked changes", "Ran a command (×2)"]);
    });

    it("prefers descriptive command titles over raw commands", () => {
      const entry = makeCommandWork("w-title", "bun test", {
        exitCode: 0,
        title: "Run rolling catch-up unit tests",
        updatedSecond: 13,
      });

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "work",
        text: "Run rolling catch-up unit tests",
        updatedAt: at(13),
      });
    });

    it("allows exitCode 0 commands whose command string mentions error or failure", () => {
      const entry = makeCommandWork("w-rg", 'rg "error" apps/web/src/components/chat', {
        exitCode: 0,
        output: "apps/web/src/components/chat/foo.ts:12: // error boundary",
      });

      expect(classifyRollingCatchUpEntry(entry)?.kind).toBe("work");
    });

    it("accepts completed file changes, file searches, web searches and ordinary read dynamic tools", () => {
      const fileChange = makeWorkEntry("w-edit", {
        itemType: "file_change",
        label: "Changed rollingCatchUp.logic.ts",
        changedFiles: ["apps/web/src/components/chat/rollingCatchUp.logic.ts"],
      });
      const fileSearch = makeWorkEntry("w-search", {
        itemType: "file_search",
        label: "Searched files",
        detail: "TimelineEntry",
      });
      const webSearch = makeWorkEntry("w-web", {
        itemType: "web_search",
        label: "Searched the web",
        detail: "vitest unicode surrogate pairs",
      });
      const readTool = makeWorkEntry("w-read", {
        itemType: "dynamic_tool",
        label: "Read session-logic.ts",
        toolTitle: "Read",
        structuredPayload: {
          id: TurnItemId.make("w-read"),
          threadId,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: null,
          startedAt: dt(2),
          completedAt: dt(5),
          updatedAt: dt(5),
          type: "dynamic_tool",
          toolName: "Read",
          input: { file_path: "apps/web/src/session-logic.ts" },
          output: { ok: true },
        },
      });

      expect(classifyRollingCatchUpEntry(fileChange)?.text).toBe(
        "Edited apps/web/src/components/chat/rollingCatchUp.logic.ts",
      );
      expect(classifyRollingCatchUpEntry(fileSearch)?.text).toBe(
        "Searched files for TimelineEntry",
      );
      expect(classifyRollingCatchUpEntry(webSearch)?.text).toBe(
        "Searched the web for vitest unicode surrogate pairs",
      );
      expect(classifyRollingCatchUpEntry(readTool)?.text).toBe(
        "Read apps/web/src/session-logic.ts",
      );
    });
  });

  describe("delegate candidates", () => {
    it("accepts successfully completed subagent results and cleans Subagent: title prefix", () => {
      const entry = makeSubagentEvent("d-1", {
        title: "Subagent: Verify auth cookie policy",
        prompt: "Check why login failed? Let me know if anything is broken.",
        result: "Audited session middleware and verified 14 tests passed, 0 failed.",
        updatedSecond: 18,
      });

      expect(classifyRollingCatchUpEntry(entry)).toEqual({
        kind: "delegate",
        text: "Verify auth cookie policy: Audited session middleware and verified 14 tests passed, 0 failed.",
        updatedAt: at(18),
      });
    });
  });

  describe("fail-closed rejections", () => {
    it("never folds final replies, unphased non-superseded messages, or retained superseded replies", () => {
      // Explicit final_answer in normal and superseded attempts.
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-1", "All done with the changes.", { phase: "final_answer" }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-2", "Completed the earlier pass.", {
            phase: "final_answer",
            attempt: makeAttempt("superseded", 10),
            completedSecond: 11,
          }),
        ),
      ).toBeNull();

      // Unphased completed assistant message in normal attempt.
      expect(
        classifyRollingCatchUpEntry(makeAssistantMessage("f-3", "Updated the classifier module.")),
      ).toBeNull();

      // Unphased assistant message that finished BEFORE the steer superseded the attempt.
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-4", "Finished the first draft.", {
            attempt: makeAttempt("superseded", 10),
            completedSecond: 4,
          }),
        ),
      ).toBeNull();

      // Unphased superseded message with missing completion timestamp.
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-5", "Working through the diff.", {
            attempt: makeAttempt("superseded", 10),
            completedSecond: null,
          }),
        ),
      ).toBeNull();

      // Partial answer in a non-superseded attempt.
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-6", "First part of the answer.", {
            phase: "partial_answer",
            attempt: makeAttempt("completed", 10),
          }),
        ),
      ).toBeNull();

      // Missing projectedItem, async delivery, attachments, user/system roles.
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-7", "Checking files.", { omitProjectedItem: true }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-8", "Heads up mid-turn.", {
            phase: "commentary",
            delivery: "async",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("f-9", "Attached screenshot.", {
            phase: "commentary",
            withAttachment: true,
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry({
          id: "u-1",
          kind: "message",
          createdAt: at(1),
          message: {
            id: MessageId.make("u-1"),
            role: "user",
            text: "Build rolling catch-up",
            runId,
            streaming: false,
            createdAt: at(1),
            updatedAt: at(1),
          },
        }),
      ).toBeNull();
    });

    it("fails closed on structured failures across work, messages and delegates", () => {
      expect(
        classifyRollingCatchUpEntry(makeCommandWork("fail-exit", "bun test", { exitCode: 1 })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeCommandWork("fail-flag", "bun test", { outputIndicatesFailure: true }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeCommandWork("fail-out", "bun test", {
            output: "AssertionError: expected 2 to equal 3\n1 failed",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeCommandWork("fail-tone", "bun test", { exitCode: 0, tone: "error" }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeWorkEntry("fail-provider-err", {
            itemType: "error",
            tone: "info",
            label: "Provider recovered (1/3 retries)",
            toolLifecycleStatus: "completed",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeWorkEntry("fail-dynamic", {
            itemType: "dynamic_tool",
            label: "Read foo.ts",
            toolTitle: "Read",
            structuredPayload: {
              id: TurnItemId.make("fail-dynamic"),
              threadId,
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              status: "completed",
              title: null,
              startedAt: dt(2),
              completedAt: dt(5),
              updatedAt: dt(5),
              type: "dynamic_tool",
              toolName: "Read",
              input: { file_path: "foo.ts" },
              output: { isError: true, message: "ENOENT" },
            },
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("sub-fail", { status: "failed" })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("sub-cancelled", { status: "cancelled" })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeSubagentEvent("sub-omitted", { result: null, resultOmitted: true }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("sub-empty", { result: null })),
      ).toBeNull();
    });

    it.each([
      ["failure prose", "Tests failed on rollingCatchUp with exit code 1."],
      ["error prose", "Hit an error while loading the projection state."],
      ["blocker prose", "Blocked on missing database credentials."],
      ["unable prose", "Unable to reach the remote staging server."],
      ["question mark", "Should we keep the legacy fallback path?"],
      ["question without mark", "Let me know which option you prefer before I proceed."],
      ["approval", "Waiting for your approval to run the schema migration."],
      ["sign in", "Please sign in to GitHub so I can access the repo."],
      ["user action item", "Your turn to review the diff before merging."],
      ["unchecked task", "Remaining checklist:\n- [ ] Confirm the production bundle ID"],
      ["handoff prose", "Handed off the session to a fresh thread with a brief."],
      ["model switch prose", "Model switched to continue the verification pass."],
    ])("fails closed on commentary and delegate prose with %s", (_label, text) => {
      expect(
        classifyRollingCatchUpEntry(makeAssistantMessage("prose-c", text, { phase: "commentary" })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("prose-d", { result: text })),
      ).toBeNull();
    });

    it("fails closed on live tools, live agents and streaming messages", () => {
      expect(
        classifyRollingCatchUpEntry(
          makeAssistantMessage("live-msg", "Checking files now.", {
            phase: "commentary",
            streaming: true,
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeCommandWork("live-cmd", "bun test", {
            status: "running",
            toolLifecycleStatus: "inProgress",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry({
          id: "unknown-status",
          kind: "work",
          createdAt: at(4),
          entry: {
            id: "unknown-status",
            createdAt: at(4),
            runId,
            label: "Ran command",
            tone: "tool",
            itemType: "command_execution",
            command: "git status",
          },
        }),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("live-sub", { status: "running" })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("wait-sub", { status: "waiting" })),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(makeSubagentEvent("idle-sub", { status: "idle" })),
      ).toBeNull();
    });

    it("fails closed on questions, approvals, handoff, lifecycle, non-candidate and unknown item kinds", () => {
      const workTypesToReject: ReadonlyArray<NonNullable<WorkLogEntry["itemType"]>> = [
        "approval_request",
        "user_input_request",
        "compaction",
        "checkpoint",
        "system_notice",
        "notification",
        "reasoning",
        "todo_list",
        "thread_created",
      ];
      for (const itemType of workTypesToReject) {
        expect(
          classifyRollingCatchUpEntry(
            makeWorkEntry(`reject-${itemType}`, {
              itemType,
              label: `Label for ${itemType}`,
              tone: itemType === "reasoning" ? "thinking" : "tool",
              toolLifecycleStatus: "completed",
            }),
          ),
        ).toBeNull();
      }

      // T3 MCP orchestration/user-action tools inside dynamic_tool must fail closed.
      for (const toolName of [
        "t3_ask_questions",
        "request_secret",
        "send_to_user",
        "html_render",
        "delegate_task",
        "t3_worktree_handoff",
        "mystery_custom_tool",
      ]) {
        expect(
          classifyRollingCatchUpEntry(
            makeWorkEntry(`dyn-${toolName}`, {
              itemType: "dynamic_tool",
              label: toolName,
              toolTitle: toolName,
              structuredPayload: {
                id: TurnItemId.make(`dyn-${toolName}`),
                threadId,
                runId,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                status: "completed",
                title: null,
                startedAt: dt(2),
                completedAt: dt(5),
                updatedAt: dt(5),
                type: "dynamic_tool",
                toolName,
                input: {},
                output: { ok: true },
              },
            }),
          ),
        ).toBeNull();
      }

      // Handoff, fork, interrupt and user-request events must fail closed.
      const baseEventFields = {
        id: TurnItemId.make("ev-1"),
        threadId,
        runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 4,
        status: "completed" as const,
        title: null,
        startedAt: dt(2),
        completedAt: dt(5),
        updatedAt: dt(5),
      };
      expect(
        classifyRollingCatchUpEntry(
          makeEventOfType("ev-handoff", {
            ...baseEventFields,
            type: "handoff",
            contextHandoffId: "h-1" as never,
            fromProviderThreadIds: [],
            toProviderThreadId: "pt-2" as never,
            fromProviderInstanceIds: [],
            toProviderInstanceId: providerInstanceId,
            strategy: "full_thread_summary",
            summary: "Context handed off",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeEventOfType("ev-interrupt", {
            ...baseEventFields,
            type: "run_interrupt_result",
            message: "Stopped run",
          }),
        ),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry(
          makeEventOfType("ev-secret", {
            ...baseEventFields,
            type: "secret_request",
            requestId: "req-1" as never,
            label: "API Key",
            delivery: "file",
            secretStatus: "pending",
          } as never),
        ),
      ).toBeNull();

      // Non-candidate timeline entry kinds.
      expect(
        classifyRollingCatchUpEntry({
          id: "plan-1",
          kind: "proposed-plan",
          createdAt: at(3),
          proposedPlan: {
            id: PlanId.make("plan-1"),
            runId,
            planMarkdown: "# Plan",
            status: "active",
            createdAt: at(3),
            updatedAt: at(3),
          },
        }),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry({
          id: "sent-1",
          kind: "sent-message",
          createdAt: at(3),
          runId,
          text: "Direct note to user",
        }),
      ).toBeNull();
      expect(
        classifyRollingCatchUpEntry({
          id: "unknown-1",
          kind: "future-kind",
          createdAt: at(3),
        } as unknown as TimelineEntry),
      ).toBeNull();
    });
  });
});

describe("summarizeRollingCatchUp", () => {
  function makeRichUpdates(count: number): RollingCatchUpCandidate[] {
    return Array.from({ length: count }, (_, index) => {
      const num = index + 1;
      return {
        kind: index % 3 === 0 ? "delegate" : index % 3 === 1 ? "progress" : "work",
        text: `Job ${num} module refactor: Implemented step ${num} across the timeline projection, cleaned up helper interfaces, and verified all focused assertions pass with consistent ordering and bounded memory usage.`,
        updatedAt: `2026-12-19T12:${String(Math.floor(num / 60)).padStart(2, "0")}:${String(num % 60).padStart(2, "0")}.000Z`,
      };
    });
  }

  it("returns an empty array for empty or blank updates", () => {
    expect(summarizeRollingCatchUp([])).toEqual([]);
    expect(
      summarizeRollingCatchUp([{ kind: "progress", text: "   \n\t  ", updatedAt: at(1) }]),
    ).toEqual([]);
  });

  it("derives headlines from actual content and keeps total length strictly bounded", () => {
    for (const count of [1, 2, 3, 5, 8, 15, 40]) {
      const summary = summarizeRollingCatchUp(makeRichUpdates(count));
      expect(summary.length).toBeGreaterThan(0);
      expect(summary.length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_LINES);
      expect(summary.join("\n").length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_TOTAL_CHARS);
      for (const line of summary) {
        expect(line.trim().length).toBeGreaterThan(0);
        expect(line).not.toContain("\n");
      }
      // The most recent job is always present by its actual headline.
      expect(summary.at(-1)).toContain(`Job ${count} module refactor`);
    }
  });

  it("gives significantly more detail per job when few jobs finished than when many finished", () => {
    const twoSummary = summarizeRollingCatchUp(makeRichUpdates(2));
    const fiveSummary = summarizeRollingCatchUp(makeRichUpdates(5));
    const fifteenSummary = summarizeRollingCatchUp(makeRichUpdates(15));

    const avgChars = (lines: ReadonlyArray<string>, jobCount: number) =>
      lines.reduce((sum, line) => sum + line.length, 0) / jobCount;

    expect(avgChars(twoSummary, 2)).toBeGreaterThan(avgChars(fiveSummary, 5));
    expect(avgChars(fiveSummary, 5)).toBeGreaterThan(avgChars(fifteenSummary, 15));
    // Even the newest job gets more detail when only 2 jobs exist than when 15 exist.
    expect(twoSummary.at(-1)!.length).toBeGreaterThan(fifteenSummary.at(-1)!.length);
  });

  it("prioritizes recent jobs while covering earlier jobs in a grouped line when many finish", () => {
    const updates: RollingCatchUpCandidate[] = Array.from({ length: 15 }, (_, index) => {
      const num = index + 1;
      return {
        kind: "progress",
        text: `Milestone ${num} update: Completed verification pass ${num} covering state transitions, boundary conditions, and deterministic serialization for the timeline cache.`,
        updatedAt: at(num),
      };
    });

    const summary = summarizeRollingCatchUp(updates);
    expect(summary).toHaveLength(ROLLING_CATCH_UP_MAX_LINES);
    expect(summary.join("\n").length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_TOTAL_CHARS);

    // Line 0 summarizes the 8 earlier jobs with actual headlines and remaining count.
    expect(summary[0]).toMatch(/^Earlier \(8\): /);
    expect(summary[0]).toContain("Milestone 1 update");
    expect(summary[0]).toContain("more)");

    // The 7 most recent jobs each get their own line, in chronological order, with newest longest.
    for (let offset = 0; offset < 7; offset += 1) {
      expect(summary[1 + offset]).toContain(`Milestone ${9 + offset} update`);
    }
    expect(summary.at(-1)!.length).toBeGreaterThan(summary[1]!.length);
  });

  it("sorts out-of-order timestamps chronologically so the true newest job is prioritized", () => {
    const updates: ReadonlyArray<RollingCatchUpCandidate> = [
      {
        kind: "progress",
        text: "Newest work: Finalized the rolling summary budget allocator and checked all edge cases across 40 updates.",
        updatedAt: at(30),
      },
      {
        kind: "progress",
        text: "Oldest work: Started inspecting timeline entry shapes and contract schemas in packages/contracts.",
        updatedAt: at(5),
      },
    ];

    const summary = summarizeRollingCatchUp(updates);
    expect(summary).toHaveLength(2);
    expect(summary[0]).toContain("Oldest work");
    expect(summary[1]).toContain("Newest work");
  });

  it("deduplicates identical repeated updates with a repeat count and redistributes unused budget", () => {
    const updates: ReadonlyArray<RollingCatchUpCandidate> = [
      { kind: "work", text: "Ran git status", updatedAt: at(1) },
      { kind: "work", text: "Ran git status", updatedAt: at(2) },
      { kind: "work", text: "Ran git status", updatedAt: at(3) },
      {
        kind: "delegate",
        text: "Classifier audit: Checked every OrchestrationV2TurnItem union member, verified fail-closed handling for approvals and failures, and confirmed clean markdown stripping.",
        updatedAt: at(4),
      },
    ];

    const summary = summarizeRollingCatchUp(updates);
    expect(summary).toHaveLength(2);
    expect(summary[0]).toBe("Ran git status (×3)");
    expect(summary[1]).toContain("Classifier audit:");
    expect(summary[1]).toContain("clean markdown stripping.");
  });

  it("never splits UTF-16 surrogate pairs when truncating emoji-heavy updates", () => {
    const emojiStream = `Shipped icons: ${"🚀✨🧪".repeat(80)}`;
    const summary = summarizeRollingCatchUp([
      { kind: "progress", text: emojiStream, updatedAt: at(1) },
      { kind: "progress", text: emojiStream.replace("Shipped", "Verified"), updatedAt: at(2) },
    ]);

    expect(summary.join("\n").length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_TOTAL_CHARS);
    for (const line of summary) {
      // Every high surrogate must be followed by a low surrogate, and vice versa.
      for (let i = 0; i < line.length; i += 1) {
        const code = line.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = line.charCodeAt(i + 1);
          expect(next).toBeGreaterThanOrEqual(0xdc00);
          expect(next).toBeLessThanOrEqual(0xdfff);
          i += 1;
        } else {
          expect(code < 0xdc00 || code > 0xdfff).toBe(true);
        }
      }
    }
  });

  it("integrates classifyRollingCatchUpEntry and summarizeRollingCatchUp end to end", () => {
    const entries: ReadonlyArray<TimelineEntry> = [
      makeAssistantMessage("c-1", "Inspecting session-logic.ts for turn item shapes.", {
        phase: "commentary",
        updatedSecond: 2,
      }),
      makeCommandWork("w-1", "bun run test src/components/chat/turnDetailAnnouncement.test.ts", {
        exitCode: 0,
        updatedSecond: 4,
      }),
      makeCommandWork("w-fail", "bun run test broken.test.ts", {
        exitCode: 1,
        updatedSecond: 5,
      }),
      makeAssistantMessage("c-question", "Should we expose the max length constant?", {
        phase: "commentary",
        updatedSecond: 6,
      }),
      makeSubagentEvent("d-1", {
        title: "Verify contracts",
        result: "Confirmed all turn item variants and status literals match runtime projections.",
        updatedSecond: 8,
      }),
      makeSubagentEvent("d-live", {
        title: "Still working",
        status: "running",
        updatedSecond: 9,
      }),
      makeAssistantMessage("final", "Here is the final answer with full details.", {
        phase: "final_answer",
        updatedSecond: 10,
      }),
    ];

    const candidates = entries
      .map(classifyRollingCatchUpEntry)
      .filter((candidate): candidate is RollingCatchUpCandidate => candidate !== null);

    expect(candidates.map((candidate) => candidate.kind)).toEqual(["progress", "work", "delegate"]);

    const summary = summarizeRollingCatchUp(candidates);
    expect(summary).toHaveLength(3);
    expect(summary[0]).toContain("Inspecting session-logic.ts");
    expect(summary[1]).toBe("Ran a command");
    expect(summary[2]).toContain("Verify contracts:");
    expect(summary.join("\n")).not.toContain("broken.test.ts");
    expect(summary.join("\n")).not.toContain("Should we expose");
    expect(summary.join("\n")).not.toContain("Still working");
    expect(summary.join("\n")).not.toContain("final answer");
  });
});
