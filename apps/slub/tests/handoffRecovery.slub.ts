import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { planSlubRotation } from "../chainRotationServer.ts";
import { handoffMessageId, newThreadBriefPrompt } from "../newThreadContract.ts";

const id = "thread-1";
const run = {
  threadId: id,
  id: "brief",
  ordinal: 7,
  status: "completed",
  userMessageId: handoffMessageId(id, "command"),
  providerThreadId: "session",
};
const question = {
  type: "user_message",
  threadId: id,
  runId: run.id,
  messageId: run.userMessageId,
  text: newThreadBriefPrompt("the missing check", []),
};
const answer = {
  type: "assistant_message",
  threadId: id,
  runId: run.id,
  streaming: false,
  text: "Verify the offline queue",
};

function dispatch({
  latest = run,
  items = [question, answer],
  busy = false,
  background = false,
  switched = false,
  text = "continue",
  automatic = false,
  notification = false,
  copied = false,
} = {}) {
  // A cold server has only the user messages in its command projection.
  const getThreadRecords = vi.fn(() => Effect.succeed({ turnItems: items }));
  const plan = planSlubRotation({
    command: {
      text,
      attachments: [],
      notification: notification ? {} : undefined,
      createdBy: automatic ? "system" : "user",
      dispatchMode: { type: "start_immediately" },
    },
    projection: {
      thread: { id, activeProviderThreadId: "session", modelSelection: { instanceId: "provider" } },
      providerThreads: [{ id: "session", providerInstanceId: switched ? "other" : "provider" }],
      runs: latest === run ? [run] : [latest, run],
      runtimeRequests: busy ? [{ status: "pending" }] : [],
      contextTransfers: [],
      messages: [],
      turnItems: [copied ? { ...question, text: "check" } : question],
    },
    projectionStore: { getThreadRecords },
    backgroundWork: Effect.succeed(background),
  } as unknown as Parameters<typeof planSlubRotation>[0]);
  return { getThreadRecords, next: Effect.runPromise(plan) };
}

describe("queued /new after restart", () => {
  it("reads only the most recent marked brief, without a warm server map", async () => {
    const { next, getThreadRecords } = dispatch();
    const result = await next;
    expect(result?.seedText).toContain(answer.text);
    expect(result?.seedText).toContain("t3_thread_read on thread thread-1");
    expect(result?.lastRunOrdinal).toBe(7);
    expect(getThreadRecords).toHaveBeenCalledWith(id, ["turnItems"], {
      turnItemRunIds: [run.id],
      turnItemTypes: ["assistant_message"],
    });
  });

  it("never replays a consumed brief, including when the command projection is unordered", async () => {
    const { next, getThreadRecords } = dispatch({
      latest: { ...run, ordinal: 8, id: "later", userMessageId: "next" },
    });
    expect(await next).toBeNull();
    expect(getThreadRecords).not.toHaveBeenCalled();
  });

  it.each([
    { busy: true },
    { background: true },
    { switched: true },
    { text: "/compact" },
    { automatic: true },
    { notification: true },
    { copied: true },
    { latest: { ...run, ordinal: 8, status: "failed" } },
    { latest: { ...run, ordinal: 8, providerThreadId: "other" } },
    { latest: { ...run, ordinal: 8, userMessageId: "ordinary-pasted-instructions" } },
  ])("keeps the active session and skips the read for %j", async (options) => {
    const { next, getThreadRecords } = dispatch(options);
    expect(await next).toBeNull();
    expect(getThreadRecords).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...answer, text: "  " }],
    [{ ...answer, text: "line\n".repeat(121) }],
    [{ ...answer, runId: "other" }],
    [{ ...answer, threadId: "other" }],
    [{ ...answer, streaming: true }],
  ])("rejects an invalid or unrelated reply", async (item) => {
    expect(await dispatch({ items: [item] }).next).toBeNull();
  });
});
