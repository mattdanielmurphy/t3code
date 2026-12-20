import { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { taskStatus } from "./taskStatus";

const REQUESTED = "2026-01-01T00:00:00.000Z";
const FINISHED = "2026-01-01T00:01:00.000Z";
const NOW = "2026-01-01T00:02:00.000Z";
const completed = {
  runId: RunId.make("completed"),
  status: "completed",
  requestedAt: REQUESTED,
  startedAt: REQUESTED,
  completedAt: FINISHED,
  assistantMessageId: null,
} as const;

describe("alpha task statuses", () => {
  it("keeps finished work in Done until a visit reaches its result", () => {
    const thread = makeThreadFixture({ latestRun: completed, settledAt: FINISHED });
    expect(taskStatus(thread, undefined, NOW)).toBe("done");
    expect(taskStatus(thread, REQUESTED, NOW)).toBe("done");
    expect(taskStatus(thread, FINISHED, NOW)).toBe("archived");
    expect(taskStatus({ ...thread, archivedAt: FINISHED }, REQUESTED, NOW)).toBe("archived");
  });

  it("prioritizes an unanswered request over a finished run or background wait", () => {
    const thread = makeThreadFixture({
      latestRun: completed,
      blockedOnThreadWait: true,
      hasPendingUserInput: true,
    });
    expect(taskStatus(thread, REQUESTED, NOW)).toBe("needs-you");
    expect(taskStatus({ ...thread, hasPendingUserInput: false }, REQUESTED, NOW)).toBe("waiting");
  });

  it("uses run and queue state without treating idle threads as working", () => {
    const thread = makeThreadFixture();
    const runtime = {
      activeRunId: completed.runId,
      lastError: null,
      providerInstanceId: thread.providerInstanceId,
      providerName: null,
      updatedAt: REQUESTED,
    };
    expect(taskStatus(thread, undefined, NOW)).toBe("open");
    expect(
      taskStatus({ ...thread, runtime: { ...runtime, status: "running" } }, undefined, NOW),
    ).toBe("working");
    expect(
      taskStatus({ ...thread, runtime: { ...runtime, status: "queued" } }, undefined, NOW),
    ).toBe("waiting");
  });
});
